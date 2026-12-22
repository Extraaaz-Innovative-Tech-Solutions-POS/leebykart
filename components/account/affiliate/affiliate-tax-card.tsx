"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { AlertCircle, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { CountrySelect } from "@/components/common/country-multi-select";
import { AffiliateCard, AffiliateChip } from "@/components/account/affiliate/affiliate-ui";
import { AffiliateTaxDocumentUploadField } from "@/components/account/affiliate/affiliate-tax-document-upload-field";
import type { AffiliateWorkspaceData } from "@/components/account/affiliate/affiliate-types";
import { maskedTail, taxFormTypesFor, type AffiliateTaxFormType } from "@/lib/affiliate/account-view";

function regionName(code: string, locale: string): string {
  try {
    return new Intl.DisplayNames([locale], { type: "region" }).of(code.toUpperCase()) ?? code;
  } catch {
    return code;
  }
}

/**
 * Tax information (P4-2), only while the store asks for it before paying.
 * What the affiliate sees follows where the submission is: a form to fill,
 * a read-only summary while it is reviewed, one line once it is verified, and
 * the reviewer's note with a way back into the form if it was not accepted.
 */
export function AffiliateTaxCard({
  data,
  onSubmitted,
}: {
  data: AffiliateWorkspaceData;
  onSubmitted: () => void;
}) {
  const t = useTranslations("affiliate.account.tax");
  const locale = useLocale();
  const { tax } = data;

  const [editing, setEditing] = useState(false);
  const [country, setCountry] = useState(tax.country ?? "");
  const [legalName, setLegalName] = useState(tax.legalName ?? "");
  const [pickedFormType, setFormType] = useState<AffiliateTaxFormType>(tax.formType ?? "intl_w8ben");
  const [taxId, setTaxId] = useState(tax.taxId ?? "");
  const [documentKey, setDocumentKey] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // The country decides which forms exist; a pick the new country does not offer falls to its first.
  const formTypes = taxFormTypesFor(country || "XX");
  const formType = formTypes.includes(pickedFormType) ? pickedFormType : formTypes[0];

  const showForm = tax.status === "not_submitted" || (tax.status === "rejected" && editing);

  const submit = async () => {
    setSaving(true);
    setError(null);
    try {
      const response = await fetch("/api/affiliate/tax", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ country, legalName, formType, taxId, documentKey }),
      });
      const json = await response.json().catch(() => null);
      if (!response.ok || !json?.success) {
        setError(json?.code === "VALIDATION_ERROR" ? t("genericError") : json?.message || t("genericError"));
        return;
      }
      setEditing(false);
      onSubmitted();
    } catch {
      setError(t("genericError"));
    } finally {
      setSaving(false);
    }
  };

  const chip =
    tax.status === "verified" ? (
      <AffiliateChip tone="success">{t("verifiedChip")}</AffiliateChip>
    ) : tax.status === "submitted" ? (
      <AffiliateChip tone="pending">{t("underReview")}</AffiliateChip>
    ) : tax.status === "rejected" ? (
      <AffiliateChip tone="danger">{t("needsChanges")}</AffiliateChip>
    ) : (
      <AffiliateChip tone="pending">{t("required")}</AffiliateChip>
    );

  const description =
    tax.status === "submitted"
      ? t("reviewHint")
      : tax.status === "not_submitted"
        ? t("description")
        : undefined;

  return (
    <AffiliateCard title={t("title")} description={description} action={chip}>
      {tax.status === "verified" ? (
        <p className="flex items-center gap-2 text-sm leading-5">
          <Check className="size-4 shrink-0 text-green-700 dark:text-green-400" aria-hidden />
          {t("verified")}
        </p>
      ) : null}

      {tax.status === "submitted" ? (
        <dl className="grid grid-cols-[110px_minmax(0,1fr)] gap-x-3 gap-y-2.5 text-sm leading-5">
          <dt className="text-muted-foreground">{t("legalName")}</dt>
          <dd className="font-medium">{tax.legalName}</dd>
          <dt className="text-muted-foreground">{t("country")}</dt>
          <dd className="font-medium">{tax.country ? regionName(tax.country, locale) : ""}</dd>
          <dt className="text-muted-foreground">{t("formType")}</dt>
          <dd className="font-medium">{tax.formType ? t(`formTypes.${tax.formType}`) : ""}</dd>
          <dt className="text-muted-foreground">{t("taxId")}</dt>
          <dd className="font-medium tabular-nums">{maskedTail(tax.taxId)}</dd>
          {tax.hasDocument ? (
            <>
              <dt className="text-muted-foreground">{t("document")}</dt>
              <dd className="flex items-center gap-2 font-medium">
                <Check className="size-4 shrink-0 text-green-700 dark:text-green-400" aria-hidden />
                {t("uploaded")}
              </dd>
            </>
          ) : null}
        </dl>
      ) : null}

      {tax.status === "rejected" && !editing ? (
        <>
          <div className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-3 text-[13px] leading-5 text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">
            <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
            <p>
              <b className="font-semibold">{t("rejected")}</b>
              {tax.note ? (
                <>
                  <br />
                  {tax.note}
                </>
              ) : null}
            </p>
          </div>
          <Button type="button" variant="outline" className="mt-4 h-11 sm:h-9" onClick={() => setEditing(true)}>
            {t("update")}
          </Button>
        </>
      ) : null}

      {showForm ? (
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="tax-country">{t("country")}</Label>
              <CountrySelect
                id="tax-country"
                value={country}
                onChange={setCountry}
                valueFormat="code"
                restrictToAvailableCountries={false}
                triggerClassName="h-11 w-full sm:h-10"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="tax-legalName">{t("legalName")}</Label>
              <Input
                id="tax-legalName"
                value={legalName}
                onChange={(event) => setLegalName(event.target.value)}
                autoComplete="name"
                className="h-11 sm:h-10"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="tax-formType">{t("formType")}</Label>
              <NativeSelect
                id="tax-formType"
                value={formType}
                disabled={formTypes.length === 1}
                onChange={(event) => setFormType(event.target.value as AffiliateTaxFormType)}
                className="h-11 w-full sm:h-10"
              >
                {formTypes.map((value) => (
                  <option key={value} value={value}>
                    {t(`formTypes.${value}`)}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="tax-taxId">{t("taxId")}</Label>
              <Input
                id="tax-taxId"
                value={taxId}
                onChange={(event) => setTaxId(event.target.value)}
                autoComplete="off"
                className="h-11 sm:h-10"
              />
            </div>
          </div>

          <AffiliateTaxDocumentUploadField
            label={t("document")}
            hint={t("documentHint")}
            uploadingLabel={t("uploading")}
            uploadLabel={t("uploadDocument")}
            tooLargeMessage={t("documentTooLarge")}
            uploadFailedMessage={t("documentUploadFailed")}
            value={documentKey}
            onChange={setDocumentKey}
            disabled={saving}
          />

          {error ? <p className="text-sm text-destructive">{error}</p> : null}

          <div className="flex flex-wrap items-center gap-3 pt-2">
            <Button
              type="button"
              size="lg"
              className="h-11 w-full sm:h-10 sm:w-auto"
              onClick={submit}
              disabled={saving || !country || !legalName.trim() || !taxId.trim() || !documentKey}
            >
              {t("submitForReview")}
            </Button>
            {tax.status === "rejected" ? (
              <Button type="button" variant="ghost" className="h-11 sm:h-10" onClick={() => setEditing(false)}>
                {t("cancel")}
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
    </AffiliateCard>
  );
}
