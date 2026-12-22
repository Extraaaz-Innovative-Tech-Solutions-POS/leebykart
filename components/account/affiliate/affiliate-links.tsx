"use client";

import { useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Info, MoreHorizontal, Pencil, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { toast } from "@/components/ui/toast-notification";
import {
  AffiliateCard,
  AffiliateChip,
  CopyButton,
  SegmentedControl,
} from "@/components/account/affiliate/affiliate-ui";
import type {
  AffiliateCampaignCode,
  AffiliateWorkspaceData,
} from "@/components/account/affiliate/affiliate-types";
import { affiliateLinkTarget } from "@/lib/affiliate/account-view";
import { cn } from "@/lib/utils";

const SEARCH_DEBOUNCE_MS = 250;

type ProductOption = { value: string; label: string; extraRatePercent?: number };

/** A link to any page, or to one product — the product kind shows which sellers pay extra. */
function CreateLinkCard({ mainCode }: { mainCode: NonNullable<AffiliateWorkspaceData["mainCode"]> }) {
  const t = useTranslations("affiliate.account.approved.linkGenerator");
  const tw = useTranslations("affiliate.account.workspace.link");
  const tl = useTranslations("affiliate.account.workspace.links.create");
  const [mode, setMode] = useState<"url" | "product">("url");
  const [url, setUrl] = useState("");
  const [productOptions, setProductOptions] = useState<ProductOption[]>([]);
  const [productValue, setProductValue] = useState("");
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const searchProducts = (query: string) => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(async () => {
      try {
        const response = await fetch(
          `/api/affiliate/products${query ? `?search=${encodeURIComponent(query)}` : ""}`,
        );
        const json = await response.json().catch(() => null);
        setProductOptions(Array.isArray(json?.data) ? json.data : []);
      } catch {
        // A failed search just leaves the list as it was.
      }
    }, SEARCH_DEBOUNCE_MS);
  };

  useEffect(() => {
    searchProducts("");
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, []);

  const target =
    mode === "url"
      ? affiliateLinkTarget(url, window.location.origin)
      : productValue
        ? affiliateLinkTarget(productValue, window.location.origin)
        : ({ kind: "empty" } as const);
  const resultLink =
    target.kind === "path" ? `${mainCode.shareLink}?to=${encodeURIComponent(target.path)}` : "";
  const selectedProduct = productOptions.find((option) => option.value === productValue);
  const extraRate = mode === "product" ? (selectedProduct?.extraRatePercent ?? 0) : 0;

  return (
    <AffiliateCard title={t("title")} description={tl("description")}>
      <SegmentedControl
        value={mode}
        onChange={setMode}
        label={t("title")}
        options={[
          { value: "url", label: t("modeUrl") },
          { value: "product", label: t("modeProduct") },
        ]}
        fullWidthOnMobile
      />

      <div className="mt-3">
        {mode === "url" ? (
          <>
            <Input
              value={url}
              onChange={(event) => setUrl(event.target.value)}
              placeholder={t("urlPlaceholder")}
              aria-label={t("urlPlaceholder")}
              aria-invalid={target.kind === "invalid" || undefined}
              className="h-11 sm:h-10"
            />
            {target.kind === "invalid" ? (
              <p className="mt-2 text-[13px] leading-5 text-destructive">{tl("notOnStore")}</p>
            ) : null}
          </>
        ) : (
          <SearchableSelect
            options={productOptions.map((option) => ({
              ...option,
              icon:
                option.extraRatePercent && option.extraRatePercent > 0 ? (
                  <AffiliateChip tone="success">{t("extraBadge", { rate: option.extraRatePercent })}</AffiliateChip>
                ) : undefined,
            }))}
            value={productValue}
            onValueChange={setProductValue}
            onSearch={searchProducts}
            ariaLabel={t("productPlaceholder")}
            placeholder={t("productPlaceholder")}
            searchPlaceholder={t("productSearchPlaceholder")}
            emptyText={t("productEmpty")}
            className="h-11 w-full sm:h-10"
          />
        )}
      </div>

      {resultLink ? (
        <div className="mt-5">
          <p className="mb-1.5 text-[13px] leading-5 text-muted-foreground">{tl("yourLink")}</p>
          <div className="flex flex-wrap gap-2">
            <Input
              readOnly
              value={resultLink}
              aria-label={tl("yourLink")}
              onFocus={(event) => event.currentTarget.select()}
              className="h-11 min-w-0 flex-[1_1_240px] bg-muted/40 font-mono text-[13px] sm:h-10"
            />
            <CopyButton
              value={resultLink}
              label={tw("copyLink")}
              variant="default"
              size="lg"
              className="h-11 w-full sm:h-10 sm:w-auto"
            />
          </div>
          {extraRate > 0 ? (
            <p className="mt-2.5 flex items-start gap-2 text-xs leading-[18px] text-muted-foreground">
              <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              {tl("extraHint", { rate: extraRate })}
            </p>
          ) : null}
        </div>
      ) : null}
    </AffiliateCard>
  );
}

/**
 * The affiliate's own coupon code: it works with no link at all, so it is the
 * only thing that credits a sale from another device or an app. Absent while
 * the store has the feature off.
 */
function CouponCard({
  coupon,
  settings,
  onChanged,
}: {
  coupon: AffiliateWorkspaceData["coupon"];
  settings: AffiliateWorkspaceData["affiliateCoupon"];
  onChanged: () => void;
}) {
  const t = useTranslations("affiliate.account.approved.coupon");
  const tw = useTranslations("affiliate.account.workspace.link");
  const tl = useTranslations("affiliate.account.workspace.links.coupon");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!settings.enabled) return null;

  const create = async () => {
    setCreating(true);
    setError(null);
    try {
      const response = await fetch("/api/affiliate/coupon", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const json = await response.json().catch(() => null);
      if (!response.ok || !json?.success) throw new Error(json?.message || t("createFailed"));
      toast.success(t("created"));
      onChanged();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t("createFailed"));
    } finally {
      setCreating(false);
    }
  };

  if (!coupon) {
    return (
      <AffiliateCard title={t("title")} description={t("intro", { percent: settings.percent })}>
        {error ? <p className="mb-3 text-sm text-destructive">{error}</p> : null}
        <Button type="button" className="h-11 sm:h-10" onClick={create} disabled={creating}>
          {t("create")}
        </Button>
      </AffiliateCard>
    );
  }

  return (
    <AffiliateCard title={t("title")} description={tl("description", { percent: coupon.percent })}>
      <div className="flex flex-wrap items-center gap-3">
        <p className="rounded-[10px] bg-primary/10 px-3.5 py-2 font-mono text-xl leading-7 font-bold tracking-[0.04em] text-store-link">
          {coupon.code}
        </p>
        {coupon.status === "disabled" ? <AffiliateChip tone="muted">{t("disabledStatus")}</AffiliateChip> : null}
        <CopyButton value={coupon.code} label={tw("copyCode")} className="h-11 sm:h-9" />
      </div>
    </AffiliateCard>
  );
}

