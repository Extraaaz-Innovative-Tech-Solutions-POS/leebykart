import { Types } from "mongoose";
import { isValidAppScheme } from "@/lib/settings/mobile-app";

export type RiderTopUpReturnOutcome = "paid" | "cancelled";

/**
 * The Rider app's address for the end of a top-up: `<scheme>://top-up?id=<id>&outcome=<outcome>`,
 * the one its in-app browser session waits for. Null when the store has no
 * usable scheme for the app, or the page was opened with something else than
 * a top-up id and a known outcome.
 */
export function riderTopUpAppUrl(params: { scheme?: string | null; id?: string | null; outcome?: string | null }): string | null {
  const scheme = params.scheme?.trim() ?? "";
  if (!scheme || !isValidAppScheme(scheme)) return null;
  if (!params.id || !Types.ObjectId.isValid(params.id)) return null;
  if (params.outcome !== "paid" && params.outcome !== "cancelled") return null;
  return `${scheme}://top-up?id=${params.id}&outcome=${params.outcome}`;
}
