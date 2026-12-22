"use client";

import { useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { Loader2, RotateCcw, Save } from "lucide-react";
import { ColorSwatchPicker } from "@/components/admin/color-swatch-picker";
import { createTSafe } from "@/components/admin/online-store/t-safe";
import { PhonePreview } from "@/components/admin/phone-preview";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast-notification";
import { apiClient, ApiClientError } from "@/lib/api/client";
import {
  APP_THEME_GROUPS,
  normalizeAppTheme,
  resolveAppColors,
  type AppColorToken,
  type AppThemeMode,
  type AppThemeSettings,
} from "@/lib/app-storefront/theme";
import { cn } from "@/lib/utils";

const PREVIEW_DELAY_MS = 500;

/**
 * Online Store → Mobile App → Themes: the colours of the shopper app. The app
 * is native, so what it takes from the store is its colour mode and the
 * colours of its design tokens (no CSS or fonts). A token left alone keeps the
 * app's own colour — the primary pair follows the website's brand — and the
 * phone beside the controls shows every edit before it is saved.
 */
export function AppThemeEditor({
  locale,
  initialTheme,
  brand,
  storeMode,
  demoMode,
}: {
  locale: string;
  initialTheme: AppThemeSettings;
  /** The website's brand, which the app's primary pair follows. */
  brand: { primary: string; primaryForeground: string };
  storeMode: AppThemeMode;
  demoMode: { enabled: boolean; message: string };
}) {
  const tSafe = createTSafe(useTranslations());
  const [theme, setTheme] = useState(initialTheme);
  const [saved, setSaved] = useState(initialTheme);
  const [editing, setEditing] = useState<AppThemeMode>(
    initialTheme.mode === "dark" || (initialTheme.mode === "store" && storeMode === "dark")
      ? "dark"
      : "light",
  );
  const [saving, setSaving] = useState(false);
  const [previewNonce, setPreviewNonce] = useState(0);

  const dirty = JSON.stringify(theme) !== JSON.stringify(saved);

  // The phone shows the edit a moment after the last change, unsaved.
  // It draws the mode being edited, so a dark colour is seen as it is changed.
  const [previewState, setPreviewState] = useState({ theme: initialTheme, mode: editing });
  useEffect(() => {
    const timer = setTimeout(() => {
      setPreviewState({ theme, mode: editing });
      setPreviewNonce((nonce) => nonce + 1);
    }, PREVIEW_DELAY_MS);
    return () => clearTimeout(timer);
  }, [theme, editing]);

  const previewSrc = useMemo(() => {
    const json = JSON.stringify(previewState.theme);
    return `/${locale}/app-preview?theme=${encodeURIComponent(json)}&mode=${previewState.mode}&r=${previewNonce}`;
  }, [locale, previewState, previewNonce]);

  const shown = resolveAppColors(theme, editing, brand);

  const setColor = (token: AppColorToken, value: string) =>
    setTheme((current) => ({
      ...current,
      colors: {
        ...current.colors,
        [editing]: { ...current.colors[editing], [token]: value.toLowerCase() },
      },
    }));

  const resetColor = (token: AppColorToken) =>
    setTheme((current) => {
      const next = { ...current.colors[editing] };
      delete next[token];
      return { ...current, colors: { ...current.colors, [editing]: next } };
    });

  const save = async () => {
    if (demoMode.enabled) {
      toast.info(demoMode.message);
      return;
    }
    setSaving(true);
    try {
      const result = await apiClient.put<{ theme: AppThemeSettings }>(
        "/api/admin/app-storefront/theme",
        { theme },
      );
      const stored = normalizeAppTheme(result.theme);
      setSaved(stored);
      setTheme(stored);
      toast.success(tSafe("admin.appTheme.saved", "The app's theme is saved."));
    } catch (error) {
      toast.error(
        error instanceof ApiClientError
          ? error.message
          : tSafe("admin.appTheme.saveFailed", "Saving the theme failed"),
      );
    } finally {
      setSaving(false);
    }
  };

  const modes: { value: AppThemeSettings["mode"]; label: string }[] = [
    { value: "store", label: tSafe("admin.appTheme.modeStore", "Same as website") },
    { value: "light", label: tSafe("admin.appTheme.modeLight", "Light") },
    { value: "dark", label: tSafe("admin.appTheme.modeDark", "Dark") },
  ];

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_auto] xl:items-start">
      <div className="space-y-6">
        <div className="space-y-2">
          <h2 className="text-sm font-semibold">
            {tSafe("admin.appTheme.modeTitle", "Mode the app opens in")}
          </h2>
          <div
            role="radiogroup"
            className="inline-flex gap-1 rounded-lg border border-border bg-muted/40 p-1"
          >
            {modes.map((mode) => (
              <button
                key={mode.value}
                type="button"
                role="radio"
                aria-checked={theme.mode === mode.value}
                onClick={() => setTheme((current) => ({ ...current, mode: mode.value }))}
                className={cn(
                  "rounded-md px-3 py-1.5 text-sm font-medium transition-colors",
                  theme.mode === mode.value
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {mode.label}
              </button>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">
            {tSafe(
              "admin.appTheme.modeHint",
              "A shopper can still choose light or dark in the app's settings.",
            )}
          </p>
        </div>

        <div className="space-y-2">
          <h2 className="text-sm font-semibold">
            {tSafe("admin.appTheme.colorsTitle", "Colours")}
          </h2>
          <div
            role="radiogroup"
            aria-label={tSafe("admin.appTheme.editingMode", "Editing the colours of")}
            className="inline-flex gap-1 rounded-lg border border-border bg-muted/40 p-1"
          >
            {(["light", "dark"] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                role="radio"
                aria-checked={editing === mode}
                onClick={() => setEditing(mode)}
                className={cn(
                  "rounded-md px-3 py-1.5 text-sm font-medium transition-colors",
                  editing === mode
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {mode === "light"
                  ? tSafe("admin.appTheme.modeLight", "Light")
                  : tSafe("admin.appTheme.modeDark", "Dark")}
              </button>
            ))}
          </div>
        </div>

        {APP_THEME_GROUPS.map((group) => (
          <section key={group.key} className="space-y-1 rounded-lg border border-border bg-card p-4">
            <h3 className="mb-2 text-sm font-semibold">
              {tSafe(`admin.appTheme.groups.${group.key}`, group.title)}
            </h3>
            {group.tokens.map(({ token, label }) => {
              const changed = token in theme.colors[editing];
              const text = tSafe(`admin.appTheme.tokens.${token}`, label);
              return (
                <div key={token} className="flex items-center gap-3 py-1.5">
                  <ColorSwatchPicker
                    value={shown[token]}
                    onChange={(hex) => setColor(token, hex)}
                    ariaLabel={text}
                    alpha={false}
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm">{text}</p>
                    <p className="font-mono text-xs text-muted-foreground">{shown[token]}</p>
                  </div>
                  {changed ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={tSafe("admin.appTheme.resetToken", "Back to the app's colour")}
                      title={tSafe("admin.appTheme.resetToken", "Back to the app's colour")}
                      onClick={() => resetColor(token)}
                    >
                      <RotateCcw className="h-4 w-4" />
                    </Button>
                  ) : null}
                </div>
              );
            })}
          </section>
        ))}

        <div className="sticky bottom-0 -mx-1 flex items-center justify-end gap-2 border-t border-border bg-background px-1 py-3">
          <Button
            type="button"
            variant="outline"
            disabled={!dirty || saving}
            onClick={() => setTheme(saved)}
          >
            {tSafe("admin.appTheme.discard", "Discard changes")}
          </Button>
          <Button type="button" className="gap-1.5" disabled={(!dirty && !demoMode.enabled) || saving} onClick={save}>
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            {tSafe("admin.appTheme.save", "Save theme")}
          </Button>
        </div>
      </div>

      <div className="xl:sticky xl:top-[calc(var(--dashboard-header-height,4rem)+1rem)]">
        <div className="overflow-hidden rounded-lg border border-border">
          <PhonePreview
            className="bg-muted/40 px-4 py-3"
            reloadKey={previewNonce}
            src={previewSrc}
            title={tSafe("admin.storeBuilder.livePreview", "Live preview")}
          />
        </div>
      </div>
    </div>
  );
}
