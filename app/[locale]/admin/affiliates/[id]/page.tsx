import { notFound } from "next/navigation";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { resolveAffiliatesCanManage } from "@/lib/affiliate/affiliate-admin-access";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { fetchAdminAffiliateDetail } from "@/lib/affiliate/affiliate-admin-detail";
import { fetchAdminAffiliateCommissionList } from "@/lib/affiliate/affiliate-commission-admin-list";
import { getStoreCurrency, getStoreMoneyFormatter } from "@/lib/intl/server-currency";
import { AffiliateDetailActions } from "@/components/admin/affiliate/affiliate-detail-actions";
import { AffiliateCommissionsTable } from "@/components/admin/affiliate/affiliate-commissions-table";
import { AffiliateCouponCard } from "@/components/admin/affiliate/affiliate-coupon-card";
import { AffiliateTaxCard } from "@/components/admin/affiliate/affiliate-tax-card";
import { CHECKOUT_GATEWAY_LABELS, type CheckoutGatewayId } from "@/lib/payments/checkout-gateway-ids";

interface PageProps {
  params: Promise<{ locale: string; id: string }>;
}

function StatusBadge({ status, label }: { status: string; label: string }) {
  const styles: Record<string, string> = {
    pending: "bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300",
    approved: "bg-green-100 text-green-800 dark:bg-green-500/20 dark:text-green-300",
    rejected: "bg-slate-100 text-slate-700 dark:bg-slate-500/20 dark:text-slate-300",
    suspended: "bg-orange-100 text-orange-800 dark:bg-orange-500/20 dark:text-orange-300",
    banned: "bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300",
  };
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-sm px-2 py-1 text-[12px] font-medium ${styles[status] ?? styles.pending}`}
    >
      {label}
    </span>
  );
}

export default async function AdminAffiliateDetailPage({ params }: PageProps) {
  const { locale, id } = await params;
  setRequestLocale(locale);
  const [t, tChannel, tPayouts, tSendTo] = await Promise.all([
    getTranslations({ locale, namespace: "admin.affiliatesPage" }),
    getTranslations({ locale, namespace: "affiliate.account.apply.channelTypes" }),
    getTranslations({ locale, namespace: "affiliate.payouts" }),
    getTranslations({ locale, namespace: "admin.payoutsPage.sendTo" }),
  ]);
  // Each stored field under the label the payout's "Send to" block uses.
  const PAYOUT_FIELD_LABELS: Record<string, string> = {
    accountName: "accountName",
    accountNumber: "accountNumber",
    bank: "bankName",
    branch: "branch",
    routingOrSwift: "routingOrSwift",
    email: "paypalEmail",
    number: "walletNumber",
    account: "account",
  };
  const payoutFieldLabel = (key: string) =>
    PAYOUT_FIELD_LABELS[key] ? tSendTo(PAYOUT_FIELD_LABELS[key]) : key;
  const payoutMethodName = (method: string) =>
    method === "bank"
      ? tPayouts("methodBank")
      : method === "paypal"
        ? tPayouts("methodPaypal")
        : method === "store_credit"
          ? tPayouts("methodStoreCredit")
          : (CHECKOUT_GATEWAY_LABELS[method as CheckoutGatewayId] ?? method);

  const affiliate = await fetchAdminAffiliateDetail(id);
  if (!affiliate) notFound();

  const [canManage, currency, money, commissions] = await Promise.all([
    resolveAffiliatesCanManage(),
    getStoreCurrency(),
    getStoreMoneyFormatter(),
    fetchAdminAffiliateCommissionList(
      { page: 1, limit: 10, status: "all" },
      { affiliateId: affiliate._id },
    ),
  ]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold">{affiliate.name || affiliate.email}</h1>
          <p className="text-sm text-muted-foreground">{affiliate.email}</p>
        </div>
        <div className="flex items-center gap-3">
          <StatusBadge status={affiliate.status} label={t(`status.${affiliate.status}`)} />
          {canManage ? <AffiliateDetailActions affiliate={affiliate} /> : null}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card>
            <CardHeader>
              <CardTitle>{t("detail.profile")}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <p className="text-xs font-medium text-muted-foreground">{t("detail.website")}</p>
                  <p>{affiliate.application.website || "—"}</p>
                </div>
                <div>
                  <p className="text-xs font-medium text-muted-foreground">{t("detail.country")}</p>
                  <p>{affiliate.application.country || "—"}</p>
                </div>
              </div>
              <div>
                <p className="text-xs font-medium text-muted-foreground">{t("detail.channels")}</p>
                {affiliate.application.channels.length === 0 ? (
                  <p>—</p>
                ) : (
                  <ul className="space-y-1">
                    {affiliate.application.channels.map((channel, index) => (
                      <li key={index}>
                        <span className="font-medium">{tChannel(channel.type)}</span>
                        {channel.url ? (
                          <>
                            {" · "}
                            <a
                              href={channel.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-primary hover:underline"
                            >
                              {channel.url}
                            </a>
                          </>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div>
                <p className="text-xs font-medium text-muted-foreground">{t("detail.plan")}</p>
                <p>{affiliate.application.plan || "—"}</p>
              </div>
              <div>
                <p className="text-xs font-medium text-muted-foreground">{t("detail.customRate")}</p>
                <p>{affiliate.customRate != null ? `${affiliate.customRate}%` : t("detail.defaultRate")}</p>
              </div>
              <div>
                <p className="text-xs font-medium text-muted-foreground">{t("detail.group")}</p>
                <p>
                  {affiliate.group === "coupon_site"
                    ? t("detail.groupCouponSite")
                    : t("detail.groupStandard")}
                </p>
              </div>
              {affiliate.review.note ? (
                <>
                  <Separator />
                  <div>
                    <p className="text-xs font-medium text-muted-foreground">{t("detail.reviewNote")}</p>
                    <p>{affiliate.review.note}</p>
                  </div>
                </>
              ) : null}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>{t("detail.codes")}</CardTitle>
            </CardHeader>
            <CardContent>
              {affiliate.codes.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t("detail.noCodes")}</p>
              ) : (
                <ul className="divide-y">
                  {affiliate.codes.map((code) => (
                    <li key={code._id} className="flex items-center justify-between gap-3 py-2">
                      <div>
                        <p className="font-mono text-sm">{code.code}</p>
                        {code.label ? (
                          <p className="text-xs text-muted-foreground">{code.label}</p>
                        ) : null}
                      </div>
                      <span className="text-xs text-muted-foreground">
                        {new Date(code.createdAt).toLocaleDateString(locale)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>{t("couponCard.title")}</CardTitle>
            </CardHeader>
            <CardContent>
              <AffiliateCouponCard affiliate={affiliate} canManage={canManage} />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>{t("commissionsTable.title")}</CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              <AffiliateCommissionsTable
                locale={locale}
                area="admin"
                currency={currency.code}
                data={JSON.parse(JSON.stringify(commissions.items))}
                pagination={{
                  page: commissions.page,
                  limit: commissions.limit,
                  total: commissions.total,
                  totalPages: commissions.totalPages,
                }}
                engineAvailable={commissions.engineAvailable}
              />
            </CardContent>
          </Card>
        </div>

        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>{t("detail.numbers")}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <div className="flex justify-between">
                <span className="text-muted-foreground">{t("table.clicks30d")}</span>
                <span className="font-medium">{affiliate.numbers.clicks30d.toLocaleString(locale)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">{t("table.orders")}</span>
                <span className="font-medium">{affiliate.numbers.orders.toLocaleString(locale)}</span>
              </div>
              <Separator />
              <div className="flex justify-between">
                <span className="text-muted-foreground">{t("table.pending")}</span>
                <span className="font-medium">{money(affiliate.numbers.pending)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">{t("table.approved")}</span>
                <span className="font-medium">{money(affiliate.numbers.approved)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">{t("table.paid")}</span>
                <span className="font-medium">{money(affiliate.numbers.paid)}</span>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>{t("detail.payoutDetails")}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              {affiliate.payout.method ? (
                <>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">{t("detail.payoutMethod")}</span>
                    <span className="font-medium">{payoutMethodName(affiliate.payout.method)}</span>
                  </div>
                  {Object.entries(affiliate.payout.maskedDetails).map(([key, value]) => (
                    <div key={key} className="flex justify-between">
                      <span className="text-muted-foreground">{payoutFieldLabel(key)}</span>
                      <span className="font-medium">{value}</span>
                    </div>
                  ))}
                </>
              ) : (
                <p className="text-muted-foreground">{t("detail.noPayoutDetails")}</p>
              )}
            </CardContent>
          </Card>

          <AffiliateTaxCard affiliateId={affiliate._id} tax={affiliate.tax} canManage={canManage} />
        </div>
      </div>
    </div>
  );
}
