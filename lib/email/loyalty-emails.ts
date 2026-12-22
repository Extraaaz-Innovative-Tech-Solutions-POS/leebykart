import { sendEmail } from "@/lib/email/email";
import { DEFAULT_STORE_NAME } from "@/config/branding.config";
import type { ISettings } from "@/models/settings.model";
import { escapeHtml } from "@/lib/email/escape-html";

/**
 * "Your points are about to expire": how many, when, and where to spend them.
 * Sent once per run of lots that enter the reminder window, never more than
 * the sweep says (lib/loyalty/expiry.ts).
 */
export async function sendLoyaltyPointsExpiringEmail(
  data: {
    to: string;
    customerName?: string;
    /** Points that end within the reminder window, all lots together. */
    points: number;
    /** When the first of them ends. */
    expiresAt: Date;
    /** What a point is worth at checkout, to say what is at stake. */
    worth?: string;
    accountUrl: string;
  },
  settings?: ISettings,
  /** See `sendEmail`. */
  dedupeKey?: string,
) {
  const storeName = settings?.general?.storeName || DEFAULT_STORE_NAME;
  const points = new Intl.NumberFormat("en").format(data.points);
  const date = new Date(data.expiresAt).toLocaleDateString("en", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
  const paragraph = (text: string) =>
    `<p style="margin:0 0 16px; color:#52525b; font-size:15px; line-height:1.6;">${escapeHtml(text)}</p>`;

  const html = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(points)} points are about to expire</title>
</head>
<body style="margin:0; padding:0; background:#f4f4f5; font-family:Arial, sans-serif; color:#18181b;">
  <div style="max-width:600px; margin:0 auto; padding:24px;">
    <div style="text-align:center; padding:16px 0; font-size:24px; font-weight:700;">
      ${escapeHtml(storeName)}
    </div>
    <div style="background:#fff; border-radius:8px; padding:28px; box-shadow:0 1px 3px rgba(0,0,0,.08);">
      <p style="margin:0 0 16px; color:#52525b; font-size:14px;">Hi ${escapeHtml(data.customerName || "there")},</p>
      <h1 style="font-size:20px; margin:0 0 8px;">${escapeHtml(points)} of your points are about to expire</h1>
      ${paragraph(`The first of them ends on ${date}. Points that are not used by then are taken off your balance.`)}
      ${data.worth ? paragraph(`Together they're worth ${data.worth} off an order. You can use them at checkout.`) : ""}
      <div style="height:1px; background:#e4e4e7; margin:8px 0 24px;"></div>
      <a href="${escapeHtml(data.accountUrl)}" style="display:inline-block; padding:12px 18px; background:#18181b; color:#ffffff; text-decoration:none; border-radius:6px; font-size:14px; font-weight:600;">See your points</a>
    </div>
  </div>
</body>
</html>`;

  return sendEmail({
    to: data.to,
    subject: `${points} of your points are about to expire`,
    html,
    settings,
    dedupeKey,
  });
}
