"use client";

import { useState } from "react";
import { motion } from "motion/react";
import { ArrowDownLeft, ArrowUpRight, Banknote, Clock, Landmark, Wallet } from "lucide-react";
import { BottomSheet } from "@/components/kart/bottom-sheet";
import { relativeDay, rupees } from "@/components/kart/format";
import { Chip, EmptyState, PrimaryButton, ScreenHeader, Shimmer } from "@/components/kart/primitives";
import { WalletCard } from "@/components/kart/wallet-card";
import { toast } from "@/components/ui/toast-notification";
import {
  useSellerActions,
  useStatement,
  useWithdrawals,
  type StatementRow,
  type WalletSummary,
  type Withdrawal,
} from "@/components/seller/seller-data";
import { SETTLEMENT } from "@/lib/extraaaz/policy";
import { cn } from "@/lib/utils";

const EVENT_LABEL: Record<string, string> = {
  sale: "Order earning",
  reversal: "Order returned",
  withdrawal_hold: "Withdrawal requested",
  withdrawal_paid: "Paid to your bank",
  withdrawal_released: "Withdrawal cancelled",
  licence_fee: "Licence fee",
  top_up: "Top-up",
  advance: "Advance",
};

const WITHDRAWAL_STATUS: Record<Withdrawal["status"], { label: string; tone: string }> = {
  requested: { label: "Requested", tone: "bg-kart-accent-soft text-kart-accent" },
  approved: { label: "Approved", tone: "bg-kart-warn-soft text-kart-warn" },
  paid: { label: "Paid", tone: "bg-kart-money-soft text-kart-money" },
  rejected: { label: "Not paid", tone: "bg-kart-danger-soft text-kart-danger" },
};

export function WalletScreen() {
  const statement = useStatement();
  const withdrawals = useWithdrawals();
  return (
    <WalletView
      summary={statement.data?.summary ?? null}
      rows={statement.data?.rows ?? null}
      withdrawals={withdrawals.data?.withdrawals ?? null}
      error={statement.error}
      onWithdrawn={() => {
        void statement.reload();
        void withdrawals.reload();
      }}
    />
  );
}

export function WalletView({
  summary,
  rows,
  withdrawals,
  error,
  onWithdrawn,
}: {
  summary: WalletSummary | null;
  rows: StatementRow[] | null;
  withdrawals: Withdrawal[] | null;
  error?: string | null;
  onWithdrawn: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [sheetKey, setSheetKey] = useState(0);
  const [tab, setTab] = useState<"activity" | "withdrawals">("activity");
  const canWithdraw = (summary?.availablePaise ?? 0) >= SETTLEMENT.minimumWithdrawalPaise;

  return (
    <div className="grid gap-6">
      <ScreenHeader title="Wallet" subtitle="Earnings unlock once an order is delivered and the return window closes." />

      {error ? (
        <EmptyState icon={Wallet} title="Couldn't load your wallet" description={error} />
      ) : !summary ? (
        <Shimmer className="h-56 rounded-[28px]" />
      ) : (
        <WalletCard
          availablePaise={summary.availablePaise}
          heldPaise={summary.heldPaise}
          pendingWithdrawalPaise={summary.pendingWithdrawalPaise}
          action={
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => {
                  setSheetKey((k) => k + 1);
                  setOpen(true);
                }}
                disabled={!canWithdraw}
                className="inline-flex h-11 items-center gap-2 rounded-full bg-white px-5 text-sm font-semibold text-kart-ink transition-transform active:scale-[0.97] disabled:opacity-50"
              >
                <Landmark className="size-4" aria-hidden /> Withdraw to bank
              </button>
              {!canWithdraw ? (
                <span className="text-xs text-white/60">You can withdraw from {rupees(SETTLEMENT.minimumWithdrawalPaise)}</span>
              ) : null}
            </div>
          }
        />
      )}

      <div className="flex gap-2">
        <Chip selected={tab === "activity"} onClick={() => setTab("activity")}>
          Activity
        </Chip>
        <Chip selected={tab === "withdrawals"} count={withdrawals?.length} onClick={() => setTab("withdrawals")}>
          Withdrawals
        </Chip>
      </div>

      {tab === "activity" ? <Activity rows={rows} /> : <Withdrawals withdrawals={withdrawals} />}

      {summary ? (
        <WithdrawSheet
          key={sheetKey}
          open={open}
          onOpenChange={setOpen}
          availablePaise={summary.availablePaise}
          onDone={() => {
            setOpen(false);
            setTab("withdrawals");
            onWithdrawn();
          }}
        />
      ) : null}
    </div>
  );
}

