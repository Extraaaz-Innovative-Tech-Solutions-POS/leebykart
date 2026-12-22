import { sendEmail } from "@/lib/email/email";
import { DEFAULT_STORE_NAME } from "@/config/branding.config";
import type { ISettings } from "@/models/settings.model";
import { escapeHtml } from "@/lib/email/escape-html";

function formatMoney(amount: number, currency: string) {
  return new Intl.NumberFormat("en", {
    style: "currency",
    currency: currency || "USD",
  }).format(amount);
}

function shell(storeName: string, title: string, bodyHtml: string, ctaHref: string, ctaLabel: string) {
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
      <h1 style="font-size:20px; margin:0 0 16px;">${escapeHtml(title)}</h1>
      ${bodyHtml}
      <div style="height:1px; background:#e4e4e7; margin:8px 0 24px;"></div>
      <a href="${escapeHtml(ctaHref)}" style="display:inline-block; padding:12px 18px; background:#18181b; color:#ffffff; text-decoration:none; border-radius:6px; font-size:14px; font-weight:600;">${escapeHtml(ctaLabel)}</a>
    </div>
  </div>
</body>
</html>`;
}

function paragraph(text: string) {
  return `<p style="margin:0 0 16px; color:#52525b; font-size:15px; line-height:1.6;">${escapeHtml(text)}</p>`;
}

/** To the referrer: their reward landed, as store credit or as points. */
export async function sendReferralRewardEmail(
  data: {
    to: string;
    customerName?: string;
    reward: { type: "store_credit" | "points"; amount: number; currency?: string };
    accountUrl: string;
  },
  settings?: ISettings,
  dedupeKey?: string,
) {
  const storeName = settings?.general?.storeName || DEFAULT_STORE_NAME;
  const amountLabel =
    data.reward.type === "points"
      ? `${data.reward.amount} points`
      : formatMoney(data.reward.amount, data.reward.currency || "USD");

  const html = shell(
    storeName,
    `You earned ${amountLabel} for your referral`,
    `${paragraph(`Hi ${data.customerName || "there"},`)}${paragraph(
      data.reward.type === "points"
        ? `A friend you referred placed their first order, and ${amountLabel} were added to your loyalty balance.`
        : `A friend you referred placed their first order, and ${amountLabel} in store credit was added to your account.`,
    )}`,
    data.accountUrl,
    "See your referrals",
  );

  return sendEmail({
    to: data.to,
    subject: `You earned ${amountLabel} for your referral`,
    html,
    settings,
    dedupeKey,
  });
}

/** To the referrer: a friend's refund cancelled a reward that was still pending. */
export async function sendReferralRefundCancelledEmail(
  data: { to: string; customerName?: string; accountUrl: string },
  settings?: ISettings,
  dedupeKey?: string,
) {
  const storeName = settings?.general?.storeName || DEFAULT_STORE_NAME;
  const html = shell(
    storeName,
    "A referral reward was cancelled",
    `${paragraph(`Hi ${data.customerName || "there"},`)}${paragraph(
      "A friend you referred refunded their order, so the reward for that referral will not be given.",
    )}`,
    data.accountUrl,
    "See your referrals",
  );

  return sendEmail({
    to: data.to,
    subject: "A referral reward was cancelled",
    html,
    settings,
    dedupeKey,
  });
}

/** To the friend, once, right after they create their account: their discount code. */
export async function sendFriendCouponEmail(
  data: {
    to: string;
    customerName?: string;
    couponCode: string;
    percent: number;
    shopUrl: string;
  },
  settings?: ISettings,
  dedupeKey?: string,
) {
  const storeName = settings?.general?.storeName || DEFAULT_STORE_NAME;
  const html = shell(
    storeName,
    `Here's your ${data.percent}% off code`,
    `${paragraph(`Hi ${data.customerName || "there"},`)}${paragraph(
      `Welcome! Use the code below to get ${data.percent}% off your first order.`,
    )}<p style="margin:0 0 16px; font-size:18px; font-weight:700; letter-spacing:1px;">${escapeHtml(data.couponCode)}</p>`,
    data.shopUrl,
    "Start shopping",
  );

  return sendEmail({
    to: data.to,
    subject: `Here's your ${data.percent}% off code`,
    html,
    settings,
    dedupeKey,
  });
}
