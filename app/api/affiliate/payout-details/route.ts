import * as z from "zod";
import { withApi } from "@/lib/api/handler";
import { validateBody } from "@/lib/api/validate";
import { successResponse } from "@/lib/api/response";
import { ValidationError } from "@/lib/api/errors";
import { connectDB } from "@/lib/db";
import { Affiliate, User } from "@/models";
import { getSettings } from "@/models/settings.model";
import { AFFILIATE_PAYOUT_METHODS, getAffiliateSettings } from "@/lib/affiliate/settings";
import {
  activePendingPayoutChange,
  maskPayoutDetails,
  requestAffiliatePayoutDetailsChange,
  summarizePayoutDetails,
  type AffiliatePayoutRecord,
} from "@/lib/affiliate/payout-details";
import { appBaseUrl } from "@/lib/app-url";
import { sendEmail } from "@/lib/email/email";
import { escapeHtml } from "@/lib/email/escape-html";

const PayoutDetailsSchema = z.object({
  method: z.enum(AFFILIATE_PAYOUT_METHODS),
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/),
  details: z.unknown().optional(),
});

/**
 * The caller's own confirmed and pending payout details, masked — never raw
 * bank/wallet numbers. `summary` is the little that says which account is set
 * (last four of a bank account, a PayPal address with its name hidden).
 */
export const GET = withApi({ auth: "user" }, async ({ session }) => {
  await connectDB();
  const affiliate = await Affiliate.findOne({ userId: session.user.id })
    .select("payout")
    .lean<{ payout?: AffiliatePayoutRecord } | null>();
  if (!affiliate) throw new ValidationError("No affiliate account");
  const pending = activePendingPayoutChange(affiliate.payout);
  return successResponse({
    method: affiliate.payout?.method ?? null,
    currency: affiliate.payout?.currency ?? null,
    details: maskPayoutDetails(affiliate.payout?.details ?? null),
    summary: summarizePayoutDetails(affiliate.payout?.method, affiliate.payout?.details),
    pending: pending
      ? { method: pending.method ?? null, currency: pending.currency ?? null, requestedAt: pending.requestedAt, expiresAt: pending.expiresAt }
      : null,
  });
});

/**
 * Saves a new payout method/details as pending (P1-4: "a change is saved as
 * pending and takes effect only after the confirmation link ... is opened").
 */
export const POST = withApi(
  { auth: "user", rateLimit: { action: "affiliate:payout-details:request", preset: "moderate" } },
  async ({ request, session }) => {
    const body = await validateBody(request, PayoutDetailsSchema);
    // A method the store switched off is not one to be paid by, whatever the
    // page offered when it loaded.
    const { payoutMethods } = await getAffiliateSettings();
    if (!payoutMethods.includes(body.method)) {
      throw new ValidationError({ method: ["Choose a payout method"] });
    }
    await connectDB();
    const affiliate = await Affiliate.findOne({ userId: session.user.id }).select("_id").lean<{ _id: unknown } | null>();
    if (!affiliate) throw new ValidationError("No affiliate account");

    const { token } = await requestAffiliatePayoutDetailsChange(String(affiliate._id), body);

    const user = await User.findById(session.user.id).select("name email").lean<{ name?: string; email?: string } | null>();
    if (user?.email) {
      const settings = await getSettings();
      // Not /account/... — that area requires a session, which would defeat
      // a token-only link (see the confirm page's own comment).
      const confirmUrl = `${appBaseUrl()}/affiliate/confirm-payout-details?token=${token}`;
      const greeting = user.name ? `Hi ${escapeHtml(user.name)},` : "Hi,";
      await sendEmail({
        to: user.email,
        subject: "Confirm your new affiliate payout details",
        category: "affiliate",
        settings,
        html: `<p>${greeting}</p><p>Confirm the new payout details for your affiliate account.</p><p style="margin:24px 0"><a href="${escapeHtml(confirmUrl)}" style="display:inline-block;padding:12px 20px;background:#18181b;color:#fff;text-decoration:none;border-radius:6px;font-weight:600">Confirm payout details</a></p><p style="color:#71717a;font-size:13px">This link expires in 24 hours. If you did not request this, ignore this email — your current payout details stay unchanged.</p>`,
        text: `${greeting}\n\nConfirm the new payout details for your affiliate account: ${confirmUrl}\n\nThis link expires in 24 hours. If you did not request this, ignore this email.`,
      });
    }
    return successResponse({ requested: true }, "Check your email to confirm the change");
  },
);
