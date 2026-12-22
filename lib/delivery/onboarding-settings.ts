import type { IRiderOnboardingSettings } from "@/models/settings.model";
import { getSettings } from "@/models/settings.model";

/**
 * Settings → Rider onboarding as the module reads it (module spec §14): a
 * store that never opened it has applications off, a month's wait before a
 * rejected applicant applies again, reminders 30 and 7 days before a document
 * expires, and the files of applications that came to nothing kept for 90
 * days. A document written before a field existed reads as its default.
 */
export const DEFAULT_ONBOARDING: IRiderOnboardingSettings = {
  enabled: false,
  sources: { app: true, website: true, invite: true },
  reapplyAfterDays: 30,
  documentReminderDays: [30, 7],
  documentRetentionDays: 90,
};

const wholeDays = (value: unknown, fallback: number, min: number, max: number) =>
  typeof value === "number" && Number.isFinite(value) ? Math.min(Math.max(Math.round(value), min), max) : fallback;

export function resolveOnboardingSettings(raw: unknown): IRiderOnboardingSettings {
  const value = (raw ?? {}) as Partial<IRiderOnboardingSettings>;
  const reminders = Array.isArray(value.documentReminderDays)
    ? value.documentReminderDays.filter((day) => Number.isInteger(day) && day >= 1 && day <= 365)
    : DEFAULT_ONBOARDING.documentReminderDays;
  return {
    enabled: value.enabled === true,
    sources: {
      app: value.sources?.app !== false,
      website: value.sources?.website !== false,
      invite: value.sources?.invite !== false,
    },
    reapplyAfterDays: wholeDays(value.reapplyAfterDays, DEFAULT_ONBOARDING.reapplyAfterDays, 0, 3650),
    // Largest first, once each: the order the reminders fall due in.
    documentReminderDays: [...new Set(reminders)].sort((a, b) => b - a),
    documentRetentionDays: wholeDays(value.documentRetentionDays, DEFAULT_ONBOARDING.documentRetentionDays, 1, 3650),
  };
}

export async function loadOnboardingSettings(): Promise<IRiderOnboardingSettings> {
  const settings = await getSettings();
  return resolveOnboardingSettings(settings.riderOnboarding);
}

export const addDays = (from: Date, days: number) => new Date(from.getTime() + days * 24 * 60 * 60 * 1000);
