import * as z from "zod";
import { ListQuery, listOf } from "./common";

export const JOB_STATUSES = [
  "unassigned",
  "assigned",
  "picked_up",
  "delivered",
  "failed_attempt",
  "returned",
  "cancelled",
] as const;
export const JobStatus = z.enum(JOB_STATUSES);

export const FAILURE_REASONS = [
  "customer_unreachable",
  "wrong_address",
  "refused",
  "not_enough_cash",
  "other",
] as const;
export const FailureReason = z.enum(FAILURE_REASONS);

export const PayBreakdown = z.object({
  fixed: z.number(),
  commission: z.number(),
  distance: z.number(),
  total: z.number(),
});

export const JobPay = z.object({
  amount: z.number(),
  currency: z.string(),
  planId: z.string().optional(),
  planVersion: z.string().optional(),
  breakdown: PayBreakdown,
});

export const JobItem = z.object({
  name: z.string(),
  sku: z.string().optional(),
  quantity: z.number(),
});

export const JobCustomer = z.object({
  name: z.string().optional(),
  phone: z.string().optional(),
  area: z.string().optional(),
  fullAddress: z.string().optional(),
  /**
   * The customer has a store wallet that change can go into: false for a guest
   * order. Left out when the job is closed. Whether the store allows it at all
   * is `Config.cashChange`.
   */
  canTakeChange: z.boolean().optional(),
});

/** Where a parcel is picked up. `lat` and `lng` are left out when the branch has no map point yet. */
export const JobBranch = z.object({
  id: z.string(),
  name: z.string(),
  lat: z.number().optional(),
  lng: z.number().optional(),
});
export type JobBranch = z.infer<typeof JobBranch>;

/**
 * The steps a job allows right now, from the store's own rules, so the app
 * offers exactly these and mirrors none of them:
 *
 * - `pickup`: an assigned job.
 * - `deliver`: a parcel the rider has, whose order stands. Ask for the customer's
 *   code when `otpRequired`, and for the cash when `cashOnDelivery`.
 * - `fail`: record a failed attempt, while attempts are left.
 * - `return`: bring the parcel back, once the attempts have run out or its
 *   order was cancelled.
 * - `resend_otp`: send the customer a new code, while the hour's limit allows.
 *
 * A step the store refuses all the same (an order not ready, a code locked) is
 * answered with its reason; the reason wins over this list.
 */
export const JOB_ACTIONS = ["pickup", "deliver", "fail", "return", "resend_otp"] as const;
export const JobAction = z.enum(JOB_ACTIONS);
export type JobAction = z.infer<typeof JobAction>;

export const JobDestination = z.object({
  lat: z.number().optional(),
  lng: z.number().optional(),
  addressText: z.string().optional(),
});

export const JobAttempt = z.object({
  at: z.string(),
  reason: FailureReason,
  note: z.string().optional(),
  retryAt: z.string().optional(),
});

export const JobProof = z.object({
  recipientName: z.string().optional(),
  note: z.string().optional(),
  /** A proof photo was kept for this delivery. The photo itself is not sent to the app. */
  hasPhoto: z.boolean().optional(),
});

/**
 * One line of a job's story, oldest first: when it happened and what. Who did
 * it is not sent (a dispatcher's name is theirs).
 */
export const JOB_EVENTS = [
  "created",
  "assigned",
  "unassigned",
  "picked_up",
  "attempt_failed",
  "delivered",
  "returned",
  "return_received",
  "cancelled",
  "distance_corrected",
  "destination_moved",
] as const;
export const JobEvent = z.object({
  at: z.string(),
  event: z.enum(JOB_EVENTS),
  note: z.string().optional(),
});

/**
 * Why a chat closed (chat.ts). Sent as a plain string: a later version may
 * add a word, which the app reads as "closed".
 *
 * - `delivered`, `returned`, `cancelled`: the job ended so (`cancelled` also
 *   when the order is cancelled while the rider holds the parcel).
 * - `reassigned`: the job was taken off the rider.
 */
