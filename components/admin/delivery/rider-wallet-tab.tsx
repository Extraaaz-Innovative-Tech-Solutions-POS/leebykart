"use client";

import { useState, type FormEvent } from "react";
import { useLocale } from "next-intl";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NumberInput } from "@/components/ui/number-input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { toast } from "@/components/ui/toast-notification";
import { apiClient, describeApiError } from "@/lib/api/client";
import { RiderGuaranteeCard } from "./rider-guarantee-card";
import { RiderPayActions } from "./rider-pay-actions";
import { RiderPayoutScheduleCard } from "./rider-payout-schedule-card";
import { RiderTopUpCard } from "./rider-top-up-card";

export interface RiderWallet {
  earnings: number;
  cashHeld: number;
  currency: string | null;
}

export interface RiderWalletEntry {
  _id: string;
  type: string;
  amount: number;
  currency: string;
  note?: string;
  createdAt: string;
}

export interface RiderHandover {
  _id: string;
  amount: number;
  currency: string;
  note?: string;
  createdAt: string;
  receivedBy?: { name?: string };
}

const ENTRY_LABEL: Record<string, string> = {
  delivery_pay: "Delivery pay",
  cash_collected: "Cash collected",
  cash_handed_in: "Cash handed in",
  top_up: "Top-up",
  top_up_reversed: "Top-up refunded",
  commission: "Commission",
  guarantee_top_up: "Guarantee top-up",
};

/** The entries that take from the rider's balance, printed with a minus. */
const DEBIT_ENTRY_TYPES = new Set(["cash_handed_in", "top_up_reversed", "commission"]);

/**
 * A rider's Wallet tab (/admin/riders/[id]): paying them, receiving the cash
 * they collected, and their statement. `handovers` and `entries` are null for a
 * team role the routes refuse, and their cards are left out.
 */
export function RiderWalletTab(props: {
  riderId: string;
  currency: string;
  wallet: RiderWallet | null;
  handovers: RiderHandover[] | null;
  entries: RiderWalletEntry[] | null;
  canPay: boolean;
  money: (value: number, currency?: string | null) => string;
  /** Money changed: load the wallet, statement and handovers again. */
  onChanged: () => void;
}) {
  const locale = useLocale();
  const { wallet, handovers, entries, money } = props;
  const [receiving, setReceiving] = useState(false);
  const [amount, setAmount] = useState<number | undefined>(undefined);
  const [note, setNote] = useState("");

  const receive = async (event: FormEvent) => {
    event.preventDefault();
    if (!amount) return;
    setReceiving(true);
    try {
      await apiClient.post(`/api/admin/riders/${props.riderId}/handovers`, { amount, note: note.trim() || undefined });
      toast.success(`Received ${money(amount)}.`);
      setAmount(undefined);
      setNote("");
      props.onChanged();
    } catch (error) {
      toast.error(describeApiError(error, "The handover could not be recorded."));
    } finally {
      setReceiving(false);
    }
  };

  return (
    <div className="space-y-6">
      {props.canPay || handovers !== null ? (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          {props.canPay ? (
            <RiderPayActions riderId={props.riderId} currency={props.currency} onChanged={props.onChanged} />
          ) : null}
          {handovers !== null ? (
            <Card>
              <CardHeader>
                <CardTitle>Receive cash</CardTitle>
                <CardDescription>Record cash the rider hands over. It lowers the cash they hold</CardDescription>
              </CardHeader>
              <CardContent>
                <form onSubmit={receive} className="space-y-4">
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-2">
                      <Label htmlFor="handover-amount">Amount ({wallet?.currency || props.currency})</Label>
                      <NumberInput
                        id="handover-amount"
                        min={0}
                        max={wallet?.cashHeld ?? undefined}
                        step={0.01}
                        value={amount ?? null}
                        onValueChange={setAmount}
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="handover-note">Note</Label>
                      <Input id="handover-note" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
                    </div>
                  </div>
                  <Button
                    type="submit"
                    size="sm"
                    disabled={receiving || !amount || !(wallet?.cashHeld && wallet.cashHeld > 0)}
                  >
                    {receiving ? <Loader2 className="size-4 animate-spin" /> : null}
                    Receive cash
                  </Button>
                </form>
              </CardContent>
            </Card>
          ) : null}
        </div>
      ) : null}

      <RiderTopUpCard currency={wallet?.currency || props.currency} onChanged={props.onChanged} />
      <RiderPayoutScheduleCard />
      <RiderGuaranteeCard />

      {entries !== null ? (
        <Card>
          <CardHeader>
            <CardTitle>Statement</CardTitle>
            <CardDescription>The latest 100 wallet entries</CardDescription>
          </CardHeader>
          <CardContent>
            {entries.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">No entries yet.</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>When</TableHead>
                    <TableHead>Entry</TableHead>
                    <TableHead>Note</TableHead>
                    <TableHead className="text-right">Amount</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {entries.map((entry) => (
                    <TableRow key={entry._id}>
                      <TableCell>{new Date(entry.createdAt).toLocaleString(locale)}</TableCell>
                      <TableCell>{ENTRY_LABEL[entry.type] ?? entry.type}</TableCell>
                      <TableCell className="text-muted-foreground">{entry.note || "—"}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        {DEBIT_ENTRY_TYPES.has(entry.type) ? "−" : ""}
                        {money(entry.amount, entry.currency)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      ) : null}

      {handovers !== null && handovers.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>Handovers</CardTitle>
            <CardDescription>Cash the store received from the rider</CardDescription>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>When</TableHead>
                  <TableHead>Received by</TableHead>
                  <TableHead>Note</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {handovers.map((handover) => (
                  <TableRow key={handover._id}>
                    <TableCell>{new Date(handover.createdAt).toLocaleString(locale)}</TableCell>
                    <TableCell>{handover.receivedBy?.name || "—"}</TableCell>
                    <TableCell className="text-muted-foreground">{handover.note || "—"}</TableCell>
                    <TableCell className="text-right tabular-nums">{money(handover.amount, handover.currency)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
