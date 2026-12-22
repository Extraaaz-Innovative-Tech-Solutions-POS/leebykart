"use client";

import { chargedFeeLines, orderFeesTax } from "@/lib/checkout/service-fee";
import { useTranslations } from "next-intl";
import Link from "@/components/language/link";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { WarningBanner } from "@/components/ui/warning-banner";
import { Badge } from "@/components/ui/badge";
import { AppImage } from "@/components/ui/app-image";
import { useCurrency } from "@/providers/currency-provider";
import { useFallbackTranslator } from "@/hooks/use-fallback-translator";
import { orderLoyaltyApplied } from "@/lib/store-credit/order-credit";
import { IOrder } from "@/types";
import type { CodAdvanceView } from "@/lib/orders/cod-advance-view";
import { codAdvanceGatewayName } from "@/lib/payments/cod-advance-settings";

interface OrderItemsProps {
  order: IOrder;
  /** Cash on delivery with part paid online: the advance and what the doors still collect. */
  codAdvance?: CodAdvanceView | null;
}

export function OrderItems({ order, codAdvance }: OrderItemsProps) {
  const t = useTranslations("admin");
  const tr = useFallbackTranslator(t);
  // The order is settled in the currency frozen at checkout, not whatever the
  // store's default happens to be today.
  const { formatPrice } = useCurrency();

  const isSplitShipment = order.subOrders && order.subOrders.length > 1;
  const discount = Number(order.discount || 0);
  const dutyAmount = Number(order.customs?.dutyAmount || 0);
  const tipAmount = Number(order.tip || 0);
  const refundedTotal = Number(order.refundedTotal || 0);
  // Change a rider added to the customer's wallet at the door (admin order GET).
  const cashChange = (order as IOrder & { cashChange?: { amount: number; currency: string } }).cashChange;

  return (
    <Card className="gap-4 p-0">
      <CardHeader className="pt-6">
        <CardTitle>{t("orderDetails.orderItems")}</CardTitle>
      </CardHeader>
      <CardContent className="p-0">
        {isSplitShipment && (
          <div className="px-6 pb-4">
            <WarningBanner title={t("orderDetails.splitShipment")}>
              {t("orderDetails.splitShipmentDescription")}
            </WarningBanner>
          </div>
        )}

        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-[50%]">{t("orderDetails.item")}</TableHead>
              <TableHead>{t("orderDetails.price")}</TableHead>
              <TableHead>{t("orderDetails.quantity")}</TableHead>
              <TableHead className="text-right">{t("orderDetails.total")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {order.items.map((item, index) => (
              <TableRow key={index}>
                <TableCell>
                  <div className="flex items-start gap-4">
                    <div className="relative h-16 w-16 min-w-16 overflow-hidden rounded-md border bg-muted">
                      <AppImage
                        src={item.image}
                        alt={item.name}
                        fill
                        className="object-cover"
                      />
                    </div>
                    <div className="flex flex-col items-start gap-1">
                      <span className="font-medium line-clamp-2">
                        {item.name}
                      </span>
                      <span className="text-sm text-muted-foreground">
                        {t("orderDetails.sku")}: {item.sku}
                      </span>
                      {/* Sold at a negotiated price rather than the
                          catalogue's; the quote holds how it was agreed. */}
                      {item.quoteId ? (
                        <Link
                          href={`/admin/quotes?quote=${String(item.quoteId)}`}
                          className="text-xs font-medium text-primary hover:underline"
                        >
                          {t("orderDetails.quotedPrice")}
                        </Link>
                      ) : null}
                      {/* Preorder lines ship on a different clock than the
                          rest of the order; the table gave no hint of it. */}
                      {item.purchaseType === "preorder" ? (
                        <Badge variant="outline" className="mt-0.5">
                          {item.preorderReleaseDate
                            ? t("orderDetails.preorderReleases", {
                                date: new Date(
                                  item.preorderReleaseDate,
                                ).toLocaleDateString(),
                              })
                            : t("orderDetails.preorderItem")}
                        </Badge>
                      ) : null}
                    </div>
                  </div>
                </TableCell>
                <TableCell>{formatPrice(item.price)}</TableCell>
                <TableCell>{item.quantity}</TableCell>
                <TableCell className="text-right font-medium">
                  {formatPrice(item.price * item.quantity)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>

        <div className="p-6 border-t bg-muted/50 space-y-2">
          <div className="flex justify-between text-sm">
            <span className="text-muted-foreground">{t("orderDetails.subtotal")}</span>
            <span>{formatPrice(order.subtotal)}</span>
          </div>
          <div className="flex justify-between text-sm">
            <span className="text-muted-foreground">
              {t("orderDetails.shipping")}
              {order.shippingMethod?.name ? ` · ${order.shippingMethod.name}` : ""}
            </span>
            <span>{formatPrice(order.shippingCost)}</span>
          </div>
          {/* The store's service fee: the platform's, never a seller's. Its own
              tax is in the tax row, so the rows add up to the total. */}
          {chargedFeeLines(order.fees).map((fee, index) => (
            <div key={`fee-${index}`} className="flex justify-between text-sm">
              <span className="text-muted-foreground">
                {fee.label ||
                  (t.has("orderDetails.serviceFee") ? t("orderDetails.serviceFee") : "Service fee")}
              </span>
              <span>{formatPrice(Number(fee.amount || 0))}</span>
            </div>
          ))}
          <div className="flex justify-between text-sm">
            <span className="text-muted-foreground">{t("orderDetails.tax")}</span>
            <span>{formatPrice(Number(order.tax || 0) + orderFeesTax(order))}</span>
          </div>
          {/* Added to the total at checkout; without its own row the lines
              above did not add up to it. */}
          {dutyAmount > 0 ? (
            <div className="flex justify-between text-sm">
              <span className="text-muted-foreground">
                {t("orderDetails.importDuties")}
              </span>
              <span>{formatPrice(dutyAmount)}</span>
            </div>
          ) : null}
          {/* Inside the total too, and the rider's: it is never the store's income. */}
          {tipAmount > 0 ? (
            <div className="flex justify-between text-sm">
              <span className="text-muted-foreground">
                {t("orderDetails.riderTip")}
              </span>
              <span>{formatPrice(tipAmount)}</span>
            </div>
          ) : null}
          {discount > 0 ? (
            <div className="flex justify-between text-sm">
              <span className="text-muted-foreground">
                {t("orderDetails.discount")}
                {order.coupon?.code ? ` · ${order.coupon.code}` : ""}
              </span>
              <span className="text-red-600">-{formatPrice(discount)}</span>
            </div>
          ) : null}
          <div className="flex justify-between font-bold text-lg pt-2 border-t">
            <span>{t("orderDetails.totalLabel")}</span>
            <span>{formatPrice(order.total)}</span>
          </div>
          {/* The part the shopper's store credit paid (R8); the payment
              method took the rest. */}
          {order.storeCredit?.state !== "released" &&
          Number(order.storeCredit?.applied || 0) > 0 ? (
            <>
              {/* What loyalty points paid is the store's own promotion, so it
                  is its own line, apart from the credit the store owed. */}
              {orderLoyaltyApplied(order) > 0 ? (
                <div className="flex justify-between text-sm">
                  <span className="text-muted-foreground">
                    {tr("orderDetails.paidWithPoints", "Paid with loyalty points ({points})", {
                      points: Number(order.storeCredit?.loyaltyPoints || 0).toLocaleString(),
                    })}
                  </span>
                  <span>{formatPrice(orderLoyaltyApplied(order))}</span>
                </div>
              ) : null}
              {Number(order.storeCredit?.applied || 0) - orderLoyaltyApplied(order) > 0 ? (
                <div className="flex justify-between text-sm">
                  <span className="text-muted-foreground">
                    {/* An exchange order is paid by its return (R7). */}
                    {order.exchangeOf?.returnNumber
                      ? t("orderDetails.paidByReturn", {
                          returnNumber: order.exchangeOf.returnNumber,
                        })
                      : t("orderDetails.paidWithStoreCredit")}
                  </span>
                  <span>
                    {formatPrice(
                      Number(order.storeCredit?.applied || 0) - orderLoyaltyApplied(order),
                    )}
                  </span>
                </div>
              ) : null}
            </>
          ) : null}
          {/* Cash on delivery with part paid online: the total is the whole
              order, split into the advance and what the courier collects. */}
          {codAdvance ? (
            <>
              <div className="flex justify-between text-sm">
                <span className="text-muted-foreground">
                  {tr("orderDetails.codAdvance.paidOnline", "Advance paid online ({gateway})", {
                    gateway: codAdvanceGatewayName(codAdvance.gateway),
                  })}
                </span>
                <span>{formatPrice(codAdvance.paidOnline)}</span>
              </div>
              <div className="flex justify-between text-sm font-medium">
                <span>{tr("orderDetails.codAdvance.dueOnDelivery", "Courier collects")}</span>
                <span>{formatPrice(codAdvance.dueOnDelivery)}</span>
              </div>
            </>
          ) : null}
          {/* Cash paid beyond the total, kept as store credit instead of handed back as coins. */}
          {cashChange && cashChange.amount > 0 ? (
            <div className="flex justify-between text-sm">
              <span className="text-muted-foreground">Change added to the customer&apos;s wallet</span>
              <span>{formatPrice(cashChange.amount)}</span>
            </div>
          ) : null}
          {/* Refunds moved money and flipped the payment badge, but the amount
              refunded was never shown — leaving no way to tell a $5 refund
              from a $500 one, or how much of the order is still refundable. */}
          {refundedTotal > 0 ? (
            <>
              <div className="flex justify-between text-sm pt-2 border-t">
                <span className="text-muted-foreground">
                  {t("orderDetails.refunded")}
                </span>
                <span className="text-red-600">
                  -{formatPrice(refundedTotal)}
                </span>
              </div>
              <div className="flex justify-between text-sm font-medium">
                <span>{t("orderDetails.netTotal")}</span>
                <span>
                  {formatPrice(Math.max(0, Number(order.total || 0) - refundedTotal))}
                </span>
              </div>
            </>
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
}
