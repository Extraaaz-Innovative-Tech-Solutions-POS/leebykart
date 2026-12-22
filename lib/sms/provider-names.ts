/**
 * The SMS providers by name. Free of server imports, so the delivery model's
 * enum, the provider layer (`lib/sms/providers.ts`) and the settings pages all
 * read the one list.
 */

export const SMS_PROVIDERS = ["twilio", "mimsms"] as const;
export type SmsProvider = (typeof SMS_PROVIDERS)[number];

/** Brand names, shown as they are in every language. */
export const SMS_PROVIDER_LABELS: Record<SmsProvider, string> = {
  twilio: "Twilio",
  mimsms: "MiM SMS",
};

/**
 * The country code MiM SMS texts, and reaches no other: a number starting
 * with it goes through MiM while MiM is on (`smsProviderFor`).
 */
export const MIMSMS_COUNTRY_PREFIX = "+880";
