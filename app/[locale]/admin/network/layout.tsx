import { requireAdminArea } from "@/lib/access/admin-page-guard";

export default async function AdminNetworkAreaLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  await requireAdminArea(locale, "/admin/network");
  return children;
}
