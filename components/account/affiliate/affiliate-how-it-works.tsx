"use client";

import { useLocale, useTranslations } from "next-intl";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { AffiliateStepper } from "@/components/account/affiliate/affiliate-stepper";
import { AffiliateCard } from "@/components/account/affiliate/affiliate-ui";
import { formatPolicyAmount } from "@/lib/affiliate/account-view";

interface HowItWorksProps {
  payoutDay: number;
  /** The store's minimum payout in `currency`; 0 when it sets none. */
  minimum: number;
  currency: string;
}

function Steps({ payoutDay, minimum, currency }: HowItWorksProps) {
  const t = useTranslations("affiliate.account.workspace.how");
  const locale = useLocale();

  return (
    <AffiliateStepper
      items={[
        {
          key: "order",
          label: t("step1"),
          description: t("step1Desc"),
          state: "plain",
          marker: "1",
        },
        {
          key: "approved",
          label: t("step2"),
          description: t("step2Desc"),
          state: "plain",
          marker: "2",
        },
        {
          key: "paid",
          label: t("step3"),
          description:
            minimum > 0
              ? t("step3Desc", {
                  day: payoutDay,
                  amount: formatPolicyAmount(minimum, currency, locale),
                })
              : t("step3DescNoMinimum", { day: payoutDay }),
          state: "plain",
          marker: "3",
        },
      ]}
    />
  );
}

/** The three steps from a sale to a payout, as a card — shown to an affiliate who has not earned anything yet. */
export function AffiliateHowItWorksCard(props: HowItWorksProps) {
  const t = useTranslations("affiliate.account.workspace.how");
  return (
    <AffiliateCard id="how" title={t("title")}>
      <Steps {...props} />
    </AffiliateCard>
  );
}

/** The same steps, opened from the page's header line at any time. */
export function AffiliateHowItWorksDialog({
  open,
  onOpenChange,
  ...props
}: HowItWorksProps & { open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useTranslations("affiliate.account.workspace.how");
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription className="sr-only">{t("title")}</DialogDescription>
        </DialogHeader>
        <Steps {...props} />
      </DialogContent>
    </Dialog>
  );
}
