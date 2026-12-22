import { sendEmail } from "@/lib/email/email";
import { DEFAULT_STORE_NAME } from "@/config/branding.config";
import type { ISettings } from "@/models/settings.model";
import { escapeHtml } from "@/lib/email/escape-html";
import { formatCurrency } from "@/lib/intl/money";

function paragraph(text: string) {
  return `<p style="margin:0 0 16px; color:#52525b; font-size:15px; line-height:1.6;">${escapeHtml(text)}</p>`;
}

function shell(storeName: string, title: string, body: string, cta?: { label: string; url: string }) {
  return `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(title)}</title>
</head>
<body style="margin:0; padding:0; background:#f4f4f5; font-family:Arial, sans-serif; color:#18181b;">
  <div style="max-width:600px; margin:0 auto; padding:24px;">
    <div style="text-align:center; padding:16px 0; font-size:24px; font-weight:700;">
      ${escapeHtml(storeName)}
    </div>
    <div style="background:#fff; border-radius:8px; padding:28px; box-shadow:0 1px 3px rgba(0,0,0,.08);">
      <h1 style="font-size:20px; margin:0 0 8px;">${escapeHtml(title)}</h1>
      ${body}
      ${
        cta
          ? `<div style="height:1px; background:#e4e4e7; margin:8px 0 24px;"></div>
      <a href="${escapeHtml(cta.url)}" style="display:inline-block; padding:12px 18px; background:#18181b; color:#ffffff; text-decoration:none; border-radius:6px; font-size:14px; font-weight:600;">${escapeHtml(cta.label)}</a>`
          : ""
      }
    </div>
  </div>
</body>
</html>`;
}

function storeNameOf(settings?: ISettings) {
  return settings?.general?.storeName || DEFAULT_STORE_NAME;
}

/** Sent the moment an application is submitted. */
export async function sendAffiliateApplicationReceivedEmail(
  data: { to: string; name?: string; accountUrl: string },
  settings?: ISettings,
  dedupeKey?: string,
) {
  const storeName = storeNameOf(settings);
  const title = "We've received your affiliate application";
  const html = shell(
    storeName,
    title,
    `${paragraph(`Hi ${data.name || "there"},`)}${paragraph(
      `Thanks for applying to the ${storeName} affiliate program. We review every application by hand — we'll email you as soon as a decision is made.`,
    )}`,
    { label: "View your application", url: data.accountUrl },
  );
  return sendEmail({ to: data.to, subject: title, html, settings, dedupeKey, category: "notification" });
}

/** Sent on approval, with the affiliate's own share link front and center. */
export async function sendAffiliateApplicationApprovedEmail(
  data: {
    to: string;
    name?: string;
    code: string;
    shareUrl: string;
    accountUrl: string;
  },
  settings?: ISettings,
  dedupeKey?: string,
) {
  const storeName = storeNameOf(settings);
  const title = "You're approved — welcome to the affiliate program";
  const html = shell(
    storeName,
    title,
    `${paragraph(`Hi ${data.name || "there"},`)}${paragraph(
      `Your application to the ${storeName} affiliate program has been approved. Your code is ${data.code}, and your share link is:`,
    )}${paragraph(data.shareUrl)}${paragraph(
      "Share it however you promote — just label posts as ads, as the program's terms ask.",
    )}`,
    { label: "Open your affiliate dashboard", url: data.accountUrl },
  );
  return sendEmail({ to: data.to, subject: title, html, settings, dedupeKey, category: "notification" });
}

/** Sent on rejection, with the admin's note as the reason. */
export async function sendAffiliateApplicationRejectedEmail(
  data: { to: string; name?: string; reason?: string; accountUrl: string },
  settings?: ISettings,
  dedupeKey?: string,
) {
  const storeName = storeNameOf(settings);
  const title = "About your affiliate application";
  const html = shell(
    storeName,
    title,
    `${paragraph(`Hi ${data.name || "there"},`)}${paragraph(
      `We're not able to approve your application to the ${storeName} affiliate program right now.`,
    )}${data.reason ? paragraph(data.reason) : ""}${paragraph(
      "You're welcome to apply again.",
    )}`,
    { label: "View your application", url: data.accountUrl },
  );
  return sendEmail({ to: data.to, subject: title, html, settings, dedupeKey, category: "notification" });
}

/** The weekly summary of newly-approved commissions — never one email per order. */
export async function sendAffiliateCommissionDigestEmail(
  data: {
    to: string;
    name?: string;
    orderCount: number;
    amount: number;
    currency: string;
    accountUrl: string;
  },
  settings?: ISettings,
  dedupeKey?: string,
) {
  const storeName = storeNameOf(settings);
  const amount = formatCurrency(data.amount, data.currency);
  const title = "Your commissions this week";
  const html = shell(
    storeName,
    title,
    `${paragraph(`Hi ${data.name || "there"},`)}${paragraph(
      `${data.orderCount} order${data.orderCount === 1 ? "" : "s"} earned you ${amount} in commission this week, now approved and counted toward your next payout.`,
    )}`,
    { label: "View your affiliate account", url: data.accountUrl },
  );
  return sendEmail({ to: data.to, subject: title, html, settings, dedupeKey, category: "notification" });
}

/** Sent when an admin suspends an approved affiliate, with their note as the reason. */
export async function sendAffiliateSuspendedEmail(
  data: { to: string; name?: string; reason?: string; accountUrl: string },
  settings?: ISettings,
  dedupeKey?: string,
) {
  const storeName = storeNameOf(settings);
  const title = "Your affiliate account has been suspended";
  const html = shell(
    storeName,
    title,
    `${paragraph(`Hi ${data.name || "there"},`)}${paragraph(
      `Your account in the ${storeName} affiliate program has been suspended. Your existing links stop earning new commission until it is lifted.`,
    )}${data.reason ? paragraph(data.reason) : ""}`,
    { label: "View your account", url: data.accountUrl },
  );
  return sendEmail({ to: data.to, subject: title, html, settings, dedupeKey, category: "notification" });
}

/** Sent on a tax/KYC decision — verified, or rejected with the admin's note. */
export async function sendAffiliateTaxDecisionEmail(
  data: {
    to: string;
    name?: string;
    outcome: "verified" | "rejected";
    reason?: string;
    accountUrl: string;
  },
  settings?: ISettings,
  dedupeKey?: string,
) {
  const storeName = storeNameOf(settings);
  const verified = data.outcome === "verified";
  const title = verified
    ? "Your tax information was verified"
    : "Your tax information needs another look";
  const html = shell(
    storeName,
    title,
    `${paragraph(`Hi ${data.name || "there"},`)}${
      verified
        ? paragraph(
            `We've verified the tax information you submitted to the ${storeName} affiliate program. Your payouts are no longer held for this.`,
          )
        : `${paragraph(
            `We're not able to accept the tax information you submitted to the ${storeName} affiliate program yet.`,
          )}${data.reason ? paragraph(data.reason) : ""}${paragraph("Please resubmit it from your account.")}`
    }`,
    { label: "View your account", url: data.accountUrl },
  );
  return sendEmail({ to: data.to, subject: title, html, settings, dedupeKey, category: "notification" });
}
