"use client";

import { useEffect, useState } from "react";
import { useLocale } from "next-intl";
import { Loader2 } from "lucide-react";
import Link from "@/components/language/link";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { toast } from "@/components/ui/toast-notification";
import { apiClient, describeApiError } from "@/lib/api/client";
import { formatCurrency } from "@/lib/intl/money";
import type { GuaranteeReportRow, GuaranteeReportWindow } from "@/lib/delivery/guarantees";

interface Report {
  from: string;
  to: string;
  currency: string;
  total: number;
  windows: GuaranteeReportWindow[];
  rows: GuaranteeReportRow[];
}

/**
 * The minimum guarantees the store paid (/admin/rider-payouts/guarantees,
 * PLAN §6.2 M2b): one line per guarantee window with how many riders were
 * topped up and for how much, and below it each rider's top-up. Plain English
 * like the rest of Delivery.
 */
export function GuaranteesReport() {
  const locale = useLocale();
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [report, setReport] = useState<Report | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let current = true;
    apiClient
      .get<Report>("/api/admin/riders/report/guarantees", { query: { from: from || undefined, to: to || undefined } })
      .then(
        (result) => {
          if (!current) return;
          setReport(result);
          setFailed(false);
        },
        (error) => {
          if (!current) return;
          setFailed(true);
          toast.error(describeApiError(error, "The guarantees report could not be loaded."));
        },
      );
    return () => {
      current = false;
    };
  }, [from, to]);

  const money = (amount: number) => formatCurrency(amount, report?.currency ?? "USD", locale);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Guarantees paid</h1>
        <p className="text-muted-foreground text-sm">
          What the store made up for riders whose pay in a guaranteed window fell short, once per rider and window.
        </p>
      </div>

      <div className="flex flex-wrap items-end gap-4">
        <div className="space-y-1.5">
          <Label htmlFor="guarantees-from">From</Label>
          <Input id="guarantees-from" type="date" value={from || report?.from || ""} onChange={(event) => setFrom(event.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="guarantees-to">To</Label>
          <Input id="guarantees-to" type="date" value={to || report?.to || ""} onChange={(event) => setTo(event.target.value)} />
        </div>
        {report ? <p className="pb-2 text-sm font-medium">Total {money(report.total)}</p> : null}
      </div>

      {failed && !report ? (
        <p className="text-destructive py-10 text-center text-sm">The guarantees report could not be loaded.</p>
      ) : !report ? (
        <div className="text-muted-foreground flex items-center justify-center gap-2 py-10 text-sm">
          <Loader2 className="size-4 animate-spin" />
          Loading…
        </div>
      ) : report.rows.length === 0 ? (
        <p className="text-muted-foreground py-10 text-center text-sm">No guarantees were paid in these days.</p>
      ) : (
        <>
          <Card>
            <CardHeader>
              <CardTitle>By window</CardTitle>
              <CardDescription>The day a window began on, in store time</CardDescription>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Window</TableHead>
                    <TableHead>Day</TableHead>
                    <TableHead className="text-right">Riders</TableHead>
                    <TableHead className="text-right">Paid</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {report.windows.map((row) => (
                    <TableRow key={`${row.guaranteeId}:${row.window}`}>
                      <TableCell className="font-medium">{row.guaranteeName}</TableCell>
                      <TableCell>{row.window}</TableCell>
                      <TableCell className="text-right">{row.riders}</TableCell>
                      <TableCell className="text-right">{money(row.total)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>By rider</CardTitle>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Rider</TableHead>
                    <TableHead>Window</TableHead>
                    <TableHead>Paid on</TableHead>
                    <TableHead className="text-right">Topped up</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {report.rows.map((row) => (
                    <TableRow key={`${row.riderId}:${row.guaranteeId}:${row.window}`}>
                      <TableCell>
                        <Link href={`/admin/riders/${row.riderId}`} className="hover:underline">
                          {row.riderName || "Rider"}
                        </Link>
                      </TableCell>
                      <TableCell>
                        {row.guaranteeName} · {row.window}
                      </TableCell>
                      <TableCell>{new Date(row.paidAt).toLocaleString(locale)}</TableCell>
                      <TableCell className="text-right font-medium">{money(row.amount)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
