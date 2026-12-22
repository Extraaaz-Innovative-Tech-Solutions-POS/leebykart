"use client";

import { useMemo, useState } from "react";
import { useParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useActivityLabels } from "@/components/admin/activity-log/activity-labels";
import { RecordActivityList } from "@/components/admin/activity-log/record-activity-list";
import { useRecordActivity } from "@/components/admin/activity-log/use-record-activity";
import { cn } from "@/lib/utils";

/**
 * A rider's audit trail (PLAN §6.3): everything recorded about them, whoever
 * did it — their own job and duty actions, sign-ins, profile edits, wallet,
 * payout, document and offer events. Found by the row's `subjectUserId`.
 */
export function RiderActivityTab({ riderId }: { riderId?: string } = {}) {
  const params = useParams<{ id?: string }>();
  const id = riderId ?? params?.id ?? "";
  const t = useTranslations("admin.activityLogPage");
  const labels = useActivityLabels();
  const [action, setAction] = useState<string | null>(null);
  const { rows, isLoading, failed, retry } = useRecordActivity(`subject=${id}`);

  const counts = useMemo(() => {
    const map = new Map<string, number>();
    for (const row of rows) map.set(row.action, (map.get(row.action) ?? 0) + 1);
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
  }, [rows]);

  const visible = action ? rows.filter((row) => row.action === action) : rows;

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
      <div className="lg:col-span-2">
        <Card>
          <CardHeader className="gap-1.5">
            <CardTitle>{t("recordTabs.title")}</CardTitle>
            <CardDescription>
              Everything recorded about this rider: their jobs, duty, sign-ins, wallet, payouts and profile changes.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <RecordActivityList
              rows={visible}
              isLoading={isLoading}
              failed={failed}
              onRetry={retry}
              detail="both"
              emptyText={rows.length === 0 ? "Nothing has been recorded about this rider yet." : t("recordTabs.noEntriesForFilter")}
            />
          </CardContent>
        </Card>
      </div>

      <div>
        <Card>
          <CardHeader>
            <CardTitle>{t("recordTabs.filterTitle")}</CardTitle>
            <CardDescription>{t("recordTabs.filterDescription")}</CardDescription>
          </CardHeader>
          <CardContent className="text-sm">
            <button
              type="button"
              onClick={() => setAction(null)}
              className={cn("flex w-full items-center justify-between gap-3 border-b py-2 text-left", !action && "font-medium")}
            >
              <span>{t("recordTabs.allActivity")}</span>
              <span className="tabular-nums text-muted-foreground">{rows.length}</span>
            </button>
            {counts.length === 0 ? (
              <p className="py-2 text-muted-foreground">{t("recordTabs.nothingRecorded")}</p>
            ) : (
              counts.map(([key, count]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setAction(key === action ? null : key)}
                  className={cn(
                    "flex w-full items-center justify-between gap-3 border-b py-2 text-left last:border-b-0",
                    action === key && "font-medium text-primary",
                  )}
                >
                  <span>{labels.action(key)}</span>
                  <span className="tabular-nums text-muted-foreground">{count}</span>
                </button>
              ))
            )}
            {action ? (
              <Button type="button" variant="outline" size="sm" className="mt-3 w-full" onClick={() => setAction(null)}>
                {t("recordTabs.clearFilter")}
              </Button>
            ) : null}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
