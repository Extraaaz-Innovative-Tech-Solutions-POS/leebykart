/**
 * Where the dispatch load script may write, and what it is asked to do.
 *
 * The script seeds hundreds of riders and thousands of jobs, runs the engine
 * over them, and deletes what it made. Pointed at a real store that would fill
 * its dispatch board with fake jobs and offer them to fake riders, so the target
 * comes only from its own variable (never the app's `MONGODB_URI`, which `.env`
 * fills in with the database the developer works on), must differ from that
 * database, and must be a database whose name says it is a throwaway: it holds
 * "load" or "rig" (storify_load, rider-rig).
 */

export const LOAD_URI_ENV = "DISPATCH_LOAD_MONGODB_URI";

export interface LoadTarget {
  /** The address as given, credentials and all: it is only ever handed to the driver. */
  uri: string;
  hosts: string[];
  dbName: string;
}

/** The host of one `host[:port]` item of a connection string, `[::1]:27017` included. */
function hostOf(item: string): string {
  if (item.startsWith("[")) return item.slice(1, item.indexOf("]")).toLowerCase();
  return (item.split(":")[0] ?? "").toLowerCase();
}

/** Hosts and database name of a `mongodb://` or `mongodb+srv://` address; an error says what is wrong with it. */
function parseAddress(raw: string): Omit<LoadTarget, "uri"> {
  const match = /^mongodb(?:\+srv)?:\/\/(.*)$/i.exec(raw);
  if (!match) throw new Error("The address must start with mongodb:// or mongodb+srv://.");
  const rest = match[1] ?? "";
  const slash = rest.indexOf("/");
  const authority = slash === -1 ? rest : rest.slice(0, slash);
  const afterSlash = slash === -1 ? "" : rest.slice(slash + 1);
  const hosts = authority
    .slice(authority.lastIndexOf("@") + 1)
    .split(",")
    .map((item) => hostOf(item.trim()))
    .filter(Boolean);
  if (!hosts.length) throw new Error("The address names no host.");
  let dbName = "";
  try {
    dbName = decodeURIComponent((afterSlash.split("?")[0] ?? "").trim());
  } catch {
    throw new Error("The database name in the address is not valid.");
  }
  return { hosts, dbName };
}

/**
 * The load database's address, or an error that says what is wrong with the one
 * given. `appUri` is the app's own `MONGODB_URI`: the same database is refused.
 */
export function parseLoadTarget(raw: string | null | undefined, appUri?: string | null): LoadTarget {
  const uri = (raw ?? "").trim();
  if (!uri) {
    throw new Error(
      `Set ${LOAD_URI_ENV} to a throwaway MongoDB, for example mongodb://127.0.0.1:27017/storify_load. It is never read from MONGODB_URI.`,
    );
  }
  const target = parseAddress(uri);
  if (!target.dbName) {
    throw new Error("Name the database in the address, for example mongodb://127.0.0.1:27017/storify_load.");
  }
  if (!/load|rig/i.test(target.dbName)) {
    throw new Error(`The database name must say it is a throwaway (storify_load, rider-rig...); "${target.dbName}" does not.`);
  }
  if (appUri?.trim()) {
    let app: Omit<LoadTarget, "uri"> | null = null;
    try {
      app = parseAddress(appUri.trim());
    } catch {
      app = null;
    }
    const same =
      appUri.trim() === uri ||
      (app !== null && app.dbName === target.dbName && app.hosts.some((host) => target.hosts.includes(host)));
    if (same) throw new Error("That is the database MONGODB_URI points at. Use a separate throwaway database.");
  }
  return { uri, ...target };
}

/** The target without its credentials, for printing. */
export const describeLoadTarget = (target: LoadTarget) => `${target.hosts.join(",")}/${target.dbName}`;

export type LoadMode = "offer" | "direct";

export interface LoadArgs {
  riders: number;
  jobs: number;
  branches: number;
  modes: LoadMode[];
  /** Passes over each branch per mode: the first meets the queue fresh, the next find it worked. */
  passes: number;
  /** Leave the seeded rows in place when the run ends. */
  keep: boolean;
  /** Seed of the generator, so two runs see the same riders and jobs. */
  seed: number;
}

const USAGE =
  "Options: --riders=500 --jobs=2000 --branches=1 --mode=offer|direct|both --passes=2 --seed=1 --keep";

function whole(name: string, value: string, min: number, max: number): number {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new Error(`--${name} must be a whole number from ${min} to ${max}. ${USAGE}`);
  }
  return parsed;
}

export function parseLoadArgs(argv: readonly string[]): LoadArgs {
  const args: LoadArgs = { riders: 500, jobs: 2000, branches: 1, modes: ["offer", "direct"], passes: 2, keep: false, seed: 1 };
  for (const arg of argv) {
    const [name, value = ""] = arg.replace(/^--/, "").split("=");
    if (!arg.startsWith("--")) throw new Error(`Unknown option ${arg}. ${USAGE}`);
    if (name === "keep") args.keep = true;
    else if (name === "riders") args.riders = whole(name, value, 1, 20_000);
    else if (name === "jobs") args.jobs = whole(name, value, 1, 100_000);
    else if (name === "branches") args.branches = whole(name, value, 1, 50);
    else if (name === "passes") args.passes = whole(name, value, 1, 10);
    else if (name === "seed") args.seed = whole(name, value, 0, 2 ** 31);
    else if (name === "mode") {
      if (value !== "offer" && value !== "direct" && value !== "both") throw new Error(`--mode is offer, direct or both. ${USAGE}`);
      args.modes = value === "both" ? ["offer", "direct"] : [value];
    } else throw new Error(`Unknown option ${arg}. ${USAGE}`);
  }
  return args;
}
