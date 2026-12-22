/**
 * The shapes Twilio's identifiers and senders take, and MiM SMS's sender:
 * checked when the SMS settings are saved (lib/sms/sms-settings.ts), and as an
 * admin types them.
 */

const TWILIO_ACCOUNT_SID_PATTERN = /^AC[0-9a-f]{32}$/i;
const TWILIO_MESSAGING_SERVICE_SID_PATTERN = /^MG[0-9a-f]{32}$/i;
const E164_PATTERN = /^\+[1-9]\d{6,14}$/;
/** Twilio alphanumeric sender IDs: 1–11 letters, digits and spaces, one letter at least. */
const ALPHANUMERIC_SENDER_PATTERN = /^(?=.*[A-Za-z])[A-Za-z0-9 ]{1,11}$/;
/** A MiM non-masking sender: the number MiM gave the account, as bare digits. */
const MIM_SENDER_NUMBER_PATTERN = /^\d{10,15}$/;

export function isTwilioAccountSid(value: string): boolean {
  return TWILIO_ACCOUNT_SID_PATTERN.test(value.trim());
}

export function isMessagingServiceSid(value: string): boolean {
  return TWILIO_MESSAGING_SERVICE_SID_PATTERN.test(value.trim());
}

/** "+1 (415) 555-0100", as numbers are copied out of the Twilio console, as "+14155550100". */
export function normalizeSmsSender(raw: string): string {
  const value = raw.trim();
  return value.startsWith("+") ? `+${value.replace(/\D/g, "")}` : value;
}

/** A number with its country code, or a sender ID of up to 11 letters and digits. */
export function isValidSmsSender(raw: string): boolean {
  const sender = normalizeSmsSender(raw);
  return E164_PATTERN.test(sender) || ALPHANUMERIC_SENDER_PATTERN.test(sender);
}

/**
 * A name rather than a number. Nobody can reply to one, so a customer cannot
 * text STOP to it.
 */
export function isAlphanumericSender(raw: string): boolean {
  const sender = normalizeSmsSender(raw);
  return !E164_PATTERN.test(sender) && ALPHANUMERIC_SENDER_PATTERN.test(sender);
}

/**
 * "+880 9612-345678", as a non-masking number is copied out of the MiM panel,
 * as "8809612345678": MiM writes its numbers without the plus. A masking name
 * is kept as typed.
 */
export function normalizeMimSmsSender(raw: string): string {
  const value = raw.trim();
  return /^\+?[\d\s().-]+$/.test(value) ? value.replace(/\D/g, "") : value;
}

/**
 * A MiM sender name: the masking name MiM approved for the account (up to 11
 * letters and digits, the most a text's sender can show), or the account's
 * non-masking number.
 */
export function isValidMimSmsSender(raw: string): boolean {
  const sender = normalizeMimSmsSender(raw);
  return (
    MIM_SENDER_NUMBER_PATTERN.test(sender) || ALPHANUMERIC_SENDER_PATTERN.test(sender)
  );
}
