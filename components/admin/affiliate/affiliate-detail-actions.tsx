"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Ban, Pencil, RotateCcw, ShieldOff, Users } from "lucide-react";
import { useRouter } from "@/hooks/use-locale-navigation";
import { Button } from "@/components/ui/button";
import { CustomRateDialog } from "@/components/admin/affiliate/custom-rate-dialog";
import { GroupDialog } from "@/components/admin/affiliate/group-dialog";
import {
  AffiliateDecisionDialog,
  type AffiliateDecision,
} from "@/components/admin/affiliate/affiliate-decision-dialog";
import type { AdminAffiliateDetail } from "@/lib/affiliate/affiliate-admin-detail";

export function AffiliateDetailActions({ affiliate }: { affiliate: AdminAffiliateDetail }) {
  const t = useTranslations("admin.affiliatesPage.actions");
  const router = useRouter();
  const [rateDialog, setRateDialog] = useState(false);
  const [groupDialog, setGroupDialog] = useState(false);
  const [decision, setDecision] = useState<AffiliateDecision | null>(null);

  const summary = { _id: affiliate._id, name: affiliate.name, email: affiliate.email, customRate: affiliate.customRate, group: affiliate.group };
  const groupSummary = { _id: affiliate._id, name: affiliate.name, email: affiliate.email, group: affiliate.group, customRate: affiliate.customRate };

  return (
    <div className="flex flex-wrap items-center gap-2">
      {affiliate.status === "approved" ? (
        <Button variant="outline" size="sm" onClick={() => setDecision("suspend")}>
          <ShieldOff className="mr-1.5 h-4 w-4" />
          {t("suspend")}
        </Button>
      ) : affiliate.status === "suspended" || affiliate.status === "banned" ? (
        <Button variant="outline" size="sm" onClick={() => setDecision("reinstate")}>
          <RotateCcw className="mr-1.5 h-4 w-4" />
          {t("reinstate")}
        </Button>
      ) : null}
      {affiliate.status !== "banned" ? (
        <Button variant="destructive" size="sm" onClick={() => setDecision("ban")}>
          <Ban className="mr-1.5 h-4 w-4" />
          {t("ban")}
        </Button>
      ) : null}
      <Button variant="outline" size="sm" onClick={() => setRateDialog(true)}>
        <Pencil className="mr-1.5 h-4 w-4" />
        {t("customRate")}
      </Button>
      <Button variant="outline" size="sm" onClick={() => setGroupDialog(true)}>
        <Users className="mr-1.5 h-4 w-4" />
        {t("group")}
      </Button>

      <CustomRateDialog
        affiliate={rateDialog ? summary : null}
        onOpenChange={(open) => setRateDialog(open)}
        onSaved={() => router.refresh()}
      />
      <GroupDialog
        affiliate={groupDialog ? groupSummary : null}
        onOpenChange={(open) => setGroupDialog(open)}
        onSaved={() => router.refresh()}
      />
      <AffiliateDecisionDialog
        affiliate={decision ? summary : null}
        decision={decision}
        onOpenChange={(open) => !open && setDecision(null)}
        onDecided={() => router.refresh()}
      />
    </div>
  );
}
