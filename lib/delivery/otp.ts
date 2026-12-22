import { createHash, randomInt } from "node:crypto";
import { decryptSecret, encryptSecret, type EncryptedSecret } from "@/lib/auth/secret-box";
import { checkRateLimit } from "@/lib/rate-limit";

/**
 * The delivery OTP (module spec §5): a 4-digit code created at pickup, shown
 * to the customer, entered by the rider at the door. Checking a code goes
 * through its hash alone (`DeliveryJob.otpHash`, the same `sha256` convention
 * `models/password-reset.model.ts` uses for a reset token); an encrypted copy
 * (`otpCipher`) lets the customer's order page show it while the job is out
 * (`sealOtp`). The code also sits in the messages sent to the customer, as
 * any code sent by message does. The attempt lock and resend throttle live as
 * plain fields on the job itself, updated through the same atomic-claim idiom `lib/auth/login-lockout.ts`
 * uses for a sign-in lock, so two concurrent "try this code" calls cannot
 * both succeed past the limit.
 */
export const OTP_MAX_ATTEMPTS = 5;
/** How long a locked code stays locked. Not specified by the module spec
 *  beyond "Five wrong entries lock the code"; this is a reasonable default. */
export const OTP_LOCK_MINUTES = 30;
export const OTP_MAX_RESENDS_PER_HOUR = 3;

export function generateOtp(): string {
  return String(randomInt(0, 10000)).padStart(4, "0");
}

/** The code is salted with the job's own id, so the same 4 digits on two
 *  different jobs never share a hash. */
export function otpHashFor(jobId: unknown, code: string): string {
  return createHash("sha256").update(`${String(jobId)}:${code}`).digest("hex");
}

/**
 * An encrypted copy of the code (`DeliveryJob.otpCipher`), so the customer's
 * order page can show it (module spec §12) without the plain code sitting in
 * the database. Checking a code still goes through `otpHash`; this copy is for
 * showing it back to the customer who was sent it, only while the job is out,
 * and is removed when the job ends. Never throws: with no encryption key set
 * the copy is simply not kept and the customer relies on the message they were
 * sent, so a missing key can never block a pickup.
 */
export function sealOtp(code: string): EncryptedSecret | undefined {
  try {
    return encryptSecret(code, "DELIVERY_ENCRYPTION_KEY");
  } catch (error) {
    console.error("The delivery code could not be sealed for the order page", error);
    return undefined;
  }
}

export function openOtp(sealed: EncryptedSecret | undefined | null): string | null {
  if (!sealed) return null;
  try {
    return decryptSecret(sealed, "DELIVERY_ENCRYPTION_KEY");
  } catch {
    return null;
  }
}

/** At most `OTP_MAX_RESENDS_PER_HOUR` sends of a job's code, per rolling hour. */
export async function isOtpResendAllowed(jobId: unknown): Promise<boolean> {
  const result = await checkRateLimit(`rider-otp-resend:${String(jobId)}`, {
    windowMs: 60 * 60 * 1000,
    max: OTP_MAX_RESENDS_PER_HOUR,
  });
  return result.allowed;
}
