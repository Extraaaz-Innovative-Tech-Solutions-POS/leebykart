import { Suspense } from "react";
import { getTranslations } from "next-intl/server";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { AdminListSkeleton } from "@/components/admin/admin-list-skeleton";
import { AffiliateCommissionsTable } from "@/components/admin/affiliate/affiliate-commissions-table";
import { fetchAdminAffiliateCommissionList } from "@/lib/affiliate/affiliate-commission-admin-list";
import { fetchVendorCommissionReportSummary } from "@/lib/affiliate/vendor-commission-report";
import { getStoreCurrency } from "@/lib/intl/server-currency";
import { formatCurrency } from "@/lib/intl/money";

type SearchParams = { [key: string]: string | string[] | undefined };

const DEFAULT_PAGE_SIZE = 10;
const MAX_PAGE_SIZE = 100;

function parseQuery(searchParams: SearchParams) {
  const read = (key: string) =>
    typeof searchParams[key] === "string" ? (searchParams[key] as string) : undefined;
  const page = Number.parseInt(read("page") ?? "", 10);
  const limit = Number.parseInt(read("limit") ?? "", 10);
  return {
    page: Number.isFinite(page) && page > 0 ? page : 1,
    limit: Number.isFinite(limit) && limit > 0 ? Math.min(limit, MAX_PAGE_SIZE) : DEFAULT_PAGE_SIZE,
    status: read("status") ?? "all",
    date: read("date"),
  };
}

/**
 * The Report on `/vendor/affiliates` (P3-2): how much business affiliates
 * have brought this vendor, how much of the vendor's own funded share has
 * already gone out, and the same shared Commissions table the admin tab
 * uses (`area="vendor"`) — this vendor's own rows only, affiliates shown by
 * their tracking code, never a name, email or any payout detail.
 */
export async function VendorAffiliateReportSection({
  locale,
  vendorId,
  searchParams,
}: {
  locale: string;
  vendorId: string;
  searchParams: SearchParams;
}) {
  const t = await getTranslations({ locale, namespace: "vendor.affiliatesPage.report" });
  const [summary, currency] = await Promise.all([
    fetchVendorCommissionReportSummary(vendorId),
    getStoreCurrency(),
  ]);
  const currencyCode = summary.currency || currency.code;

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("title")}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-6">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="rounded-lg border p-4">
            <p className="text-xs text-muted-foreground">{t("salesBrought")}</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums">
              {formatCurrency(summary.salesBrought.amount, currencyCode, locale)}
            </p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {t("salesBroughtCount", { count: summary.salesBrought.orderCount })}
            </p>
          </div>
          <div className="rounded-lg border p-4">
            <p className="text-xs text-muted-foreground">{t("vendorPartPaid")}</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums">
              {formatCurrency(summary.vendorPartPaid, currencyCode, locale)}
            </p>
            <p className="mt-0.5 text-xs text-muted-foreground">{t("vendorPartPaidHint")}</p>
          </div>
        </div>

        <Suspense
          fallback={<AdminListSkeleton stats={0} columns={6} tabs={0} selectable={false} headerActions={0} />}
        >
          <VendorCommissionsTable locale={locale} vendorId={vendorId} searchParams={searchParams} currency={currencyCode} />
        </Suspense>
      </CardContent>
    </Card>
  );
}

async function VendorCommissionsTable({
  locale,
  vendorId,
  searchParams,
  currency,
}: {
  locale: string;
  vendorId: string;
  searchParams: SearchParams;
  currency: string;
}) {
  const query = parseQuery(searchParams);
  const list = await fetchAdminAffiliateCommissionList(query, { vendorId });

  return (
    <AffiliateCommissionsTable
      locale={locale}
      area="vendor"
      currency={currency}
      data={JSON.parse(JSON.stringify(list.items))}
      pagination={{ page: list.page, limit: list.limit, total: list.total, totalPages: list.totalPages }}
      engineAvailable={list.engineAvailable}
    />
  );
}
