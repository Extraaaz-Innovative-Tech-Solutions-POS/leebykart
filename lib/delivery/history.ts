/**
 * One line of a job's history (`DeliveryJob.history`), as the `$push` operand
 * for the update that makes the change, so the line and the change are one
 * atomic write. The newest 60 lines are kept.
 *
 * Events: created, assigned, unassigned, picked_up, attempt_failed, delivered,
 * returned, return_received, cancelled, distance_corrected, destination_moved,
 * otp_overridden, cash_settled.
 */
export function historyEvent(event: string, by?: unknown, note?: string) {
  return {
    $each: [{ at: new Date(), event, ...(by ? { by } : {}), ...(note ? { note } : {}) }],
    $slice: -60,
  };
}
