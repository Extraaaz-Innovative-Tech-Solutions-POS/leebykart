import { ClientSuspense } from "@/components/common/client-suspense";
import { setRequestLocale, getTranslations } from "next-intl/server";
import {
  CustomerOrdersList,
  OrdersListSkeleton,
} from "@/components/account/orders-list";

interface PageProps {
  params: Promise<{ locale: string }>;
}

export default async function PreOrdersPage({ params }: PageProps) {
  const { locale } = await params;
  setRequestLocale(locale);

  const t = await getTranslations({ locale });

  return (
    <div className="space-y-6">
      {/* Kept on mobile: this route sits under /account/orders, so the identity
          strip reads "My Orders" and cannot title this page for us. */}
      <div>
        <h1 className="text-xl font-bold sm:text-2xl">
          {t("orders.preOrders")}
        </h1>
        <p className="text-sm text-muted-foreground sm:text-base">
          {t("orders.preOrdersSubtitle")}
        </p>
      </div>

      <ClientSuspense fallback={<OrdersListSkeleton />}>
        <CustomerOrdersList
          filter="preorders"
          emptyTitle={t("orders.noPreOrders")}
          emptyDescription={t("orders.preOrdersStartShopping")}
        />
      </ClientSuspense>
    </div>
  );
}
