import type { Request, Response, NextFunction } from "express";
import mongoose from "mongoose";
import { createHash } from "node:crypto";
import puppeteer from "puppeteer";
import { Resend } from "resend"; // <-- Resend importado
import { Product } from "../models/product.model.js";
import {
  Order,
  ORDER_STATUSES,
  PAYMENT_METHODS,
  IGV_RATE,
  type OrderAttrs,
} from "../models/order.model.js";
import { buildTicketHtml } from "../utils/ticket.js";
import { buildInvoiceA4Html } from "../utils/invoiceA4.js";

const resend = new Resend(process.env.RESEND_API_KEY);

// Remitente: debe ser una dirección del dominio verificado en Resend (order-pickup.com).
const EMAIL_FROM = process.env.RESEND_FROM_EMAIL || "Store <no-reply@order-pickup.com>";

type OrderStatusValue = (typeof ORDER_STATUSES)[number];
type PaymentMethodValue = (typeof PAYMENT_METHODS)[number];

const FULFILLED_STATUSES: OrderStatusValue[] = ["enviado", "entregado", "recogido"];

const round2 = (value: number) => Math.round(value * 100) / 100;

const toOrderStatus = (value: unknown): OrderStatusValue | undefined =>
  ORDER_STATUSES.find((status) => status === value);

const toPaymentMethod = (value: unknown): PaymentMethodValue =>
  PAYMENT_METHODS.find((method) => method === value) ?? "card";

// Convierte HTML a Buffer de PDF con Puppeteer
async function generatePdfBuffer(html: string): Promise<Buffer> {
  const browser = await puppeteer.launch({ 
    headless: true, 
    args: ['--no-sandbox', '--disable-setuid-sandbox'] 
  });
  const page = await browser.newPage();
  
  await page.setContent(html, { waitUntil: "load" });
  
  const pdfUint8Array = await page.pdf({ format: "a4", printBackground: true });
  await browser.close();
  
  return Buffer.from(pdfUint8Array);
}

const IPHONE_STORAGE_OPTIONS = ["128 GB", "256 GB", "512 GB", "1 TB", "2 TB"];

export async function createOrder(req: Request, res: Response, next: NextFunction) {
  try {
    const { customer, items, payment } = req.body;

    if (!customer || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ message: "Incomplete order data" });
    }

    const orderItems = [];
    let total = 0;

    for (const item of items) {
      const quantity = Math.floor(Number(item.quantity));
      if (!Number.isFinite(quantity) || quantity < 1) {
        return res.status(400).json({ message: "Invalid quantity" });
      }

      const product = await Product.findById(item.productId);
      if (!product) {
        return res.status(404).json({ message: `Product not found: ${item.productId}` });
      }

      // Los iPhone llevan la capacidad al final del nombre (p. ej. "iPhone 16 Pro 256 GB").
      // Cada unidad tiene su propia capacidad: se crea una línea por unidad.
      const sku = String(product._id).slice(-8).toUpperCase();
      const lineas: { name: string; quantity: number }[] = [];
      if (product.category === "iPhone") {
        const capacidades = Array.isArray(item.storage) ? item.storage : [];
        if (capacidades.length !== quantity || !capacidades.every((c: unknown) => IPHONE_STORAGE_OPTIONS.includes(c as string))) {
          return res.status(400).json({ message: `Selecciona la capacidad de cada unidad de ${product.name}` });
        }
        for (const capacidad of capacidades) {
          lineas.push({ name: `${product.name} ${capacidad}`, quantity: 1 });
        }
      } else {
        lineas.push({ name: product.name, quantity });
      }

      for (const linea of lineas) {
        orderItems.push({
          product: String(product._id),
          name: linea.name,
          sku,
          serialNumber: "",
          imei: "",
          price: product.price,
          quantity: linea.quantity,
          quantityFulfilled: 0,
          image: product.image,
        });
      }
      total += product.price * quantity;
    }

    // Los precios de los productos NO incluyen impuesto: el impuesto se suma encima.
    const subtotal = round2(total);
    const taxRate = IGV_RATE;
    const tax = round2(subtotal * taxRate);
    total = round2(subtotal + tax);

    // Formato igual al del formulario de edición: "MD" + 8 dígitos, sin repetir.
    let invoiceNumber = "";
    do {
      invoiceNumber = `MD${Math.floor(10000000 + Math.random() * 90000000)}`;
    } while (await Order.exists({ invoiceNumber }));
    const customerNumber = `C${createHash("sha256")
      .update(String(customer.email).toLowerCase())
      .digest("hex")
      .slice(0, 8)
      .toUpperCase()}`;

    const method = toPaymentMethod(payment?.method);

    const order = await Order.create({
      invoiceNumber,
      customerNumber,
      customer,
      items: orderItems,
      subtotal,
      taxRate,
      tax,
      total,
      amountDue: total,
      paymentMethod: method,
      paymentCardBrand: payment?.cardBrand ?? "",
      paymentLast4: payment?.last4 ?? "",
      paymentTerms: method === "card" ? "Credit Card" : "Cash",
    });

    res.status(201).json(order);
  } catch (error) {
    next(error);
  }
}

