/**
 * Seed the Rider app's private rig: a small store whose riders, applicants,
 * jobs, wallets and documents are in every state the app draws, so the app can
 * be built and tested against the real API.
 *
 *   RIDER_RIG_MONGODB_URI=mongodb://127.0.0.1:27131/storify_rig pnpm db:seed:rider-rig
 *   RIDER_RIG_MONGODB_URI=mongodb://127.0.0.1:27131/storify_rig pnpm db:seed:rider-rig -- --apply
 *
 * Run `pnpm db:seed` against the same database first: this adds to the demo
 * store (its own vendor, administrator, shopper and products), it does not make
 * one. Without `--apply` it reads, checks every document against its schema,
 * and reports; nothing is written. With it, the documents are written under
 * fixed ids, so running it again replaces its own and makes no new ones, and the
 * settings that switch the Rider app and delivery on are set.
 *
 * It refuses any database that is not the rig: the address comes only from
 * RIDER_RIG_MONGODB_URI (or --uri=), never from MONGODB_URI, and must be a
 * mongodb:// address on this machine whose database name says "rig"; and a
 * database with an administrator who is not a demo account is refused as a real
 * store. See scripts/lib/rider-rig-guard.ts and rider-rig-fixtures.ts.
 */

import type { Db } from "mongodb";
import type { Types } from "mongoose";
import { describeRigTarget, parseRigArgs, parseRigTarget, RIG_URI_ENV } from "./lib/rider-rig-guard";
import {
  buildRiderRigFixtures,
  RIG_BACKUP_CODES,
  RIG_COLLECTIONS,
  RIG_INVITE_TOKENS,
  RIG_OTP_CODE,
  RIG_PASSWORD,
  RIG_RIDER_SCHEME,
  RIG_TWO_FACTOR_SECRET,
  rigId,
  rigTotp,
  type RigProduct,
} from "./lib/rider-rig-fixtures";
import { loadRigModels, storedForm, unknownSettingsPaths, validateRigFixtures } from "./lib/rider-rig-models";

type Doc = Record<string, unknown>;

/** The parts of Better Auth's context this script uses. */
interface AuthContext {
  secretConfig: unknown;
  password: { hash(password: string): Promise<string> };
  internalAdapter: { linkAccount(account: Doc): Promise<unknown> };
  adapter: {
    create(input: { model: string; data: Doc }): Promise<unknown>;
    deleteMany(input: { model: string; where: Array<{ field: string; value: string }> }): Promise<unknown>;
  };
}

const say = (line = "") => console.log(line);

