import "server-only";

import {
  MARKETING_CONSENT_SOURCE,
  MARKETING_CONSENT_STATE,
  MARKETING_OPT_IN_LEVEL,
} from "@/config/app.config";
import { afterResponse } from "@/lib/after-response";
import { connectDB } from "@/lib/db";
import {
  isMarketingSuppressed,
  resolveSignupConsentIdentity,
  setMarketingConsent,
} from "@/lib/customers/marketing-consent";
import { getSettings } from "@/models/settings.model";

/**
 * A visitor types their email into the footer's newsletter form.
 *
 * The same double opt-in a Campaign Banner's form runs: the address lands
 * `pending` on the store's one marketing list, is mailed a confirmation link
 * once on the way in, and becomes a subscriber only when that link is
 * opened. There is no banner to look up and no code to hand back — the form
 * is always there, so a thank-you is all it owes.
 */
export async function signUpForNewsletter(params: {
  email: string;
  /** The signed-in customer, when the typed address is their own. */
  userId?: string | null;
  ip?: string | null;
  locale?: string;
}): Promise<void> {
  await connectDB();

  // An address the mail server rejected, or that reported us as spam, is not
  // written to or mailed again; the visitor still sees the thank-you.
  if (await isMarketingSuppressed(params.email)) return;

  // The address may already be a shopper's account, which is whose row it goes
  // on; a seller's or a team member's is not a customer to file at all.
  const identity = await resolveSignupConsentIdentity(params);
  if (!identity) return;

  const consent = await setMarketingConsent({
    state: MARKETING_CONSENT_STATE.PENDING,
    optInLevel: MARKETING_OPT_IN_LEVEL.CONFIRMED,
    source: MARKETING_CONSENT_SOURCE.STOREFRONT_FORM,
    ...identity,
    ip: params.ip,
    createIfMissing: true,
  });

  // Owed once, on the way INTO pending: someone already on the list is left
  // there, and someone still pending already holds a working link.
  if (
    consent.state === MARKETING_CONSENT_STATE.PENDING &&
    consent.previousState !== MARKETING_CONSENT_STATE.PENDING
  ) {
    const { email, locale } = params;
    afterResponse(async () => {
      const [{ sendMarketingConfirmationEmail }, settings] = await Promise.all([
        import("@/lib/customers/marketing-confirmation"),
        getSettings(),
      ]);
      await sendMarketingConfirmationEmail({ email, settings, locale });
    });
  }
}
