/** Cross-field rules shared by creates and updates merged with the saved row. */
export function couponRuleErrors(coupon: {
  type?: string; value?: number; startDate?: Date | string; endDate?: Date | string;
  usageLimit?: number | null; perUserLimit?: number | null;
}) {
  const errors: Record<string, string[]> = {};
  if (coupon.type && coupon.type !== "free_shipping" && !(Number(coupon.value) > 0)) errors.value = ["Value must be greater than 0"];
  if (coupon.type === "percentage" && Number(coupon.value) > 100) errors.value = ["Percentage cannot exceed 100"];
  if (coupon.startDate && coupon.endDate && new Date(coupon.startDate) > new Date(coupon.endDate)) errors.endDate = ["End date must be on or after the start date"];
  for (const field of ["usageLimit", "perUserLimit"] as const) {
    const value = coupon[field];
    // Zero was the legacy unlimited value; new writes normalize it to null.
    if (value != null && (!Number.isInteger(value) || value < 0)) errors[field] = ["Usage limits must be whole positive counts or unlimited"];
  }
  return errors;
}
