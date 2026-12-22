import { Types } from "mongoose";
import { withApi } from "@/lib/api/handler";
import { successResponse } from "@/lib/api/response";
import { ValidationError } from "@/lib/api/errors";
import { connectDB } from "@/lib/db";
import { USER_ROLES, USER_ACCOUNT_STATUS } from "@/config/app.config";
import { DEFAULT_STORE_NAME } from "@/config/branding.config";
import { defaultLocale, isValidLocale } from "@/config/i18n.config";
import { User, PasswordReset } from "@/models";
import { RiderProfile } from "@/models/rider-profile.model";
import { getSettings } from "@/models/settings.model";
import { isEmailDeliveryConfigured, sendEmail } from "@/lib/email/email";
import { ADMIN_AREA_PERMISSIONS as A } from "@/config/team-permissions.config";
import { teamHasAny } from "@/lib/access/team-permissions";
import { periodBounds, periodKey, resolveTimeZone } from "@/lib/delivery/periods";
import { DeliveryJob, DELIVERY_JOB_STATUS, OPEN_DELIVERY_JOB_STATUSES } from "@/models/delivery-job.model";
import { RiderWallet } from "@/models/rider-wallet.model";

/**
 * GET/POST /api/admin/riders (module spec §2 "Rider profile", §3's invite
 * path). This phase provisions a rider directly — the applicant-reviewed
 * onboarding flow (§3's other two paths) is follow-up work — but the
 * account itself is created exactly like a staff invite: no password is set
 * here, and the rider receives the same kind of invite link to set their
 * own, through the platform's existing `PasswordReset` "invite" token.
 */
type PasswordResetModelWithCreateToken = {
  createToken: (userId: unknown, purpose: "invite") => Promise<{ token: string }>;
};

/**
 * GET /api/admin/riders — each rider with today's work: open jobs and
 * today's deliveries (in the store's delivery time zone), and the cash they
 * hold (module spec §2: the rider list shows cash held to whoever may view
 * dispatch). What they have earned is shown only to people who can view rider
 * pay.
 */
export const GET = withApi(
  { auth: "admin", rateLimit: { action: "admin:riders:list" } },
  async ({ request, team }) => {
    await connectDB();
    const { searchParams } = request.nextUrl;
    const query: Record<string, unknown> = {};
    const onDuty = searchParams.get("onDuty");
    if (onDuty === "true") query.onDuty = true;
    if (onDuty === "false") query.onDuty = false;
    // A rider with no branch list works at every branch.
    const branch = searchParams.get("branch");
    if (branch) query.$or = [{ locationIds: branch }, { locationIds: { $size: 0 } }];
    // `q` finds a rider by name or email; paging is by `cursor` (the last id
    // of the page before) and `limit`, newest first.
    const q = (searchParams.get("q") ?? "").trim().slice(0, 80);
    if (q) {
      const pattern = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
      const users = await User.find({ $or: [{ name: pattern }, { email: pattern }] })
        .select("_id")
        .limit(200)
        .lean<Array<{ _id: unknown }>>();
      query.userId = { $in: users.map((user) => user._id) };
    }
    const cursor = searchParams.get("cursor");
    if (cursor && Types.ObjectId.isValid(cursor)) query._id = { $lt: new Types.ObjectId(cursor) };
    const requested = Number(searchParams.get("limit"));
    const limit = Number.isInteger(requested) && requested >= 1 ? Math.min(requested, 200) : 200;

    const page = await RiderProfile.find(query)
      .populate("user", "name email image status")
      .sort({ _id: -1 })
      .limit(limit + 1)
      .lean<Array<{ _id: unknown; userId: unknown } & Record<string, unknown>>>();
    const hasMore = page.length > limit;
    const profiles = hasMore ? page.slice(0, limit) : page;
    const nextCursor = hasMore ? String(profiles[profiles.length - 1]._id) : null;
    const ids = profiles.map((profile) => profile.userId);

    const settings = await getSettings();
    const today = periodBounds("day", periodKey("day", new Date(), resolveTimeZone(settings.delivery?.timeZone)), resolveTimeZone(settings.delivery?.timeZone));
    const [open, delivered, wallets] = await Promise.all([
      DeliveryJob.aggregate<{ _id: unknown; count: number }>([
        { $match: { riderId: { $in: ids }, status: { $in: OPEN_DELIVERY_JOB_STATUSES } } },
        { $group: { _id: "$riderId", count: { $sum: 1 } } },
      ]),
      DeliveryJob.aggregate<{ _id: unknown; count: number }>([
        { $match: { riderId: { $in: ids }, status: DELIVERY_JOB_STATUS.DELIVERED, deliveredAt: { $gte: today.start, $lt: today.end } } },
        { $group: { _id: "$riderId", count: { $sum: 1 } } },
      ]),
      RiderWallet.find({ riderId: { $in: ids } })
        .select("riderId earnings cashHeld currency")
        .lean<Array<{ riderId: unknown; earnings: number; cashHeld: number; currency: string }>>(),
    ]);
    const openOf = new Map(open.map((row) => [String(row._id), row.count]));
    const deliveredOf = new Map(delivered.map((row) => [String(row._id), row.count]));
    const walletOf = new Map(wallets.map((row) => [String(row.riderId), row]));
    const mayViewPay = !team || teamHasAny(team, [A.VIEW_RIDER_PAY, A.PAY_RIDERS]);

    const items = profiles.map((profile) => {
      const id = String(profile.userId);
      const wallet = walletOf.get(id);
      return {
        ...profile,
        work: { openJobs: openOf.get(id) ?? 0, deliveredToday: deliveredOf.get(id) ?? 0 },
        cashHeld: wallet?.cashHeld ?? 0,
        currency: wallet?.currency ?? settings.general.defaultCurrency,
        ...(mayViewPay ? { earnings: wallet?.earnings ?? 0 } : {}),
      };
    });
    return successResponse({ items, nextCursor });
  },
);

