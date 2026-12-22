import { requireAdminArea } from "@/lib/access/admin-page-guard";

/**
 * Opens /admin/affiliates to the administrators whose team role reaches it
 * (lib/access/team-route-permissions.ts); anyone else lands on the first area
 * they do reach. Applications, Commissions, Payouts and Referrals are their
 * own sidebar entries under Affiliates now (same parent/children shape as
 * Orders, Products and Vendors), not tabs on this page.
 */
export default async function AdminAffiliatesAreaLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  await requireAdminArea(locale, "/admin/affiliates");
  return children;
}
