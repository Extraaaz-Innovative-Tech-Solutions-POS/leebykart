import { createHash, randomBytes } from "node:crypto";
import { USER_ROLES } from "@/config/app.config";
import { DEFAULT_STORE_NAME } from "@/config/branding.config";
import { ApiError, ConflictError, ValidationError } from "@/lib/api/errors";
import { appBaseUrl } from "@/lib/app-url";
import { connectDB } from "@/lib/db";
import { isEmailDeliveryConfigured, sendEmail } from "@/lib/email/email";
import { normalizePhoneNumber } from "@/lib/sms/phone";
import { isSmsDeliveryConfigured, sendSms } from "@/lib/sms/sms";
import { RiderApplication } from "@/models/rider-application.model";
import { RiderInvite, type IRiderInvite } from "@/models/rider-invite.model";
import { getSettings } from "@/models/settings.model";
import { User } from "@/models/user.model";
import { deliveryCopy, formatDay } from "./copy";
import { localeOrDefault, personLocale } from "./onboarding-notify";
import { addDays, loadOnboardingSettings } from "./onboarding-settings";

/**
 * Invitations to apply (module spec §3): a manager sends a one-time link, by
 * email and by text, with the person's details filled in. The invited person
 * is reviewed like everyone else. Only a hash of the token is stored, the link
 * works once, and it expires.
 */
export const INVITE_TTL_DAYS = 7;

export const hashInviteToken = (token: string) => createHash("sha256").update(token).digest("hex");

const refuse = (reason: string, message: string) => new ConflictError(message, { reason });

/** Where an invitation's link goes: the website's "Become a rider" page, which also opens in the app. */
export const inviteLink = (locale: string, token: string) =>
  `${appBaseUrl()}/${locale}/become-a-rider?invite=${encodeURIComponent(token)}`;

export interface CreatedInvite {
  invite: IRiderInvite;
  /** Which channels carried the link. When none could, the manager passes the link on. */
  sentVia: Array<"email" | "sms">;
  /** Only when nothing could send it: the link, once, for the manager to share. */
  link?: string;
}

export async function createInvite(params: {
  name: string;
  email: string;
  phone?: string;
  branchId?: string;
  payPlanId?: string;
  locale?: string;
  invitedBy: string;
  now?: Date;
}): Promise<CreatedInvite> {
  const now = params.now ?? new Date();
  const name = params.name.trim();
  const email = params.email.trim().toLowerCase();
  const errors: Record<string, string[]> = {};
  if (!name) errors.name = ["Enter the person's name."];
  if (!/^\S+@\S+\.\S+$/.test(email)) errors.email = ["Enter a valid email address."];
  if (Object.keys(errors).length) throw new ValidationError(errors);

  await connectDB();
  const onboarding = await loadOnboardingSettings();
  if (!onboarding.enabled || !onboarding.sources.invite) {
    throw refuse("DOOR_CLOSED", "Invitations are switched off in Settings → Rider onboarding.");
  }

  const settings = await getSettings();
  if (params.payPlanId && !(settings.riderPay?.plans ?? []).some((plan) => plan.id === params.payPlanId)) {
    throw new ValidationError({ payPlanId: ["Choose one of the store's pay plans."] });
  }

  // A team member, a seller or a rider cannot apply; someone mid-application needs no invitation.
  const account = await User.findOne({ email }).select("_id role").lean<{ _id: unknown; role?: string } | null>();
  if (account) {
    if (account.role && account.role !== USER_ROLES.CUSTOMER) {
      throw refuse("NOT_ELIGIBLE", "This email belongs to a team, seller or rider account, which cannot apply.");
    }
    if (await RiderApplication.exists({ userId: account._id, open: true })) {
      throw refuse("APPLICATION_EXISTS", "This person already has an application in progress.");
    }
  }

  const locale = account ? await personLocale(account._id, params.locale) : await localeOrDefault(params.locale);
  const say = await deliveryCopy(locale);
  const store = settings.general?.storeName || DEFAULT_STORE_NAME;
  const phone = params.phone?.trim() || undefined;
  const smsTo = phone
    ? normalizePhoneNumber(phone, { defaultCountry: settings.sms?.defaultCountry || settings.shipping?.origin?.country })
    : undefined;
  const canEmail = isEmailDeliveryConfigured(settings);
  const canSms = Boolean(smsTo) && isSmsDeliveryConfigured(settings);

  // Only the newest invitation to an address works: an older unused one is closed.
  await RiderInvite.updateMany({ email, usedAt: { $exists: false }, expiresAt: { $gt: now } }, { $set: { expiresAt: now } });

  const token = randomBytes(32).toString("base64url");
  const expiresAt = addDays(now, INVITE_TTL_DAYS);
  const invite = (
    await RiderInvite.create({
      name,
      email,
      phone,
      branchId: params.branchId || undefined,
      payPlanId: params.payPlanId || undefined,
      tokenHash: hashInviteToken(token),
      expiresAt,
      createdBy: params.invitedBy,
      sentVia: [],
      locale,
    })
  ).toObject() as IRiderInvite;

  const link = inviteLink(locale, token);
  const values = { name: name.split(/\s+/)[0] ?? name, store, link, date: formatDay(expiresAt, locale) };
  const sentVia: Array<"email" | "sms"> = [];
  if (canEmail) {
    const sent = await sendEmail({
      to: email,
      subject: say("invite.email.subject", values),
      html: `<p>${escapeHtml(say("invite.email.body", values)).replace(escapeHtml(link), `<a href="${escapeHtml(link)}">${escapeHtml(link)}</a>`)}</p>`,
      text: say("invite.email.body", values),
      settings,
      category: "notification",
    }).catch(() => false);
    if (sent) sentVia.push("email");
  }
  if (canSms && smsTo) {
    const result = await sendSms({
      to: smsTo,
      body: say("invite.sms", values),
      category: "notification",
      dedupeKey: `rider-invite:${String(invite._id)}:sms`,
      settings,
    });
    if (result.status === "sent" || result.status === "retrying") sentVia.push("sms");
  }
  await RiderInvite.updateOne({ _id: invite._id }, { $set: { sentVia } });
  return { invite: { ...invite, sentVia }, sentVia, ...(sentVia.length === 0 ? { link } : {}) };
}

