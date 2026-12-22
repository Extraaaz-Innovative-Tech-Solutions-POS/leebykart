"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useParams } from "next/navigation";
import { useLocale } from "next-intl";
import { Loader2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { NumberInput } from "@/components/ui/number-input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useConfirmation } from "@/components/ui/confirmation-dialog";
import { toast } from "@/components/ui/toast-notification";
import { apiClient, describeApiError } from "@/lib/api/client";
import { formatCurrency } from "@/lib/intl/money";
import { CHECKOUT_GATEWAY_LABELS, type CheckoutGatewayId } from "@/lib/payments/checkout-gateway-ids";

type Method = "bank_transfer" | "cash" | "other";

interface TopUpRow {
  _id: string;
  amount: number;
  currency: string;
  status: "pending" | "paid" | "failed" | "refunded";
  method: "gateway" | Method;
  gateway?: string;
  reference?: string;
  cashPortion?: number;
  note?: string;
  createdAt: string;
  recordedBy?: { name?: string } | null;
}

const METHOD_LABEL: Record<string, string> = {
  gateway: "Online",
  bank_transfer: "Bank transfer",
  cash: "Cash at an office",
  other: "Other",
};

const STATUS_VARIANT = { paid: "default", pending: "secondary", failed: "destructive", refunded: "outline" } as const;

/**
 * A rider's top-ups (rider page → Wallet tab, PLAN §6.2 M2a): the ones they
 * paid online and the ones recorded here, and a form to record money received
 * another way (a bank transfer, cash at an office). A top-up pays off the cash
 * the rider holds first and credits the rest as earnings. The rider is the
 * page's own unless a parent names one.
 */
export function RiderTopUpCard(props: { riderId?: string; currency?: string; onChanged?: () => void }) {
  const params = useParams<{ id?: string }>();
  const riderId = props.riderId ?? params?.id;
  const locale = useLocale();
  const { confirm } = useConfirmation();
  const [rows, setRows] = useState<TopUpRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [amount, setAmount] = useState<number | undefined>(undefined);
  const [method, setMethod] = useState<Method>("bank_transfer");
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [refunding, setRefunding] = useState<string | null>(null);

  const load = useCallback(() => {
    if (!riderId) return Promise.resolve();
    return apiClient.get<{ items: TopUpRow[] }>(`/api/admin/riders/${riderId}/top-ups`).then(
      (result) => {
        setRows(result.items);
        setFailed(false);
      },
      (error) => {
        setFailed(true);
        toast.error(describeApiError(error, "The top-ups could not be loaded."));
      },
    );
  }, [riderId]);

  useEffect(() => {
    void load();
  }, [load]);

  const record = async (event: FormEvent) => {
    event.preventDefault();
    if (!amount || !riderId) return;
    setSaving(true);
    try {
      await apiClient.post(
        `/api/admin/riders/${riderId}/top-ups`,
        { amount, method, reference: reference.trim() || undefined, note: note.trim() || undefined },
        { headers: { "Idempotency-Key": crypto.randomUUID() } },
      );
      toast.success("Top-up recorded.");
      setAmount(undefined);
      setReference("");
      setNote("");
      await load();
      props.onChanged?.();
    } catch (error) {
      toast.error(describeApiError(error, "The top-up could not be recorded."));
    } finally {
      setSaving(false);
    }
  };

  const refund = async (row: TopUpRow) => {
    if (!riderId) return;
    const ok = await confirm({
      title: "Refund this top-up?",
      description: `${formatCurrency(row.amount, row.currency, locale)} comes out of the rider's wallet: the cash it paid off is held again and the rest leaves their earnings. Send the money back where you received it.`,
      confirmText: "Refund",
      cancelText: "Cancel",
      variant: "destructive",
    });
    if (!ok) return;
    setRefunding(row._id);
    try {
      await apiClient.post(`/api/admin/riders/${riderId}/top-ups/${row._id}/refund`, {});
      toast.success("Top-up refunded.");
      await load();
      props.onChanged?.();
    } catch (error) {
      toast.error(describeApiError(error, "The top-up could not be refunded."));
    } finally {
      setRefunding(null);
    }
  };

  if (!riderId || failed) return null;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Top-ups</CardTitle>
        <CardDescription>
          Money the rider put in. It pays off the cash they hold first and credits the rest. Record one received another way.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <form onSubmit={record} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="space-y-2">
              <Label htmlFor="top-up-amount">Amount{props.currency ? ` (${props.currency})` : ""}</Label>
              <NumberInput id="top-up-amount" min={0} step={0.01} value={amount ?? null} onValueChange={setAmount} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="top-up-method">Received by</Label>
              <NativeSelect
                id="top-up-method"
                className="w-full"
                value={method}
                onChange={(event) => setMethod(event.target.value as Method)}
              >
                <option value="bank_transfer">Bank transfer</option>
                <option value="cash">Cash at an office</option>
                <option value="other">Other</option>
              </NativeSelect>
            </div>
            <div className="space-y-2">
              <Label htmlFor="top-up-reference">Reference</Label>
              <Input id="top-up-reference" maxLength={200} value={reference} onChange={(e) => setReference(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="top-up-note">Note</Label>
              <Input id="top-up-note" maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
            </div>
          </div>
          <Button type="submit" size="sm" disabled={saving || !amount}>
            {saving ? <Loader2 className="size-4 animate-spin" /> : null}
            Record top-up
          </Button>
        </form>

        {rows === null ? (
          <div className="flex justify-center py-4">
            <Loader2 className="text-muted-foreground size-5 animate-spin" aria-label="Loading" />
          </div>
        ) : rows.length === 0 ? (
          <p className="text-muted-foreground py-2 text-center text-sm">No top-ups yet.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>When</TableHead>
                <TableHead>How</TableHead>
                <TableHead>Reference</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-end">Amount</TableHead>
                <TableHead className="w-24" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row._id}>
                  <TableCell>{new Date(row.createdAt).toLocaleString(locale)}</TableCell>
                  <TableCell>
                    {METHOD_LABEL[row.method] ?? row.method}
                    {row.gateway ? (
                      <span className="text-muted-foreground">
                        {" "}
                        · {CHECKOUT_GATEWAY_LABELS[row.gateway as CheckoutGatewayId] ?? row.gateway}
                      </span>
                    ) : null}
                    {row.recordedBy?.name ? <span className="text-muted-foreground"> · {row.recordedBy.name}</span> : null}
                  </TableCell>
                  <TableCell className="text-muted-foreground">{row.reference || "—"}</TableCell>
                  <TableCell>
                    <Badge variant={STATUS_VARIANT[row.status]} className="capitalize">
                      {row.status}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-end tabular-nums">
                    {formatCurrency(row.amount, row.currency, locale)}
                  </TableCell>
                  <TableCell className="text-end">
                    {row.status === "paid" ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={refunding === row._id}
                        onClick={() => void refund(row)}
                      >
                        {refunding === row._id ? <Loader2 className="size-4 animate-spin" /> : null}
                        Refund
                      </Button>
                    ) : null}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}
