import type { ReactNode } from "react";
import {
  ArrowDown,
  AtSign,
  Bike,
  CalendarClock,
  ClipboardList,
  Clock3,
  HandCoins,
  IdCard,
  MapPin,
  ReceiptText,
  Smartphone,
  type LucideIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import type { RiderWebWord, RiderWebWords } from "@/lib/delivery/web-words";

const BENEFITS: ReadonlyArray<readonly [RiderWebWord, LucideIcon]> = [
  ["landing.benefit1", CalendarClock],
  ["landing.benefit2", HandCoins],
  ["landing.benefit3", ReceiptText],
];
const REQUIREMENTS: ReadonlyArray<readonly [RiderWebWord, LucideIcon]> = [
  ["landing.requirement1", Smartphone],
  ["landing.requirement2", IdCard],
  ["landing.requirement3", AtSign],
];
const STEPS = [
  ["landing.stepApply", "landing.stepApplyBody"],
  ["landing.stepReview", "landing.stepReviewBody"],
  ["landing.stepStart", "landing.stepStartBody"],
] as const;

/** Where the hero's "Start application" lands: what a rider needs, and the form beside it. */
const RIDER_APPLY_ANCHOR = "rider-apply";

/**
 * The top of the page while the store takes applications through the website:
 * the offer in the store's own colour and a jump to the form. The art beside
 * it is decoration only.
 */
export function RiderHero({ words, title, intro }: { words: RiderWebWords; title: string; intro: string }) {
  return (
    <header className="relative overflow-hidden rounded-3xl border border-border/70 bg-card px-6 py-10 sm:px-10 md:py-14">
      <div aria-hidden="true" className="pointer-events-none absolute -end-24 -top-24 size-80 rounded-full bg-primary/10 blur-3xl" />
      <div aria-hidden="true" className="pointer-events-none absolute -bottom-32 -start-20 size-72 rounded-full bg-primary/5 blur-3xl" />
      <div className="relative grid items-center gap-10 md:grid-cols-[minmax(0,1fr)_auto]">
        <div className="max-w-2xl space-y-5">
          <span className="inline-flex items-center gap-2 rounded-full bg-primary/10 px-3 py-1 text-xs font-medium text-store-link">
            <Bike aria-hidden="true" className="size-3.5" />
            {words.title}
          </span>
          <h1 className="text-4xl font-semibold tracking-tight text-balance md:text-5xl">{title}</h1>
          <p className="max-w-xl text-base text-pretty text-muted-foreground md:text-lg">{intro}</p>
          <Button asChild size="lg" className="h-11 px-6">
            <a href={`#${RIDER_APPLY_ANCHOR}`}>
              {words["landing.start"]}
              <ArrowDown aria-hidden="true" />
            </a>
          </Button>
        </div>
        <HeroArt />
      </div>
    </header>
  );
}

/** A rider in rings of the store's colour, a pin and a clock beside it. */
function HeroArt() {
  return (
    <div aria-hidden="true" className="relative hidden size-56 shrink-0 md:block lg:size-64">
      <div className="absolute inset-0 rounded-full bg-primary/10" />
      <div className="absolute inset-6 rounded-full bg-primary/15" />
      <div className="absolute inset-14 flex items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg lg:inset-16">
        <Bike className="size-14" strokeWidth={1.6} />
      </div>
      <div className="absolute end-0 top-6 flex size-12 items-center justify-center rounded-2xl border border-border/70 bg-card text-store-link shadow-md">
        <MapPin className="size-5" />
      </div>
      <div className="absolute bottom-6 start-0 flex size-12 items-center justify-center rounded-2xl border border-border/70 bg-card text-store-link shadow-md">
        <Clock3 className="size-5" />
      </div>
    </div>
  );
}

/**
 * What a rider gets, the three steps, and what they need (PLAN §9). The
 * application comes in as `children` and sits beside the requirements, where
 * the hero's "Start application" lands. Shown only while onboarding and the
 * website door are on (the page decides).
 */
export function RiderLanding({ words, children }: { words: RiderWebWords; children?: ReactNode }) {
  return (
    <div className="space-y-12 md:space-y-16">
      <section className="space-y-6" aria-labelledby="rider-benefits">
        <h2 id="rider-benefits" className="text-2xl font-semibold tracking-tight">
          {words["landing.benefitsTitle"]}
        </h2>
        <ul className="grid gap-4 sm:grid-cols-3">
          {BENEFITS.map(([key, Icon]) => (
            <li key={key} className="flex items-start gap-4 rounded-2xl border border-border/70 bg-card p-5 sm:flex-col">
              {/* Beside the words on a phone, above them in a row of three. */}
              <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-store-link">
                <Icon aria-hidden="true" className="size-5" />
              </span>
              <p className="text-sm leading-relaxed text-muted-foreground max-sm:pt-2.5">{words[key]}</p>
            </li>
          ))}
        </ul>
      </section>

      <section className="space-y-6" aria-labelledby="rider-steps">
        <h2 id="rider-steps" className="text-2xl font-semibold tracking-tight">
          {words["landing.stepsTitle"]}
        </h2>
        <ol className="grid gap-4 md:grid-cols-3">
          {STEPS.map(([title, body], index) => (
            <li key={title} className="relative flex gap-4 md:flex-col md:gap-3">
              {index < STEPS.length - 1 ? (
                // The line to the next step: down on a phone, across on a wide screen.
                <span
                  aria-hidden="true"
                  className="absolute start-5 top-12 -bottom-2 w-px bg-border md:start-12 md:-end-2 md:top-5 md:bottom-auto md:h-px md:w-auto"
                />
              ) : null}
              <span className="relative flex size-10 shrink-0 items-center justify-center rounded-full bg-primary text-sm font-semibold text-primary-foreground tabular-nums">
                {index + 1}
              </span>
              <div className="space-y-1 pb-4 md:pb-0">
                <p className="font-medium">{words[title]}</p>
                <p className="text-sm text-muted-foreground">{words[body]}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      <div id={RIDER_APPLY_ANCHOR} className="grid scroll-mt-28 items-start gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <section className="rounded-2xl border border-border/70 bg-muted/40 p-6" aria-labelledby="rider-requirements">
          <h2 id="rider-requirements" className="flex items-center gap-2 text-lg font-semibold">
            <ClipboardList aria-hidden="true" className="size-5 text-store-link" />
            {words["landing.requirementsTitle"]}
          </h2>
          <ul className="mt-5 space-y-4">
            {REQUIREMENTS.map(([key, Icon]) => (
              <li key={key} className="flex gap-3 text-sm">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-border/70 bg-card text-store-link">
                  <Icon aria-hidden="true" className="size-4" />
                </span>
                <span className="pt-2 leading-snug">{words[key]}</span>
              </li>
            ))}
          </ul>
        </section>
        {children}
      </div>
    </div>
  );
}
