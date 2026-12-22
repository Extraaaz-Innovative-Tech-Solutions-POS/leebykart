import "server-only";

import { sendEmail } from "@/lib/email/email";
import { emailLinkHref, escapeHtml } from "@/lib/email/escape-html";
import { CHANNELS } from "@/lib/extraaaz/policy";
import { brandForOrganisation } from "@/lib/extraaaz/branding";
import type { ResolvedBrand } from "@/lib/extraaaz/brand";

/**
 * Network notifications in the tenant's brand (FR-42, WL-3).
 *
 * Email goes out on the store's SMTP with the tenant's sender name and
 * reply-to. SMS and WhatsApp are switched off in policy until their provider
 * accounts exist; `CHANNELS` is what turns them on, and `sendSms` /
 * `sendWhatsapp` are where those providers plug in.
 */
/** A vendor's email is its owner's account email; the vendor record holds none. */
export async function vendorEmail(vendorId: string | null | undefined): Promise<string | null> {
  if (!vendorId) return null;
  const { Vendor, User } = await import("@/models");
  const vendor = await Vendor.findById(vendorId).select("userId").lean<{ userId?: unknown }>();
  if (!vendor?.userId) return null;
  const user = await User.findById(vendor.userId).select("email").lean<{ email?: string }>();
  return user?.email ?? null;
}

export async function sendNetworkEmail(input: {
  organisationId: string | null;
  to: string;
  subject: string;
  heading: string;
  body: string;
  actionLabel?: string;
  actionUrl?: string;
  dedupeKey?: string;
}): Promise<boolean> {
  if (!CHANNELS.email) return false;
  const brand = await brandForOrganisation(input.organisationId);
  return sendEmail({
    to: input.to,
    subject: input.subject,
    html: renderNetworkEmail(brand, input),
    fromName: brand.senderName,
    replyTo: brand.supportEmail ?? undefined,
    dedupeKey: input.dedupeKey,
  });
}

export function renderNetworkEmail(
  brand: ResolvedBrand,
  input: { heading: string; body: string; actionLabel?: string; actionUrl?: string },
) {
  const href = input.actionUrl ? emailLinkHref(input.actionUrl) : undefined;
  const logo = brand.logoUrl
    ? `<img src="${escapeHtml(brand.logoUrl)}" alt="${escapeHtml(brand.name)}" style="max-height:40px" />`
    : `<strong style="font-size:18px;color:${brand.primaryColor}">${escapeHtml(brand.name)}</strong>`;
  const action =
    href && input.actionLabel
      ? `<p style="margin:24px 0"><a href="${href}" style="background:${brand.primaryColor};color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none">${escapeHtml(input.actionLabel)}</a></p>`
      : "";
  const support = brand.supportEmail || brand.supportPhone
    ? `<p style="color:#57534e;font-size:12px">Help: ${[brand.supportEmail, brand.supportPhone].filter(Boolean).map((v) => escapeHtml(v)).join(" · ")}</p>`
    : "";
  const powered = brand.poweredByVisible ? `<p style="color:#a8a29e;font-size:11px">Powered by Lee by Kart</p>` : "";
  return `<div style="font-family:Segoe UI,Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px">
${logo}
<h1 style="font-size:20px;margin:20px 0 8px">${escapeHtml(input.heading)}</h1>
<p style="line-height:1.5">${escapeHtml(input.body)}</p>
${action}
${support}
${powered}
</div>`;
}

/**
 * SMS in the tenant's name, through Storify's SMS outbox (Settings → SMS).
 * Sends nothing while `CHANNELS.sms` is off or no SMS provider is configured.
 */
export async function sendNetworkSms(input: {
  organisationId: string | null;
  to: string;
  message: string;
  link?: string;
  dedupeKey?: string;
}): Promise<boolean> {
  if (!CHANNELS.sms) return false;
  const [{ sendSms, isSmsDeliveryConfigured }, { normalizePhoneNumber }, { buildNotificationSmsBody }, { getSettings }] =
    await Promise.all([
      import("@/lib/sms/sms"),
      import("@/lib/sms/phone"),
      import("@/lib/sms/sms-text"),
      import("@/models"),
    ]);
  const e164 = normalizePhoneNumber(input.to, { defaultCountry: "IN" });
  if (!e164) return false;
  const settings = await getSettings();
  if (!isSmsDeliveryConfigured(settings as never, e164)) return false;
  const brand = await brandForOrganisation(input.organisationId);
  const result = await sendSms({
    to: e164,
    body: buildNotificationSmsBody({ storeName: brand.name, message: input.message, link: input.link }),
    category: "transactional",
    dedupeKey: input.dedupeKey,
  });
  return Boolean((result as { sent?: boolean } | undefined)?.sent ?? result);
}

/** WhatsApp waits on the provider account Leebykart opens; `CHANNELS.whatsapp` stays off until then. */
export function whatsappAvailable(): boolean {
  return CHANNELS.whatsapp;
}
