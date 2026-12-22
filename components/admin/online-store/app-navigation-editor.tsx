"use client";

import { useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import {
  ArrowDown,
  ArrowUp,
  Grid2x2,
  House,
  Loader2,
  Minus,
  Plus,
  Save,
  Search,
  ShoppingCart,
  User,
  type LucideIcon,
} from "lucide-react";
import { createTSafe } from "@/components/admin/online-store/t-safe";
import { PhonePreview } from "@/components/admin/phone-preview";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast-notification";
import { apiClient, ApiClientError } from "@/lib/api/client";
import {
  APP_TAB_DESTINATIONS,
  normalizeAppNavigation,
  REQUIRED_APP_TABS,
  type AppNavigationSettings,
  type AppTabDestination,
} from "@/lib/app-storefront/navigation";

const PREVIEW_DELAY_MS = 400;

const TABS: Record<AppTabDestination, { icon: LucideIcon; label: string }> = {
  home: { icon: House, label: "Home" },
  search: { icon: Search, label: "Search" },
  categories: { icon: Grid2x2, label: "Categories" },
  cart: { icon: ShoppingCart, label: "Cart" },
  account: { icon: User, label: "Account" },
};

/**
 * Online Store → Mobile App → Navigation: the app's tab bar. Its tabs are five
 * fixed screens; the store picks which ones the bar holds and in what order
 * (Home and Account always stay), and sees the bar on the phone beside the
 * list before it saves.
 */
export function AppNavigationEditor({
  locale,
  initial,
  demoMode,
}: {
  locale: string;
  initial: AppNavigationSettings;
  demoMode: { enabled: boolean; message: string };
}) {
  const tSafe = createTSafe(useTranslations());
  const [tabs, setTabs] = useState<AppTabDestination[]>(initial.tabs);
  const [saved, setSaved] = useState<AppTabDestination[]>(initial.tabs);
  const [saving, setSaving] = useState(false);
  const [previewTabs, setPreviewTabs] = useState<AppTabDestination[]>(initial.tabs);
  const [previewNonce, setPreviewNonce] = useState(0);

  const dirty = tabs.join() !== saved.join();
  const outside = APP_TAB_DESTINATIONS.filter((tab) => !tabs.includes(tab));
  const nameOf = (tab: AppTabDestination) =>
    tSafe(`admin.appNavigation.tabs.${tab}`, TABS[tab].label);

  useEffect(() => {
    const timer = setTimeout(() => {
      setPreviewTabs(tabs);
      setPreviewNonce((nonce) => nonce + 1);
    }, PREVIEW_DELAY_MS);
    return () => clearTimeout(timer);
  }, [tabs]);

  const previewSrc = useMemo(
    () => `/${locale}/app-preview?tabs=${previewTabs.join(",")}&r=${previewNonce}`,
    [locale, previewTabs, previewNonce],
  );

  const move = (index: number, by: -1 | 1) =>
    setTabs((current) => {
      const target = index + by;
      if (target < 0 || target >= current.length) return current;
      const next = [...current];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });

  const save = async () => {
    if (demoMode.enabled) {
      toast.info(demoMode.message);
      return;
    }
    setSaving(true);
    try {
      const result = await apiClient.put<{ navigation: AppNavigationSettings }>(
        "/api/admin/app-storefront/navigation",
        { navigation: { tabs } },
      );
      const stored = normalizeAppNavigation(result.navigation).tabs;
      setSaved(stored);
      setTabs(stored);
      toast.success(tSafe("admin.appNavigation.saved", "The app's navigation is saved."));
    } catch (error) {
      toast.error(
        error instanceof ApiClientError
          ? error.message
          : tSafe("admin.appNavigation.saveFailed", "Saving the navigation failed"),
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_auto] xl:items-start">
      <div className="space-y-6">
        <section className="space-y-3 rounded-lg border border-border bg-card p-4">
          <div>
            <h2 className="text-sm font-semibold">
              {tSafe("admin.appNavigation.barTitle", "Tab bar")}
            </h2>
            <p className="text-xs text-muted-foreground">
              {tSafe(
                "admin.appNavigation.barHint",
                "The tabs along the bottom of the app, in order. Home and Account are always there.",
              )}
            </p>
          </div>
          <ul className="space-y-1.5">
            {tabs.map((tab, index) => {
              const { icon: Icon } = TABS[tab];
              const required = REQUIRED_APP_TABS.includes(tab);
              return (
                <li
                  key={tab}
                  className="flex items-center gap-3 rounded-md border border-border bg-background px-3 py-2"
                >
                  <Icon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                  <span className="flex-1 text-sm">{nameOf(tab)}</span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    disabled={index === 0}
                    aria-label={tSafe("admin.appNavigation.moveUp", "Move up")}
                    onClick={() => move(index, -1)}
                  >
                    <ArrowUp className="h-4 w-4" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    disabled={index === tabs.length - 1}
                    aria-label={tSafe("admin.appNavigation.moveDown", "Move down")}
                    onClick={() => move(index, 1)}
                  >
                    <ArrowDown className="h-4 w-4" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    disabled={required}
                    aria-label={tSafe("admin.appNavigation.remove", "Take out of the bar")}
                    title={
                      required
                        ? tSafe("admin.appNavigation.required", "Always in the bar")
                        : undefined
                    }
                    onClick={() => setTabs((current) => current.filter((item) => item !== tab))}
                  >
                    <Minus className="h-4 w-4" />
                  </Button>
                </li>
              );
            })}
          </ul>
        </section>

        {outside.length > 0 ? (
          <section className="space-y-3 rounded-lg border border-border bg-card p-4">
            <h2 className="text-sm font-semibold">
              {tSafe("admin.appNavigation.availableTitle", "Not in the bar")}
            </h2>
            <ul className="space-y-1.5">
              {outside.map((tab) => {
                const { icon: Icon } = TABS[tab];
                return (
                  <li
                    key={tab}
                    className="flex items-center gap-3 rounded-md border border-dashed border-border px-3 py-2"
                  >
                    <Icon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                    <span className="flex-1 text-sm text-muted-foreground">{nameOf(tab)}</span>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="gap-1"
                      onClick={() => setTabs((current) => [...current, tab])}
                    >
                      <Plus className="h-4 w-4" />
                      {tSafe("admin.appNavigation.add", "Add")}
                    </Button>
                  </li>
                );
              })}
            </ul>
          </section>
        ) : null}

        <div className="sticky bottom-0 -mx-1 flex items-center justify-end gap-2 border-t border-border bg-background px-1 py-3">
          <Button
            type="button"
            variant="outline"
            disabled={!dirty || saving}
            onClick={() => setTabs(saved)}
          >
            {tSafe("admin.appNavigation.discard", "Discard changes")}
          </Button>
          <Button
            type="button"
            className="gap-1.5"
            disabled={(!dirty && !demoMode.enabled) || saving}
            onClick={save}
          >
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            {tSafe("admin.appNavigation.save", "Save navigation")}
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
