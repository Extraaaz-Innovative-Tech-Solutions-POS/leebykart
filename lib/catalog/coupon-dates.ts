/** Date controls use the merchant's local calendar; the API receives instants. */
export function couponDateInput(value: string | Date = new Date()) {
  const date = new Date(value);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
export function couponDatePayload(value: string, end = false) {
  if (!value) return undefined;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(year!, month! - 1, day! + (end ? 1 : 0));
  if (end) date.setTime(date.getTime() - 1);
  return date.toISOString();
}
/** A bare API date includes its whole UTC calendar day; explicit instants stay exact. */
export function couponEndDate(value: unknown) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T23:59:59.999Z` : value;
}
