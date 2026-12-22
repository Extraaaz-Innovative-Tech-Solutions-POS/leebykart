import * as z from "zod";
import { TrackingRules } from "./location";

export const PROOF_PHOTO_RULES = ["off", "optional", "required"] as const;
export const OTP_RULES = ["cod", "all"] as const;

/** The store's delivery rules the app needs to behave by. */
export const RiderDeliveryRules = z.object({
  /** Whether `/jobs/{id}/deliver` takes (`optional`) or needs (`required`) a proof photo. */
  proofPhoto: z.enum(PROOF_PHOTO_RULES),
  /** Whether the customer's code is asked for on cash-on-delivery parcels only, or on every one. */
  otpRequiredFor: z.enum(OTP_RULES),
  /** Whether photos and documents can be uploaded at all (the store has private storage). */
  uploadsAvailable: z.boolean(),
  /** Whether the customer's phone number is shown on an open job. */
  seesCustomerPhone: z.boolean(),
});

/**
 * Money here is a plain number plus one `currency` for the whole object, not
 * the shop/biz contracts' `Money` (amount + currency + a pre-formatted
 * string): the Rider app formats its own small set of figures, and nothing
 * here needs a formatter wired through every handler for it.
 */
/** Where the store sends a rider's payouts. Only the rider and people who pay riders see it. */
export const PayoutAccount = z.object({
  method: z.string(),
  accountName: z.string(),
  accountNumber: z.string(),
});
export type PayoutAccount = z.infer<typeof PayoutAccount>;

export const SetPayoutAccountRequest = z.object({
  /** One of `Wallet.payoutAccountMethods`. */
  method: z.string().trim().min(1).max(60),
  accountName: z.string().trim().min(1).max(200),
  accountNumber: z.string().trim().min(1).max(200),
});
export type SetPayoutAccountRequest = z.infer<typeof SetPayoutAccountRequest>;

/**
 * One condition of a minimum guarantee, with how the rider stands against it.
 * `kind` is one of `minOnlineMinutes`, `minAcceptanceRate`, `minDeliveries`,
 * `maxDeclines`; show a neutral line for any other. For the `max` kinds the
 * rider stays at or below `target`.
 */
export const GuaranteeCondition = z.object({
  kind: z.string(),
  target: z.number(),
  current: z.number(),
  met: z.boolean(),
});
export type GuaranteeCondition = z.infer<typeof GuaranteeCondition>;

/** The minimum-pay guarantee running now (Settings → Rider pay): earn `guaranteed` by `endsAt`, or the store tops it up. */
export const RiderGuarantee = z.object({
  name: z.string(),
  endsAt: z.string(),
  /** The amount the store guarantees for the window, in `RiderMe.currency`. */
  guaranteed: z.number(),
  /** What the rider has earned inside the window so far. */
  earned: z.number(),
  conditions: z.array(GuaranteeCondition),
});
export type RiderGuarantee = z.infer<typeof RiderGuarantee>;

export const RiderMe = z.object({
  id: z.string(),
  name: z.string(),
  image: z.string().optional(),
  onDuty: z.boolean(),
  /** A document the rider needs for work has expired: they cannot go on duty or get new jobs. */
  documentsPaused: z.boolean(),
  vehicleType: z.string().optional(),
  numberPlate: z.string().optional(),
  /** The branches the rider works at; empty means any. */
  branches: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      /** The branch's map point, when it has one. */
      lat: z.number().optional(),
      lng: z.number().optional(),
    }),
  ),
  /** The delivery zones the rider covers; empty means any. */
  zones: z.array(z.object({ id: z.string(), name: z.string(), color: z.string() })),
  delivery: RiderDeliveryRules,
  payoutAccount: PayoutAccount.optional(),
  /** Whether and how often to share the rider's location while on duty (POST /me/location). */
  tracking: TrackingRules,
  maxActiveJobs: z.number().int(),
  openJobs: z.number().int(),
  currency: z.string(),
  cashLimit: z.number(),
  cashHeld: z.number(),
  earnings: z.number(),
  /** The guarantee running now, when the rider's plan has one. */
  guarantee: RiderGuarantee.optional(),
});
export type RiderMe = z.infer<typeof RiderMe>;

export const SetDutyRequest = z.object({ onDuty: z.boolean() });
export type SetDutyRequest = z.infer<typeof SetDutyRequest>;

export const RiderDuty = z.object({ onDuty: z.boolean() });
export type RiderDuty = z.infer<typeof RiderDuty>;

/**
 * DELETE /me: the rider, or the person applying to become one, deletes their
 * own account (App Store 5.1.1(v), Google Play). The password is sent, or the
 * person signed in within the last ten minutes (`RECENT_SIGN_IN_REQUIRED`). An
 * applicant's application and its files go with the account. A rider's delivery
 * history, wallet and payouts stay as the store's records; their documents,
 * location and payout details go. A rider cannot delete while they hold a
 * parcel, hold the store's cash, are owed or owe money, or have a payout
 * waiting: those answer 409 with the reasons below (`details` carries the count
 * or the amount to show), and the account is left as it was.
 */
export const DeleteAccountRequest = z.object({
  password: z.string().max(256).optional(),
});
export type DeleteAccountRequest = z.infer<typeof DeleteAccountRequest>;

export const AccountDeleted = z.object({
  deleted: z.literal(true),
});
export type AccountDeleted = z.infer<typeof AccountDeleted>;

export const ACCOUNT_DELETION_REASONS = [
  "PASSWORD_NOT_SET",
  "PASSWORD_INCORRECT",
  "RECENT_SIGN_IN_REQUIRED",
  /** The account also runs or helps run the store: the store closes it. */
  "NOT_ELIGIBLE",
  /** The rider has parcels to deliver or bring back. `details.jobs`. */
  "OPEN_JOBS",
  /** The rider holds the store's cash. `details.amount`, `details.currency`. */
  "CASH_HELD",
  /** The store owes the rider, or the rider owes the store. `details.amount`, `details.currency`. */
  "MONEY_OWED",
  /** A payout is waiting for the store. `details.payouts`. */
  "PAYOUT_OPEN",
] as const;
export type AccountDeletionReason = (typeof ACCOUNT_DELETION_REASONS)[number];

export const DUTY_REASONS = [
  /** A document needed for work has expired, so the rider cannot go on duty until a reviewer accepts a renewal. */
  "DOCUMENT_EXPIRED",
] as const;
