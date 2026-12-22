/**
 * Where the rider rig may be seeded, and how the seed is asked to run.
 *
 * The rig seed writes accounts with a published password, a pay plan, and the
 * settings that switch the Rider app and delivery on. Pointed at anyone's real
 * database that would be a back door, so it takes its target only from its own
 * variable (never the app's `MONGODB_URI`, which `.env` fills in with the
 * database the developer works on), accepts only a `mongodb://` address on this
 * machine, and only a database whose name says it is the rig.
 */

export const RIG_URI_ENV = "RIDER_RIG_MONGODB_URI";

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);

export interface RigTarget {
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

/** The rig's address, or an error that says what is wrong with the one given. */
export function parseRigTarget(raw: string | null | undefined): RigTarget {
  const uri = (raw ?? "").trim();
  if (!uri) {
    throw new Error(
      `Set ${RIG_URI_ENV} (or pass --uri=…) to the rig's own MongoDB, for example mongodb://127.0.0.1:27131/storify_rig.`,
    );
  }
  if (!uri.startsWith("mongodb://")) {
    throw new Error("The rig must be a plain mongodb:// address on this machine; mongodb+srv:// and other schemes are refused.");
  }
  const rest = uri.slice("mongodb://".length);
  const slash = rest.indexOf("/");
  const authority = slash === -1 ? rest : rest.slice(0, slash);
  const afterSlash = slash === -1 ? "" : rest.slice(slash + 1);
  const hosts = authority
    .slice(authority.lastIndexOf("@") + 1)
    .split(",")
    .map((item) => hostOf(item.trim()))
    .filter(Boolean);
  if (!hosts.length) throw new Error("The rig's address names no host.");
  const away = hosts.find((host) => !LOOPBACK_HOSTS.has(host));
  if (away) {
    throw new Error(`The rig must be on this machine (localhost, 127.0.0.1 or ::1); ${away} is not.`);
  }
  let dbName = "";
  try {
    dbName = decodeURIComponent((afterSlash.split("?")[0] ?? "").trim());
  } catch {
    throw new Error("The rig's database name is not a valid address part.");
  }
  if (!dbName) throw new Error("Name the rig's database in the address, for example mongodb://127.0.0.1:27131/storify_rig.");
  if (!/rig/i.test(dbName)) {
    throw new Error(`The rig's database name must say it is the rig (storify_rig, rider-rig…); "${dbName}" does not.`);
  }
  return { uri, hosts, dbName };
}

/** The target without its credentials, for printing. */
export const describeRigTarget = (target: RigTarget) => `${target.hosts.join(",")}/${target.dbName}`;

export interface RigArgs {
  /** Write. Without it the seed only reads and reports. */
  apply: boolean;
  uri?: string;
}

export function parseRigArgs(argv: readonly string[]): RigArgs {
  const args: RigArgs = { apply: false };
  for (const arg of argv) {
    if (arg === "--apply") args.apply = true;
    else if (arg.startsWith("--uri=")) args.uri = arg.slice("--uri=".length);
    else throw new Error(`Unknown option ${arg}. Use --apply to write, and --uri=… or ${RIG_URI_ENV} for the rig's address.`);
  }
  return args;
}
