import Link from "@/components/language/link";
import { CalendarClock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ClientSuspense } from "@/components/common/client-suspense";
import { setRequestLocale, getTranslations } from "next-intl/server";
import {
  CustomerOrdersList,
  OrdersListSkeleton,
} from "@/components/account/orders-list";

interface PageProps {
  params: Promise<{ locale: string }>;
}

export default async function OrdersPage({ params }: PageProps) {
  const { locale } = await params;
  setRequestLocale(locale);

  const t = await getTranslations({ locale });

  return (
    <div className="space-y-6">
      {/* Page Header. The title block is desktop-only — the mobile identity
          strip carries it — but Pre-orders stays reachable on every viewport. */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="hidden lg:block">
          <h1 className="text-xl font-bold sm:text-2xl">{t("orders.title")}</h1>
          <p className="text-sm text-muted-foreground sm:text-base">
            {t("orders.subtitle")}
          </p>
        </div>
        <Button variant="outline" className="min-h-11 sm:min-h-9" asChild>
          <Link href="/account/orders/pre-orders">
            <CalendarClock className="mr-2 h-4 w-4" />
            {t("orders.preOrders")}
          </Link>
        </Button>
      </div>

      {/* The list is its own bordered frame, so it sits on the page rather than
          inside a Card: a Card around it was a border around a border. */}
      <ClientSuspense fallback={<OrdersListSkeleton toolbar />}>
        <CustomerOrdersList filter="regular" />
      </ClientSuspense>
    </div>
  );
}
