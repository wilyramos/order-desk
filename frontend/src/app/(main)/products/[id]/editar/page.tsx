import { Suspense } from "react";
import { notFound } from "next/navigation";
import Link from "next/link";
import { getProduct } from "@/lib/api";
import EditProductForm from "@/components/EditProductForm";

async function EditContent({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const product = await getProduct(id);

  if (!product) notFound();

  return (
    <div className="mx-auto max-w-3xl">
      <header className="mb-14 text-center">
        <h1 className="text-5xl font-semibold tracking-tight md:text-6xl">Editar producto.</h1>
        <p className="mt-4 text-[17px] text-[#6e6e73]">{product.name}</p>
      </header>

      <EditProductForm product={product} />

      <div className="mt-12 text-center">
        <Link href={`/products/${product._id}`} className="text-[17px] text-[#0066cc] hover:underline">
          ‹ Volver al producto
        </Link>
      </div>
    </div>
  );
}

export default function EditProductPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <main className="bg-white px-6 pb-24 pt-20 text-[#1d1d1f]">
      <Suspense fallback={<p className="text-center text-[#6e6e73]">Cargando producto...</p>}>
        <EditContent params={params} />
      </Suspense>
    </main>
  );
}
