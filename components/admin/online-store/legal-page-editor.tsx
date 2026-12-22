"use client";

import Link from "@/components/language/link";
import { useTranslations } from "next-intl";
import { useEffect, useMemo, useState } from "react";
import {
  ChevronDown,
  ExternalLink,
  Loader2,
  Plus,
  Save,
  Trash2,
} from "lucide-react";
import { toast } from "@/components/ui/toast-notification";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { RichTextEditor } from "@/components/ui/rich-text-editor-lazy";
import { AdminFormStickyHeader } from "@/components/admin/admin-form-sticky-header";
import { ContentPageEditorSkeleton } from "@/components/admin/online-store/online-store-skeletons";
import {
  SortableList,
  SortableRow,
} from "@/components/invoice-templates/editor/blocks/sortable-list";
import {
  CONTENT_PAGE_META,
  normalizeContentPagesSettings,
} from "@/lib/site-config/content-pages-config";
import {
  LEGAL_PAGE_LIMITS,
  legalSectionSuggestions,
  type LegalPageKey,
  type LegalPageSection,
  type LegalSectionSuggestion,
} from "@/lib/site-config/legal-pages";
import {
  resolveReturnPolicy,
  type ReturnPolicySettingsLike,
} from "@/lib/returns/return-policy";
import { returnPolicyCopyWarnings } from "@/lib/site-config/return-policy-copy";
import { ReturnCopyWarnings } from "@/components/admin/online-store/return-copy-warnings";
import { cn, isRecord } from "@/lib/utils";

type SettingsResponse = {
  success?: boolean;
  data?: {
    contentPages?: unknown;
    general?: { storeName?: unknown };
    orders?: ReturnPolicySettingsLike["orders"];
  };
};

/** What the builder edits; `updatedAt` and the derived HTML are the server's. */
interface LegalDraft {
  title: string;
  intro: string;
  sections: LegalPageSection[];
  showContact: boolean;
  visible: boolean;
}

const LABEL =
  "text-xs font-semibold uppercase tracking-[0.2em] text-muted-foreground";
const CARD =
  "rounded-sm border border-border bg-card p-4 shadow-[0_3px_14px_rgba(15,23,42,0.06)] md:p-6";

function readDraft(contentPages: unknown, pageKey: LegalPageKey) {
  const page = normalizeContentPagesSettings(contentPages)[pageKey];
  const draft: LegalDraft = {
    title: page.title,
    intro: page.intro,
    sections: page.sections,
    showContact: page.showContact,
    visible: page.visible,
  };
  return { draft, updatedAt: page.updatedAt };
}

