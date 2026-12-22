import type { CSSProperties, ReactNode } from "react";
import { getTranslations } from "next-intl/server";
import {
  ArrowRight,
  BadgePercent,
  ChartColumn,
  ChartLine,
  Check,
  FilePenLine,
  Info,
  Megaphone,
  MessageCircle,
  QrCode,
  ShoppingBag,
  Trophy,
  Users,
  Video,
  Wallet,
} from "lucide-react";
import Link from "@/components/language/link";
import { AppImage } from "@/components/ui/app-image";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { AffiliateSpotlight } from "@/lib/affiliate/landing";
import { AffiliateLandingFaq, type AffiliateFaqItem } from "./affiliate-landing-faq";

/**
 * Where the visitor stands, which decides every call to action on the page:
 * `off` — the program is switched off (only the hero shows, with a note);
 * `closed` — not taking applications; `pending` / `approved` — the visitor's
 * own application; `open` — everyone else.
 */
export type AffiliateLandingState = "open" | "closed" | "off" | "pending" | "approved";

export interface AffiliateLandingFacts {
  rate: number;
  days: number;
  /** The store currency's minimum payout, formatted; null when none is set. */
  minPayoutText: string | null;
  payoutDay: number;
  creditBonusPercent: number;
  /** Every method but store credit, as one localized "A, B or C" phrase. */
  cashMethodsText: string;
  offersStoreCredit: boolean;
  /** What a coupon-site affiliate earns, as a percent of the normal rate. */
  couponSitePercent: number;
  requireTaxInfo: boolean;
  vendorExtra: boolean;
  hasCategoryRates: boolean;
}

export interface AffiliateLandingViewProps {
  locale: string;
  storeName: string;
  state: AffiliateLandingState;
  applyHref: string;
  facts: AffiliateLandingFacts;
  heroImage: string;
  videoImage: string;
  spotlight: (AffiliateSpotlight & { earnedText: string | null }) | null;
  termsVisible: boolean;
  contactVisible: boolean;
}

const ACCOUNT_PATH = "/account/affiliate";

/** The white tile every card's icon sits on. */
function IconTile({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "flex size-12 shrink-0 items-center justify-center rounded-xl bg-background text-primary shadow-[inset_0_-3px_0_rgba(0,0,0,0.04),0_1px_2px_rgba(16,24,40,0.08),0_6px_14px_-6px_rgba(16,24,40,0.18)] ring-1 ring-border",
        className,
      )}
    >
      {children}
    </span>
  );
}

/** The small boxed number or icon above a step or a benefit. */
function StepTile({ children }: { children: ReactNode }) {
  return (
    <span
      aria-hidden
      className="flex size-12 items-center justify-center rounded-xl border bg-background text-[17px] font-semibold text-primary shadow-[inset_0_-3px_0_rgba(0,0,0,0.04),0_1px_2px_rgba(16,24,40,0.06)]"
    >
      {children}
    </span>
  );
}

const DOTS: CSSProperties = {
  backgroundImage:
    "radial-gradient(color-mix(in oklab, var(--foreground) 16%, transparent) 1px, transparent 1.3px)",
  backgroundSize: "20px 20px",
  maskImage: "radial-gradient(ellipse 80% 90% at 50% 50%, #000 35%, transparent 90%)",
  WebkitMaskImage: "radial-gradient(ellipse 80% 90% at 50% 50%, #000 35%, transparent 90%)",
};

const FacebookGlyph = () => (
  <svg viewBox="0 0 24 24" fill="currentColor" className="size-8" aria-hidden>
    <path d="M13.5 21v-7.5h2.6l.4-3h-3V8.6c0-.9.3-1.5 1.5-1.5h1.6V4.4c-.3 0-1.2-.1-2.3-.1-2.3 0-3.9 1.4-3.9 4v2.2H7.8v3h2.6V21h3.1z" />
  </svg>
);
const InstagramGlyph = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" className="size-8" aria-hidden>
    <rect width="18" height="18" x="3" y="3" rx="5" />
    <circle cx="12" cy="12" r="4" />
    <path d="M17.5 6.5h.01" />
  </svg>
);
const TikTokGlyph = () => (
  <svg viewBox="0 0 24 24" fill="currentColor" className="size-8" aria-hidden>
    <path d="M16.5 3c.3 2.2 1.8 3.8 4 4v3.2c-1.5 0-2.9-.5-4-1.2v6.3c0 3.2-2.6 5.7-5.8 5.7S5 18.5 5 15.3s2.6-5.7 5.8-5.7c.3 0 .6 0 .9.1v3.3c-.3-.1-.6-.1-.9-.1-1.4 0-2.5 1.1-2.5 2.4s1.1 2.4 2.5 2.4 2.5-1.1 2.5-2.4V3h3.2z" />
  </svg>
);

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}

