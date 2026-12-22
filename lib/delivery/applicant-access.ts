import { USER_ROLES } from "@/config/app.config";
import { connectDB } from "@/lib/db";
import { loadOnboardingSettings } from "./onboarding-settings";
import { notARider, requireActiveRider } from "./rider-authz";
import { RiderApplication } from "@/models/rider-application.model";
import { RiderInvite } from "@/models/rider-invite.model";

/**
 * Who may use the Rider app besides its riders (module spec §3, §20): a person
 * applying to become one. "Only riders and rider applicants can sign in to the
 * Rider app", and an applicant's session reaches only their own application —
 * the rest of the Rider API starts with `requireActiveRider` and refuses them.
 *
 * An applicant is an ordinary shopper account (the role every sign-up has): a
 * staff, seller or administrator account is never one, and an approved
 * applicant stops being one the moment they are a rider.
 */
export type RiderAppAdmission = "rider" | "applicant" | null;

/**
 * Whether an account may sign in to the Rider app, and as what. A shopper is
 * admitted when they have an application (of any age: it is how they see how
 * it went) or when the store takes applications from the app; a rider always.
 */
export function riderAppAdmission(input: {
  role: string;
  /** Settings → Rider onboarding: applications on, and the Rider app's door. */
  doorOpen: boolean;
  hasApplication: boolean;
}): RiderAppAdmission {
  if (input.role === USER_ROLES.RIDER) return "rider";
  if (input.role !== USER_ROLES.CUSTOMER) return null;
  return input.hasApplication || input.doorOpen ? "applicant" : null;
}

/**
 * Whether a person with this email may start applying from the app: the store
 * takes applications (Settings → Rider onboarding) and either lets the app be a
 * door, or the person holds an unused invitation, which is a door of its own.
 * Asked before the account exists, at sign-up, and again at sign-in.
 */
export async function applicationsOpenForEmail(email?: string | null): Promise<boolean> {
  const onboarding = await loadOnboardingSettings();
  if (!onboarding.enabled) return false;
  if (onboarding.sources.app) return true;
  const address = email?.trim().toLowerCase();
  if (!onboarding.sources.invite || !address) return false;
  await connectDB();
  return Boolean(
    await RiderInvite.exists({ email: address, usedAt: { $exists: false }, expiresAt: { $gt: new Date() } }),
  );
}

/** `riderAppAdmission` with its facts read from the store, for the sign-in that mints a Rider app session. */
export async function admitToRiderApp(account: { id: string; role: string; email?: string | null }): Promise<RiderAppAdmission> {
  if (account.role !== USER_ROLES.CUSTOMER) return riderAppAdmission({ role: account.role, doorOpen: false, hasApplication: false });
  await connectDB();
  const [doorOpen, hasApplication] = await Promise.all([
    applicationsOpenForEmail(account.email),
    RiderApplication.exists({ userId: account.id }),
  ]);
  return riderAppAdmission({ role: account.role, doorOpen, hasApplication: Boolean(hasApplication) });
}

export interface RiderOrApplicant {
  userId: string;
  kind: "rider" | "applicant";
}

/**
 * The start of every Rider API handler an applicant may call: the
 * application itself, and the device and notification routes that let the
 * app tell them how it went. An active rider passes as a rider; a shopper
 * account passes as an applicant; anyone else is refused.
 */
export async function requireRiderApplicant(session: {
  user: { id: string; role: string };
}): Promise<RiderOrApplicant> {
  if (session.user.role === USER_ROLES.RIDER) {
    const rider = await requireActiveRider(session);
    return { userId: rider.userId, kind: "rider" };
  }
  if (session.user.role === USER_ROLES.CUSTOMER) return { userId: session.user.id, kind: "applicant" };
  throw notARider(session.user.role);
}