function newSectionId(): string {
  return `section-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/**
 * Admin → Online Store → Pages → any legal page (Terms of Service, Privacy,
 * Return and Refund, Cookies, Accessibility, Affiliate Program Terms): the
 * page title and intro, then the sections as
 * one list — drag to reorder, switch off to hide, open one to edit its
 * title and text with the same rich-text editor as everywhere else, plus an
 * "Insert value" menu for the placeholders the storefront fills in.
 */
export function LegalPageEditor({
  locale,
  pageKey,
}: {
  locale: string;
  pageKey: LegalPageKey;
}) {
  const t = useTranslations("admin.contentPageEditor");
  const tCommon = useTranslations("common");
  const pageMeta = CONTENT_PAGE_META[pageKey];
  const pageTitle = t(`pages.${pageKey}.title`);
  const pageDescription = t(`pages.${pageKey}.description`);

  const [draft, setDraft] = useState<LegalDraft | null>(null);
  const [saved, setSaved] = useState<LegalDraft | null>(null);
  const [updatedAt, setUpdatedAt] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [scrollToId, setScrollToId] = useState<string | null>(null);
  const [storeName, setStoreName] = useState("");
  // The window checkout sells with — what `{windowDays}` stands for.
  const [windowDays, setWindowDays] = useState<number | null>(
    () => resolveReturnPolicy(null).windowDays,
  );
  const [isLoading, setIsLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  // Bumped by "Try again" to run the load below once more.
  const [loadAttempt, setLoadAttempt] = useState(0);

  useEffect(() => {
    const load = async () => {
      try {
        const response = await fetch("/api/admin/settings", { method: "GET" });
        const payload = (await response.json()) as SettingsResponse;
        if (
          !response.ok ||
          payload.success !== true ||
          !isRecord(payload.data)
        ) {
          throw new Error(t("toast.loadSettingsFailed"));
        }

        const next = readDraft(payload.data.contentPages, pageKey);
        setDraft(next.draft);
        setSaved(next.draft);
        setUpdatedAt(next.updatedAt);
        const name = payload.data.general?.storeName;
        setStoreName(typeof name === "string" ? name.trim() : "");
        setWindowDays(
          resolveReturnPolicy({ orders: payload.data.orders }).windowDays,
        );
        setLoadFailed(false);
      } catch {
        setLoadFailed(true);
        toast.error(t("toast.loadFailed", { title: pageTitle }));
      } finally {
        setIsLoading(false);
      }
    };

    void load();
  }, [pageKey, pageTitle, t, loadAttempt]);

  const retryLoad = () => {
    setIsLoading(true);
    setLoadAttempt((attempt) => attempt + 1);
  };

  // A section just added opens at the end of the list; bring it into view.
  useEffect(() => {
    if (!scrollToId) return;
    const frame = window.requestAnimationFrame(() => {
      document
        .querySelector(`[data-sortable-row="${scrollToId}"]`)
        ?.scrollIntoView({ block: "center", behavior: "smooth" });
      setScrollToId(null);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [scrollToId]);

  const isDirty = useMemo(
    () => draft !== null && JSON.stringify(draft) !== JSON.stringify(saved),
    [draft, saved],
  );

  // The returns page only: day counts in its shown text that are not the
  // window checkout sells with.
  const copyWarnings = useMemo(
    () =>
      pageKey === "returns" && draft
        ? returnPolicyCopyWarnings(
            [
              draft.intro,
              draft.sections
                .filter((section) => section.visible)
                .map((section) => [section.title, section.content]),
            ],
            windowDays,
          )
        : [],
    [pageKey, draft, windowDays],
  );

  const updateDraft = (patch: Partial<LegalDraft>) =>
    setDraft((current) => (current ? { ...current, ...patch } : current));

  const updateSection = (id: string, patch: Partial<LegalPageSection>) =>
    setDraft((current) =>
      current
        ? {
            ...current,
            sections: current.sections.map((section) =>
              section.id === id ? { ...section, ...patch } : section,
            ),
          }
        : current,
    );

  const moveSection = (id: string, toIndex: number) =>
    setDraft((current) => {
      if (!current) return current;
      const from = current.sections.findIndex((section) => section.id === id);
      if (from < 0 || toIndex < 0 || toIndex >= current.sections.length) {
        return current;
      }
      const sections = [...current.sections];
      const [moved] = sections.splice(from, 1);
      sections.splice(toIndex, 0, moved);
      return { ...current, sections };
    });

  const addSection = (seed?: LegalSectionSuggestion) => {
    const section: LegalPageSection = {
      id: newSectionId(),
      title: seed?.title ?? "",
      content: seed?.content ?? "",
      visible: true,
    };
    setDraft((current) =>
      current
        ? { ...current, sections: [...current.sections, section] }
        : current,
    );
    setOpenId(section.id);
    setScrollToId(section.id);
  };

  const removeSection = (id: string) => {
    setDraft((current) =>
      current
        ? {
            ...current,
            sections: current.sections.filter((section) => section.id !== id),
          }
        : current,
    );
    if (openId === id) setOpenId(null);
  };

  const save = async () => {
    if (!draft) return;
    try {
      setIsSaving(true);
      const response = await fetch("/api/admin/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          section: "contentPages",
          data: { [pageKey]: draft },
        }),
      });

      const payload = (await response.json()) as SettingsResponse;
      if (!response.ok || payload.success !== true || !isRecord(payload.data)) {
        throw new Error(t("toast.saveFailed"));
      }

      const next = readDraft(payload.data.contentPages, pageKey);
      setDraft(next.draft);
      setSaved(next.draft);
      setUpdatedAt(next.updatedAt);
      toast.success(t("toast.saved", { title: pageTitle }));
    } catch {
      toast.error(t("toast.saveFailedFor", { title: pageTitle }));
    } finally {
      setIsSaving(false);
    }
  };

  const openPreview = () => {
    window.open(
      `/${locale}${pageMeta.publicPath}`,
      "_blank",
      "noopener,noreferrer",
    );
  };

  // Same placeholder each legal page's `loading.tsx` paints.
  if (isLoading) return <ContentPageEditorSkeleton />;

  if (!draft || loadFailed) {
    return (
      <div className="mx-auto w-full max-w-6xl">
        <Card className={cn(CARD, "flex flex-col items-start gap-3")}>
          <p className="text-sm text-muted-foreground">
            {t("toast.loadFailed", { title: pageTitle })}
          </p>
          <Button type="button" variant="outline" size="sm" onClick={retryLoad}>
            {tCommon("tryAgain")}
          </Button>
        </Card>
      </div>
    );
  }

  const { sections } = draft;
  const fillStoreName = (value: string) =>
    storeName ? value.replace(/\{storeName\}/g, storeName) : value;
  const suggestions = legalSectionSuggestions(pageKey, sections);
  const nameOf = (section: LegalPageSection) =>
    fillStoreName(section.title.trim()) || t("legal.untitled");
  const names = Object.fromEntries(
    sections.map((section) => [section.id, nameOf(section)]),
  );
  // Shown sections are numbered as the storefront orders them; hidden ones
  // get a dash.
  const numbers: string[] = [];
  let shownCount = 0;
  for (const section of sections) {
    if (section.visible) shownCount += 1;
    numbers.push(section.visible ? String(shownCount) : "–");
  }
  const updatedLabel = updatedAt
    ? new Intl.DateTimeFormat(locale, { dateStyle: "long" }).format(
        new Date(updatedAt),
      )
    : "";
  const values = [
    {
      token: "{storeName}",
      label: t("legal.valueStoreName"),
      example: storeName,
    },
    {
      token: "{windowDays}",
      label: t("legal.valueReturnWindow"),
      example: windowDays === null ? "∞" : String(windowDays),
    },
  ];

  return (
    <div className="mx-auto w-full max-w-6xl space-y-4">
      <AdminFormStickyHeader
        className="!mx-0 -mt-2 border-b-0 px-0 shadow-none md:px-0"
        title={pageTitle}
        description={pageDescription}
        actions={
          <>
            {isDirty ? (
              <span className="hidden text-xs text-muted-foreground lg:inline">
                {t("legal.previewHint")}
              </span>
            ) : null}
            <Button asChild type="button" variant="outline" size="sm">
              <Link href="/admin/online-store/pages">
                {t("actions.backToPages")}
              </Link>
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={openPreview}
            >
              <ExternalLink className="mr-2 h-4 w-4" />
              {t("actions.preview")}
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={save}
              disabled={!isDirty || isSaving}
            >
              {isSaving ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  {t("actions.saving")}
                </>
              ) : (
                <>
                  <Save className="mr-2 h-4 w-4" />
                  {t("actions.save")}
                </>
              )}
            </Button>
          </>
        }
      />

      {copyWarnings.length > 0 ? (
        <ReturnCopyWarnings warnings={copyWarnings} windowDays={windowDays} />
      ) : null}

      <Card className={CARD}>
        <div className="space-y-4">
          <div className="space-y-2">
            <label htmlFor="legal-page-title" className={LABEL}>
              {t("fields.pageTitle")}
            </label>
            <Input
              id="legal-page-title"
              value={draft.title}
              onChange={(event) => updateDraft({ title: event.target.value })}
              placeholder={pageTitle}
            />
          </div>
          <div className="space-y-2">
            <label htmlFor="legal-page-intro" className={LABEL}>
              {t("legal.intro")}
            </label>
            <Textarea
              id="legal-page-intro"
              rows={2}
              maxLength={LEGAL_PAGE_LIMITS.intro}
              value={draft.intro}
              onChange={(event) => updateDraft({ intro: event.target.value })}
            />
            <p className="text-xs text-muted-foreground">
              {updatedLabel
                ? t("legal.introHintUpdated", { date: updatedLabel })
                : t("legal.introHint")}
            </p>
          </div>
        </div>
      </Card>

      <Card className={CARD}>
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className={LABEL}>{t("legal.sections")}</p>
            <p className="mt-1.5 text-sm text-muted-foreground">
              {t("legal.sectionsHint")}
            </p>
          </div>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={sections.length >= LEGAL_PAGE_LIMITS.sections}
              >
                <Plus className="mr-2 h-4 w-4" />
                {t("legal.addSection")}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-80">
              <DropdownMenuItem
                onSelect={() => addSection()}
                className="items-start gap-3 py-2.5"
              >
                <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground">
                  <Plus aria-hidden className="size-4" />
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-medium">
                    {t("legal.blankSection")}
                  </span>
                  <span className="block text-xs text-muted-foreground">
                    {t("legal.blankSectionHint")}
                  </span>
                </span>
              </DropdownMenuItem>
              {suggestions.length > 0 ? (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuLabel className={LABEL}>
                    {t("legal.suggested")}
                  </DropdownMenuLabel>
                  {suggestions.map((suggestion) => (
                    <DropdownMenuItem
                      key={suggestion.title}
                      onSelect={() => addSection(suggestion)}
                    >
                      {fillStoreName(suggestion.title)}
                    </DropdownMenuItem>
                  ))}
                </>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        {sections.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
            {t("legal.empty")}
          </p>
        ) : (
          <SortableList
            ids={sections.map((section) => section.id)}
            names={names}
            label={t("legal.sections")}
            onMove={moveSection}
            className="space-y-0 overflow-hidden rounded-xl border border-border"
          >
            {sections.map((section, index) => {
              const isOpen = openId === section.id;
              const name = nameOf(section);
              const hasTitle = Boolean(section.title.trim());
              return (
                <SortableRow
                  key={section.id}
                  id={section.id}
                  name={name}
                  index={index}
                  count={sections.length}
                  onMoveBy={(delta) => moveSection(section.id, index + delta)}
                  className={cn(
                    "gap-1 rounded-none border-0 border-t border-border bg-card p-0 ps-2 first:border-t-0",
                    !section.visible && "bg-muted/40",
                  )}
                  handleClassName="mt-3.5"
                >
                  <div className="flex min-h-14 items-center gap-2 pe-3">
                    <button
                      type="button"
                      onClick={() => setOpenId(isOpen ? null : section.id)}
                      aria-expanded={isOpen}
                      className="flex min-w-0 flex-1 items-center gap-3 py-3 text-start"
                    >
                      <span className="w-5 shrink-0 text-sm font-medium tabular-nums text-muted-foreground">
                        {numbers[index]}
                      </span>
                      <span
                        className={cn(
                          "min-w-0 flex-1 truncate text-[15px] font-medium",
                          section.visible && hasTitle
                            ? "text-foreground"
                            : "text-muted-foreground",
                          !hasTitle && "italic",
                        )}
                      >
                        {name}
                      </span>
                      {!section.visible ? (
                        <span className="shrink-0 rounded-full bg-muted px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
                          {t("legal.hidden")}
                        </span>
                      ) : null}
                      <ChevronDown
                        aria-hidden
                        className={cn(
                          "size-4 shrink-0 text-muted-foreground transition-transform",
                          isOpen && "rotate-180",
                        )}
                      />
                    </button>
                    <Switch
                      checked={section.visible}
                      onCheckedChange={(checked) =>
                        updateSection(section.id, { visible: checked })
                      }
                      aria-label={t("legal.showSection", { title: name })}
                    />
                  </div>

                  {isOpen ? (
                    <div className="space-y-4 pb-5 pe-4 ps-8">
                      <div className="space-y-2">
                        <label
                          htmlFor={`legal-section-${section.id}`}
                          className={LABEL}
                        >
                          {t("legal.sectionTitle")}
                        </label>
                        <Input
                          id={`legal-section-${section.id}`}
                          value={section.title}
                          maxLength={LEGAL_PAGE_LIMITS.sectionTitle}
                          onChange={(event) =>
                            updateSection(section.id, {
                              title: event.target.value,
                            })
                          }
                        />
                      </div>
                      <div className="space-y-2">
                        <p className={LABEL}>{t("legal.sectionText")}</p>
                        <RichTextEditor
                          key={section.id}
                          value={section.content}
                          onChange={(content) =>
                            updateSection(section.id, { content })
                          }
                          placeholder={t("placeholders.content", {
                            title: name,
                          })}
                          toolbarEndSlot={(insertText) => (
                            <InsertValueMenu
                              label={t("legal.insertValue")}
                              values={values}
                              onInsert={insertText}
                            />
                          )}
                        />
                        <p className="text-xs text-muted-foreground">
                          {t("legal.valuesHint")}
                        </p>
                      </div>
                      <div className="flex justify-end">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                          onClick={() => removeSection(section.id)}
                        >
                          <Trash2 className="mr-2 h-4 w-4" />
                          {t("legal.deleteSection")}
                        </Button>
                      </div>
                    </div>
                  ) : null}
                </SortableRow>
              );
            })}
          </SortableList>
        )}

        <p className="mt-3.5 text-xs text-muted-foreground">
          {t("legal.templateNote")}
        </p>
      </Card>

      <Card className={CARD}>
        <p className={LABEL}>{t("legal.display")}</p>
        <div className="mt-3 divide-y divide-border rounded-xl border border-border">
          <div className="flex items-center justify-between gap-4 p-3">
            <div className="min-w-0">
              <p className="text-sm font-medium text-foreground">
                {t("legal.contactBlock")}
              </p>
              <p className="text-xs text-muted-foreground">
                {t("legal.contactBlockHint")}
              </p>
            </div>
            <Switch
              checked={draft.showContact}
              onCheckedChange={(checked) =>
                updateDraft({ showContact: checked })
              }
              aria-label={t("legal.contactBlock")}
            />
          </div>
          <div className="flex items-center justify-between gap-4 p-3">
            <div className="min-w-0">
              <p className="text-sm font-medium text-foreground">
                {t("fields.visibleOnStorefront")}
              </p>
              <p className="text-xs text-muted-foreground">
                {t("descriptions.hideUnpublish")}
              </p>
            </div>
            <Switch
              checked={draft.visible}
              onCheckedChange={(checked) => updateDraft({ visible: checked })}
              aria-label={t("fields.visibleOnStorefront")}
            />
          </div>
        </div>
      </Card>

      <p className="text-sm text-muted-foreground">
        {isDirty ? t("legal.unsaved") : t("allChangesSaved")}
      </p>
    </div>
  );
}

/** The placeholders a section may carry, typed at the cursor. */
function InsertValueMenu({
  label,
  values,
  onInsert,
}: {
  label: string;
  values: { token: string; label: string; example: string }[];
  onInsert: (text: string) => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-8 gap-1 px-2.5 font-semibold text-primary hover:text-primary"
        >
          {label}
          <ChevronDown aria-hidden className="size-3.5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="w-64"
        // The text goes in at the editor's cursor; keep focus there.
        onCloseAutoFocus={(event) => event.preventDefault()}
      >
        {values.map((value) => (
          <DropdownMenuItem
            key={value.token}
            onSelect={() => onInsert(value.token)}
            className="justify-between gap-4"
          >
            <span>{value.label}</span>
            {value.example ? (
              <span className="truncate text-xs text-muted-foreground">
                {value.example}
              </span>
            ) : null}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
