/**
 * Dispatch load test (Delivery v2, PLAN §4.3): seeds riders on duty and open
 * jobs into a throwaway database, runs the engine over them with
 * `runDispatchPass`, and prints how long each branch took. The plan's target is
 * 500 on-duty riders and 2,000 open jobs per run in under 10 s, offers included.
 *
 *   DISPATCH_LOAD_MONGODB_URI=mongodb://127.0.0.1:27017/storify_load \
 *     pnpm exec tsx --env-file-if-exists=.env --env-file-if-exists=.env.local \
 *     --require ./scripts/lib/finance-cli.cjs scripts/perf/dispatch-load.ts
 *
 * Options: --riders=500 --jobs=2000 --branches=1 --mode=offer|direct|both
 * --passes=2 --seed=1 --keep. Riders and jobs are split evenly over the
 * branches; each branch is its own `runDispatchPass({ branchId })`, as the
 * triggers run it. Each mode starts from a freshly seeded queue (--keep leaves the last mode's rows in place); the first pass
 * meets it, the next passes find it worked (offers live, jobs assigned).
 *
 * It refuses to run without DISPATCH_LOAD_MONGODB_URI (never read from
 * MONGODB_URI), on the database MONGODB_URI points at, on a database whose name
 * lacks "load" or "rig", and on one that holds delivery jobs, rider profiles,
 * positions or wallets it did not make (every row it writes carries
 * `loadRig: true`, and only those are deleted). It also sets the Delivery
 * settings it needs (`delivery.enabled`, `autoAssign`, `dispatch.mode`) in that
 * database's settings document. Notifications and audit rows the engine writes
 * are removed again with the rows. The riders have no user account or phone, so
 * the offer push finds no device: its in-app row is measured, the network call
 * to Expo is not.
 */

import type { Db } from "mongodb";
import { Types } from "mongoose";
import { describeLoadTarget, LOAD_URI_ENV, parseLoadArgs, parseLoadTarget, type LoadArgs, type LoadMode } from "./dispatch-load-guard";

const GOAL_MS = 10_000;
const MARK = { loadRig: true } as const;

