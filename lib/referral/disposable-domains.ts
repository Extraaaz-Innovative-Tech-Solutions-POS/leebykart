/**
 * A small, hand-picked list of disposable/temporary-inbox domains — the
 * kind a self-referral script reaches for first, not an exhaustive block
 * list. A fraud *signal* (P2-2's `scoreReferral`), not a signup gate: a real
 * disposable-domain service disappears and reappears under new names faster
 * than a bundled list can track, so this only ever adds points toward
 * review, never denies on its own.
 */
const DISPOSABLE_EMAIL_DOMAINS: ReadonlySet<string> = new Set([
  "mailinator.com",
  "guerrillamail.com",
  "guerrillamail.net",
  "guerrillamail.org",
  "sharklasers.com",
  "yopmail.com",
  "yopmail.net",
  "10minutemail.com",
  "10minutemail.net",
  "temp-mail.org",
  "tempmail.com",
  "tempmail.net",
  "throwawaymail.com",
  "trashmail.com",
  "getnada.com",
  "maildrop.cc",
  "mailnesia.com",
  "dispostable.com",
  "fakeinbox.com",
  "spamgourmet.com",
  "mintemail.com",
  "mohmal.com",
  "moakt.com",
  "emailondeck.com",
  "discard.email",
  "inboxbear.com",
  "mail-temp.com",
  "burnermail.io",
  "tempinbox.com",
  "33mail.com",
]);

export function isDisposableEmailDomain(normalizedEmail: string): boolean {
  const domain = normalizedEmail.split("@")[1];
  return Boolean(domain && DISPOSABLE_EMAIL_DOMAINS.has(domain));
}
