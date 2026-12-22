"use client";

import { useState, type FormEvent } from "react";
import { Loader2 } from "lucide-react";
import { useLocale } from "next-intl";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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
import { NativeSelect } from "@/components/ui/native-select";
import { NumberInput } from "@/components/ui/number-input";
import { toast } from "@/components/ui/toast-notification";
import { ApiClientError, apiClient, describeApiError } from "@/lib/api/client";

/**
 * What the store can do with a rider's money from their page
 * (/admin/riders/[id], module spec §8, §9): add a bonus, take a deduction or
 * write off cash they never handed in, and pay out their earnings. Both need
 * the permission to pay riders; a team role without it gets a refusal toast,
 * so the buttons are shown only to `canPay`.
 */

type Kind = "bonus" | "deduction" | "shortage_write_off";

const KIND_WORDS: Record<Kind, { title: string; hint: string; done: string }> = {
  bonus: { title: "Add a bonus", hint: "Added to their earnings.", done: "Bonus added." },
  deduction: { title: "Take a deduction", hint: "Taken off their earnings.", done: "Deduction taken." },
  shortage_write_off: {
    title: "Write off a cash shortage",
    hint: "Takes cash they never handed in off what they owe the store.",
    done: "Shortage written off.",
  },
};

export function RiderPayActions({ riderId, currency, onChanged }: { riderId: string; currency: string; onChanged?: () => void }) {
  const [adjusting, setAdjusting] = useState<Kind | null>(null);
  const [paying, setPaying] = useState(false);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Pay</CardTitle>
        <CardDescription>Bonuses, deductions and payouts. Each is recorded with who did it and why.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={() => setAdjusting("bonus")}>
          Add a bonus
        </Button>
        <Button size="sm" variant="outline" onClick={() => setAdjusting("deduction")}>
          Take a deduction
        </Button>
        <Button size="sm" variant="outline" onClick={() => setAdjusting("shortage_write_off")}>
          Write off a shortage
        </Button>
        <Button size="sm" onClick={() => setPaying(true)}>
          Pay rider
        </Button>
      </CardContent>

      <AdjustmentDialog
        riderId={riderId}
        currency={currency}
        kind={adjusting}
        onClose={() => setAdjusting(null)}
        onDone={() => {
          setAdjusting(null);
          onChanged?.();
        }}
      />
      <PayoutDialog
        riderId={riderId}
        currency={currency}
        open={paying}
        onClose={() => setPaying(false)}
        onDone={() => {
          setPaying(false);
          onChanged?.();
        }}
      />
    </Card>
  );
}

function AdjustmentDialog(props: { riderId: string; currency: string; kind: Kind | null; onClose: () => void; onDone: () => void }) {
  const [amount, setAmount] = useState<number | undefined>(undefined);
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const { kind } = props;
  const words = kind ? KIND_WORDS[kind] : null;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!kind || !amount) return;
    setSaving(true);
    try {
      await apiClient.post(
        `/api/admin/riders/${props.riderId}/wallet/entries`,
        { kind, amount, reason: reason.trim() },
        // One tap, one entry: a retry replays the first.
        { headers: { "Idempotency-Key": crypto.randomUUID() } },
      );
      toast.success(words!.done);
      setAmount(undefined);
      setReason("");
      props.onDone();
    } catch (error) {
      toast.error(describeApiError(error, "That could not be added."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={Boolean(kind)} onOpenChange={(open) => (open ? undefined : props.onClose())}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>{words?.title}</DialogTitle>
            <DialogDescription>{words?.hint}</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="adjust-amount">Amount ({props.currency})</Label>
            <NumberInput id="adjust-amount" min={0} step={0.01} value={amount ?? null} whenEmpty={undefined} onValueChange={setAmount} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="adjust-reason">Why</Label>
            <Input
              id="adjust-reason"
              required
              minLength={5}
              maxLength={1000}
              placeholder="A few words, kept with the entry"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={props.onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving || !amount || reason.trim().length < 5}>
              {saving ? <Loader2 className="size-4 animate-spin" /> : null}
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function PayoutDialog(props: { riderId: string; currency: string; open: boolean; onClose: () => void; onDone: () => void }) {
  const locale = useLocale();
  const [amount, setAmount] = useState<number | undefined>(undefined);
  const [recordPaid, setRecordPaid] = useState(true);
  const [method, setMethod] = useState("bank_transfer");
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  // Set when the API refuses for the rider's minimum: the admin may go below it, with a reason.
  const [belowMinimum, setBelowMinimum] = useState(false);
  const [overrideReason, setOverrideReason] = useState("");

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    try {
      await apiClient.post(
        "/api/admin/rider-payouts",
        {
          riderId: props.riderId,
          ...(amount ? { amount } : {}),
          ...(note.trim() ? { note: note.trim() } : {}),
          ...(recordPaid ? { paid: { method, ...(reference.trim() ? { reference: reference.trim() } : {}) } } : {}),
          ...(belowMinimum ? { overrideMinimum: { reason: overrideReason.trim() } } : {}),
        },
        { query: { locale } },
      );
      toast.success(recordPaid ? "Payout recorded as paid." : "Payout created. It waits to be paid.");
      setAmount(undefined);
      setReference("");
      setNote("");
      setBelowMinimum(false);
      setOverrideReason("");
      props.onDone();
    } catch (error) {
      if (error instanceof ApiClientError && error.details?.reason === "PAYOUT_BELOW_MINIMUM") {
        setBelowMinimum(true);
      }
      toast.error(describeApiError(error, "The payout could not be made."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={props.open} onOpenChange={(open) => (open ? undefined : props.onClose())}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>Pay rider</DialogTitle>
            <DialogDescription>
              Pays out their earnings that are not already in a payout. Send the money yourself; this records it and takes it
              off what the store owes them.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="payout-amount">Amount ({props.currency})</Label>
            <NumberInput
              id="payout-amount"
              min={0}
              step={0.01}
              placeholder="Everything available"
              value={amount ?? null}
              whenEmpty={undefined}
              onValueChange={setAmount}
            />
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={recordPaid} onChange={(event) => setRecordPaid(event.target.checked)} />
            I have already sent it
          </label>
          {recordPaid ? (
            <>
              <div className="space-y-1.5">
                <Label htmlFor="payout-how">How you paid</Label>
                <NativeSelect id="payout-how" className="w-full" value={method} onChange={(event) => setMethod(event.target.value)}>
                  <option value="bank_transfer">Bank transfer</option>
                  <option value="mobile_wallet">Mobile wallet</option>
                  <option value="cash">Cash</option>
                </NativeSelect>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="payout-ref">Reference (optional)</Label>
                <Input id="payout-ref" maxLength={200} value={reference} onChange={(event) => setReference(event.target.value)} />
              </div>
            </>
          ) : null}
          <div className="space-y-1.5">
            <Label htmlFor="payout-note">Note (optional)</Label>
            <Input id="payout-note" maxLength={1000} value={note} onChange={(event) => setNote(event.target.value)} />
          </div>
          {belowMinimum ? (
            <div className="space-y-1.5">
              <Label htmlFor="payout-override">Why pay below the minimum</Label>
              <Input
                id="payout-override"
                required
                minLength={3}
                maxLength={500}
                placeholder="Kept in the audit log"
                value={overrideReason}
                onChange={(event) => setOverrideReason(event.target.value)}
              />
            </div>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={props.onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving || (belowMinimum && overrideReason.trim().length < 3)}>
              {saving ? <Loader2 className="size-4 animate-spin" /> : null}
              {recordPaid ? "Record payout" : "Create payout"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
