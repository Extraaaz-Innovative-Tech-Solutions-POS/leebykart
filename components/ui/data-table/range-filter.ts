/**
 * The value of a list's "range" filter (an amount from–to), held as one
 * param like the date filter's (`lib/date-filter.ts`): the two ends joined by
 * `_`, either one empty when that end is open. "all" is no filter. Pure, so
 * the toolbar and the list that reads the value share it.
 */

const toNumber = (text: string): number | null => {
  if (text.trim() === "") return null;
  const value = Number(text);
  return Number.isFinite(value) && value >= 0 ? value : null;
};

/** The two ends of a range value, or null for "all" and anything malformed. */
export function parseRangeValue(value: string | undefined): { min: number | null; max: number | null } | null {
  if (!value || value === "all" || !value.includes("_")) return null;
  const [min, max] = value.split("_").map(toNumber);
  if (min === null && max === null) return null;
  if (min !== null && max !== null && min > max) return null;
  return { min, max };
}

/** A range's value from what was typed; "all" when both ends are empty. */
export function encodeRangeValue(min: string, max: string): string {
  const low = toNumber(min);
  const high = toNumber(max);
  if (low === null && high === null) return "all";
  // Typed the wrong way round: the ends are swapped rather than refused.
  const [from, to] = low !== null && high !== null && low > high ? [high, low] : [low, high];
  return `${from ?? ""}_${to ?? ""}`;
}