export async function AffiliateLandingView(props: AffiliateLandingViewProps) {
  const { locale, storeName, state, applyHref, facts, spotlight } = props;
  const t = await getTranslations({ locale, namespace: "affiliate.landing" });

  const showProgram = state !== "off";
  const canApply = state === "open";

  // The one call to action every section repeats, per visitor state.
  const sectionCta =
    state === "approved"
      ? { href: ACCOUNT_PATH, label: t("dashboard"), variant: "default" as const }
      : state === "pending"
        ? { href: ACCOUNT_PATH, label: t("viewApplication"), variant: "outline" as const }
        : canApply
          ? { href: applyHref, label: t("startEarning"), variant: "default" as const }
          : null;

  const heroAction = (() => {
    if (state === "approved" || state === "pending") {
      const approved = state === "approved";
      return (
        <div className="mt-10 flex flex-col items-start gap-4">
          <span
            className={cn(
              "inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-sm font-semibold",
              approved
                ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300"
                : "bg-amber-100 text-amber-900 dark:bg-amber-500/15 dark:text-amber-200",
            )}
          >
            {approved ? (
              <Check className="size-3.5" strokeWidth={2.5} aria-hidden />
            ) : (
              <span className="size-2 rounded-full bg-amber-600" aria-hidden />
            )}
            {approved ? t("approvedBadge", { storeName }) : t("pendingBadge")}
          </span>
          <Button asChild size="lg" variant={approved ? "default" : "outline"}>
            <Link href={ACCOUNT_PATH}>
              {approved ? t("dashboard") : t("viewApplication")}
              {approved ? <ArrowRight className="size-4 rtl:rotate-180" aria-hidden /> : null}
            </Link>
          </Button>
        </div>
      );
    }
    if (!canApply) {
      return (
        <p className="mt-10 flex max-w-[30rem] items-start gap-3 rounded-xl bg-muted px-4 py-3.5 text-base leading-relaxed text-muted-foreground">
          <Info className="mt-0.5 size-5 shrink-0" aria-hidden />
          <span>{state === "off" ? t("programOff") : t("applicationsClosed")}</span>
        </p>
      );
    }
    return (
      <Button asChild size="lg" className="mt-10">
        <Link href={applyHref}>{t("cta")}</Link>
      </Button>
    );
  })();

  const steps = [
    { title: t("how.step1.title"), text: t("how.step1.text", { storeName }) },
    { title: t("how.step2.title"), text: t("how.step2.text", { days: facts.days }) },
    { title: t("how.step3.title"), text: t("how.step3.text", { rate: facts.rate }) },
  ];

  const payoutText = [
    facts.cashMethodsText
      ? t("benefits.payout.byMethods", { methods: facts.cashMethodsText })
      : facts.offersStoreCredit
        ? t("benefits.payout.creditOnly")
        : "",
    facts.cashMethodsText && facts.offersStoreCredit && facts.creditBonusPercent > 0
      ? t("benefits.payout.creditBonus", { percent: facts.creditBonusPercent })
      : "",
  ]
    .filter(Boolean)
    .join(" ");

  const benefits = [
    { key: "catalog", icon: ShoppingBag, title: t("benefits.catalog.title"), text: t("benefits.catalog.text") },
    ...(facts.vendorExtra
      ? [{ key: "sellers", icon: BadgePercent, title: t("benefits.sellers.title"), text: t("benefits.sellers.text", { rate: facts.rate }) }]
      : []),
    ...(payoutText ? [{ key: "payout", icon: Wallet, title: t("benefits.payout.title"), text: payoutText }] : []),
    { key: "dashboard", icon: ChartLine, title: t("benefits.dashboard.title"), text: t("benefits.dashboard.text") },
  ];

  const couponAnswer =
    facts.couponSitePercent >= 100
      ? t("faq.coupon.full")
      : facts.couponSitePercent <= 0
        ? t("faq.coupon.none")
        : t("faq.coupon.answer", { percent: facts.couponSitePercent });

  const faqs: AffiliateFaqItem[] = [
    { id: "join", question: t("faq.join.question"), answer: t("faq.join.answer", { storeName }) },
    {
      id: "earn",
      question: t("faq.earn.question"),
      answer: [
        t("faq.earn.answer", { rate: facts.rate }),
        facts.vendorExtra || facts.hasCategoryRates ? t("faq.earn.more") : "",
      ]
        .filter(Boolean)
        .join(" "),
    },
    { id: "window", question: t("faq.window.question"), answer: t("faq.window.answer", { days: facts.days }) },
    { id: "approval", question: t("faq.approval.question"), answer: t("faq.approval.answer") },
    {
      id: "payout",
      question: t("faq.payout.question"),
      answer: [
        facts.minPayoutText
          ? t("faq.payout.answer", { day: facts.payoutDay, amount: facts.minPayoutText })
          : t("faq.payout.answerNoMinimum", { day: facts.payoutDay }),
        facts.requireTaxInfo ? t("faq.payout.tax") : "",
      ]
        .filter(Boolean)
        .join(" "),
    },
    { id: "own", question: t("faq.own.question"), answer: t("faq.own.answer") },
    { id: "coupon", question: t("faq.coupon.question"), answer: couponAnswer },
    { id: "ads", question: t("faq.ads.question"), answer: t("faq.ads.answer", { storeName }) },
  ];

  const linkClass = "font-medium text-primary underline underline-offset-4 hover:opacity-80";
  const faqIntro =
    props.termsVisible && props.contactVisible
      ? t.rich("faq.intro", {
          terms: (chunks) => <Link href="/affiliate-terms" className={linkClass}>{chunks}</Link>,
          contact: (chunks) => <Link href="/contact" className={linkClass}>{chunks}</Link>,
        })
      : props.termsVisible
        ? t.rich("faq.introTermsOnly", {
            terms: (chunks) => <Link href="/affiliate-terms" className={linkClass}>{chunks}</Link>,
          })
        : props.contactVisible
          ? t.rich("faq.introContactOnly", {
              contact: (chunks) => <Link href="/contact" className={linkClass}>{chunks}</Link>,
            })
          : null;

  const sectionHead = (title: ReactNode, aside: ReactNode) => (
    <div className="flex flex-wrap items-end justify-between gap-6">
      <h2 className="max-w-xl text-3xl font-bold tracking-tight text-balance sm:text-4xl">{title}</h2>
      {aside}
    </div>
  );

  const ctaButton = sectionCta ? (
    <Button asChild size="lg" variant={sectionCta.variant}>
      <Link href={sectionCta.href}>{sectionCta.label}</Link>
    </Button>
  ) : null;

  const campaignRows = [
    { name: "youtube", count: 32, width: "100%" },
    { name: "instagram", count: 14, width: "44%" },
    { name: "flyer-qr", count: 6, width: "19%" },
  ];

  return (
    <main className="bg-background text-foreground">
      {/* 1 · Hero */}
      <section className="relative overflow-hidden">
        <div aria-hidden className="pointer-events-none absolute inset-0" style={DOTS} />
        <div className="container relative mx-auto px-4 py-12 sm:py-16 lg:py-24">
          <div className="grid items-center gap-12 lg:grid-cols-2 lg:gap-24">
            <div>
              <h1 className="max-w-xl text-4xl font-semibold leading-[1.08] tracking-tight text-balance sm:text-5xl lg:text-6xl">
                {t("heroTitle", { storeName })}
              </h1>
              <p className="mt-6 max-w-[30rem] text-lg leading-relaxed text-muted-foreground">
                {t("heroText", { rate: facts.rate, days: facts.days })}
              </p>
              {heroAction}
            </div>
            <div className="relative aspect-square overflow-hidden rounded-2xl bg-muted">
              <AppImage
                src={props.heroImage}
                alt=""
                fill
                loading="eager"
                fetchPriority="high"
                sizes="(min-width: 1024px) 600px, 100vw"
                className="object-cover"
              />
            </div>
          </div>
        </div>
      </section>

      {showProgram ? (
        <>
          {/* 2 · How it works */}
          <section id="how-it-works" className="py-16 lg:py-24">
            <div className="container mx-auto px-4">
              {sectionHead(t("how.title"), ctaButton)}
              <ol className="mt-12 grid gap-8 md:grid-cols-3 md:gap-10">
                {steps.map((step, index) => (
                  <li key={step.title}>
                    <StepTile>{index + 1}</StepTile>
                    <h3 className="mt-6 text-xl font-semibold tracking-tight">{step.title}</h3>
                    <p className="mt-2 text-base leading-relaxed text-muted-foreground">{step.text}</p>
                  </li>
                ))}
              </ol>
            </div>
          </section>

          {/* 3 · Top affiliate */}
          {spotlight ? (
            <section className="pb-16 lg:pb-24">
              <div className="container mx-auto px-4">
                <figure
                  className="rounded-3xl border border-primary/10 bg-primary/[0.04] px-5 py-12 text-center sm:px-8 lg:py-16"
                  style={{
                    backgroundImage:
                      "radial-gradient(55% 90% at 8% 0%, color-mix(in oklab, var(--primary) 13%, transparent), transparent 70%), radial-gradient(50% 80% at 96% 100%, color-mix(in oklab, var(--primary) 10%, transparent), transparent 70%)",
                  }}
                >
                  <span className="inline-flex items-center gap-2 rounded-full border border-primary/15 bg-background px-3.5 py-1.5 text-sm font-semibold text-primary">
                    <Trophy className="size-4" aria-hidden />
                    {t("spotlight.badge")}
                  </span>
                  <blockquote className="mx-auto mt-7 max-w-4xl text-xl font-medium leading-snug tracking-tight text-balance sm:text-2xl lg:text-3xl">
                    “{spotlight.quote}”
                  </blockquote>
                  <figcaption className="mt-9 inline-flex items-center gap-3.5 text-start">
                    <Avatar className="size-13 ring-4 ring-background">
                      {spotlight.image ? <AvatarImage src={spotlight.image} alt="" /> : null}
                      <AvatarFallback className="bg-primary text-base font-semibold text-primary-foreground">
                        {initials(spotlight.name)}
                      </AvatarFallback>
                    </Avatar>
                    <span className="flex flex-col">
                      <span className="text-base font-semibold">{spotlight.name}</span>
                      {spotlight.role ? (
                        <span className="text-sm text-muted-foreground">{spotlight.role}</span>
                      ) : null}
                    </span>
                  </figcaption>
                  {spotlight.stats ? (
                    <div className="mt-7 flex flex-wrap justify-center gap-y-2 text-sm text-muted-foreground [&>span+span]:border-s [&>span+span]:border-primary/20 [&>span]:px-4">
                      <span>
                        {t.rich("spotlight.orders", {
                          count: spotlight.stats.orders,
                          b: (chunks) => <b className="font-semibold text-foreground">{chunks}</b>,
                        })}
                      </span>
                      {spotlight.earnedText ? (
                        <span>
                          {t.rich("spotlight.earned", {
                            amount: spotlight.earnedText,
                            b: (chunks) => <b className="font-semibold text-foreground">{chunks}</b>,
                          })}
                        </span>
                      ) : null}
                      <span>{t("spotlight.since", { year: String(spotlight.stats.sinceYear) })}</span>
                    </div>
                  ) : null}
                </figure>
              </div>
            </section>
          ) : null}

          {/* 4 · How to succeed */}
          <section className="pb-16 lg:pb-24">
            <div className="container mx-auto px-4">
              {sectionHead(
                t("succeed.title", { storeName }),
                <p className="max-w-md text-base leading-relaxed text-muted-foreground">{t("succeed.text")}</p>,
              )}
              <div className="mt-12 grid gap-5 md:grid-cols-2 lg:grid-cols-12">
                {/* Social */}
                <article
                  className="relative flex flex-col overflow-hidden rounded-2xl border border-primary/10 p-7 lg:col-span-6 lg:min-h-80"
                  style={{
                    backgroundImage:
                      "linear-gradient(180deg, var(--muted) 0%, color-mix(in oklab, var(--primary) 18%, var(--background)) 100%)",
                  }}
                >
                  <div
                    aria-hidden
                    className="pointer-events-none absolute inset-0 opacity-50"
                    style={{
                      backgroundImage:
                        "radial-gradient(color-mix(in oklab, var(--primary) 30%, transparent) 1.2px, transparent 1.6px)",
                      backgroundSize: "28px 28px",
                    }}
                  />
                  <IconTile className="relative">
                    <Megaphone className="size-[22px]" />
                  </IconTile>
                  <h3 className="relative mt-auto max-w-xs pt-6 text-2xl font-semibold leading-snug tracking-tight">
                    {t("succeed.social.title")}
                  </h3>
                  <p className="relative mt-2.5 max-w-xs text-base leading-relaxed text-foreground/75">
                    {t("succeed.social.text")}
                  </p>
                  <div aria-hidden className="relative mt-8 flex justify-end lg:absolute lg:bottom-7 lg:end-7 lg:mt-0">
                    {[FacebookGlyph, InstagramGlyph, TikTokGlyph].map((Glyph, index) => (
                      <span
                        key={index}
                        className={cn(
                          "flex size-20 items-center justify-center rounded-full border border-white/55 text-white shadow-[inset_0_2px_6px_rgba(255,255,255,0.45)] lg:size-[84px]",
                          index > 0 && "-ms-3.5",
                        )}
                        style={{ backgroundColor: "color-mix(in oklab, var(--primary) 45%, white)" }}
                      >
                        <Glyph />
                      </span>
                    ))}
                  </div>
                </article>

                {/* Review */}
                <article className="flex flex-col rounded-2xl border bg-gradient-to-b from-muted/40 to-muted p-7 lg:col-span-3 lg:min-h-80">
                  <IconTile>
                    <FilePenLine className="size-[22px]" />
                  </IconTile>
                  <h3 className="mt-auto pt-6 text-2xl font-semibold leading-snug tracking-tight">
                    {t("succeed.review.title")}
                  </h3>
                  <p className="mt-2.5 text-base leading-relaxed text-foreground/75">
                    {t("succeed.review.text", { storeName })}
                  </p>
                </article>

                {/* Video */}
                <article className="relative flex min-h-80 flex-col overflow-hidden rounded-2xl bg-neutral-900 p-7 text-white lg:col-span-3">
                  <div aria-hidden className="absolute inset-0">
                    <AppImage src={props.videoImage} alt="" fill sizes="(min-width: 1024px) 320px, 100vw" className="object-cover" />
                  </div>
                  <div
                    aria-hidden
                    className="absolute inset-0 bg-[linear-gradient(180deg,rgba(16,24,40,0.05)_0%,rgba(16,24,40,0.3)_38%,rgba(16,24,40,0.9)_78%,rgba(16,24,40,0.96)_100%)]"
                  />
                  <IconTile className="relative bg-white/90 ring-0">
                    <Video className="size-[22px]" />
                  </IconTile>
                  <h3 className="relative mt-auto pt-6 text-2xl font-semibold leading-snug tracking-tight text-white">
                    {t("succeed.video.title")}
                  </h3>
                  <p className="relative mt-2.5 text-base leading-relaxed text-white/85">
                    {t("succeed.video.text")}
                  </p>
                </article>

                {/* QR */}
                <article className="flex flex-col rounded-2xl border bg-card p-7 lg:col-span-3">
                  <IconTile>
                    <QrCode className="size-[22px]" />
                  </IconTile>
                  <h3 className="mt-5 text-xl font-semibold tracking-tight">{t("succeed.qr.title")}</h3>
                  <p className="mt-2 text-[15px] leading-relaxed text-muted-foreground">{t("succeed.qr.text")}</p>
                  <div aria-hidden className="mt-auto flex items-center gap-3.5 pt-6">
                    <span className="flex size-24 items-center justify-center rounded-xl border bg-background text-foreground">
                      <QrCode className="size-[72px]" strokeWidth={1.6} />
                    </span>
                    <span className="text-xs font-medium text-muted-foreground">{t("succeed.qr.scan")}</span>
                  </div>
                </article>

                {/* Inner circle */}
                <article className="flex flex-col overflow-hidden rounded-2xl bg-primary/10 p-7 lg:col-span-6">
                  <div className="flex flex-1 flex-wrap items-center gap-6">
                    <div className="min-w-0 flex-[1_1_16rem]">
                      <IconTile>
                        <Users className="size-[22px]" />
                      </IconTile>
                      <h3 className="mt-5 text-xl font-semibold tracking-tight">{t("succeed.circle.title")}</h3>
                      <p className="mt-2 max-w-sm text-[15px] leading-relaxed text-muted-foreground">
                        {t("succeed.circle.text")}
                      </p>
                    </div>
                    <div aria-hidden className="relative mx-auto size-56 shrink-0">
                      <span className="absolute inset-0 rounded-full border border-primary/20" />
                      <span className="absolute inset-9 rounded-full border border-primary/25" />
                      <span className="absolute inset-[4.5rem] rounded-full bg-primary/15" />
                      <span className="absolute left-1/2 top-1/2 flex size-16 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg">
                        <MessageCircle className="size-6" />
                      </span>
                      <span className="absolute left-3 top-8 flex size-11 items-center justify-center rounded-full bg-orange-100 text-sm font-semibold text-orange-800 ring-[3px] ring-background">SA</span>
                      <span className="absolute right-0 top-[5.5rem] flex size-11 items-center justify-center rounded-full bg-emerald-100 text-sm font-semibold text-emerald-800 ring-[3px] ring-background">RK</span>
                      <span className="absolute bottom-1.5 left-11 flex size-11 items-center justify-center rounded-full bg-violet-100 text-sm font-semibold text-violet-800 ring-[3px] ring-background">MH</span>
                    </div>
                  </div>
                </article>

                {/* Campaigns */}
                <article className="flex flex-col rounded-2xl bg-muted p-7 lg:col-span-3">
                  <IconTile>
                    <ChartColumn className="size-[22px]" />
                  </IconTile>
                  <h3 className="mt-5 text-xl font-semibold tracking-tight">{t("succeed.campaigns.title")}</h3>
                  <p className="mt-2 text-[15px] leading-relaxed text-muted-foreground">{t("succeed.campaigns.text")}</p>
                  <div aria-hidden className="mt-auto pt-6">
                    <div className="flex flex-col gap-2.5 rounded-xl bg-background p-3.5 text-xs ring-1 ring-border">
                      {campaignRows.map((row) => (
                        <div key={row.name}>
                          <div className="flex justify-between">
                            <span className="font-semibold">{row.name}</span>
                            <span className="text-muted-foreground">
                              {t("succeed.campaigns.orders", { count: row.count })}
                            </span>
                          </div>
                          <div className="mt-1.5 h-1.5 rounded-full bg-muted">
                            <div className="h-full rounded-full bg-primary" style={{ width: row.width }} />
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </article>
              </div>
            </div>
          </section>

          {/* 5 · What you get */}
          <section className="pb-16 lg:pb-24">
            <div className="container mx-auto px-4">
              {sectionHead(t("benefits.title", { storeName }), ctaButton)}
              <div
                className={cn(
                  "mt-12 grid gap-8 sm:grid-cols-2 lg:gap-10",
                  benefits.length >= 4 ? "lg:grid-cols-4" : "lg:grid-cols-3",
                )}
              >
                {benefits.map(({ key, icon: Icon, title, text }) => (
                  <div key={key}>
                    <StepTile>
                      <Icon className="size-[22px]" strokeWidth={1.8} />
                    </StepTile>
                    <h3 className="mt-5 text-lg font-semibold">{title}</h3>
                    <p className="mt-2 text-[15px] leading-relaxed text-muted-foreground">{text}</p>
                  </div>
                ))}
              </div>
            </div>
          </section>

          {/* 6 · FAQ */}
          <section id="faq" className="pb-20 lg:pb-28">
            <div className="container mx-auto px-4">
              <div className="max-w-2xl">
                <p className="text-sm font-semibold text-primary">{t("faq.eyebrow")}</p>
                <h2 className="mt-3 text-3xl font-bold tracking-tight sm:text-4xl">{t("faq.title")}</h2>
                {faqIntro ? (
                  <p className="mt-4 text-base leading-relaxed text-muted-foreground sm:text-lg">{faqIntro}</p>
                ) : null}
              </div>
              <div className="mt-10">
                <AffiliateLandingFaq items={faqs} />
              </div>
            </div>
          </section>
        </>
      ) : null}
    </main>
  );
}