export const POST = withApi(
  { auth: "admin", rateLimit: { action: "admin:riders:create" }, demo: "block-mutations" },
  async ({ request, session }) => {
    await connectDB();
    const body = await request.json().catch(() => ({}));
    const name = String(body.name || "").trim();
    const email = String(body.email || "").trim().toLowerCase();
    if (!name || !email) {
      throw new ValidationError({
        ...(name ? {} : { name: ["Enter the rider's name."] }),
        ...(email ? {} : { email: ["Enter the rider's email."] }),
      });
    }
    if (await User.exists({ email })) {
      throw new ValidationError({ email: ["This email is already in use."] });
    }

    const settings = await getSettings();
    if (!isEmailDeliveryConfigured(settings)) {
      throw new ValidationError("Email is not configured. Configure SMTP settings first, to invite riders.");
    }

    const user = await User.create({
      name,
      email,
      phone: body.phone ? String(body.phone).trim() : undefined,
      role: USER_ROLES.RIDER,
      roles: [USER_ROLES.RIDER],
      status: USER_ACCOUNT_STATUS.ACTIVE,
      emailVerified: false,
    });

    const profile = await RiderProfile.create({
      userId: user._id,
      vehicleType: body.vehicleType || undefined,
      numberPlate: body.numberPlate ? String(body.numberPlate).trim() : undefined,
      locationIds: Array.isArray(body.locationIds) ? body.locationIds.map(String) : [],
      maxActiveJobs: Number.isFinite(body.maxActiveJobs) ? Number(body.maxActiveJobs) : undefined,
      payPlanId: body.payPlanId || undefined,
      cashLimit: Number.isFinite(body.cashLimit) ? Number(body.cashLimit) : undefined,
      isActive: true,
      onDuty: false,
      assignedBy: session.user.id,
    });

    const passwordResetModel = PasswordReset as unknown as PasswordResetModelWithCreateToken;
    const { token } = await passwordResetModel.createToken(user._id, "invite");
    const localeParam = request.nextUrl.searchParams.get("locale");
    const inviteLocale = localeParam && isValidLocale(localeParam) ? localeParam : defaultLocale;
    const appUrl = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
    const inviteUrl = `${appUrl}/${inviteLocale}/reset-password?token=${token}&invite=true`;
    const storeName = settings.general?.storeName || DEFAULT_STORE_NAME;

    const emailSent = await sendEmail({
      to: user.email,
      subject: `You've been added as a rider for ${storeName}`,
      html: `<p>Hi ${name},</p><p>You've been added as a delivery rider for ${storeName}. Set your password to sign in to the Rider app:</p><p><a href="${inviteUrl}">${inviteUrl}</a></p>`,
      text: `Hi ${name}, you've been added as a delivery rider for ${storeName}. Set your password: ${inviteUrl}`,
      settings,
    });
    if (!emailSent) {
      throw new ValidationError("The rider account was created, but the invite email failed to send.");
    }

    return successResponse({ rider: profile.toObject(), userId: String(user._id) }, "Rider invited", 201);
  },
);
