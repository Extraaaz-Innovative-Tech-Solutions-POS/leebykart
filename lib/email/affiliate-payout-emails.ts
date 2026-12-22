import { sendEmail } from "@/lib/email/email";
import { DEFAULT_STORE_NAME } from "@/config/branding.config";
import type { ISettings } from "@/models/settings.model";
import { escapeHtml } from "@/lib/email/escape-html";

/**
 * "Your payout was sent" / "came back" / "could not be sent" / "was cancelled"
 * — the affiliate side of the same four events a vendor payout already emails
 * (lib/notifications/notifications.ts's `notifyVendorPayout`). Kept as a
 * direct email rather than routed through the generic notification/channel
 * settings system: these emails were written before the "affiliate"
 * notification type and its settings section existed.
 */

export type AffiliatePayoutEmailEvent = "paid" | "returned" | "failed" | "cancelled";

function formatMoney(amount: number, currency: string) {
  return new Intl.NumberFormat("en", { style: "currency", currency: currency || "USD" }).format(amount);
}

export async function sendAffiliatePayoutEmail(
  data: {
    to: string;
    name?: string;
    event: AffiliatePayoutEmailEvent;
    amount: number;
    bonusAmount?: number;
    currency: string;
    method: string;
    reference?: string | null;
    note?: string | null;
    accountUrl: string;
  },
  settings?: ISettings,
  dedupeKey?: string,
) {
  const storeName = settings?.general?.storeName || DEFAULT_STORE_NAME;
  const amount = formatMoney(data.amount + (data.bonusAmount || 0), data.currency);
  const greeting = data.name ? `Hi ${escapeHtml(data.name)},` : "Hi,";
  const storeCredit = data.method === "store_credit";

  const copy: Record<AffiliatePayoutEmailEvent, { subject: string; line: string }> = {
    paid: {
      subject: `Your affiliate payout of ${amount} was sent`,
      line: storeCredit
        ? `${amount} was added to your store credit, including your bonus for choosing store credit.`
        : `${amount} was sent to you${data.reference ? ` (reference ${escapeHtml(data.reference)})` : ""}.`,
    },
    returned: {
      subject: "Your affiliate payout came back",
      line: `${amount} came back to the store${data.note ? `: ${escapeHtml(data.note)}` : ""}. It will be included in your next payout.`,
    },
    failed: {
      subject: "Your affiliate payout could not be sent",
      line: `${amount} could not be sent${data.note ? `: ${escapeHtml(data.note)}` : ""}. It will be included in your next payout.`,
    },
    cancelled: {
      subject: "Your affiliate payout was cancelled",
      line: `A draft payout of ${amount} was cancelled${data.note ? `: ${escapeHtml(data.note)}` : ""}. It will be included in your next payout.`,
    },
  };
  const { subject, line } = copy[data.event];

  const html = `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0; padding:0; background:#f4f4f5; font-family:Arial, sans-serif; color:#18181b;">
  <div style="max-width:600px; margin:0 auto; padding:24px;">
    <p style="margin:0 0 16px; font-size:15px;">${greeting}</p>
    <p style="margin:0 0 16px; font-size:15px; line-height:1.6;">${line}</p>
    <p style="margin:24px 0;"><a href="${escapeHtml(data.accountUrl)}" style="display:inline-block; padding:12px 20px; background:#18181b; color:#fff; text-decoration:none; border-radius:6px; font-weight:600;">View your affiliate account</a></p>
    <p style="color:#71717a; font-size:13px;">${escapeHtml(storeName)}</p>
  </div>
</body>
</html>`;

  return sendEmail({
    to: data.to,
    subject,
    category: "affiliate",
    settings,
    html,
    text: `${greeting}\n\n${line.replace(/<[^>]+>/g, "")}\n\n${data.accountUrl}`,
    dedupeKey,
  });
}
