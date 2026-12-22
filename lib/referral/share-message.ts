/**
 * The friend's pre-filled share text (WhatsApp, Messenger, SMS), built from
 * one locale's own `referral.shareMessage` string rather than next-intl's
 * `t()` directly — so it is a plain, synchronous function this module's own
 * tests can call against every locale's real string, with no next-intl
 * request context in the way. The page (a Server Component) reads that raw
 * string with `getRawMessage` (lib/i18n/raw-messages.ts) and passes it down
 * as a prop; this is the one place, client or server, that interpolates it.
 */

/** `{percent}` and `{link}` only — the template's own two tokens. */
export function interpolate(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (match, key) =>
    Object.prototype.hasOwnProperty.call(values, key) ? values[key]! : match,
  );
}

export interface ReferralShareMessageParams {
  /** That locale's raw `referral.shareMessage` string. */
  template: string;
  percent: number;
  link: string;
}

/**
 * The spec's own disclosure rule for this message ("তুমি কিনলে আমি credit
 * পাব" — "I get credit when you buy"): every locale's template is expected
 * to say so itself, in its own words, not only state the discount. This
 * module's tests check the `{percent}` and `{link}` tokens actually got
 * replaced — the part a template could get wrong — not the prose around
 * them, which is a translation call, not a code one.
 */
export function buildReferralShareMessage(params: ReferralShareMessageParams): string {
  return interpolate(params.template, {
    percent: String(params.percent),
    link: params.link,
  });
}