/** A small seeded generator (mulberry32), so two runs see the same world. */
function random(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const say = (line = "") => console.log(line);
const pad = (value: unknown, width: number) => String(value).padStart(width);

interface Branch {
  id: Types.ObjectId;
  name: string;
  lat: number;
  lng: number;
}

/** A point within `radiusKm` of `from`, uniformly over the disc. */
function around(from: { lat: number; lng: number }, radiusKm: number, rnd: () => number) {
  const distance = radiusKm * Math.sqrt(rnd());
  const angle = rnd() * 2 * Math.PI;
  return {
    lat: from.lat + (distance * Math.cos(angle)) / 111.2,
    lng: from.lng + (distance * Math.sin(angle)) / (111.2 * Math.cos((from.lat * Math.PI) / 180)),
  };
}

const geoPoint = ({ lat, lng }: { lat: number; lng: number }) => ({ type: "Point", coordinates: [lng, lat] });

interface World {
  branches: Branch[];
  riderIds: Types.ObjectId[];
  jobIds: Types.ObjectId[];
}

async function main() {
  const args = parseLoadArgs(process.argv.slice(2));
  const target = parseLoadTarget(process.env[LOAD_URI_ENV], process.env.MONGODB_URI);

  // From here on everything the app's own modules connect to is the load database.
  process.env.MONGODB_URI = target.uri;
  process.env.MONGODB_DB_NAME = target.dbName;

  const { mongoose, connectDB } = await import("@/lib/db");
  await connectDB();
  const db = mongoose.connection.db as unknown as Db;
  say(`Dispatch load test on ${describeLoadTarget(target)}: ${args.riders} riders, ${args.jobs} jobs, ${args.branches} branch(es).`);

  const [{ DeliveryJob }, { InventoryLocation }, { RiderPresence }, { RiderProfile }, { RiderWallet }, { DispatchLease }] =
    await Promise.all([
      import("@/models/delivery-job.model"),
      import("@/models/inventory-location.model"),
      import("@/models/rider-presence.model"),
      import("@/models/rider-profile.model"),
      import("@/models/rider-wallet.model"),
      import("@/models/dispatch-lease.model"),
    ]);
  const { Notification } = await import("@/models/notification.model");
  const { Settings, getSettings } = await import("@/models/settings.model");
  const { runDispatchPass } = await import("@/lib/delivery/auto-dispatch");

  const names = {
    jobs: DeliveryJob.collection.name,
    locations: InventoryLocation.collection.name,
    presence: RiderPresence.collection.name,
    profiles: RiderProfile.collection.name,
    wallets: RiderWallet.collection.name,
    notifications: Notification.collection.name,
    audit: "audit_logs",
  };

  // The indexes are part of what is measured: wait until they are built.
  await Promise.all([DeliveryJob.init(), RiderPresence.init(), RiderProfile.init(), RiderWallet.init(), DispatchLease.init()]);

  // Refuse a database that holds anyone else's delivery data.
  for (const name of [names.jobs, names.presence, names.profiles, names.wallets]) {
    const foreign = await db.collection(name).countDocuments({ loadRig: { $ne: true } }, { limit: 1 });
    if (foreign > 0) {
      throw new Error(`${describeLoadTarget(target)} has ${name} this script did not make. Use an empty throwaway database.`);
    }
  }

  // Count what the engine asks of the database, by collection and operation.
  const operations = new Map<string, number>();
  mongoose.set("debug", (collection: string, method: string) => {
    const key = `${collection}.${method}`;
    operations.set(key, (operations.get(key) ?? 0) + 1);
  });

  const clear = async (world?: World) => {
    for (const name of [names.jobs, names.presence, names.profiles, names.wallets, names.locations]) {
      await db.collection(name).deleteMany(MARK);
    }
    if (world) {
      await db.collection<{ _id: string }>("dispatchleases").deleteMany({ _id: { $in: [...world.branches.map((branch) => String(branch.id)), "global"] } });
      const jobIds = world.jobIds.map(String);
      await db.collection(names.notifications).deleteMany({
        $or: [{ "data.jobId": { $in: jobIds } }, { userId: { $in: world.riderIds.map(String) } }],
      });
      await db.collection(names.audit).deleteMany({ resourceId: { $in: jobIds } });
    }
  };
  await clear();

  async function seed(mode: LoadMode, options: LoadArgs): Promise<World> {
    const rnd = random(options.seed);
    const now = new Date();
    const branches: Branch[] = Array.from({ length: options.branches }, (_, index) => ({
      id: new Types.ObjectId(),
      name: `Load branch ${index + 1}`,
      lat: 23.78 + index * 0.15,
      lng: 90.41,
    }));
    await db.collection(names.locations).insertMany(
      branches.map((branch) => ({ _id: branch.id, name: branch.name, geo: geoPoint(branch), ...MARK })),
    );

    const riderIds: Types.ObjectId[] = [];
    const profiles: Record<string, unknown>[] = [];
    const presence: Record<string, unknown>[] = [];
    const wallets: Record<string, unknown>[] = [];
    for (let index = 0; index < options.riders; index += 1) {
      const branch = branches[index % branches.length]!;
      const userId = new Types.ObjectId();
      const offers = Math.floor(rnd() * 40);
      riderIds.push(userId);
      const position = around(branch, 6, rnd);
      profiles.push({
        userId,
        isActive: true,
        onDuty: true,
        locationIds: [String(branch.id)],
        zoneIds: [],
        openJobs: 0,
        maxActiveJobs: 3,
        stats: { offers, accepts: Math.floor(offers * rnd()), declines: 0, expiries: 0 },
        ...(rnd() < 0.8 ? { lastDeliveredAt: new Date(now.getTime() - rnd() * 240 * 60_000) } : {}),
        assignedBy: userId,
        createdAt: now,
        updatedAt: now,
        ...MARK,
      });
      presence.push({
        riderId: userId,
        lat: position.lat,
        lng: position.lng,
        point: geoPoint(position),
        at: new Date(now.getTime() - rnd() * 90_000),
        receivedAt: now,
        ...MARK,
      });
      wallets.push({ riderId: userId, earnings: 1000, earningsByBook: { own: 1000, marketplace: 0 }, cashHeld: Math.floor(rnd() * 200), currency: "BDT", createdAt: now, updatedAt: now, ...MARK });
    }

    const jobIds: Types.ObjectId[] = [];
    const jobs: Record<string, unknown>[] = [];
    for (let index = 0; index < options.jobs; index += 1) {
      const branch = branches[index % branches.length]!;
      const drop = around(branch, 6, rnd);
      const createdAt = new Date(now.getTime() - rnd() * 30 * 60_000);
      const id = new Types.ObjectId();
      jobIds.push(id);
      jobs.push({
        _id: id,
        orderId: new Types.ObjectId(),
        subOrderId: new Types.ObjectId(),
        subOrderIndex: 0,
        orderNumber: `LOAD-${index + 1}`,
        vendorId: new Types.ObjectId(),
        book: "own",
        branchId: branch.id,
        branchName: branch.name,
        status: "unassigned",
        destination: { lat: drop.lat, lng: drop.lng, source: "pin" },
        point: geoPoint(drop),
        ...(rnd() < 0.05 ? { priority: "high" } : {}),
        readyAt: createdAt,
        ...(rnd() < 0.6 ? { dueBy: new Date(createdAt.getTime() + 45 * 60_000) } : {}),
        amountDue: rnd() < 0.5 ? 500 : 0,
        currency: "BDT",
        history: [],
        createdAt,
        updatedAt: createdAt,
        ...MARK,
      });
    }

    for (const [name, rows] of [[names.profiles, profiles], [names.presence, presence], [names.wallets, wallets], [names.jobs, jobs]] as const) {
      for (let from = 0; from < rows.length; from += 1000) await db.collection(name).insertMany(rows.slice(from, from + 1000));
    }

    await getSettings();
    await Settings.updateOne(
      {},
      {
        $set: {
          "delivery.enabled": true,
          "delivery.autoAssign": mode === "direct",
          "delivery.maxActiveJobsDefault": 5,
          "delivery.dispatch.mode": mode,
        },
      },
    );
    return { branches, riderIds, jobIds };
  }

  const rows: string[] = [];
  let slowest = 0;
  try {
    for (const mode of args.modes) {
      await clear();
      const world = await seed(mode, args);
      say();
      say(`Mode ${mode}: seeded ${args.riders} riders and ${args.jobs} jobs.`);
      for (let pass = 1; pass <= args.passes; pass += 1) {
        let total = 0;
        operations.clear();
        for (const branch of world.branches) {
          const started = performance.now();
          const summary = await runDispatchPass({ branchId: String(branch.id) });
          const ms = performance.now() - started;
          total += ms;
          rows.push(`${pad(mode, 7)} pass ${pass} ${branch.name.padEnd(16)} ${pad(Math.round(ms), 7)} ms  ran ${summary.ran} leased ${summary.leased} assigned ${summary.assigned} unassignable ${summary.unassignable}`);
          say(rows.at(-1)!);
        }
        slowest = Math.max(slowest, total);
        const [waiting, offered, assigned, flagged] = await Promise.all([
          db.collection(names.jobs).countDocuments({ ...MARK, status: "unassigned" }),
          db.collection(names.jobs).countDocuments({ ...MARK, status: "unassigned", offer: { $exists: true } }),
          db.collection(names.jobs).countDocuments({ ...MARK, status: "assigned" }),
          db.collection(names.jobs).countDocuments({ ...MARK, attention: { $exists: true } }),
        ]);
        say(`  pass ${pass} total ${Math.round(total)} ms; now waiting ${waiting} (offered ${offered}, flagged ${flagged}), assigned ${assigned}.`);
        const top = [...operations.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
        say(`  database operations, busiest: ${top.map(([key, count]) => `${key} ${count}`).join(", ") || "none"}`);
      }
      if (!(args.keep && mode === args.modes.at(-1))) await clear(world);
    }
    say();
    say(
      slowest <= GOAL_MS
        ? `Slowest pass total ${Math.round(slowest)} ms: within the ${GOAL_MS / 1000} s goal.`
        : `Slowest pass total ${Math.round(slowest)} ms: OVER the ${GOAL_MS / 1000} s goal.`,
    );
  } finally {
    if (!args.keep) await clear().catch((error) => console.error("Could not clear the load rows", error));
    mongoose.set("debug", false);
    await mongoose.disconnect();
  }
}

main().then(
  () => process.exit(0),
  (error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  },
);
