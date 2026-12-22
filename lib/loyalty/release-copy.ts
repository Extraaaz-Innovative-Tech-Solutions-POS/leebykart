/**
 * What a customer is told when an order's points can be spent, with no database
 * in sight. In English, like the other notices the server writes itself (the
 * level change in `tier-copy.ts`, store credit, a payout): the in-app row and
 * the email carry these exact words.
 */
export interface PointsReleasedCopyInput {
  /** The points that can now be spent. */
  points: number;
  /** The order they were earned on, as the shopper knows it. */
  orderNumber?: string;
  /** What they are worth at checkout, already formatted in the store's currency. */
  worth?: string;
}

export function pointsReleasedCopy(input: PointsReleasedCopyInput): { title: string; message: string } {
  const points = Math.max(0, Math.floor(Number(input.points) || 0));
  const one = points === 1;
  const count = `${points.toLocaleString("en")} ${one ? "point" : "points"}`;
  const order = input.orderNumber ? ` from order #${input.orderNumber}` : "";
  const worth = input.worth ? ` That's ${input.worth} off at checkout.` : "";
  return {
    title: "Your points are ready to use",
    message: `${count}${order} ${one ? "is" : "are"} now yours to spend.${worth}`,
  };
}
