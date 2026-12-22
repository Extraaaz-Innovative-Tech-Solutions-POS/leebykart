"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { ArrowRight } from "lucide-react";
import Link from "@/components/language/link";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { NumberInput } from "@/components/ui/number-input";
import { Switch } from "@/components/ui/switch";
import type { Settings } from "@/components/admin/settings/types";
import {
  SettingList,
  SettingRow,
  SettingSwitchItem,
  SettingUnit,
} from "@/components/admin/settings/fields/setting-row";
import { SettingsTabHeader } from "./settings-tab-header";
import { StickySaveFooter } from "./sticky-save-footer";

const linkClass =
  "text-primary inline-flex items-center gap-1.5 text-sm font-medium hover:underline";

type Door = "app" | "website" | "invite";

/** The server's own bounds (section-registry.ts): up to six reminder days, each 1–365. */
const MAX_REMINDERS = 6;

/** "30, 7" as the days it names: whole, in range, once each, largest first. */
export function parseReminderDays(text: string): number[] {
  const days = text
    .split(/[,\s]+/)
    .filter(Boolean)
    .map(Number)
    .filter((day) => Number.isInteger(day) && day >= 1 && day <= 365);
  return [...new Set(days)].sort((a, b) => b - a).slice(0, MAX_REMINDERS);
}

/**
 * Settings → Rider onboarding: whether people can apply to become riders at
 * all, through which door (the Rider app, the website, an invitation), how
 * long a rejected applicant waits, when riders are reminded that a document
 * expires, and how long the files of applications that came to nothing are
 * kept (lib/delivery/onboarding-settings.ts). Off by default. The Rider app
 * shows "Become a rider" only while the switch and its door are on. Applications
 * themselves are reviewed under Delivery → Applications.
 */
export function RiderOnboardingSettingsTab(props: {
  settings: Settings;
  isSaving: boolean;
  isDirty: boolean;
  updateField: (path: string, value: unknown) => void;
  onSave: () => void | Promise<unknown>;
  onDiscard?: () => void;
}) {
  const t = useTranslations("admin.settings.riderOnboarding");
  const tSettings = useTranslations("admin.settings");
  const { settings, updateField } = props;
  const onboarding = settings.riderOnboarding;
  const enabled = onboarding?.enabled ?? false;
  const reminders = onboarding?.documentReminderDays ?? [30, 7];
  // The days as typed ("30," is half-written), until the field is left.
  const [reminderText, setReminderText] = useState(reminders.join(", "));

  // A door is open unless it was switched off, as the server reads it.
  const door = (name: Door) => onboarding?.sources?.[name] !== false;
  const setDoor = (name: Door, value: boolean) =>
    updateField("riderOnboarding.sources", {
      app: door("app"),
      website: door("website"),
      invite: door("invite"),
      [name]: value,
    });

  const setWhole = (path: string) => (next: number | undefined) => {
    if (next !== undefined) updateField(path, next);
  };

  return (
    <div className="space-y-4">
      <SettingsTabHeader
        title={t("title")}
        description={t("description")}
        control={
          <Switch
            className="mt-1"
            checked={enabled}
            aria-label={t("title")}
            onCheckedChange={(value) => updateField("riderOnboarding.enabled", value)}
          />
        }
      >
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <Link href="/admin/rider-applications" className={linkClass}>
            {t("links.applications")}
            <ArrowRight className="size-3.5" />
          </Link>
          <Link href="/admin/settings/rider-onboarding/form" className={linkClass}>
            {t("links.form")}
            <ArrowRight className="size-3.5" />
          </Link>
        </div>
        {!enabled ? <p className="text-muted-foreground mt-3 text-sm">{t("offNote")}</p> : null}
      </SettingsTabHeader>

      <Card>
        <CardHeader>
          <CardTitle>{t("doors.title")}</CardTitle>
          <CardDescription>{t("doors.description")}</CardDescription>
        </CardHeader>
        <CardContent>
          <SettingList>
            <SettingSwitchItem
              title={t("doors.app.title")}
              description={t("doors.app.description")}
              checked={door("app")}
              disabled={!enabled}
              onCheckedChange={(value) => setDoor("app", value)}
            />
            <SettingSwitchItem
              title={t("doors.website.title")}
              description={t("doors.website.description")}
              checked={door("website")}
              disabled={!enabled}
              onCheckedChange={(value) => setDoor("website", value)}
            />
            <SettingSwitchItem
              title={t("doors.invite.title")}
              description={t("doors.invite.description")}
              checked={door("invite")}
              disabled={!enabled}
              onCheckedChange={(value) => setDoor("invite", value)}
            />
          </SettingList>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("rules.title")}</CardTitle>
          <CardDescription>{t("rules.description")}</CardDescription>
        </CardHeader>
        <CardContent>
          <SettingList>
            <SettingRow inputId="onboarding-reapply" label={t("reapply.label")} hint={t("reapply.hint")}>
              <NumberInput
                id="onboarding-reapply"
                min={0}
                max={3650}
                step={1}
                className="w-24"
                value={onboarding?.reapplyAfterDays ?? 30}
                whenEmpty="keep"
                normalize={Math.trunc}
                onValueChange={setWhole("riderOnboarding.reapplyAfterDays")}
              />
              <SettingUnit>{t("reapply.unit")}</SettingUnit>
            </SettingRow>

            <SettingRow inputId="onboarding-reminders" label={t("reminders.label")} hint={t("reminders.hint")}>
              <Input
                id="onboarding-reminders"
                className="w-40"
                inputMode="numeric"
                value={reminderText}
                onChange={(event) => {
                  setReminderText(event.target.value);
                  updateField("riderOnboarding.documentReminderDays", parseReminderDays(event.target.value));
                }}
                onBlur={() => setReminderText(parseReminderDays(reminderText).join(", "))}
              />
            </SettingRow>

            <SettingRow inputId="onboarding-retention" label={t("retention.label")} hint={t("retention.hint")}>
              <NumberInput
                id="onboarding-retention"
                min={1}
                max={3650}
                step={1}
                className="w-24"
                value={onboarding?.documentRetentionDays ?? 90}
                whenEmpty="keep"
                normalize={Math.trunc}
                onValueChange={setWhole("riderOnboarding.documentRetentionDays")}
              />
              <SettingUnit>{t("retention.unit")}</SettingUnit>
            </SettingRow>
          </SettingList>
        </CardContent>
      </Card>

      <StickySaveFooter
        label={tSettings("saveChanges")}
        isSaving={props.isSaving}
        isDirty={props.isDirty}
        disabled={props.isSaving || !props.isDirty}
        onSave={props.onSave}
        onDiscard={props.onDiscard}
      />
    </div>
  );
}
