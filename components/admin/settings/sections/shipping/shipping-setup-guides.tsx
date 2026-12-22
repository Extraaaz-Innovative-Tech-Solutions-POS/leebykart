"use client";

import { useTranslations } from "next-intl";
import { BookOpen } from "lucide-react";
import {
  SetupGuide,
  SetupGuideCaution,
  SetupGuideFooter,
  SetupGuideSection,
  SetupGuideSteps,
} from "@/components/admin/setup-guide";
import {
  CARRIER_PROVIDER_LABELS,
  type CarrierProvider,
} from "@/lib/shipping/carrier-config";
import { useClientValue } from "@/hooks/use-client-value";

/**
 * The setup guides of Settings → Shipping & Delivery, in the look of the
 * other settings guides (components/admin/setup-guide.tsx): at the foot of
 * the card or dialog whose fields the steps fill, open until the thing is
 * set up. `defaultOpen` is read once, so the guide a merchant is following
 * does not fold away under them the moment their first zone or token lands.
 *
 * Steps are `admin.settings.shipping.guide.<guide>.step<n>`; values that are
 * never translated (event names, crontab lines) live here.
 */

const DOCS = "docs/AUTOMATED_SHIPPING_CARRIERS.md";

const CARRIER_GUIDES: Record<
  CarrierProvider,
  { steps: number; code?: Partial<Record<number, string>>; link: string }
> = {
  shippo: {
    steps: 5,
    code: { 4: "track_updated, transaction_updated" },
    link: "https://portal.goshippo.com/api-config/api",
  },
  shiprocket: { steps: 5, link: "https://app.shiprocket.in" },
  steadfast: { steps: 4, link: "https://steadfast.com.bd" },
  delhivery: { steps: 4, link: "https://one.delhivery.com" },
};

/** Zones, rates and what everyone else pays: the Shipping rates card. */
export function RatesSetupGuide({ defaultOpen }: { defaultOpen: boolean }) {
  const t = useTranslations("admin.settings.shipping.guide.rates");
  return (
    <SetupGuide defaultOpen={defaultOpen ? ["setup"] : []}>
      <SetupGuideSection value="setup" icon={BookOpen} title={t("title")}>
        <SetupGuideSteps
          steps={[
            { key: "zone", text: t("step1") },
            { key: "rates", text: t("step2") },
            { key: "flat", text: t("step3") },
            { key: "elsewhere", text: t("step4") },
            { key: "processing", text: t("step5") },
          ]}
        />
        <SetupGuideCaution>{t("caution")}</SetupGuideCaution>
      </SetupGuideSection>
    </SetupGuide>
  );
}

/**
 * What a carrier needs before its first label, past its own credentials: the
 * sender's address and phone, boxes, a parcel sent by hand, and the two jobs
 * that automatic shipping and tracking run on.
 */
export function CarriersSetupGuide({ defaultOpen }: { defaultOpen: boolean }) {
  const t = useTranslations("admin.settings.shipping.guide");
  // The crontab lines name this store; only the browser knows its public host.
  const origin = useClientValue(
    () => window.location.origin,
    "https://your-store.example",
  );
  const cron = (schedule: string, job: string) =>
    `${schedule} curl -fsS -H "Authorization: Bearer YOUR_CRON_SECRET" ${origin}/api/cron/${job}`;

  return (
    <SetupGuide defaultOpen={defaultOpen ? ["setup"] : []}>
      <SetupGuideSection value="setup" icon={BookOpen} title={t("carriers.title")}>
        <SetupGuideSteps
          copy={{ label: t("copy"), failed: t("copyFailed") }}
          steps={[
            { key: "address", text: t("carriers.step1") },
            { key: "packages", text: t("carriers.step2") },
            { key: "connect", text: t("carriers.step3") },
            { key: "first", text: t("carriers.step4") },
            {
              key: "cron",
              text: t("carriers.step5"),
              code: [
                cron("* * * * *   ", "carrier-shipments"),
                cron("*/30 * * * *", "carrier-tracking"),
              ].join("\n"),
            },
          ]}
        />
        <SetupGuideFooter docs={t("docs", { path: DOCS })} />
      </SetupGuideSection>
    </SetupGuide>
  );
}

/** Where one carrier's keys come from and where its webhook goes. */
export function CarrierSetupGuide({
  provider,
  defaultOpen,
}: {
  provider: CarrierProvider;
  defaultOpen: boolean;
}) {
  const t = useTranslations("admin.settings.shipping.guide");
  const guide = CARRIER_GUIDES[provider];
  return (
    <SetupGuide defaultOpen={defaultOpen ? ["setup"] : []}>
      <SetupGuideSection
        value="setup"
        icon={BookOpen}
        title={t("carrierTitle", { carrier: CARRIER_PROVIDER_LABELS[provider] })}
      >
        <SetupGuideSteps
          steps={Array.from({ length: guide.steps }, (_, index) => ({
            key: `${provider}-${index + 1}`,
            text: t(`${provider}.step${index + 1}`),
            code: guide.code?.[index + 1],
          }))}
        />
        <SetupGuideCaution>{t(`${provider}.caution`)}</SetupGuideCaution>
        <SetupGuideFooter
          link={{ href: guide.link, label: t(`${provider}.link`) }}
          docs={t("docs", { path: DOCS })}
        />
      </SetupGuideSection>
    </SetupGuide>
  );
}
