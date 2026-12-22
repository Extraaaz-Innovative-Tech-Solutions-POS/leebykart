"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { Loader2 } from "lucide-react";
import { useLocale } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { apiClient } from "@/lib/api/client";
import { formatCurrency } from "@/lib/intl/money";
import type { RiderGuaranteeWindow } from "@/lib/delivery/guarantees";

function conditionLine(condition: RiderGuaranteeWindow["conditions"][number]): string {
  const { kind, target, current } = condition;
  switch (kind) {
    case "minOnlineMinutes":
      return `Online ${current} of ${target} min`;
    case "minAcceptanceRate":
      return `Accepted ${current}% of offers, ${target}% needed`;
    case "minDeliveries":
      return `${current} of ${target} deliveries`;
    case "maxDeclines":
      return `${current} declined, ${target} allowed`;
    default:
      return `${kind}: ${current} / ${target}`;
  }
}

/**
 * The minimum guarantees of the rider's pay plan this week (rider page → Wallet
 * tab, PLAN §6.2 M2b): how far each window is met and, for one that closed, what
 * the store topped up. The rider is the page's own unless a parent names one.
 */
export function RiderGuaranteeCard(props: { riderId?: string }) {
  const params = useParams<{ id?: string }>();
  const locale = useLocale();
  const riderId = props.riderId ?? params?.id;
  const [data, setData] = useState<{ currency: string; windows: RiderGuaranteeWindow[] } | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!riderId) return;
    let current = true;
    apiClient.get<{ currency: string; windows: RiderGuaranteeWindow[] }>(`/api/admin/riders/${riderId}/wallet/guarantees`).then(
      (result) => {
        if (!current) return;
        setData(result);
        setFailed(false);
      },
      () => {
        if (current) setFailed(true);
      },
    );
    return () => {
      current = false;
    };
  }, [riderId]);

  const money = (amount: number) => formatCurrency(amount, data?.currency ?? "USD", locale);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Guarantees this week</CardTitle>
        <CardDescription>Minimum guarantees that apply to this rider and how far they are met</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {failed ? (
          <p className="text-destructive text-sm">The guarantees could not be loaded.</p>
        ) : !data ? (
          <div className="text-muted-foreground flex items-center gap-2 text-sm">
            <Loader2 className="size-4 animate-spin" />
            Loading…
          </div>
        ) : data.windows.length === 0 ? (
          <p className="text-muted-foreground text-sm">Their pay plan has no guarantee this week.</p>
        ) : (
          data.windows.map((window) => (
            <div key={`${window.guaranteeId}:${window.dateKey}`} className="space-y-1 rounded-md border p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-medium">
                  {window.name} · {window.dateKey} {window.from}-{window.to}
                </div>
                {window.state === "closed" ? (
                  window.paid !== null ? (
                    <Badge>Topped up {money(window.paid)}</Badge>
                  ) : (
                    <Badge variant="secondary">Nothing owed</Badge>
                  )
                ) : window.state === "running" ? (
                  <Badge variant="secondary">Running</Badge>
                ) : (
                  <Badge variant="outline">Upcoming</Badge>
                )}
              </div>
              {window.state !== "upcoming" ? (
                <p className="text-muted-foreground text-sm">
                  {money(window.earned)} of {money(window.guaranteed)} guaranteed
                  {window.conditions.map((condition) => ` · ${conditionLine(condition)}${condition.met ? "" : " (not met)"}`).join("")}
                </p>
              ) : (
                <p className="text-muted-foreground text-sm">{money(window.guaranteed)} guaranteed</p>
              )}
            </div>
          ))
        )}
      </CardContent>
    </Card>
  );
}