export const CHAT_CLOSED_REASONS = ["delivered", "returned", "cancelled", "reassigned"] as const;

/** Why the customer cannot be messaged. `GUEST_ORDER`: they ordered without an account. */
export const CHAT_UNAVAILABLE_REASONS = ["GUEST_ORDER"] as const;

/** The job's chat with its customer (chat.ts). */
export const JobChat = z.object({
  /** The customer can be messaged. False: `unavailableReason` says why. */
  available: z.boolean(),
  /** A word of `CHAT_UNAVAILABLE_REASONS`. */
  unavailableReason: z.string().optional(),
  /** A message can be sent now: the chat is available and open. */
  canSend: z.boolean(),
  /** A word of `CHAT_CLOSED_REASONS`, once the chat has closed. */
  closedReason: z.string().optional(),
  closedAt: z.string().optional(),
  /** The customer's messages the rider has not read. */
  unreadCount: z.number().int(),
  /** When the customer last read the chat: the rider's messages up to it are seen. */
  peerReadAt: z.string().optional(),
  lastMessageAt: z.string().optional(),
});
export type JobChat = z.infer<typeof JobChat>;

export const Job = z.object({
  id: z.string(),
  orderNumber: z.string().optional(),
  status: JobStatus,
  /**
   * The order (or this consignment) was cancelled. A job nobody had picked up
   * is cancelled with it (`status: "cancelled"`). On a job the rider already
   * has (`picked_up`, `failed_attempt`) this is true and the job stays open:
   * `/deliver`, `/fail` and `/otp/resend` answer `ORDER_CANCELLED`, and the
   * rider brings the parcel back and calls `/return`, which then needs no
   * failed attempts.
   */
  orderCancelled: z.boolean(),
  branchName: z.string().optional(),
  /** The branch the parcel is picked up from, with its map point. */
  branch: JobBranch.optional(),
  /** The delivery zone the job falls in. */
  zone: z.string().optional(),
  destination: JobDestination,
  distanceKm: z.number().optional(),
  amountDue: z.number(),
  currency: z.string(),
  /** Cash on delivery: `amountDue` is collected at the door, and `/deliver` needs `cashCollected` to equal it. */
  cashOnDelivery: z.boolean(),
  /** `/deliver` needs the customer's code (`otp`) for this job. */
  otpRequired: z.boolean(),
  /** The steps allowed now; see `JOB_ACTIONS`. */
  actions: z.array(JobAction),
  cashCollected: z.number().optional(),
  expectedPay: PayBreakdown.optional(),
  pay: JobPay.optional(),
  items: z.array(JobItem),
  customer: JobCustomer,
  attempts: z.array(JobAttempt),
  attemptLimit: z.number(),
  otpResendCount: z.number(),
  proof: JobProof.optional(),
  timeline: z.array(JobEvent),
  createdAt: z.string(),
  assignedAt: z.string().optional(),
  pickedUpAt: z.string().optional(),
  deliveredAt: z.string().optional(),
  returnedAt: z.string().optional(),
  /** The chat with the customer. Left out while the store has rider chat off. */
  chat: JobChat.optional(),
});
export type Job = z.infer<typeof Job>;

/** `active`: everything still on the rider's plate. `done`: the rest. */
export const JobListQuery = ListQuery.extend({ status: z.enum(["active", "done"]).optional() });
export type JobListQuery = z.infer<typeof JobListQuery>;
export const JobList = listOf(Job);

