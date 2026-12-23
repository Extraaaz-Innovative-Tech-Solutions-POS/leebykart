import "@/app/dashboard.css";
import type { Metadata, Viewport } from "next";
import { setRequestLocale } from "next-intl/server";
import { SellerShell } from "@/components/seller/seller-shell";
import { requireSignedIn } from "@/lib/extraaaz/portal-guard";

export const metadata: Metadata = {
  title: { default: "Seller", template: "%s · Seller" },
  robots: { index: false },
};

export const viewport: Viewport = {
  themeColor: "#f7f5f2",
  viewportFit: "cover",
};

export default async function SellerLayout({ children, params }: { children: React.ReactNode; params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  await requireSignedIn(locale, "/seller");
  return <SellerShell>{children}</SellerShell>;
}
