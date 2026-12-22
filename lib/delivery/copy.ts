import "server-only";
import { getTranslations } from "next-intl/server";
import { isValidLocale } from "@/config/i18n.config";
import { connectDB } from "@/lib/db";
import { getLocaleRouting } from "@/lib/i18n/locale-routing";
import { messageTemplate } from "@/lib/i18n/message-template";
import { CustomerProfile } from "@/models/customer-profile.model";
import { PushSubscription } from "@/models/push-subscription.model";

/**
 * The words of the messages the delivery module sends (module spec §13:
 * "every message is sent in each language the store supports"), written in the
 * recipient's language from the `delivery` namespace of the locale files.
 *
 * Nothing else in the transactional path is localised yet, so this is where
 * the recipient's language is worked out: a shopper's own choice
 * (`CustomerProfile.preferredLanguage`) when the store serves it, a rider's
 * app language (the one their device registered with), and the store's
 * default for everyone else — a guest has no language on record.
 */
type Values = Record<string, string | number>;
export type DeliverySay = (key: string, values?: Values) => string;

/**
 * A message as the `{name}` template it was written as. The locale files are
 * compiled at build time (next.config.ts), this module's import of en.json
 * included: a message with arguments arrives as icu-minify's nodes, text and
 * `["name"]`, not as text. Taken for missing, the English fallback became the
 * key, and every placeholder of the Become a rider page printed "undefined".
 * The delivery messages use no plurals or selects, so plain arguments are all
 * there is to give back.
 */
export function messageText(node: unknown): string | undefined {
  if (typeof node === "string") return node;
  if (!Array.isArray(node)) return undefined;
  let text = "";
  for (const part of node) {
    if (typeof part === "string") text += part;
    else if (Array.isArray(part) && part.length === 1 && typeof part[0] === "string") text += `{${part[0]}}`;
    else return undefined;
  }
  return text;
}

function lookup(tree: unknown, key: string): string | undefined {
  let node: unknown = tree;
  for (const part of key.split(".")) {
    if (!node || typeof node !== "object" || Array.isArray(node)) return undefined;
    node = (node as Record<string, unknown>)[part];
  }
  return messageText(node);
}

/** Plain `{name}` arguments only: the delivery messages use no plurals or selects. */
function format(template: string, values?: Values): string {
  return template.replace(/\{(\w+)\}/g, (_, name: string) => String(values?.[name] ?? ""));
}

/**
 * The translator for a locale. A key the locale lacks reads in English, and a
 * runtime with no request config at all (a script, a test) reads English from
 * the locale file directly, so a message is never blank.
 */
export async function deliveryCopy(locale: string): Promise<DeliverySay> {
  const english = (await import("@/locales/en.json")).default as { delivery?: unknown };
  let t: Awaited<ReturnType<typeof getTranslations>> | null = null;
  try {
    t = await getTranslations({ locale, namespace: "delivery" });
  } catch {
    t = null;
  }
  return (key, values) => {
    if (t) {
      try {
        if (t.has(key)) return t(key, values);
      } catch {
        // Fall through to English.
      }
    }
    return format(lookup(english.delivery, key) ?? key, values);
  };
}

/**
 * Some messages with their `{placeholders}` left in, for a client component to
 * fill (the website's Become a rider page gets its words as props, so the
 * browser never downloads the namespace). A key the locale lacks reads in
 * English, as `deliveryCopy` does.
 */
export async function deliveryTemplates<Key extends string>(locale: string, keys: readonly Key[]): Promise<Record<Key, string>> {
  const english = (await import("@/locales/en.json")).default as { delivery?: unknown };
  let t: Awaited<ReturnType<typeof getTranslations>> | null = null;
  try {
    t = await getTranslations({ locale, namespace: "delivery" });
  } catch {
    t = null;
  }
  const words = {} as Record<Key, string>;
  for (const key of keys) {
    // The English wording names the placeholders to give back as themselves.
    const fallback = lookup(english.delivery, key) ?? key;
    try {
      words[key] = t ? messageTemplate(t as never, key, fallback) : fallback;
    } catch {
      words[key] = fallback;
    }
  }
  return words;
}

/** The language a store serves by default. */
export async function storeLocale(): Promise<string> {
  return (await getLocaleRouting()).storeDefault;
}

/**
 * The shopper's own language when they chose one and the store serves it;
 * the store's default otherwise (a guest has none on record).
 */
export async function customerLocale(userId?: string | null): Promise<string> {
  const routing = await getLocaleRouting();
  if (userId) {
    try {
      await connectDB();
      const profile = await CustomerProfile.findOne({ userId })
        .select("preferredLanguage")
        .lean<{ preferredLanguage?: string } | null>();
      const preferred = profile?.preferredLanguage;
      if (preferred && isValidLocale(preferred) && (routing.enabled as string[]).includes(preferred)) {
        return preferred;
      }
    } catch (error) {
      console.error("Could not read a customer's language", error);
    }
  }
  return routing.storeDefault;
}

/**
 * A rider's language: the one their Rider app last registered a device in
 * (the app sends the language it is showing), else the store's default.
 */
export async function riderLocale(riderId: unknown): Promise<string> {
  const routing = await getLocaleRouting();
  try {
    await connectDB();
    const device = await PushSubscription.findOne({ userId: String(riderId), app: "rider" })
      .sort({ updatedAt: -1 })
      .select("locale")
      .lean<{ locale?: string } | null>();
    if (device?.locale && isValidLocale(device.locale) && (routing.enabled as string[]).includes(device.locale)) {
      return device.locale;
    }
  } catch (error) {
    console.error("Could not read a rider's language", error);
  }
  return routing.storeDefault;
}

/** A calendar day in a language (an expiry or a date to apply again), the same everywhere the sun is up. */
export function formatDay(date: Date, locale: string): string {
  try {
    return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

/** A date and time in a language, in the store's delivery time zone when it has one. */
export function formatWhen(date: Date, locale: string, timeZone?: string): string {
  try {
    return new Intl.DateTimeFormat(locale, {
      dateStyle: "medium",
      timeStyle: "short",
      ...(timeZone ? { timeZone } : {}),
    }).format(date);
  } catch {
    return date.toISOString();
  }
}