function CampaignCodeRow({
  code,
  onChanged,
}: {
  code: AffiliateCampaignCode;
  onChanged: () => void;
}) {
  const t = useTranslations("affiliate.account.approved.campaignCodes");
  const tw = useTranslations("affiliate.account.workspace.link");
  const tl = useTranslations("affiliate.account.workspace.links.codes");
  const td = useTranslations("account.affiliate.dashboard");
  const locale = useLocale();
  const [renaming, setRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState("");
  const [confirmDisable, setConfirmDisable] = useState(false);
  const [busy, setBusy] = useState(false);
  const disabled = code.status !== "active";

  const request = async (init: RequestInit, failed: string) => {
    const response = await fetch(`/api/affiliate/codes/${code.id}`, init);
    const json = await response.json().catch(() => null);
    if (!response.ok || !json?.success) throw new Error(json?.message || failed);
  };

  const rename = async () => {
    const label = renameValue.trim();
    if (!label) return;
    setBusy(true);
    try {
      await request(
        { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ label }) },
        t("renameFailed"),
      );
      setRenaming(false);
      toast.success(t("renamed"));
      onChanged();
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : t("renameFailed"));
    } finally {
      setBusy(false);
    }
  };

  const disable = async () => {
    setBusy(true);
    try {
      await request({ method: "DELETE" }, t("disableFailed"));
      setConfirmDisable(false);
      toast.success(t("disabled"));
      onChanged();
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : t("disableFailed"));
    } finally {
      setBusy(false);
    }
  };

  const number = (value: number) => value.toLocaleString(locale);

  return (
    <li className="border-t px-5 py-3.5 sm:px-6">
      {renaming ? (
        <div className="flex flex-wrap items-center gap-2">
          <Input
            value={renameValue}
            onChange={(event) => setRenameValue(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") void rename();
              if (event.key === "Escape") setRenaming(false);
            }}
            aria-label={t("rename")}
            className="h-11 min-w-0 flex-1 sm:h-10"
            autoFocus
          />
          <Button type="button" className="h-11 sm:h-10" onClick={rename} disabled={busy || !renameValue.trim()}>
            {t("save")}
          </Button>
          <Button type="button" variant="ghost" className="h-11 sm:h-10" onClick={() => setRenaming(false)}>
            {t("cancel")}
          </Button>
        </div>
      ) : (
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 sm:flex sm:gap-4">
          <div className="min-w-0 sm:order-1 sm:flex-1">
            <p className={cn("text-sm leading-5 font-medium break-words sm:truncate", disabled && "text-muted-foreground")}>
              {code.label || code.code}
            </p>
            <p className="truncate font-mono text-xs leading-[18px] text-muted-foreground">{code.code}</p>
          </div>

          <div className="justify-self-end sm:order-3 sm:w-[84px] sm:justify-self-auto">
            <AffiliateChip tone={disabled ? "muted" : "success"}>
              {disabled ? t("disabledStatus") : t("active")}
            </AffiliateChip>
          </div>

          {/* A second line on a phone — the numbers, and the actions beside them while there is room.
              On a wide screen it dissolves into the row, the table head naming the number columns. */}
          <div className="col-span-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 sm:contents">
            <dl className={cn("flex gap-5 text-sm sm:contents", disabled && "text-muted-foreground")}>
              <div className="flex items-baseline gap-1.5 sm:order-2 sm:block sm:w-16 sm:text-end">
                <dt className="text-xs text-muted-foreground sm:sr-only">{td("clicks")}</dt>
                <dd className="tabular-nums">{number(code.stats.clicks)}</dd>
              </div>
              <div className="flex items-baseline gap-1.5 sm:order-2 sm:block sm:w-16 sm:text-end">
                <dt className="text-xs text-muted-foreground sm:sr-only">{td("orders")}</dt>
                <dd className="tabular-nums">{number(code.stats.orders)}</dd>
              </div>
            </dl>

            <div className="ms-auto flex items-center gap-1 sm:order-4 sm:w-[152px] sm:justify-end">
              {!disabled ? (
                <>
                  <CopyButton value={code.shareLink} label={tw("copyLink")} className="h-11 sm:h-8" />
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button type="button" variant="ghost" size="icon" className="size-11 sm:size-8" aria-label={tl("moreActions")}>
                        <MoreHorizontal aria-hidden />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem
                        onSelect={() => {
                          setRenameValue(code.label || "");
                          setRenaming(true);
                        }}
                      >
                        <Pencil aria-hidden />
                        {t("rename")}
                      </DropdownMenuItem>
                      <DropdownMenuItem variant="destructive" onSelect={() => setConfirmDisable(true)}>
                        <Trash2 aria-hidden />
                        {t("disable")}
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </>
              ) : null}
            </div>
          </div>
        </div>
      )}
      <ConfirmDialog
        open={confirmDisable}
        onOpenChange={setConfirmDisable}
        onConfirm={disable}
        type="danger"
        title={tl("disableTitle")}
        description={tl("disableBody", { code: code.code })}
        confirmText={t("disable")}
        cancelText={t("cancel")}
        loading={busy}
      />
    </li>
  );
}

