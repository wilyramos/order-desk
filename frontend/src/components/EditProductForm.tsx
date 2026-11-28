// File: frontend/src/components/EditProductForm.tsx

"use client";

import { useRouter } from "next/navigation";
import { useState, type ChangeEvent, type FormEvent } from "react";
import { API_URL } from "@/lib/api";
import type { Product, ProductCategory } from "@/types/product";

const CATEGORIAS: ProductCategory[] = ["iPhone", "Mac", "iPad", "Watch", "AirPods", "Accesorios"];

const inputClass =
  "w-full rounded-2xl border border-black/10 bg-white px-4 py-3 text-[17px] outline-none focus:border-[#0066cc]";
const labelClass = "mb-2 block text-[15px] font-medium text-[#1d1d1f]";
const sectionClass = "rounded-3xl bg-[#f5f5f7] p-8 sm:p-10";

export default function EditProductForm({ product }: { product: Product }) {
  const router = useRouter();

  const [form, setForm] = useState({
    name: product.name,
    category: product.category,
    price: product.price,
    stock: product.stock,
    description: product.description ?? "",
    image: product.image ?? "",
  });
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  function handleChange(e: ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) {
    const { name, value } = e.target;
    setForm((prev) => ({
      ...prev,
      [name]: name === "price" || name === "stock" ? Number(value) : value,
    }));
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);

    if (!form.name.trim()) {
      setError("El nombre del producto es obligatorio.");
      return;
    }
    if (!Number.isFinite(form.price) || form.price < 0) {
      setError("El precio no puede ser negativo.");
      return;
    }
    if (!Number.isInteger(form.stock) || form.stock < 0) {
      setError("El stock debe ser un número entero mayor o igual a 0.");
      return;
    }

    setSaving(true);
    try {
      const res = await fetch(`${API_URL}/api/products/${product._id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...form,
          name: form.name.trim(),
          image: form.image.trim(),
        }),
      });

      const data = await res.json();

      if (!res.ok) {
        setError(data.message ?? "No se pudo guardar el producto.");
        return;
      }

      router.push(`/products/${product._id}`);
      router.refresh();
    } catch {
      setError("No se pudo conectar con el servidor.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-8">
      <section className={sectionClass}>
        <h2 className="mb-6 text-2xl font-semibold tracking-tight">Datos básicos</h2>
        <div className="grid gap-6 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label className={labelClass}>Nombre del producto</label>
            <input name="name" value={form.name} onChange={handleChange} required className={inputClass} />
          </div>
          <div>
            <label className={labelClass}>Categoría</label>
            <select name="category" value={form.category} onChange={handleChange} className={inputClass}>
              {CATEGORIAS.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={labelClass}>Precio ($)</label>
            <input
              type="number"
              name="price"
              min={0}
              step={0.01}
              value={form.price}
              onChange={handleChange}
              required
              className={inputClass}
            />
          </div>
          <div>
            <label className={labelClass}>Stock (unidades)</label>
            <input
              type="number"
              name="stock"
              min={0}
              step={1}
              value={form.stock}
              onChange={handleChange}
              required
              className={inputClass}
            />
          </div>
          <div>
            <label className={labelClass}>URL de la imagen</label>
            <input name="image" value={form.image} onChange={handleChange} placeholder="https://ejemplo.com/imagen.jpg" className={inputClass} />
          </div>
          <div className="sm:col-span-2">
            <label className={labelClass}>Descripción</label>
            <textarea name="description" value={form.description} onChange={handleChange} rows={4} className={inputClass} />
          </div>
        </div>
      </section>

      {error && <p className="rounded-2xl bg-red-50 px-4 py-3 text-red-600">{error}</p>}

      <div className="flex flex-col gap-4 sm:flex-row sm:justify-end">
        <button
          type="submit"
          disabled={saving}
          className="rounded-full bg-[#0066cc] px-8 py-3 text-[17px] text-white transition hover:bg-[#0071e3] disabled:cursor-not-allowed disabled:bg-gray-400"
        >
          {saving ? "Guardando..." : "Guardar Cambios"}
        </button>
      </div>
    </form>
  );
}