export async function getOrders(_req: Request, res: Response, next: NextFunction) {
  try {
    const orders = await Order.find().sort({ createdAt: -1 });
    res.json(orders);
  } catch (error) {
    next(error);
  }
}

export async function getOrderById(req: Request<{ id: string }>, res: Response, next: NextFunction) {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ message: "Invalid ID" });
    }
    const order = await Order.findById(req.params.id);
    if (!order) return res.status(404).json({ message: "Order not found" });
    res.json(order);
  } catch (error) {
    next(error);
  }
}

export async function updateOrderStatus(req: Request<{ id: string }>, res: Response, next: NextFunction) {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: "Invalid ID" });

    const newStatus = toOrderStatus(req.body.status);
    if (!newStatus) return res.status(400).json({ message: "Invalid status" });

    const order = await Order.findById(req.params.id);
    if (!order) return res.status(404).json({ message: "Order not found" });

    if (order.status === newStatus) return res.json(order);
    if (order.status === "cancelado") return res.status(409).json({ message: "Canceled order cannot be reactivated" });

    const fulfilled = FULFILLED_STATUSES.includes(newStatus);
    order.items.forEach((item) => {
      item.quantityFulfilled = fulfilled ? item.quantity : 0;
    });

    order.status = newStatus;
    await order.save();
    res.json(order);
  } catch (error) {
    next(error);
  }
}

export async function updateOrderDetails(req: Request<{ id: string }>, res: Response, next: NextFunction) {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ message: "Invalid ID" });
    }

    const order = await Order.findById(req.params.id);
    if (!order) return res.status(404).json({ message: "Order not found" });
    if (order.status === "cancelado") {
      return res.status(409).json({ message: "Canceled order cannot be edited" });
    }

    const body = req.body ?? {};

    if (body.invoiceNumber !== undefined) order.invoiceNumber = body.invoiceNumber;
    if (body.orderNumber !== undefined) order.orderNumber = body.orderNumber;
    if (body.customerNumber !== undefined) order.customerNumber = body.customerNumber;
    if (body.status && toOrderStatus(body.status)) order.status = body.status;
    if (body.createdAt) order.createdAt = new Date(body.createdAt);
    if (body.pickedUpAt !== undefined) {
      order.pickedUpAt = body.pickedUpAt ? new Date(body.pickedUpAt) : null;
    }

    if (body.customer) {
      for (const [key, value] of Object.entries(body.customer)) {
        order.set(`customer.${key}`, value);
      }
    }

    if (body.location) {
      for (const [key, value] of Object.entries(body.location)) {
        order.set(`location.${key}`, value);
      }
    }

    if (body.payment) {
      const p = body.payment;
      if (p.method) order.paymentMethod = toPaymentMethod(p.method);
      if (p.cardBrand !== undefined) order.paymentCardBrand = p.cardBrand;
      if (p.last4 !== undefined) order.paymentLast4 = p.last4;
      if (p.terms !== undefined) order.paymentTerms = p.terms;
      if (p.authCode !== undefined) order.paymentAuthCode = p.authCode;
      if (p.applicationId !== undefined) order.paymentApplicationId = p.applicationId;
      if (p.deviceId !== undefined) order.paymentDeviceId = p.deviceId;
      if (p.cardType !== undefined) order.paymentCardType = p.cardType;
      if (p.tvr !== undefined) order.paymentTvr = p.tvr;
      if (p.tsi !== undefined) order.paymentTsi = p.tsi;
    }

    if (Array.isArray(body.items)) {
      order.items = body.items;
    }

    const customTaxRate = body.taxRate !== undefined ? Number(body.taxRate) : order.taxRate;
    order.taxRate = customTaxRate;

    if (Array.isArray(body.items)) {
      // Los precios de los productos NO incluyen impuesto: el impuesto se suma encima.
      const subtotal = round2(order.items.reduce((sum, item) => sum + item.price * item.quantity, 0));
      const tax = round2(subtotal * customTaxRate);
      const total = round2(subtotal + tax);
      order.subtotal = subtotal;
      order.tax = tax;
      order.total = total;
      order.amountDue = total;

      const fulfilled = FULFILLED_STATUSES.includes(order.status as OrderStatusValue);
      order.items.forEach((item) => {
        item.quantityFulfilled = fulfilled ? item.quantity : 0;
      });
    } else if (body.total !== undefined) {
      order.total = Number(body.total);
      order.subtotal = Number(body.subtotal ?? order.subtotal);
      order.tax = Number(body.tax ?? order.tax);
      order.amountDue = Number(body.amountDue ?? order.amountDue);
    }

    await order.save();
    res.json(order);
  } catch (error) {
    next(error);
  }
}