const escapeHtml = (text: string) =>
  text.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char] ?? char);

export type InviteCheck =
  | { ok: true; invite: IRiderInvite }
  | { ok: false; reason: "INVITE_INVALID" | "INVITE_EXPIRED" | "INVITE_USED" };

/** What a token is worth now, without using it. */
export async function checkInvite(token: string, now: Date = new Date()): Promise<InviteCheck> {
  await connectDB();
  const invite = await RiderInvite.findOne({ tokenHash: hashInviteToken(token) })
    .select("+tokenHash")
    .lean<IRiderInvite | null>();
  if (!invite) return { ok: false, reason: "INVITE_INVALID" };
  if (invite.usedAt) return { ok: false, reason: "INVITE_USED" };
  if (invite.expiresAt.getTime() <= now.getTime()) return { ok: false, reason: "INVITE_EXPIRED" };
  return { ok: true, invite };
}

const INVITE_MESSAGES = {
  INVITE_INVALID: "This invitation link is not valid.",
  INVITE_EXPIRED: "This invitation has expired. Ask the store for a new one.",
  INVITE_USED: "This invitation has already been used.",
} as const;

/** The refusal for a token that is no good. */
export function inviteRefusal(reason: keyof typeof INVITE_MESSAGES): ApiError {
  const error = reason === "INVITE_INVALID"
    ? new ValidationError({ inviteToken: [INVITE_MESSAGES[reason]] })
    : new ConflictError(INVITE_MESSAGES[reason]);
  error.details = { reason };
  return error;
}

/**
 * Uses the invitation for the account that holds it: the token must be good
 * and the invited email must be the account's. The link works once, so the
 * claim is a conditional write; `releaseInvite` gives it back if the
 * application it was for could not be started.
 */
export async function claimInvite(params: {
  token: string;
  accountEmail: string;
  now?: Date;
}): Promise<IRiderInvite> {
  const now = params.now ?? new Date();
  const checked = await checkInvite(params.token, now);
  if (!checked.ok) throw inviteRefusal(checked.reason);
  if (checked.invite.email.toLowerCase() !== params.accountEmail.trim().toLowerCase()) {
    throw refuse("INVITE_EMAIL_MISMATCH", "This invitation was sent to another email address. Sign in with the invited one.");
  }
  const claimed = await RiderInvite.findOneAndUpdate(
    { _id: checked.invite._id, usedAt: { $exists: false }, expiresAt: { $gt: now } },
    { $set: { usedAt: now } },
    { new: true },
  ).lean<IRiderInvite | null>();
  if (!claimed) throw inviteRefusal("INVITE_USED");
  return claimed;
}

export async function releaseInvite(inviteId: unknown): Promise<void> {
  await RiderInvite.updateOne({ _id: inviteId }, { $unset: { usedAt: 1, applicationId: 1 } });
}

export async function linkInviteToApplication(inviteId: unknown, applicationId: unknown): Promise<void> {
  await RiderInvite.updateOne({ _id: inviteId }, { $set: { applicationId } });
}
