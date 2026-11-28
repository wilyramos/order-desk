// File: backend/src/scripts/quitar-guiones-nombres.ts
//
// Migración: quita los guiones que separan partes del nombre de cada producto.
//   "iPhone 17 Pro - Negro"  ->  "iPhone 17 Pro Negro"
// Solo cambia guiones con espacios alrededor (" - ", " – ", " — ").
// Los guiones pegados a palabras ("13-inch", "11-inch") se mantienen.
//
// Uso:
//   npm run migrate:quitar-guiones            (solo muestra los cambios, no escribe)
//   npm run migrate:quitar-guiones -- --apply (guarda los cambios)

import "dotenv/config";
import mongoose from "mongoose";
import { Product } from "../models/product.model.js";

const SEPARADOR = /\s+[-–—]\s+/g;

export function quitarGuiones(nombre: string): string {
  return nombre.replace(SEPARADOR, " ").replace(/\s+/g, " ").trim();
}

async function main() {
  const aplicar = process.argv.includes("--apply");

  if (!process.env.MONGODB_URI) {
    throw new Error("Falta MONGODB_URI en .env");
  }

  await mongoose.connect(process.env.MONGODB_URI);

  const productos = await Product.find({});
  const cambios = productos
    .map((p) => ({ id: String(p._id), antes: p.name, despues: quitarGuiones(p.name) }))
    .filter((c) => c.antes !== c.despues);

  console.log(`Productos revisados: ${productos.length}`);
  console.log(`Con guión a quitar: ${cambios.length}`);
  for (const c of cambios) {
    console.log(`  "${c.antes}"  ->  "${c.despues}"`);
  }

  if (!aplicar) {
    console.log("\nModo prueba: no se guardó nada. Ejecuta con --apply para guardar.");
  } else {
    for (const c of cambios) {
      await Product.updateOne({ _id: c.id }, { $set: { name: c.despues } });
    }
    console.log(`\nGuardados ${cambios.length} cambios.`);
  }

  await mongoose.disconnect();
}

main().catch(async (err) => {
  console.error(err);
  await mongoose.disconnect();
  process.exit(1);
});
