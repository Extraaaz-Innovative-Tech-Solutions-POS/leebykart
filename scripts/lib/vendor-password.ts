import type { Db, ObjectId } from "mongodb";
import { USER_ACCOUNT_STATUS } from "@/config/app.config";
import { holdsTeamRole } from "@/lib/access/staff-role";
import { audit } from "@/lib/audit";
import { upsertCredentialPassword } from "@/lib/auth/auth-credentials";
import { clearLockoutsForEmail } from "@/lib/auth/login-lockout";
import {
  checkPasswordPolicy,
  normalizePasswordPolicy,
} from "@/lib/auth/password-policy";
import { revokeAllSessions } from "@/lib/auth/session-revocation";

type VendorOwner = {
  _id: ObjectId;
  email: string;
  role?: string;
  roles?: string[];
  status?: string;
};

type VendorStore = {
  _id: ObjectId;
  userId: ObjectId;
  storeName: string;
  status: string;
  isDefault?: boolean;
};

/** Local account administration, without sending an invitation or reset email. */
export async function setVendorPasswords(
  db: Db,
  input: { emails: string[]; password: string; verifyEmail?: boolean },
) {
  const emails = [...new Set(input.emails.map((email) => email.trim().toLowerCase()))];
  if (!emails.length || emails.some((email) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
    throw new Error("Provide at least one valid vendor owner email using --email.");
  }

  const settings = await db.collection("settings").findOne({}, { projection: { security: 1 } });
  const problem = checkPasswordPolicy(input.password, normalizePasswordPolicy(settings?.security));
  if (problem) throw new Error(problem);

  // Resolve every requested owner before changing anyone's password. A typo in
  // the fourth email must not reset the first three accounts.
  const targets: Array<{ owner: VendorOwner; store: VendorStore }> = [];
  for (const email of emails) {
    const owner = await db.collection<VendorOwner>("user").findOne(
      { email },
      { projection: { email: 1, role: 1, roles: 1, status: 1 } },
    );
    if (!owner) throw new Error(`No account found for ${email}.`);
    if (holdsTeamRole(owner)) throw new Error(`${email} is an admin or staff account, not a vendor owner.`);
    if (owner.status && owner.status !== USER_ACCOUNT_STATUS.ACTIVE) {
      throw new Error(`${email} is ${owner.status}. Activate the account in Admin first.`);
    }
    const store = await db.collection<VendorStore>("vendors").findOne(
      { userId: owner._id },
      { projection: { storeName: 1, status: 1, isDefault: 1 } },
    );
    if (!store || store.isDefault) throw new Error(`${email} does not own a seller store.`);
    targets.push({ owner, store });
  }

  for (const { owner, store } of targets) {
    // Use the application's credential writer: hashes for Better Auth and
    // invalidates all old account invitation/reset links.
    await upsertCredentialPassword(db, owner._id, input.password);
    if (input.verifyEmail) {
      // An explicit local override for test accounts with unreachable emails.
      // A raw update deliberately avoids verification-email delivery hooks.
      await db.collection("user").updateOne(
        { _id: owner._id },
        { $set: { emailVerified: true, emailVerifiedAt: new Date(), updatedAt: new Date() } },
      );
    }
    await revokeAllSessions(owner._id.toString());
    await clearLockoutsForEmail(owner.email);
    await audit(
      { origin: { method: "CLI", path: "scripts/set-vendor-password.ts" } },
      {
        action: "PASSWORD_RESET",
        resource: "user",
        resourceId: owner._id.toString(),
        resourceName: owner.email,
        subjectUserId: owner._id.toString(),
        metadata: { vendorId: store._id.toString(), emailMarkedVerified: Boolean(input.verifyEmail) },
        changes: { summary: "Set vendor password through the local CLI and signed out existing sessions." },
      },
    );
    console.log(`Password set: ${owner.email} (${store.storeName}; status: ${store.status})`);
  }

  return targets.length;
}