function CampaignCodesCard({
  codes,
  max,
  onChanged,
}: {
  codes: AffiliateCampaignCode[];
  max: number;
  onChanged: () => void;
}) {
  const t = useTranslations("affiliate.account.approved.campaignCodes");
  const tl = useTranslations("affiliate.account.workspace.links.codes");
  const td = useTranslations("account.affiliate.dashboard");
  const [label, setLabel] = useState("");
  const [creating, setCreating] = useState(false);
  // A disabled code stays in the list but no longer takes one of the slots.
  const activeCount = codes.filter((code) => code.status === "active").length;

  const create = async () => {
    const trimmed = label.trim();
    if (!trimmed) return;
    setCreating(true);
    try {
      const response = await fetch("/api/affiliate/codes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ label: trimmed }),
      });
      const json = await response.json().catch(() => null);
      if (!response.ok || !json?.success) throw new Error(json?.message || t("createFailed"));
      setLabel("");
      toast.success(t("created"));
      onChanged();
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : t("createFailed"));
    } finally {
      setCreating(false);
    }
  };

  return (
    <AffiliateCard
      title={t("title")}
      description={tl("description")}
      action={
        <span className="text-[13px] leading-6 whitespace-nowrap text-muted-foreground">
          {tl("count", { count: activeCount, max })}
        </span>
      }
      flush
    >
      {codes.length === 0 ? (
        <p className="border-t px-5 py-4 text-sm text-muted-foreground sm:px-6">{t("empty")}</p>
      ) : (
        <>
          {/* Column names for a table that is only a table on a wide screen. */}
          <div className="hidden items-center gap-4 border-t bg-muted/40 px-6 py-2 text-xs font-medium text-muted-foreground sm:flex">
            <span className="flex-1">{tl("campaign")}</span>
            <span className="w-16 text-end">{td("clicks")}</span>
            <span className="w-16 text-end">{td("orders")}</span>
            <span className="w-[84px]" />
            <span className="w-[152px]" />
          </div>
          <ul>
            {codes.map((code) => (
              <CampaignCodeRow key={code.id} code={code} onChanged={onChanged} />
            ))}
          </ul>
        </>
      )}

      {activeCount < max ? (
        <div className="flex flex-wrap items-center gap-2 border-t px-5 py-4 sm:px-6">
          <Input
            value={label}
            onChange={(event) => setLabel(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") void create();
            }}
            placeholder={t("newLabelPlaceholder")}
            aria-label={tl("labelAria")}
            maxLength={80}
            className="h-11 min-w-0 flex-[1_1_200px] sm:h-10"
          />
          <Button
            type="button"
            size="lg"
            className="h-11 w-full sm:h-10 sm:w-auto"
            onClick={create}
            disabled={creating || !label.trim()}
          >
            <Plus aria-hidden />
            {t("add")}
          </Button>
        </div>
      ) : null}
    </AffiliateCard>
  );
}

export function AffiliateLinks({
  data,
  onChanged,
}: {
  data: AffiliateWorkspaceData;
  onChanged: () => void;
}) {
  const showCoupon = data.affiliateCoupon.enabled;

  return (
    <div className="space-y-5 sm:space-y-6">
      <div className="grid items-start gap-5 sm:gap-6 lg:grid-cols-12">
        {data.mainCode ? (
          <div className={showCoupon ? "lg:col-span-7" : "lg:col-span-12"}>
            <CreateLinkCard mainCode={data.mainCode} />
          </div>
        ) : null}
        {showCoupon ? (
          <div className={data.mainCode ? "lg:col-span-5" : "lg:col-span-12"}>
            <CouponCard coupon={data.coupon} settings={data.affiliateCoupon} onChanged={onChanged} />
          </div>
        ) : null}
      </div>
      <CampaignCodesCard codes={data.campaignCodes} max={data.maxCampaignCodes} onChanged={onChanged} />
    </div>
  );
}
