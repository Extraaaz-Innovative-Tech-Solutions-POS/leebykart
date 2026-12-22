"use client";

import { useState, type ReactElement } from "react";
import { useLocale, useTranslations } from "next-intl";
import {
  Banknote,
  CircleCheck,
  Lock,
  RotateCcw,
  ShieldCheck,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import Link from "@/components/language/link";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Sheet,
  SheetContent,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { useIsMobile } from "@/hooks/use-mobile";
import { useFallbackTranslator } from "@/hooks/use-fallback-translator";
import { useAppSettings } from "@/providers/app-settings-provider";
import {
  PAYMENT_MARK_LABELS,
  paymentMarksOf,
  protectionHeadline,
  protectionPoints,
  protectionSummary,
  type PaymentMarkId,
  type PaymentProtectionFacts,
  type ProtectionPointKind,
  type ProtectionSay,
  type ProtectionScope,
} from "@/lib/checkout/payment-protection";
import type { CheckoutGatewayId } from "@/lib/payments/checkout-gateway-ids";
import { cn } from "@/lib/utils";

/**
 * Payment protection on the storefront: the product page's row, the cart's
 * line and the one under the pay button, each opening the same details — a
 * popover on a desktop, a bottom sheet on a phone. What it says comes from
 * lib/checkout/payment-protection.ts; nothing here words a promise itself.
 */

/** The store's facts and a translator for them. */
export function usePaymentProtection() {
  const { paymentProtection } = useAppSettings();
  const t = useTranslations();
  const locale = useLocale();
  const say: ProtectionSay = useFallbackTranslator(t);
  return { facts: paymentProtection, say, locale };
}

const POINT_ICONS: Record<ProtectionPointKind, LucideIcon> = {
  secure_payment: Lock,
  cash_on_delivery: Banknote,
  refund: RotateCcw,
  preorder_cancel: RotateCcw,
  seller_hold: Wallet,
  custom: CircleCheck,
};

/**
 * Each gateway as a small lettered chip in its own colour, like the checkout's
 * method list draws them. Card networks for Stripe, which takes cards.
 */
const GATEWAY_MARKS: Record<
  Exclude<CheckoutGatewayId, "stripe">,
  { label: string; className: string }
> = {
  paypal: { label: "PayPal", className: "italic text-[#003087]" },
  razorpay: { label: "Razorpay", className: "text-[#0b5fff]" },
  paystack: { label: "Paystack", className: "text-[#09a5db]" },
  pesapal: { label: "Pesapal", className: "text-[#0B8F55]" },
  iotec: { label: "ioTec", className: "text-[#0F766E]" },
  orange_money: { label: "Orange Money", className: "text-[#FF7900]" },
  mtn_momo: { label: "MoMo", className: "text-[#8a6d00]" },
  sslcommerz: { label: "SSLCommerz", className: "text-[#295CAB]" },
  bkash: { label: "bKash", className: "text-[#E2136E]" },
  paymate: { label: "PayMate", className: "text-[#38B048]" },
};

// White in both themes: payment logos are printed on white cards.
const chip =
  "inline-flex h-6 shrink-0 items-center justify-center rounded-[4px] border border-black/10 bg-white px-1.5 text-[11px] font-extrabold leading-none";

function PaymentMark({ id, codLabel }: { id: PaymentMarkId; codLabel: string }) {
  if (id === "cod") {
    return (
      <span className={cn(chip, "gap-1 text-[#212B36]")} title={codLabel}>
        <Banknote className="h-3.5 w-3.5" aria-hidden />
        <span className="sr-only">{codLabel}</span>
      </span>
    );
  }
  if (id === "stripe") {
    return (
      <>
        <span className={cn(chip, "italic tracking-wide text-[#1A1F71]")} title="Visa">
          VISA
        </span>
        <span className={cn(chip, "w-9")} title="Mastercard">
          <span className="h-3 w-3 rounded-full bg-[#EB001B]" aria-hidden />
          <span className="-ml-1.5 h-3 w-3 rounded-full bg-[#F79E1B] opacity-90" aria-hidden />
          <span className="sr-only">Mastercard</span>
        </span>
      </>
    );
  }
  const mark = GATEWAY_MARKS[id];
  return (
    <span className={cn(chip, mark.className)} title={PAYMENT_MARK_LABELS[id]}>
      {mark.label}
    </span>
  );
}

/** The logos of the methods that can take a payment now. Nothing when off. */
export function PaymentMarks({
  facts,
  className,
}: {
  facts: PaymentProtectionFacts;
  className?: string;
}) {
  const { say } = usePaymentProtection();
  const marks = paymentMarksOf(facts);
  if (marks.length === 0) return null;
  const label = say("protection.marksLabel", "Accepted payment methods");
  return (
    <div
      role="list"
      aria-label={label}
      className={cn("flex flex-wrap items-center gap-1.5", className)}
    >
      {marks.map((id) => (
        <span role="listitem" key={id} className="contents">
          <PaymentMark id={id} codLabel={say("protection.cod.title", "Cash on delivery")} />
        </span>
      ))}
    </div>
  );
}

function ProtectionBody({
  facts,
  scope,
  Title,
}: {
  facts: PaymentProtectionFacts;
  scope: ProtectionScope;
  Title: (props: { className?: string; children: string }) => ReactElement;
}) {
  const { say, locale } = usePaymentProtection();
  const points = protectionPoints(facts, scope, say, locale);
  return (
    <div className="grid gap-4">
      <div className="flex items-center gap-2.5 pr-6">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-[10px] bg-emerald-600/10 text-emerald-600 dark:text-emerald-400">
          <ShieldCheck className="h-5 w-5" aria-hidden />
        </span>
        <Title className="text-base font-semibold">
          {say("protection.title", "Buyer protection")}
        </Title>
      </div>
      <ul className="grid gap-3">
        {points.map((point) => {
          const Icon = POINT_ICONS[point.kind];
          return (
            <li key={point.kind} className="grid grid-cols-[18px_1fr] gap-2.5">
              <Icon className="mt-0.5 h-[18px] w-[18px] text-muted-foreground" aria-hidden />
              <div className="min-w-0">
                <p className="text-sm font-semibold">{point.title}</p>
                {point.text ? (
                  <p className="text-[13px] leading-5 text-muted-foreground">{point.text}</p>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
      {paymentMarksOf(facts).length > 0 || facts.policyPage ? (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-3">
          <PaymentMarks facts={facts} />
          {facts.policyPage ? (
            <Link
              href="/returns"
              className="text-[13px] font-medium text-store-link underline-offset-4 hover:underline"
            >
              {say("protection.policy", "Refund policy")}
            </Link>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

const PopoverTitle = ({ className, children }: { className?: string; children: string }) => (
  <h3 className={className}>{children}</h3>
);
const SheetHeading = ({ className, children }: { className?: string; children: string }) => (
  <SheetTitle className={className}>{children}</SheetTitle>
);

/**
 * The details behind a trigger: a popover beside it on a wide screen, a
 * sheet from the bottom on a phone, with the same points in both.
 */
export function ProtectionDetails({
  facts,
  scope,
  children,
}: {
  facts: PaymentProtectionFacts;
  scope: ProtectionScope;
  /** One focusable element: the button that opens it. */
  children: ReactElement;
}) {
  const isMobile = useIsMobile();
  const [open, setOpen] = useState(false);
  if (isMobile) {
    return (
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetTrigger asChild>{children}</SheetTrigger>
        <SheetContent
          side="bottom"
          className="max-h-[85dvh] overflow-y-auto rounded-t-2xl px-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-6"
        >
          <ProtectionBody facts={facts} scope={scope} Title={SheetHeading} />
        </SheetContent>
      </Sheet>
    );
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent align="start" className="w-[340px] rounded-2xl p-[18px]">
        <ProtectionBody facts={facts} scope={scope} Title={PopoverTitle} />
      </PopoverContent>
    </Popover>
  );
}

/**
 * Under the cart's checkout button: one line that opens the details, and the
 * logos. `compact` (the side cart) keeps the logos alone.
 */
export function CartProtection({
  allFinalSale,
  compact = false,
  className,
}: {
  allFinalSale: boolean;
  compact?: boolean;
  className?: string;
}) {
  const { facts, say } = usePaymentProtection();
  if (!facts?.places.cart) return null;
  if (compact) {
    return <PaymentMarks facts={facts} className={cn("justify-center", className)} />;
  }
  return (
    <div className={cn("grid justify-items-center gap-2 text-center", className)}>
      <p className="flex flex-wrap items-center justify-center gap-1.5 text-[13px] text-muted-foreground">
        <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden />
        {say("protection.cart.secure", "Secure checkout")}
        <span aria-hidden className="opacity-50">·</span>
        <ProtectionDetails facts={facts} scope={{ kind: "store", allFinalSale }}>
          <button
            type="button"
            className="text-foreground underline decoration-border underline-offset-4 hover:decoration-current"
          >
            {say("protection.title", "Buyer protection")}
          </button>
        </ProtectionDetails>
      </p>
      <PaymentMarks facts={facts} className="justify-center" />
    </div>
  );
}

/**
 * Under the pay button: the refund rule in one line, the rest behind
 * "Details". No logos — every payment method above already wears its own.
 */
export function CheckoutProtectionLine({ allFinalSale }: { allFinalSale: boolean }) {
  const { facts, say, locale } = usePaymentProtection();
  if (!facts?.places.checkout) return null;
  const scope: ProtectionScope = { kind: "store", allFinalSale };
  const points = protectionPoints(facts, scope, say, locale);
  if (points.length === 0) return null;
  const summary = protectionSummary(points);
  return (
    <div className="flex items-start gap-2.5 rounded-xl bg-emerald-600/[0.07] px-3.5 py-3 text-[13px] leading-5 text-muted-foreground">
      <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden />
      <p className="min-w-0">
        <span className="font-semibold text-foreground">
          {say("protection.lead", "Buyer protection.")}
        </span>{" "}
        {summary ?? protectionHeadline(facts, say)}{" "}
        <ProtectionDetails facts={facts} scope={scope}>
          <button
            type="button"
            className="font-medium text-foreground underline decoration-border underline-offset-4 hover:decoration-current"
          >
            {say("protection.details", "Details")}
          </button>
        </ProtectionDetails>
      </p>
    </div>
  );
}
