"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { CheckCircle2, FileText, XCircle } from "lucide-react";
import { useRouter } from "@/hooks/use-locale-navigation";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { apiClient, ApiClientError } from "@/lib/api/client";
import { affiliateTaxDocumentViewUrl } from "@/lib/affiliate/tax-documents";
import type { AdminAffiliateDetail } from "@/lib/affiliate/affiliate-admin-detail";

const STATUS_STYLE: Record<string, string> = {
  not_submitted: "bg-slate-100 text-slate-700 dark:bg-slate-500/20 dark:text-slate-300",
  submitted: "bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300",
  verified: "bg-green-100 text-green-800 dark:bg-green-500/20 dark:text-green-300",
  rejected: "bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300",
};

const NOTE_MAX_LENGTH = 500;

/** Verify or reject an affiliate's tax/KYC submission (P4-2) — only while `status` is "submitted". */
export function AffiliateTaxCard({
  affiliateId,
  tax,
  canManage,
}: {
  affiliateId: string;
  tax: AdminAffiliateDetail["tax"];
  canManage: boolean;
}) {
  const t = useTranslations("admin.affiliatesPage.tax");
  const router = useRouter();
  const [action, setAction] = useState<"verify" | "reject" | null>(null);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const canDecide = canManage && tax.status === "submitted";

  const handleConfirm = async () => {
    if (!action) return;
    if (action === "reject" && !note.trim()) {
      setError(t("noteRequired"));
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await apiClient.post(`/api/admin/affiliates/${affiliateId}/tax`, {
        action,
        note: note.trim() || undefined,
      });
      setAction(null);
      setNote("");
      router.refresh();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : t("genericError"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("title")}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <div className="flex justify-between">
          <span className="text-muted-foreground">{t("status")}</span>
          <span
            className={`inline-flex items-center gap-1.5 rounded-sm px-2 py-1 text-[12px] font-medium ${STATUS_STYLE[tax.status]}`}
          >
            {t(`statuses.${tax.status}`)}
          </span>
        </div>

        {tax.status === "not_submitted" ? (
          <p className="text-muted-foreground">{t("notSubmitted")}</p>
        ) : (
          <>
            <Separator />
            <div className="flex justify-between">
              <span className="text-muted-foreground">{t("country")}</span>
              <span className="font-medium">{tax.country || "—"}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">{t("legalName")}</span>
              <span className="font-medium">{tax.legalName || "—"}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">{t("formType")}</span>
              <span className="font-medium">{tax.formType ? t(`formTypes.${tax.formType}`) : "—"}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">{t("taxId")}</span>
              <span className="font-mono">{tax.taxId || "—"}</span>
            </div>
            {tax.documentKey ? (
              <div className="flex justify-between">
                <span className="text-muted-foreground">{t("document")}</span>
                <a
                  href={affiliateTaxDocumentViewUrl(tax.documentKey)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-primary hover:underline"
                >
                  <FileText className="h-3.5 w-3.5" />
                  {t("viewDocument")}
                </a>
              </div>
            ) : null}
            {tax.note ? (
              <>
                <Separator />
                <div>
                  <p className="text-xs font-medium text-muted-foreground">{t("reviewNote")}</p>
                  <p>{tax.note}</p>
                </div>
              </>
            ) : null}
          </>
        )}

        {canDecide ? (
          <>
            <Separator />
            <div className="flex gap-2">
              <Button size="sm" onClick={() => setAction("verify")}>
                <CheckCircle2 className="mr-1.5 h-4 w-4" />
                {t("verify")}
              </Button>
              <Button variant="destructive" size="sm" onClick={() => setAction("reject")}>
                <XCircle className="mr-1.5 h-4 w-4" />
                {t("reject")}
              </Button>
            </div>
          </>
        ) : null}
      </CardContent>

      <Dialog
        open={action != null}
        onOpenChange={(open) => {
          if (!open) {
            setAction(null);
            setNote("");
            setError(null);
          }
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{action ? t(`dialog.${action}.title`) : null}</DialogTitle>
            <DialogDescription>{action ? t(`dialog.${action}.description`) : null}</DialogDescription>
          </DialogHeader>
          {action === "reject" ? (
            <div className="space-y-2">
              <Textarea
                value={note}
                maxLength={NOTE_MAX_LENGTH}
                placeholder={t("notePlaceholder")}
                disabled={saving}
                onChange={(event) => setNote(event.target.value)}
                rows={3}
              />
            </div>
          ) : null}
          {error ? <p className="text-destructive text-sm">{error}</p> : null}
          <DialogFooter>
            <Button variant="outline" onClick={() => setAction(null)} disabled={saving}>
              {t("cancel")}
            </Button>
            <Button
              variant={action === "reject" ? "destructive" : "default"}
              onClick={handleConfirm}
              disabled={saving}
            >
              {action ? t(`dialog.${action}.confirm`) : null}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
