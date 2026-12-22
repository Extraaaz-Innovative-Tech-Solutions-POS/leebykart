/**
 * Gives each saved pay plan its version (`updatedAt`, which a job's pay
 * snapshots as `planVersion`): a plan saved unchanged keeps the one it had, a
 * new or edited plan gets a new one, so the version moves only when what the
 * plan pays does. Only the first plan marked default stays the default, so a
 * save can never leave two. Mutates `data.plans` (the settings route's own
 * copy of the payload).
 */
export function stampRiderPayPlans(
  data: Record<string, unknown>,
  storedPlans: ReadonlyArray<Record<string, unknown>> | undefined,
  now: Date = new Date(),
): void {
  if (!Array.isArray(data.plans)) return;
  const PRICED_KEYS = [
    "name",
    "isDefault",
    "fixed",
    "commissionPercent",
    "perKm",
    "includedKm",
    "minimum",
    "maximum",
    "distanceFallbackAmount",
    "commissionBase",
    "zoneRates",
    "failedAttemptPay",
    "returnPay",
    "monthlySalary",
    "targets",
  ];
  const priced = (plan: Record<string, unknown>) =>
    JSON.stringify(PRICED_KEYS.map((key) => plan[key] ?? null));
  const stored = new Map((storedPlans ?? []).map((plan) => [String(plan.id), plan]));
  const version = now.toISOString();
  let hasDefault = false;
  data.plans = (data.plans as Record<string, unknown>[]).map((plan) => {
    const isDefault = Boolean(plan.isDefault) && !hasDefault;
    hasDefault ||= isDefault;
    const next = { ...plan, isDefault };
    const before = stored.get(String(plan.id));
    const unchanged =
      before && priced({ ...before, isDefault: Boolean(before.isDefault) }) === priced(next);
    return { ...next, updatedAt: unchanged && before.updatedAt ? before.updatedAt : version };
  });
}
