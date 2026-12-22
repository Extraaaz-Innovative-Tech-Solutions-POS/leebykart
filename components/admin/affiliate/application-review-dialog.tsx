"use client";

import { useState } from "react";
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
import { Separator } from "@/components/ui/separator";
import { apiClient, ApiClientError } from "@/lib/api/client";
import type { AdminAffiliateApplicationItem } from "@/lib/affiliate/affiliate-admin-list";

function Field({ label, value }: { label: string; value: string | null | undefined }) {
  return (
    <div className="space-y-0.5">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <p className="text-sm">{value || "—"}</p>
    </div>
  );
}

/**
 * The Applications tab's review dialog: the whole application, then
 * approve/reject with a note — both through P1-1's
 * `POST /api/admin/affiliates/[id]/decide`.
 */
export function ApplicationReviewDialog({
  application,
  onOpenChange,
  onDecided,
}: {
  application: AdminAffiliateApplicationItem | null;
  onOpenChange: (open: boolean) => void;
  onDecided: () => void;
}) {
  const t = useTranslations("admin.affiliatesPage.applicationDialog");
  const tChannel = useTranslations("affiliate.account.apply.channelTypes");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState<"approve" | "reject" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const decide = async (decision: "approve" | "reject") => {
    if (!application) return;
    if (decision === "reject" && !note.trim()) {
      setError(t("rejectNoteRequired"));
      return;
    }
    setSaving(decision);
    setError(null);
    try {
      await apiClient.post(`/api/admin/affiliates/${application._id}/decide`, {
        action: decision,
        note: note.trim() || undefined,
      });
      onDecided();
      onOpenChange(false);
      setNote("");
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : t("genericError"));
    } finally {
      setSaving(null);
    }
  };

  const isPending = application?.status === "pending";

  return (
    <Dialog open={application != null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>
            {application ? `${application.name || application.email} · ${application.email}` : null}
          </DialogDescription>
        </DialogHeader>

        {application ? (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <Field label={t("website")} value={application.application.website} />
              <Field label={t("country")} value={application.application.country} />
            </div>
            <div className="space-y-0.5">
              <p className="text-xs font-medium text-muted-foreground">{t("channels")}</p>
              {application.application.channels.length === 0 ? (
                <p className="text-sm">—</p>
              ) : (
                <ul className="space-y-1">
                  {application.application.channels.map((channel, index) => (
                    <li key={index} className="text-sm">
                      <span className="font-medium">{tChannel(channel.type)}</span>
                      {channel.url ? (
                        <>
                          {" · "}
                          <a
                            href={channel.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-primary hover:underline"
                          >
                            {channel.url}
                          </a>
                        </>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <Field label={t("plan")} value={application.application.plan} />
            <Field
              label={t("termsAccepted")}
              value={
                application.application.acceptedAt
                  ? new Date(application.application.acceptedAt).toLocaleString()
                  : null
              }
            />
            {application.review?.note ? (
              <>
                <Separator />
                <Field label={t("previousNote")} value={application.review.note} />
              </>
            ) : null}

            {isPending ? (
              <>
                <Separator />
                <div className="space-y-2">
                  <p className="text-sm font-medium">{t("noteLabel")}</p>
                  <Textarea
                    value={note}
                    maxLength={500}
                    placeholder={t("notePlaceholder")}
                    disabled={saving != null}
                    onChange={(event) => setNote(event.target.value)}
                    rows={3}
                  />
                </div>
              </>
            ) : null}
            {error ? <p className="text-destructive text-sm">{error}</p> : null}
          </div>
        ) : null}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving != null}>
            {t("close")}
          </Button>
          {isPending ? (
            <>
              <Button
                variant="destructive"
                onClick={() => decide("reject")}
                disabled={saving != null}
              >
                {t("reject")}
              </Button>
              <Button onClick={() => decide("approve")} disabled={saving != null}>
                {t("approve")}
              </Button>
            </>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