async function main() {
  const args = parseRigArgs(process.argv.slice(2));
  const target = parseRigTarget(args.uri ?? process.env[RIG_URI_ENV]);

  // From here on everything the app's own modules connect to is the rig,
  // whatever .env says about the database the developer works on.
  const elsewhere = process.env.MONGODB_URI;
  process.env.MONGODB_URI = target.uri;
  process.env.MONGODB_DB_NAME = target.dbName;
  if (elsewhere && elsewhere !== target.uri) {
    say(`MONGODB_URI points elsewhere and is ignored: this run uses the rig, ${describeRigTarget(target)}.`);
  }

  const { mongoose, connectDB } = await import("@/lib/db");
  await connectDB();
  const db = mongoose.connection.db as unknown as Db;

  try {
    const { assertNotRealStore } = await import("@/lib/install/demo-seed-guard");
    await assertNotRealStore(db, "seed the rider rig");

    const models = await loadRigModels();
    const [{ Settings }, { Vendor }, { Product }, { User }, { appConfig }, { DEMO_ACCOUNTS }] = await Promise.all([
      import("@/models/settings.model"),
      import("@/models/vendor.model"),
      import("@/models/product.model"),
      import("@/models/user.model"),
      import("@/config/app.config"),
      import("@/config/demo-credentials"),
    ]);

    // ---- what the rig already has: the demo store this adds to
    const settings = await Settings.findOne().lean<{ general?: { defaultCurrency?: string } } | null>();
    if (!settings) throw new Error("The rig has no store settings yet: run pnpm db:seed against it first.");
    const currency = String(settings.general?.defaultCurrency || "USD").toUpperCase();

    const ownVendor = await Vendor.findOne({ $or: [{ isDefault: true }, { slug: appConfig.defaultVendorSlug }] })
      .select("_id")
      .lean<{ _id: Types.ObjectId } | null>();
    if (!ownVendor) throw new Error("The rig has no store vendor yet: run pnpm db:seed against it first.");

    const idOf = (query: Doc) => User.findOne(query).select("_id").lean<{ _id: Types.ObjectId } | null>();
    const admin = (await idOf({ email: DEMO_ACCOUNTS.admin.email })) ?? (await idOf({ role: "admin" }));
    if (!admin) throw new Error("The rig has no administrator yet: run pnpm db:seed against it first.");
    const customer = (await idOf({ email: DEMO_ACCOUNTS.customer.email })) ?? admin;

    const catalogue = await Product.find({ vendorId: ownVendor._id })
      .select("name sku price images")
      .limit(4)
      .lean<Array<{ _id: Types.ObjectId; name: string; sku?: string; price: number; images?: string[] }>>();
    const products: RigProduct[] = catalogue.length
      ? catalogue.map((product) => ({
          _id: product._id,
          name: product.name,
          sku: product.sku || "RIG",
          price: product.price,
          ...(product.images?.[0] ? { image: product.images[0] } : {}),
        }))
      : [{ _id: rigId("product:fallback"), name: "Rig product", sku: "RIG", price: 20 }];
    if (!catalogue.length) say("The store has no products: the rig's orders point at one that is not in the catalogue.");

    // ---- sign-in material, only when writing
    let passwordHash = "dry-run";
    let authContext: AuthContext | undefined;
    if (args.apply) {
      const secret = process.env.BETTER_AUTH_SECRET || process.env.AUTH_SECRET;
      if (!secret) throw new Error("BETTER_AUTH_SECRET is not set: the rig's sign-in and two-step material is made with it.");
      const [{ betterAuth }, { mongodbAdapter }, { twoFactor }] = await Promise.all([
        import("better-auth"),
        import("better-auth/adapters/mongodb"),
        import("better-auth/plugins"),
      ]);
      const baseURL = process.env.BETTER_AUTH_URL || process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
      const auth = betterAuth({
        baseURL,
        secret,
        database: mongodbAdapter(db, { client: mongoose.connection.getClient() as never, transaction: false }),
        emailAndPassword: { enabled: true, requireEmailVerification: false },
        plugins: [twoFactor()],
        trustedOrigins: [baseURL],
      });
      authContext = (await auth.$context) as unknown as AuthContext;
      passwordHash = await authContext.password.hash(RIG_PASSWORD);
    }

    const { sealOtp } = await import("@/lib/delivery/otp");
    const canSeal = Boolean(process.env.DELIVERY_ENCRYPTION_KEY);
    const now = new Date();
    const fixtures = buildRiderRigFixtures({
      now,
      currency,
      ownVendorId: ownVendor._id,
      adminId: admin._id,
      customerId: customer._id,
      products,
      passwordHash,
      sealOtp: canSeal ? (code) => sealOtp(code) as unknown as Doc | undefined : undefined,
    });

    // ---- check everything before a word of it is written
    const problems = [
      ...(await validateRigFixtures(fixtures, models)),
      ...unknownSettingsPaths(fixtures.settings, Settings.schema).map((path) => `settings: ${path} is not a path the settings model keeps`),
    ];
    if (problems.length) throw new Error(`The rig's fixtures do not pass their schemas:\n- ${problems.join("\n- ")}`);

    say(`Rider rig on ${describeRigTarget(target)}`);
    for (const [name, key] of RIG_COLLECTIONS) {
      const docs = fixtures[key] as Doc[];
      const present = await models[name].collection.countDocuments({ _id: { $in: docs.map((doc) => doc._id) } });
      say(`  ${name.padEnd(18)} ${String(docs.length).padStart(3)}  (${docs.length - present} new, ${present} replaced)`);
    }
    say(`  Settings           ${String(Object.keys(fixtures.settings).length).padStart(3)} paths (Rider app on as "${RIG_RIDER_SCHEME}", delivery on, pay plan, tips, zones, maps)`);

    if (!args.apply) {
      say();
      say("Dry run: nothing was written. Run again with --apply to write it.");
      return;
    }

    // ---- write
    for (const [name, key] of RIG_COLLECTIONS) {
      const operations = await Promise.all(
        (fixtures[key] as Doc[]).map(async (doc) => {
          const stored = await storedForm(models, name, doc);
          return { replaceOne: { filter: { _id: stored._id }, replacement: stored, upsert: true } };
        }),
      );
      if (operations.length) await models[name].collection.bulkWrite(operations);
    }
    await Settings.updateOne({}, { $set: fixtures.settings });

    // ---- sign-in: a password for every account, a second step for one rider
    const context = authContext!;
    const { symmetricEncrypt } = await import("better-auth/crypto");
    for (const user of fixtures.users) {
      const userId = user._id as Types.ObjectId;
      const account = await db.collection("account").findOne({ userId, providerId: "credential" } as never, { projection: { _id: 1 } });
      if (account) {
        await db.collection("account").updateOne({ _id: account._id }, { $set: { password: passwordHash, updatedAt: new Date() } });
      } else {
        await context.internalAdapter.linkAccount({
          userId: userId.toString(),
          providerId: "credential",
          accountId: userId.toString(),
          password: passwordHash,
        });
      }
    }
    const twoFactorUser = String(fixtures.twoFactorUserId);
    await context.adapter.deleteMany({ model: "twoFactor", where: [{ field: "userId", value: twoFactorUser }] });
    await context.adapter.create({
      model: "twoFactor",
      data: {
        secret: await symmetricEncrypt({ key: context.secretConfig as never, data: RIG_TWO_FACTOR_SECRET }),
        backupCodes: await symmetricEncrypt({ key: context.secretConfig as never, data: JSON.stringify(RIG_BACKUP_CODES) }),
        userId: twoFactorUser,
        verified: true,
      },
    });

    say();
    say("Written. Sign in to the Rider app with any of these (password for all of them: " + RIG_PASSWORD + "):");
    for (const account of fixtures.accounts) say(`  ${account.email.padEnd(36)} ${account.purpose}`);
    say();
    say(`Delivery code of every open job: ${RIG_OTP_CODE}${canSeal ? "" : " (DELIVERY_ENCRYPTION_KEY is not set, so a shopper's order page will not show it)"}`);
    say(`Two-step rider: TOTP key "${RIG_TWO_FACTOR_SECRET}" (HMAC-SHA1 over its characters, 6 digits, 30 s); code now ${rigTotp(RIG_TWO_FACTOR_SECRET, now)}; backup codes ${RIG_BACKUP_CODES.join(", ")}`);
    say("Invitation links (open in the app or the browser):");
    say(`  valid    /en/become-a-rider?invite=${RIG_INVITE_TOKENS.valid}   (for invitee@rig.storify.test, who has no account yet)`);
    say(`  expired  /en/become-a-rider?invite=${RIG_INVITE_TOKENS.expired}`);
    say(`  used     /en/become-a-rider?invite=${RIG_INVITE_TOKENS.used}`);
    say();
    say("Settings are cached for up to a minute: restart the rig's server to see them at once.");
    say("The documents and proof photos are placeholders (no files behind them), and the orders are not posted to the finance ledger.");
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