function Activity({ rows }: { rows: StatementRow[] | null }) {
  const [now] = useState(() => Date.now());
  if (!rows) return <Shimmer className="h-64" />;
  if (!rows.length) {
    return <EmptyState icon={Banknote} title="No money movements yet" description="Every order you earn from shows up here." />;
  }
  return (
    <ul className="divide-y divide-kart-line overflow-hidden rounded-[20px] bg-kart-surface shadow-kart">
      {[...rows].reverse().slice(0, 100).map((row, i) => {
        const credit = row.creditPaise > 0;
        const pending = row.event === "sale" && (!row.availableAt || new Date(row.availableAt).getTime() > now);
        return (
          <motion.li
            key={row.key}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: Math.min(i, 10) * 0.02 }}
            className="flex items-center gap-3 px-4 py-3"
          >
            <span
              className={cn(
                "flex size-10 shrink-0 items-center justify-center rounded-2xl",
                credit ? "bg-kart-money-soft text-kart-money" : "bg-kart-paper text-kart-ink",
              )}
            >
              {credit ? <ArrowDownLeft className="size-4" aria-hidden /> : <ArrowUpRight className="size-4" aria-hidden />}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">{EVENT_LABEL[row.event] ?? row.note ?? row.event}</p>
              <p className="truncate text-xs text-kart-ink-soft">
                {relativeDay(row.date)}
                {pending ? (
                  <span className="ml-1.5 inline-flex items-center gap-1 text-kart-warn">
                    <Clock className="size-3" aria-hidden />
                    {row.availableAt ? `unlocks ${relativeDay(row.availableAt)}` : "unlocks after delivery"}
                  </span>
                ) : row.note && EVENT_LABEL[row.event] ? (
                  ` · ${row.note}`
                ) : null}
              </p>
            </div>
            <span className={cn("text-sm font-semibold tabular-nums", credit ? "text-kart-money" : "text-kart-ink")}>
              {credit ? `+${rupees(row.creditPaise)}` : `−${rupees(row.debitPaise)}`}
            </span>
          </motion.li>
        );
      })}
    </ul>
  );
}

function Withdrawals({ withdrawals }: { withdrawals: Withdrawal[] | null }) {
  if (!withdrawals) return <Shimmer className="h-40" />;
  if (!withdrawals.length) {
    return <EmptyState icon={Landmark} title="No withdrawals yet" description="When you withdraw, you can follow it here until it reaches your bank." />;
  }
  return (
    <ul className="divide-y divide-kart-line overflow-hidden rounded-[20px] bg-kart-surface shadow-kart">
      {withdrawals.map((w) => {
        const status = WITHDRAWAL_STATUS[w.status];
        return (
          <li key={w._id} className="flex items-center gap-3 px-4 py-3">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-2xl bg-kart-paper">
              <Landmark className="size-4" aria-hidden />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold tabular-nums">{rupees(w.amountPaise)}</p>
              <p className="truncate text-xs text-kart-ink-soft">
                {relativeDay(w.createdAt)}
                {w.utr ? ` · UTR ${w.utr}` : ""}
              </p>
            </div>
            <span className={cn("rounded-full px-2.5 py-1 text-[11px] font-semibold", status.tone)}>{status.label}</span>
          </li>
        );
      })}
    </ul>
  );
}

function WithdrawSheet({
  open,
  onOpenChange,
  availablePaise,
  onDone,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  availablePaise: number;
  onDone: () => void;
}) {
  const min = SETTLEMENT.minimumWithdrawalPaise;
  const [rupeeText, setRupeeText] = useState(String(Math.floor(availablePaise / 100)));
  const { withdraw } = useSellerActions();
  const [busy, setBusy] = useState(false);
  const amountPaise = Math.round((Number(rupeeText) || 0) * 100);
  const problem =
    amountPaise < min ? `The smallest withdrawal is ${rupees(min)}` : amountPaise > availablePaise ? `You have ${rupees(availablePaise)} available` : null;

  const submit = async () => {
    setBusy(true);
    const done = await withdraw(amountPaise);
    setBusy(false);
    if (!done) return;
    toast.success(`${rupees(amountPaise)} is on its way to your bank`);
    onDone();
  };

  const quick = [min, 1000_00, 2000_00].filter((p) => p < availablePaise);

  return (
    <BottomSheet
      open={open}
      onOpenChange={onOpenChange}
      title="Withdraw to bank"
      description="Paid to the bank account on your KYC."
      footer={
        <PrimaryButton tone="money" onClick={submit} loading={busy} disabled={!!problem || busy}>
          Withdraw {amountPaise ? rupees(amountPaise) : ""}
        </PrimaryButton>
      }
    >
      <div className="grid gap-4">
        <label className="flex items-baseline justify-center gap-1 rounded-[20px] bg-kart-surface py-8 shadow-kart focus-within:ring-2 focus-within:ring-kart-money">
          <span className="text-3xl font-semibold text-kart-ink-soft">₹</span>
          <input
            inputMode="numeric"
            value={rupeeText}
            onChange={(e) => setRupeeText(e.target.value.replace(/[^\d]/g, "").slice(0, 9))}
            aria-label="Amount in rupees"
            className="w-48 bg-transparent text-center text-5xl font-semibold tabular-nums tracking-tight outline-none"
          />
        </label>
        <p className={cn("text-center text-sm", problem ? "text-kart-danger" : "text-kart-ink-soft")}>
          {problem ?? `Available: ${rupees(availablePaise)}`}
        </p>
        <div className="flex flex-wrap justify-center gap-2">
          {quick.map((p) => (
            <Chip key={p} selected={amountPaise === p} onClick={() => setRupeeText(String(p / 100))}>
              {rupees(p)}
            </Chip>
          ))}
          <Chip selected={amountPaise === Math.floor(availablePaise / 100) * 100} onClick={() => setRupeeText(String(Math.floor(availablePaise / 100)))}>
            Everything
          </Chip>
        </div>
      </div>
    </BottomSheet>
  );
}
