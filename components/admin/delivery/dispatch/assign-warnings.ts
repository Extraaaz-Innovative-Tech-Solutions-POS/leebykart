/** What a manual assign tells the dispatcher besides "done", in words they act on. */
export const ASSIGN_WARNINGS: Record<string, string> = {
  RIDER_OFF_DUTY: "The rider is off duty, so they may not see the job until they go on duty.",
  RIDER_BELOW_FLOOR: "The rider's wallet balance is below their minimum, so their jobs may be paused.",
};

/** The warnings an assign answer carries that the board knows, without repeats. */
export function assignWarnings(result: unknown): string[] {
  const codes = (result as { warnings?: unknown } | null)?.warnings;
  if (!Array.isArray(codes)) return [];
  const known = codes.filter((code): code is string => typeof code === "string" && code in ASSIGN_WARNINGS);
  return [...new Set(known)].map((code) => ASSIGN_WARNINGS[code]);
}

/** What "Run matching now" reports, by the store's dispatch mode. */
export function matchingMessage(
  result: { skipped?: string; assigned?: number; unassignable?: number } | null,
  mode: string,
  searchRadiusKm: number,
): { done: string; note?: string } {
  const unassignable = result?.unassignable ?? 0;
  const note =
    unassignable > 0
      ? `${unassignable} job(s) had no rider on duty with a live position within ${searchRadiusKm} km of the branch.`
      : undefined;
  if (result?.skipped) return { done: "Rider delivery is switched off, so nothing was matched." };
  const assigned = result?.assigned ?? 0;
  if (mode === "offer") return { done: "Matching finished. Offers went out to the riders chosen.", note };
  return { done: assigned > 0 ? `Matching finished. ${assigned} job(s) assigned.` : "Matching finished.", note };
}
