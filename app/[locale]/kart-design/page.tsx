import "@/app/dashboard.css";
import { Suspense } from "react";
import { setRequestLocale } from "next-intl/server";
import { KartGallery } from "@/components/seller/kart-gallery";

export const metadata = { title: "Seller app design preview", robots: { index: false } };

export default async function KartDesignPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  return (
    <Suspense>
      <KartGallery />
    </Suspense>
  );
}
