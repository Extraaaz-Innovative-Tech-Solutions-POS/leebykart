import mongoose from "mongoose";

/**
 * Affiliate team-permission backfill
 * ===================================
 *
 * Grants `view_affiliates` / `manage_affiliates` to every team role that
 * already holds `manage_marketing` today — the Marketing group's existing
 * manage permission, which the affiliate area sits beside.
 *
 * Same shape as `scripts/migrate-boost-permissions.mjs`, but for the admin
 * TEAM side rather than a vendor's own permissions: `TeamRole.permissions`
 * is a plain string array with `default: []`, which a Mongoose array default
 * MATERIALIZES into each document at creation — so a role created before
 * this release (the built-in Manager, or any custom role the store made)
 * keeps the permissions list it was given then, forever, even though a brand
 * new role made today would include the pair automatically (every role
 * granted `manage_marketing` already reads the Marketing group as a whole).
 *
 * The built-in Administrator role is untouched: it carries `allPermissions:
 * true` and already holds every permission a later release adds, including
 * this one — `$nin` on its `permissions` array would otherwise look like a
 * role still missing the grant and get rewritten for nothing.
 *
 * A role gaining the permission needs its current members' profiles
 * refreshed too (`AdminProfile.teamPermissions`, written at role-assignment
 * time and never re-read from the role afterwards — see
 * `lib/access/team-permissions.ts` `reapplyTeamRole`, which this mirrors in
 * raw Mongo rather than importing the app's TS, the same way every other
 * migration here does). Skipped for a member whose profile carries
 * `teamFullAccess: true`: that flag already means "every one of this role's
 * permissions, and recomputing would add nothing.
 *
 * Idempotent: `$addToSet` never duplicates, and a second run reports 0
 * changes on both collections.
 *
 * Usage:
 *   node --env-file=.env scripts/migrate-affiliate-team-permissions.mjs            (apply)
 *   node --env-file=.env scripts/migrate-affiliate-team-permissions.mjs --dry-run  (report only)
 */

const DRY_RUN = process.argv.includes("--dry-run");

const AFFILIATE_PERMISSIONS = ["view_affiliates", "manage_affiliates"];
const MARKETING_MANAGE_PERMISSION = "manage_marketing";

async function run() {
  const MONGODB_URI = process.env.MONGODB_URI;

  if (!MONGODB_URI) {
    console.error("❌ Missing MONGODB_URI in environment.");
    process.exit(1);
  }

  try {
    await mongoose.connect(MONGODB_URI, {
      // Mirrors lib/db.ts: without this a URI with no path segment silently
      // targets the `test` database and the migration reports "nothing to do".
      ...(process.env.MONGODB_DB_NAME
        ? { dbName: process.env.MONGODB_DB_NAME }
        : {}),
      serverSelectionTimeoutMS: 10000,
      socketTimeoutMS: 45000,
    });
    console.log("✓ Connected to MongoDB");

    const db = mongoose.connection.db;
    if (!db) {
      console.error("❌ Database connection not available");
      process.exit(1);
    }

    const teamRoles = db.collection("teamroles");
    const adminProfiles = db.collection("adminprofiles");

    console.log(
      `\n🔑 Affiliate team-permission backfill${DRY_RUN ? " (DRY RUN)" : ""}...\n`,
    );

    // --- 1. Roles --------------------------------------------------------
    const roleFilter = {
      allPermissions: { $ne: true },
      permissions: MARKETING_MANAGE_PERMISSION,
      // Already granted both: nothing to add. Checked with $nin so a role
      // missing only one of the pair (should not happen, but $addToSet
      // handles it safely either way) still gets picked up.
      $or: [
        { permissions: { $nin: AFFILIATE_PERMISSIONS } },
      ],
    };
    const eligibleRoles = await teamRoles
      .find(roleFilter, { projection: { _id: 1, key: 1, name: 1 } })
      .toArray();

    if (eligibleRoles.length === 0) {
      console.log(
        "1. Roles: nothing to do — every role holding marketing-manage already carries the affiliate permissions.",
      );
    } else if (DRY_RUN) {
      console.log(
        `1. Roles: would grant ${AFFILIATE_PERMISSIONS.join(", ")} to ${eligibleRoles.length} role(s):`,
      );
      for (const role of eligibleRoles) {
        console.log(`   - ${role.name || role.key} (${role._id})`);
      }
    } else {
      const result = await teamRoles.updateMany(roleFilter, {
        $addToSet: { permissions: { $each: AFFILIATE_PERMISSIONS } },
      });
      console.log(
        `1. Roles: granted ${AFFILIATE_PERMISSIONS.join(", ")} to ${result.modifiedCount} of ${eligibleRoles.length} role(s).`,
      );
    }

    // --- 2. Members on those roles ----------------------------------------
    const roleIds = eligibleRoles.map((role) => role._id);
    const profileFilter = {
      teamRoleId: { $in: roleIds },
      teamFullAccess: { $ne: true },
      isSuperAdmin: { $ne: true },
      teamPermissions: { $nin: AFFILIATE_PERMISSIONS },
    };
    const pendingProfiles =
      roleIds.length > 0 ? await adminProfiles.countDocuments(profileFilter) : 0;

    if (roleIds.length === 0) {
      console.log("2. Members: nothing to do — no role changed.");
    } else if (pendingProfiles === 0) {
      console.log(
        "2. Members: nothing to do — every member of an affected role already carries the affiliate permissions.",
      );
    } else if (DRY_RUN) {
      console.log(
        `   [dry-run] would add ${AFFILIATE_PERMISSIONS.join(", ")} to ${pendingProfiles} admin profile(s)`,
      );
    } else {
      const result = await adminProfiles.updateMany(profileFilter, {
        $addToSet: { teamPermissions: { $each: AFFILIATE_PERMISSIONS } },
      });
      console.log(
        `2. Members: granted ${AFFILIATE_PERMISSIONS.join(", ")} to ${result.modifiedCount} admin profile(s).`,
      );
    }

    console.log(
      `\n✅ Affiliate team-permission backfill ${DRY_RUN ? "dry-run complete (no changes made)" : "completed"}.\n`,
    );
  } catch (error) {
    console.error("\n❌ Affiliate team-permission backfill failed:", error);
    throw error;
  } finally {
    await mongoose.disconnect();
    console.log("✓ Disconnected from MongoDB");
  }
}

run()
  .then(() => process.exit(0))
  .catch(() => process.exit(1));
