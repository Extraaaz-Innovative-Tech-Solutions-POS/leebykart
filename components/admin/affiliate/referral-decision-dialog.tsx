"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { apiClient, ApiClientError } from "@/lib/api/client";
import type { AdminReferralListItem } from "@/lib/affiliate/referrals-admin-list";

export type ReferralFraudDecisionAction = "approve" | "deny" | "revoke";

const NOTE_MAX_LENGTH = 500;

/**
 * Approve / deny a referral the fraud score put at "review", or revoke an
 * already-rewarded one (P2-3) — one dialog for the Referrals tab's row menu.
 * Approve/deny post `{ action, note? }` to
 * `POST /api/admin/affiliates/referrals/[id]/decide`, the same shape
 * `AffiliateDecisionDialog` posts for the Affiliates tab; revoke posts
 * `{ note? }` to `POST /api/admin/affiliates/referrals/[id]/revoke` instead.
 * A note is required on deny (the audit trail's reason), optional on
 * approve and revoke.
 */
export function ReferralDecisionDialog({
  referral,
  action,
  onOpenChange,
  onDecided,
}: {
  referral: Pick<AdminReferralListItem, "_id" | "referrerName" | "referrerEmail" | "friendLabel"> | null;
  action: ReferralFraudDecisionAction | null;
  onOpenChange: (open: boolean) => void;
  onDecided: () => void;
}) {
  const t = useTranslations("admin.affiliatesPage.referrals.decisionDialog");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setNote("");
    setError(null);
  }, [referral, action]);

  if (!action) return null;
  const noteRequired = action === "deny";

  const handleConfirm = async () => {
    if (!referral) return;
    if (noteRequired && !note.trim()) {
      setError(t("noteRequired"));
      return;
    }
    setSaving(true);
    setError(null);
    try {
      if (action === "revoke") {
        await apiClient.post(`/api/admin/affiliates/referrals/${referral._id}/revoke`, {
          note: note.trim() || undefined,
        });
      } else {
        await apiClient.post(`/api/admin/affiliates/referrals/${referral._id}/decide`, {
          action,
          note: note.trim() || undefined,
        });
      }
      onDecided();
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : t("genericError"));
    } finally {
      setSaving(false);
    }
  };

  const referrerLabel = referral?.referrerName || referral?.referrerEmail || "";

  return (
    <Dialog open={referral != null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t(`${action}.title`)}</DialogTitle>
          <DialogDescription>
            {referral
              ? t(`${action}.description`, { referrer: referrerLabel, friend: referral.friendLabel })
              : null}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-2">
          <Textarea
            value={note}
            maxLength={NOTE_MAX_LENGTH}
            placeholder={t("notePlaceholder")}
            disabled={saving}
            onChange={(event) => setNote(event.target.value)}
            rows={3}
          />
          {error ? <p className="text-destructive text-sm">{error}</p> : null}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
            {t("cancel")}
          </Button>
          <Button
            variant={action === "deny" || action === "revoke" ? "destructive" : "default"}
            onClick={handleConfirm}
            disabled={saving}
          >
            {t(`${action}.confirm`)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
