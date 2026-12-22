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
import type { AdminAffiliateListItem } from "@/lib/affiliate/affiliate-admin-list";

export type AffiliateDecision = "approve" | "reject" | "suspend" | "ban" | "reinstate";

const NOTE_REQUIRED: AffiliateDecision[] = ["reject", "suspend", "ban"];
const NOTE_MAX_LENGTH = 500;

/**
 * Approve / reject / suspend / ban / reinstate — one dialog for every
 * decision the Applications and Affiliates tabs make, all through P1-1's
 * `POST /api/admin/affiliates/[id]/decide` (`{ action, note? }`).
 */
export function AffiliateDecisionDialog({
  affiliate,
  decision,
  onOpenChange,
  onDecided,
}: {
  affiliate: Pick<AdminAffiliateListItem, "_id" | "name" | "email"> | null;
  decision: AffiliateDecision | null;
  onOpenChange: (open: boolean) => void;
  onDecided: () => void;
}) {
  const t = useTranslations("admin.affiliatesPage.decisionDialog");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setNote("");
    setError(null);
  }, [affiliate, decision]);

  if (!decision) return null;
  const noteRequired = NOTE_REQUIRED.includes(decision);
  const isDestructive = decision === "reject" || decision === "ban" || decision === "suspend";

  const handleConfirm = async () => {
    if (!affiliate) return;
    if (noteRequired && !note.trim()) {
      setError(t("noteRequired"));
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await apiClient.post(`/api/admin/affiliates/${affiliate._id}/decide`, {
        action: decision,
        note: note.trim() || undefined,
      });
      onDecided();
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : t("genericError"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={affiliate != null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t(`${decision}.title`)}</DialogTitle>
          <DialogDescription>
            {affiliate ? t(`${decision}.description`, { name: affiliate.name || affiliate.email }) : null}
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
            variant={isDestructive ? "destructive" : "default"}
            onClick={handleConfirm}
            disabled={saving}
          >
            {t(`${decision}.confirm`)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