export const DeliverJobRequest = z.object({
  /** Required unless the store's OTP policy does not ask for this job. */
  otp: z.string().optional(),
  /** Required for a cash-on-delivery job: the amount actually collected. */
  cashCollected: z.number().optional(),
  /**
   * Cash on delivery with change: what the customer handed over, when it is more
   * than `amountDue`. The rider's cash held rises by `amountDue` plus
   * `changeToWallet`; the rest is handed back in coins.
   */
  cashReceived: z.number().optional(),
  /**
   * Of the change, the part the rider adds to the customer's store wallet
   * instead of handing back (at most `cashReceived` less `amountDue`, and the
   * store's limit). Confirmed with the customer's delivery code; refused for a
   * guest.
   */
  changeToWallet: z.number().optional(),
  recipientName: z.string().max(200).optional(),
  note: z.string().max(1000).optional(),
  /**
   * The photo of the delivered parcel: the `id` `POST /uploads` answered with
   * (purpose `proof_photo`, this job). Required when the store requires a
   * proof photo (`PHOTO_REQUIRED`).
   */
  proofUploadId: z.string().optional(),
});
export type DeliverJobRequest = z.infer<typeof DeliverJobRequest>;

export const FailJobRequest = z.object({
  reason: FailureReason,
  note: z.string().max(1000).optional(),
  /** ISO timestamp the rider suggests retrying. */
  retryAt: z.string().optional(),
});
export type FailJobRequest = z.infer<typeof FailJobRequest>;

/**
 * `/deliver`'s answer: the job, and what the rider holds and has earned now
 * that it is done (the same figures as `GET /me`), so the app need not ask.
 */
export const DeliveredJob = Job.extend({
  wallet: z.object({
    currency: z.string(),
    cashHeld: z.number(),
    earnings: z.number(),
  }),
});
export type DeliveredJob = z.infer<typeof DeliveredJob>;

/** `canRetry` says whether `/deliver` or `/return` is the next button. */
export const FailJobResult = z.object({ job: Job, canRetry: z.boolean() });
export type FailJobResult = z.infer<typeof FailJobResult>;

/** The `details` of WRONG_OTP: how many tries are left before the code locks. */
export const WrongOtpDetails = z.object({ attemptsRemaining: z.number().int() });
export type WrongOtpDetails = z.infer<typeof WrongOtpDetails>;

/** The `details` of OTP_LOCKED: when the code opens again (ISO 8601). A new code (`/otp/resend`) opens it sooner. */
export const OtpLockedDetails = z.object({ attemptsRemaining: z.number().int(), lockedUntil: z.string() });
export type OtpLockedDetails = z.infer<typeof OtpLockedDetails>;

/**
 * POST /jobs/{id}/otp/remind: the rider is at the door. The customer is sent
 * the job's code again (the same code, not a new one), so it is in front of
 * them when the rider asks for it: call it as the deliver screen opens for a
 * job whose `otpRequired` is true. Once per trip (since the pickup or the
 * last failed attempt): another call sends nothing and answers `sent: false`,
 * as does a job that needs no code. Refused as `/otp/resend` is, with
 * `ORDER_CANCELLED`.
 */
export const OtpReminderResult = z.object({ sent: z.boolean() });
export type OtpReminderResult = z.infer<typeof OtpReminderResult>;

export const JOB_REASONS = [
  "JOB_CHANGED",
  "WRONG_OTP",
  "OTP_LOCKED",
  "OTP_RESEND_LIMIT",
  "ATTEMPT_LIMIT_NOT_REACHED",
  "ORDER_CANCELLED",
  /** The store cannot ship this order yet (unpaid, address on hold): the job stays assigned. */
  "ORDER_NOT_READY",
  /** The store requires a photo of the delivered parcel. */
  "PHOTO_REQUIRED",
  /** The `proofUploadId` is not one of this rider's photos for this job. */
  "UPLOAD_NOT_FOUND",
  /** `/deliver` with `changeToWallet`: the store has not switched cash change on. */
  "CHANGE_NOT_ALLOWED",
  /** `/deliver` with `changeToWallet`: a guest order, which has no wallet. */
  "CHANGE_GUEST",
  /** `/deliver` with `changeToWallet`: no delivery code from the customer, so no top-up. */
  "CHANGE_NEEDS_CODE",
  /** `/deliver` with `changeToWallet`: more than the store allows per delivery (`details.maximum`). */
  "CHANGE_OVER_LIMIT",
] as const;
