"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useFallbackTranslator } from "@/hooks/use-fallback-translator";
import { PayeeDetailsBlock, type PayeeDetailRow } from "@/components/admin/payouts/seller-bank-details";
import { usePayoutMethodLabel } from "@/components/account/affiliate/affiliate-ui";
import {
  AFFILIATE_PAYOUT_METHODS,
  isGatewayAccountPayoutMethod,
  isWalletPayoutMethod,
  type AffiliatePayoutMethod,
} from "@/lib/affiliate/payout-methods";

export type AffiliatePayoutRow = {
  _id: string;
  version: number;
  status: "draft" | "processing" | "paid" | "failed" | "cancelled" | "returned";
  method: string;
  currency: string;
  amount: number;
  bonusAmount?: number;
  payeeSnapshot?: { method: string; details?: Record<string, string> | string };
};

const PAID_FROM = ["bank", "cash", "gateway"] as const;

/**
 * The payee's details as "Send to" lines, from the snapshot taken when the
 * payout was drafted — the account the affiliate had confirmed then, which a
 * later change of theirs must not redirect.
 */
function payeeRows(
  method: string,
  details: Record<string, string> | string | undefined,
  label: (key: string) => string,
): PayeeDetailRow[] {
  if (!details || typeof details !== "object") return [];
  if (method === "bank") {
    return [
      { key: "accountName", label: label("accountName"), value: details.accountName },
      { key: "accountNumber", label: label("accountNumber"), value: details.accountNumber, secret: true },
      { key: "bank", label: label("bankName"), value: details.bank },
      { key: "branch", label: label("branch"), value: details.branch },
      { key: "routingOrSwift", label: label("routingOrSwift"), value: details.routingOrSwift },
    ];
  }
  if (method === "paypal") return [{ key: "email", label: label("paypalEmail"), value: details.email }];
  if (isWalletPayoutMethod(method)) {
    return [{ key: "number", label: label("walletNumber"), value: details.number, secret: true }];
  }
  if (
    (AFFILIATE_PAYOUT_METHODS as readonly string[]).includes(method) &&
    isGatewayAccountPayoutMethod(method as AffiliatePayoutMethod)
  ) {
    return [
      { key: "accountName", label: label("accountName"), value: details.accountName },
      { key: "account", label: label("account"), value: details.account, secret: true },
    ];
  }
  return [];
}

/**
 * Draft → processing → paid (reference, paidFrom) | failed | cancelled, and
 * paid → returned — the exact state machine lib/affiliate/payouts.ts's
 * `updateAffiliatePayout` enforces. Unmasked payee details are shown here
 * only because this dialog is gated by the payouts-manage permission
 * (lib/access/team-route-permissions.ts).
 */
export function RecordAffiliatePayoutDialog({
  payout,
  open,
  onOpenChange,
  onUpdated,
}: {
  payout: AffiliatePayoutRow | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onUpdated: () => void;
}) {
  const t = useTranslations();
  const tr = useFallbackTranslator(t);
  const label = (key: string) => tr(`affiliate.payouts.admin.${key}`, key);
  const sendToLabel = (key: string) => tr(`admin.payoutsPage.sendTo.${key}`, key);
  const methodLabel = usePayoutMethodLabel();
  const [paidFrom, setPaidFrom] = useState<string>("bank");
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!payout) return null;
  const row = payout;

  async function update(status: AffiliatePayoutRow["status"]) {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/admin/affiliates/payouts/${row._id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status,
          paidFrom: row.method === "store_credit" ? undefined : paidFrom,
          reference: reference || undefined,
          note: note || undefined,
          expectedVersion: row.version,
        }),
      });
      const json = await response.json();
      if (!response.ok || !json.success) {
        setError(json.error || "Could not update");
        return;
      }
      onUpdated();
      onOpenChange(false);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{label("record")}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          {payout.method !== "store_credit" ? (
            <PayeeDetailsBlock
              rows={payeeRows(payout.method, payout.payeeSnapshot?.details, sendToLabel)}
              caption={
                (AFFILIATE_PAYOUT_METHODS as readonly string[]).includes(payout.method)
                  ? methodLabel(payout.method as AffiliatePayoutMethod)
                  : payout.method
              }
              missing={sendToLabel("missingAffiliate")}
            />
          ) : null}
          {payout.status === "draft" || payout.status === "processing" ? (
            <>
              {payout.method !== "store_credit" ? (
                <div className="space-y-1.5">
                  <Label>{label("paidFrom")}</Label>
                  <Select value={paidFrom} onValueChange={setPaidFrom}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {PAID_FROM.map((value) => (
                        <SelectItem key={value} value={value}>
                          {label(value)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              ) : null}
              <div className="space-y-1.5">
                <Label htmlFor="payout-reference">{label("reference")}</Label>
                <Input id="payout-reference" value={reference} onChange={(event) => setReference(event.target.value)} />
              </div>
            </>
          ) : null}

          <div className="space-y-1.5">
            <Label htmlFor="payout-note">{label("note")}</Label>
            <Textarea id="payout-note" value={note} onChange={(event) => setNote(event.target.value)} />
          </div>

          {error ? <p className="text-sm text-destructive">{error}</p> : null}
        </div>
        <DialogFooter className="flex-wrap gap-2">
          {payout.status === "draft" ? (
            <Button variant="outline" disabled={busy} onClick={() => update("processing")}>
              {label("markProcessing")}
            </Button>
          ) : null}
          {payout.status === "draft" || payout.status === "processing" ? (
            <Button disabled={busy} onClick={() => update("paid")}>
              {label("markPaid")}
            </Button>
          ) : null}
          {payout.status === "processing" ? (
            <Button variant="outline" disabled={busy} onClick={() => update("failed")}>
              {label("markFailed")}
            </Button>
          ) : null}
          {payout.status === "draft" || payout.status === "processing" ? (
            <Button variant="outline" disabled={busy} onClick={() => update("cancelled")}>
              {label("cancel")}
            </Button>
          ) : null}
          {payout.status === "paid" ? (
            <Button variant="destructive" disabled={busy} onClick={() => update("returned")}>
              {label("markReturned")}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