export async function getOrderTicket(req: Request<{ id: string }>, res: Response, next: NextFunction) {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).send("Invalid ID");

    const order = await Order.findById(req.params.id).lean() as OrderAttrs & { _id: mongoose.Types.ObjectId };
    if (!order) return res.status(404).send("Order not found");

    res.type("html").send(buildTicketHtml(order as any));
  } catch (error) {
    next(error);
  }
}

export async function getOrderInvoicePdf(req: Request<{ id: string }>, res: Response, next: NextFunction) {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).send("Invalid ID");

    const order = await Order.findById(req.params.id).lean() as OrderAttrs & { _id: mongoose.Types.ObjectId };
    if (!order) return res.status(404).send("Order not found");

    res.type("html").send(buildInvoiceA4Html(order as any));
  } catch (error) {
    next(error);
  }
}


export async function sendReceiptEmail(req: Request, res: Response, next: NextFunction) {
  try {
    const orderId = req.params.id;
    if (!mongoose.isValidObjectId(orderId)) return res.status(400).json({ message: "Invalid ID" });

    const order = await Order.findById(orderId).lean() as OrderAttrs & { _id: mongoose.Types.ObjectId };
    
    if (!order || !order.customer || !order.customer.email) {
      return res.status(404).json({ message: "Order not found or invalid customer data" });
    }

    const htmlContent = buildTicketHtml(order as any);
    const pdfBuffer = await generatePdfBuffer(htmlContent);

    const recipientEmail = order.customer.email; 
    const dateStr = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
    const receiptFilename = `Sale_Email_Receipt_${dateStr}R09510744.pdf`;
    const storeName = "Store Avenue";

    const { data, error } = await resend.emails.send({
      from: EMAIL_FROM,
      to: [recipientEmail],
      subject: `Your receipt from ${storeName}`,
      html: `
        <div style="font-family: -system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; font-size: 15px; color: #1d1d1f; padding: 20px;">
          <p style="margin-bottom: 24px;">Thank you for shopping at the Store.</p>
          <p>To tell us about your experience, <a href="#" style="color: #d0531c; text-decoration: underline;">click here</a>.</p>
        </div>
      `,
      attachments: [
        {
          filename: receiptFilename,
          content: pdfBuffer,
        },
      ],
    });

    if (error) {
      console.error("Resend Error:", error);
      return res.status(400).json({ message: error.message || "Failed to send email", error });
    }
    
    res.json({ message: "Receipt email sent with PDF attachment", data });
  } catch (error) {
    next(error);
  }
}

export async function sendInvoiceEmail(req: Request, res: Response, next: NextFunction) {
  try {
    const orderId = req.params.id;
    if (!mongoose.isValidObjectId(orderId)) return res.status(400).json({ message: "Invalid ID" });

    const order = await Order.findById(orderId).lean() as OrderAttrs & { _id: mongoose.Types.ObjectId };
    
    if (!order || !order.customer || !order.customer.email) {
      return res.status(404).json({ message: "Order not found or invalid customer data" });
    }

    const htmlContent = buildInvoiceA4Html(order as any);
    const pdfBuffer = await generatePdfBuffer(htmlContent);

    const recipientEmail = order.customer.email;
    const dateStr = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
    const invoiceFilename = `Sale_Email_Invoice_${dateStr}R09510744.pdf`;
    const storeName = order.location?.name || "Apple Fifth Avenue";

    const { data, error } = await resend.emails.send({
      from: EMAIL_FROM,
      to: [recipientEmail],
      subject: `Your invoice from ${storeName}`,
      html: `
        <div style="font-family: -system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; font-size: 15px; color: #1d1d1f; padding: 20px;">
          <p style="margin-bottom: 24px;">Thank you for shopping at the Store.</p>
          <p>To tell us about your experience, <a href="#" style="color: #d0531c; text-decoration: underline;">click here</a>.</p>
        </div>
      `,
      attachments: [
        {
          filename: invoiceFilename,
          content: pdfBuffer,
        },
      ],
    });

    if (error) {
      console.error("Resend Error:", error);
      return res.status(400).json({ message: error.message || "Failed to send email", error });
    }
    
    res.json({ message: "Invoice email sent with PDF attachment", data });
  } catch (error) {
    next(error);
  }
}