// Client-safe (no models), so the Transactions tab can import it.

/** What a manager reads for each wallet entry type. */
export const ENTRY_TYPE_LABEL: Record<string, string> = {
  delivery_pay: "Delivery pay",
  attempt_pay: "Failed attempt pay",
  return_pay: "Return trip pay",
  tip: "Tip",
  bonus: "Bonus",
  salary: "Salary",
  deduction: "Deduction",
  cash_collected: "Cash collected",
  cash_handed_in: "Cash handed in",
  shortage_written_off: "Shortage written off",
  payout: "Payout",
  payout_reversed: "Payout reversed",
  top_up: "Top-up",
  top_up_reversed: "Top-up reversed",
  commission: "Commission",
  guarantee_top_up: "Guarantee top-up",
};
