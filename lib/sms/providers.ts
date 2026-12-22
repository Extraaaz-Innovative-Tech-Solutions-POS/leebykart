/**
 * Which SMS provider takes a text, and the one call that hands it over.
 *
 * Two providers, split by the number: a Bangladeshi number goes through MiM
 * SMS when MiM is set up, and every other number — or a Bangladeshi one when
 * MiM is not — through Twilio. A provider that refuses a text is never quietly
 * swapped for the other: the failure stays on the delivery row for an admin to
 * read, and a text no provider can take is logged with the reason instead of
 * sent.
 */

import {
  resolveMimSmsConfig,
  resolveTwilioConfig,
  type ResolvedMimSmsConfig,
  type ResolvedTwilioConfig,
} from "@/lib/settings/credentials";
import type { ISettings } from "@/models/settings.model";
import { MimSmsApiError, sendMimSmsMessage } from "@/lib/sms/mimsms";
import {
  MIMSMS_COUNTRY_PREFIX,
  SMS_PROVIDERS,
  type SmsProvider,
} from "@/lib/sms/provider-names";
import { TwilioApiError, sendTwilioMessage } from "@/lib/sms/twilio";

export { SMS_PROVIDERS, type SmsProvider };

type SmsSettings = Pick<ISettings, "sms">;

/**
 * Each provider's config, or null when it cannot send. Resolved at call time
 * rather than bound into a table when this module loads, so a test that mocks
 * only part of the credentials module can still import the SMS outbox.
 */
function resolveProviderConfig(
  provider: SmsProvider,
  settings?: SmsSettings | null,
): unknown {
  return provider === "mimsms"
    ? resolveMimSmsConfig(settings)
    : resolveTwilioConfig(settings);
}

/** The providers that can send right now, in `SMS_PROVIDERS` order. */
export function readySmsProviders(settings?: SmsSettings | null): SmsProvider[] {
  return SMS_PROVIDERS.filter((provider) => Boolean(resolveProviderConfig(provider, settings)));
}

export type SmsRoute =
  | { provider: "twilio"; config: ResolvedTwilioConfig }
  | { provider: "mimsms"; config: ResolvedMimSmsConfig };

/** A route, or why no provider can take the text. */
export type SmsRouting = SmsRoute | { provider: null; reason: string };

/** The provider for one E.164 number, under the rule at the top of this file. */
export function smsProviderFor(
  settings: SmsSettings | null | undefined,
  e164: string,
): SmsRouting {
  if (!settings?.sms?.enabled) {
    return { provider: null, reason: "SMS is switched off in Settings." };
  }
  const mimsms = resolveMimSmsConfig(settings);
  if (mimsms && e164.startsWith(MIMSMS_COUNTRY_PREFIX)) {
    return { provider: "mimsms", config: mimsms };
  }
  const twilio = resolveTwilioConfig(settings);
  if (twilio) return { provider: "twilio", config: twilio };
  return {
    provider: null,
    reason: mimsms
      ? "Only MiM SMS is set up, and it texts Bangladeshi (+880) numbers only. Set up Twilio to text other numbers."
      : "No SMS provider is fully set up.",
  };
}

/**
 * What `deliverSmsJob` reads from any provider's refusal, whichever provider
 * it came from.
 */
export interface SmsProviderFailure {
  /** Sending the same text again can never succeed, so it is not retried. */
  permanent: boolean;
  /** The provider's own error code, kept on the delivery row. */
  code?: string;
  /** How long the provider asked to be left alone, when it said. */
  retryAfterSeconds?: number;
}

/** The failure contract of a provider's error, or undefined for anything else. */
export function smsProviderFailure(error: unknown): SmsProviderFailure | undefined {
  if (!(error instanceof TwilioApiError) && !(error instanceof MimSmsApiError)) {
    return undefined;
  }
  return {
    permanent: error.permanent,
    code: error.code ? String(error.code) : undefined,
    retryAfterSeconds: error.retryAfterSeconds,
  };
}

/**
 * Hand one text to the provider its route names. Resolves once the provider
 * has accepted it; throws that provider's own error otherwise.
 */
export async function sendThroughSmsProvider(
  route: SmsRoute,
  message: {
    to: string;
    body: string;
    /** Where Twilio posts its delivery receipt. MiM sends none. */
    statusCallback?: string;
  },
): Promise<{ messageId?: string; segments?: number }> {
  switch (route.provider) {
    case "twilio": {
      const result = await sendTwilioMessage(route.config, message);
      return { messageId: result.sid, segments: result.segments };
    }
    case "mimsms":
      return sendMimSmsMessage(route.config, { to: message.to, body: message.body });
  }
}
