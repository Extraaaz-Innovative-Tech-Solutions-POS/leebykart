"use client";

import { useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { BookOpen, LifeBuoy } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import {
  SetupGuide,
  SetupGuideCaution,
  SetupGuideFooter,
  SetupGuideSection,
  SetupGuideSteps,
} from "@/components/admin/setup-guide";
import { cn } from "@/lib/utils";

export type PlausibleHosting = "self" | "cloud";

/** `<b>` and `<code>` in the guide's messages. */
export const guideTags = {
  b: (chunks: ReactNode) => (
    <strong className="font-medium text-foreground">{chunks}</strong>
  ),
  code: (chunks: ReactNode) => (
    <code className="rounded bg-background px-1 py-0.5 font-mono text-[11px] break-all text-foreground ring-1 ring-border">
      {chunks}
    </code>
  ),
};

/**
 * Each hosting's guide: its steps (`guide.<hosting>.step<n>`), the commands
 * one of them shows, its own page, and the failures its test can name
 * (`guide.fix.<reason>`). Commands are never translated, so they live here.
 */
const PLAUSIBLE_GUIDES: Record<
  PlausibleHosting,
  { steps: number; link: string; fixes: readonly string[] }
> = {
  self: {
    steps: 7,
    link: "https://github.com/plausible/community-edition",
    fixes: ["unreachable", "keyOrDomain", "notPlausible", "zero"],
  },
  cloud: {
    steps: 5,
    link: "https://plausible.io/register",
    fixes: ["plan", "keyOrDomain", "locked", "zero"],
  },
};

/** Community Edition's install, step by step. BASE_URL follows the address typed above. */
function selfHostedCode(server: string): Partial<Record<number, string>> {
  return {
    2: "git clone -b v3.2.1 --single-branch https://github.com/plausible/community-edition plausible-ce\ncd plausible-ce",
    3: [
      `echo "BASE_URL=${server || "https://analytics.yourdomain.com"}" >> .env`,
      'echo "SECRET_KEY_BASE=$(openssl rand -base64 48)" >> .env',
      'echo "HTTP_PORT=80" >> .env',
      'echo "HTTPS_PORT=443" >> .env',
    ].join("\n"),
    4: [
      "cat > compose.override.yml << EOF",
      "services:",
      "  plausible:",
      "    ports:",
      "      - 80:80",
      "      - 443:443",
      "EOF",
      "docker compose up -d",
    ].join("\n"),
  };
}

/**
 * How to get the Plausible the card is set to: running Community Edition on
 * your own server (free), or an account on Plausible Cloud (paid, and only
 * the Business plan lets Storify read the stats back). "If the test fails"
 * names what each failed test means for that hosting.
 *
 * `defaultOpen` is read once: the card keys the guide on the hosting and the
 * test state, so the steps fold away once it works.
 */
export function PlausibleSetupGuide({
  hosting,
  server,
  defaultOpen,
}: {
  hosting: PlausibleHosting;
  /** The self-hosted address as typed, for the install commands. */
  server: string;
  defaultOpen: Array<"setup" | "fix">;
}) {
  const t = useTranslations("admin.settings.analytics.guide");
  const tPlausible = useTranslations("admin.settings.analytics.plausible");
  const guide = PLAUSIBLE_GUIDES[hosting];
  const code = hosting === "self" ? selfHostedCode(server) : {};

  return (
    <SetupGuide defaultOpen={defaultOpen}>
      <SetupGuideSection
        value="setup"
        icon={BookOpen}
        title={
          <>
            {t(`${hosting}.title`)}
            <Badge
              variant="secondary"
              className={cn(
                "ml-1 text-[11px]",
                hosting === "self" &&
                  "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
              )}
            >
              {hosting === "self" ? tPlausible("free") : tPlausible("paid")}
            </Badge>
          </>
        }
      >
        <p className="text-xs leading-relaxed text-muted-foreground">
          {t.rich(`${hosting}.intro`, guideTags)}
        </p>
        {hosting === "cloud" ? (
          <dl className="divide-y rounded-md border bg-background text-xs">
            {(["planSmall", "planBusiness"] as const).map((plan) => (
              <div key={plan} className="flex flex-col gap-1 px-3 py-2.5 sm:flex-row sm:gap-4">
                <dt className="font-medium sm:w-40 sm:shrink-0">{t(`cloud.${plan}`)}</dt>
                <dd className="leading-relaxed text-muted-foreground">
                  {t(`cloud.${plan}Hint`)}
                </dd>
              </div>
            ))}
          </dl>
        ) : null}
        <SetupGuideSteps
          steps={Array.from({ length: guide.steps }, (_, index) => ({
            key: `${hosting}-${index + 1}`,
            text: t.rich(`${hosting}.step${index + 1}`, guideTags),
            code: code[index + 1],
          }))}
          copy={{ label: t("copy"), failed: t("copyFailed") }}
        />
        {hosting === "self" ? (
          <>
            <p className="text-xs leading-relaxed text-muted-foreground">
              {t("self.tip")}
            </p>
            <SetupGuideCaution>{t("self.caution")}</SetupGuideCaution>
          </>
        ) : null}
        <SetupGuideFooter
          link={{ href: guide.link, label: t(`${hosting}.link`) }}
          docs={t("docs")}
        />
      </SetupGuideSection>

      <SetupGuideSection value="fix" icon={LifeBuoy} title={t("fix.title")}>
        <dl className="divide-y rounded-md border bg-background text-xs">
          {guide.fixes.map((fix) => (
            <div key={fix} className="flex flex-col gap-1 px-3 py-2.5 sm:flex-row sm:gap-4">
              <dt className="font-medium sm:w-48 sm:shrink-0">{t(`fix.${fix}`)}</dt>
              <dd className="leading-relaxed text-muted-foreground">
                {t(`fix.${fix}Hint`)}
              </dd>
            </div>
          ))}
        </dl>
      </SetupGuideSection>
    </SetupGuide>
  );
}

export const PIXEL_IDS = ["ga", "gtm", "meta", "tiktok"] as const;
export type PixelId = (typeof PIXEL_IDS)[number];

/** Each pixel's guide: how many steps (`guide.pixels.<id>.step<n>`) and its console. */
const PIXEL_GUIDES: Record<PixelId, { steps: number; link: string }> = {
  ga: { steps: 4, link: "https://analytics.google.com" },
  gtm: { steps: 4, link: "https://tagmanager.google.com" },
  meta: { steps: 5, link: "https://business.facebook.com/events_manager2" },
  tiktok: { steps: 4, link: "https://ads.tiktok.com" },
};

/**
 * Where each tracking ID is found, one provider at a time. Every guide ends
 * the same way the store works: paste the ID, skip the provider's "install
 * the code" step, because the storefront adds the tag itself.
 */
export function PixelSetupGuide({ defaultOpen }: { defaultOpen: boolean }) {
  const t = useTranslations("admin.settings.analytics");
  const [picked, setPicked] = useState<PixelId>("ga");
  const guide = PIXEL_GUIDES[picked];

  return (
    <SetupGuide defaultOpen={defaultOpen ? ["setup"] : []}>
      <SetupGuideSection value="setup" icon={BookOpen} title={t("guide.pixels.title")}>
        <div
          role="radiogroup"
          aria-label={t("guide.pixels.provider")}
          className="flex flex-wrap items-center gap-1.5"
        >
          {PIXEL_IDS.map((id) => {
            const on = id === picked;
            return (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => setPicked(id)}
                className={cn(
                  "h-7 rounded-full border px-3 text-xs font-medium transition-colors",
                  on
                    ? "border-primary bg-primary/10 text-primary"
                    : "bg-background text-muted-foreground hover:text-foreground",
                )}
              >
                {t(`pixels.${id}.label`)}
              </button>
            );
          })}
        </div>
        <SetupGuideSteps
          steps={Array.from({ length: guide.steps }, (_, index) => ({
            key: `${picked}-${index + 1}`,
            text: t.rich(`guide.pixels.${picked}.step${index + 1}`, guideTags),
          }))}
        />
        <SetupGuideCaution>{t(`guide.pixels.${picked}.caution`)}</SetupGuideCaution>
        <SetupGuideFooter
          link={{ href: guide.link, label: t(`guide.pixels.${picked}.link`) }}
          docs={t("guide.docs")}
        />
      </SetupGuideSection>
    </SetupGuide>
  );
}
