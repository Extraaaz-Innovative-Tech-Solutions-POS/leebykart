"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { apiClient } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NumberInput } from "@/components/ui/number-input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useFallbackTranslator } from "@/hooks/use-fallback-translator";
import { useCurrency } from "@/providers/currency-provider";

const METHODS = ["bkash", "nagad", "rocket", "bank", "cash", "other"] as const;

/**
 * An advance the shopper paid outside the checkout — a personal bKash, a bank
 * transfer — recorded on a cash-on-delivery order before it ships
 * (`POST /api/admin/orders/[id]/cod-advance`). The courier is then asked only
 * for the rest.
 */
export function RecordCodAdvanceDialog(props: {
  orderId: string;
  /** What the shopper still owes: the most the advance can be, less a unit. */
  payable: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onRecorded: () => void;
}) {
  const t = useTranslations("admin");
  const tr = useFallbackTranslator(t);
  const { formatPrice } = useCurrency();
  const [amount, setAmount] = useState<number | undefined>(undefined);
  const [method, setMethod] = useState<(typeof METHODS)[number]>("bkash");
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  const valid = amount !== undefined && amount > 0 && amount < props.payable;

  const submit = async () => {
    if (!valid) return;
    setBusy(true);
    try {
      const result = await apiClient.post<{ amount: number; balance: number }>(
        `/api/admin/orders/${props.orderId}/cod-advance`,
        { amount, method, reference: reference.trim() || undefined, note: note.trim() || undefined },
      );
      toast.success(
        tr("orderDetails.codAdvance.recorded", "Advance recorded. The courier collects {balance}.", {
          balance: formatPrice(result?.balance ?? props.payable - (amount ?? 0)),
        }),
      );
      props.onOpenChange(false);
      props.onRecorded();
    } catch (error) {
      toast.error(
        error instanceof Error && error.message
          ? error.message
          : tr("orderDetails.codAdvance.recordFailed", "Could not record the advance"),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{tr("orderDetails.codAdvance.recordTitle", "Record an advance")}</DialogTitle>
          <DialogDescription>
            {tr(
              "orderDetails.codAdvance.recordBody",
              "The shopper paid part of this cash-on-delivery order outside the checkout. The courier will be asked only for the rest.",
            )}
          </DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-1 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="recordAdvanceAmount">{tr("orderDetails.codAdvance.amount", "Amount paid")}</Label>
            <NumberInput
              id="recordAdvanceAmount"
              min={0}
              step="any"
              value={amount}
              onValueChange={setAmount}
            />
            <p className="text-xs text-muted-foreground">
              {tr("orderDetails.codAdvance.amountHint", "Less than the {amount} still owed.", {
                amount: formatPrice(props.payable),
              })}
            </p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="recordAdvanceMethod">{tr("orderDetails.codAdvance.method", "Paid by")}</Label>
            <Select value={method} onValueChange={(next) => setMethod(next as (typeof METHODS)[number])}>
              <SelectTrigger id="recordAdvanceMethod" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {METHODS.map((entry) => (
                  <SelectItem key={entry} value={entry}>
                    {tr(`orderDetails.codAdvance.methods.${entry}`, entry)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="recordAdvanceReference">
              {tr("orderDetails.codAdvance.reference", "Transaction ID")}
            </Label>
            <Input
              id="recordAdvanceReference"
              maxLength={100}
              value={reference}
              onChange={(event) => setReference(event.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="recordAdvanceNote">{tr("orderDetails.codAdvance.note", "Note")}</Label>
            <Input
              id="recordAdvanceNote"
              maxLength={500}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => props.onOpenChange(false)}>
            {tr("orderDetails.keepOrder", "Cancel")}
          </Button>
          <Button disabled={!valid || busy} onClick={() => void submit()}>
            {tr("orderDetails.codAdvance.recordConfirm", "Record advance")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
