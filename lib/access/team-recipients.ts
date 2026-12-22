import { USER_ACCOUNT_STATUS, USER_ROLES } from "@/config/app.config";
import { connectDB } from "@/lib/db";
import { teamAccessFromProfile, teamHasAny } from "@/lib/access/team-permissions";
import { AdminProfile } from "@/models/admin-profile.model";
import { User } from "@/models/user.model";

export interface TeamRecipient {
  userId: string;
  name?: string;
  email?: string;
  phone?: string;
}

/**
 * The administrators who hold at least one of these team permissions
 * (`config/team-permissions.config.ts`), for an event only they should hear
 * of: a rider application, a parcel nobody can take, a payout asked for.
 *
 * Admin-tier members keep their permissions flattened on their `AdminProfile`
 * (the Owner and a full-access role hold everything; a custom role holds its
 * list), so there is nothing to join. An account that is banned or not active
 * hears nothing. `StaffProfile` holds the staff tier's different permission
 * strings and cannot hold these, so staff are not read here.
 */
export async function findTeamRecipients(required: readonly string[]): Promise<TeamRecipient[]> {
  await connectDB();
  const admins = await User.find({
    $or: [{ role: USER_ROLES.ADMIN }, { roles: USER_ROLES.ADMIN }],
    status: { $ne: USER_ACCOUNT_STATUS.BANNED },
  })
    .select("_id name email phone status")
    .lean<Array<{ _id: unknown; name?: string; email?: string; phone?: string; status?: string }>>();
  if (admins.length === 0) return [];

  const profiles = await AdminProfile.find({ userId: { $in: admins.map((admin) => admin._id) } })
    .select("userId isSuperAdmin teamRoleId teamFullAccess teamPermissions")
    .lean<
      Array<{
        userId: unknown;
        isSuperAdmin?: boolean;
        teamRoleId?: unknown;
        teamFullAccess?: boolean;
        teamPermissions?: string[];
      }>
    >();
  const byUser = new Map(profiles.map((profile) => [String(profile.userId), profile]));

  return admins
    .filter((admin) => !admin.status || admin.status === USER_ACCOUNT_STATUS.ACTIVE)
    .filter((admin) => {
      const id = String(admin._id);
      const profile = byUser.get(id) ?? null;
      return teamHasAny(
        teamAccessFromProfile(id, profile as Parameters<typeof teamAccessFromProfile>[1]),
        required,
      );
    })
    .map((admin) => ({
      userId: String(admin._id),
      name: admin.name,
      email: admin.email,
      phone: admin.phone,
    }));
}
