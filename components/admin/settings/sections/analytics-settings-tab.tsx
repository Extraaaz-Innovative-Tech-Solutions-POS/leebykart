"use client";

import { useTranslations } from "next-intl";
import type { Settings } from "@/components/admin/settings/types";
import type { PlausibleTestResult } from "@/components/admin/settings/use-admin-settings";
import { SettingsTabHeader } from "./settings-tab-header";
import { StickySaveFooter } from "./sticky-save-footer";
import { PlausibleCard } from "./analytics/plausible-card";
import { PixelsCard } from "./analytics/pixels-card";
import { ConsentCard } from "./analytics/consent-card";

/**
 * Settings → Analytics: three separate things a store owner sets up, each in
 * its own card so none is mistaken for another — Plausible (the stats Storify
 * shows itself), the ad and tracking pixels, and the cookie banner that holds
 * them back. One save bar covers all three; they are one settings section.
 */
export function AnalyticsSettingsTab(props: {
  settings: Settings;
  /** The copy last loaded or saved; Plausible's status describes it. */
  savedSettings: Settings;
  isSaving: boolean;
  isDirty: boolean;
  updateNestedField: (path: string, value: unknown) => void;
  onSave: () => void | Promise<unknown>;
  onTestPlausible: () => Promise<PlausibleTestResult | undefined>;
}) {
  const t = useTranslations("admin.settings.analytics");
  const { settings, updateNestedField } = props;

  return (
    <div className="space-y-4">
      <SettingsTabHeader title={t("title")} description={t("description")} />

      <PlausibleCard
        settings={settings}
        savedSettings={props.savedSettings}
        isDirty={props.isDirty}
        updateNestedField={updateNestedField}
        onTest={props.onTestPlausible}
      />
      <PixelsCard settings={settings} updateNestedField={updateNestedField} />
      <ConsentCard settings={settings} updateNestedField={updateNestedField} />

      <StickySaveFooter
        label={t("save")}
        isSaving={props.isSaving}
        isDirty={props.isDirty}
        onSave={props.onSave}
      />
    </div>
  );
}
