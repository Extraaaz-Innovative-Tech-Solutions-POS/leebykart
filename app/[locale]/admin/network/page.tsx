import { setRequestLocale } from "next-intl/server";
import { requireAdminPageAccess } from "@/lib/access/admin-page-guard";
import { NetworkConsole } from "@/components/extraaaz/network-console";

export default async function AdminNetworkPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  await requireAdminPageAccess(locale);
  return (
    <div className="p-4 md:p-6">
      <NetworkConsole />
    </div>
  );
}
