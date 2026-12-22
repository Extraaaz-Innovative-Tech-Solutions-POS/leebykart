/**
 * Storify mobile contract, Rider app, v1: shared building blocks.
 *
 * This folder is the contract of `/api/mobile/rider/v1/{locale}/…`, the API a
 * store's own riders use from the Rider app to deliver orders. The API
 * implements it (lib/api-core) and the Rider app keeps a copy of it, synced
 * the same way the business app's is; the copy is never edited there.
 *
 * The envelope, `Money`, `ImageSet`, lists and `ErrorBody` have exactly the
 * shapes of the shopper and business apps' contracts, so one client library
 * can read all three. They are written out again here, not imported, because
 * each app copies one folder and nothing else.
 *
 * Rules every file in this folder follows (the same as the shop/biz contracts):
 * - Only `zod` is imported. Nothing here may depend on the app or the server.
 * - A response schema has no transform and no default: the app reads the JSON
 *   as it arrives.
 * - An optional field is left out, never sent as `null`. An array is always
 *   sent, empty when there is nothing in it.
 * - Within v1 a change only adds.
 *
 * Who may call what: every endpoint but GET /config needs a session signed in
 * from the Rider app. Most need an active rider (lib/delivery/rider-authz.ts
 * `requireActiveRider`) — "Deliver orders" needs no separate permission, the
 * same way a rider always sees their own wallet. The exception is an
 * applicant, a shopper account applying to become a rider (application.ts): the
 * application endpoints, devices and notifications are theirs, and everything
 * else answers 403 with the reason `APPLICANT` (`ACCESS_REASONS`).
 */
import * as z from "zod";

export const Money = z.object({
  amount: z.number(),
  currency: z.string(),
  formatted: z.string(),
});
export type Money = z.infer<typeof Money>;

/** One picture in the three sizes the app needs. */
export const ImageSet = z.object({
  thumb: z.string(),
  card: z.string(),
  full: z.string(),
  alt: z.string().optional(),
});
export type ImageSet = z.infer<typeof ImageSet>;

export const LIST_DEFAULT_LIMIT = 20;
export const LIST_MAX_LIMIT = 40;

export const ListQuery = z.object({
  cursor: z.string().optional(),
  limit: z.number().int().min(1).max(LIST_MAX_LIMIT).optional(),
});
export type ListQuery = z.infer<typeof ListQuery>;

export function listOf<T extends z.ZodType>(item: T) {
  return z.object({
    items: z.array(item),
    nextCursor: z.string().nullable(),
  });
}

export function successOf<T extends z.ZodType>(data: T) {
  return z.object({
    success: z.literal(true),
    data,
  });
}

/**
 * The category of a failure — the same categories as the shop/biz apps',
 * without `STORE_MAINTENANCE` (riders keep working during maintenance, like
 * the business app's operators) and without the biz app's workspace-related
 * codes (a rider has no workspace to choose).
 */
/**
 * Why a 403 AUTHORIZATION_ERROR was answered, sent as its `reason`, so the app
 * knows what to show without asking again:
 *
 * - `APPLICANT`: the account is applying to become a rider. This endpoint is a
 *   rider's; the application is theirs (GET /application).
 * - `ACCESS_OFF`: a rider whose access was switched off, or who has no delivery
 *   profile yet. The rider can still sign the device out.
 * - `NOT_A_RIDER`: any other account.
 */
export const ACCESS_REASONS = ["APPLICANT", "ACCESS_OFF", "NOT_A_RIDER"] as const;
export type AccessReason = (typeof ACCESS_REASONS)[number];

export const ERROR_CODES = [
  "VALIDATION_ERROR",
  "AUTHENTICATION_ERROR",
  /**
   * HTTP 403: the store asks new accounts to verify their email address
   * (`GET /config` → `auth.emailVerificationRequired`) and this one has not
   * yet. Sign-up still signs the person in, but every endpoint that needs them
   * answers this until the link in the email is opened.
   */
  "EMAIL_NOT_VERIFIED",
  /** HTTP 403: their account is not an active rider; `reason` says which of `ACCESS_REASONS`. */
  "AUTHORIZATION_ERROR",
  "DEMO_MODE_READ_ONLY",
  "NOT_FOUND",
  "ROUTE_NOT_FOUND",
  "LOCALE_NOT_AVAILABLE",
  "CONFLICT",
  "REQUEST_IN_PROGRESS",
  "IDEMPOTENCY_KEY_REUSED",
  "RATE_LIMIT_EXCEEDED",
  "APP_UPDATE_REQUIRED",
  /** HTTP 409 on `POST /offers/{jobId}/accept`: the offer expired or went to another rider (offers.ts). */
  "OFFER_EXPIRED",
  /** HTTP 501: the endpoint is in the contract but this store has not switched it on yet. */
  "NOT_IMPLEMENTED",
  "SERVICE_UNAVAILABLE",
  "INTERNAL_ERROR",
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

export const ErrorBody = z.object({
  success: z.literal(false),
  code: z.string(),
  reason: z.string().optional(),
  message: z.string(),
  errors: z.record(z.string(), z.array(z.string())).optional(),
  details: z.record(z.string(), z.unknown()).optional(),
  requestId: z.string().optional(),
});
export type ErrorBody = z.infer<typeof ErrorBody>;

export const LocaleNotAvailableDetails = z.object({
  defaultLocale: z.string(),
  locales: z.array(z.string()),
});
export type LocaleNotAvailableDetails = z.infer<typeof LocaleNotAvailableDetails>;

export const AppUpdateRequiredDetails = z.object({
  minVersion: z.string(),
  storeUrl: z.string().optional(),
});
export type AppUpdateRequiredDetails = z.infer<typeof AppUpdateRequiredDetails>;

export const RateLimitDetails = z.object({
  retryAfter: z.number().int(),
});
export type RateLimitDetails = z.infer<typeof RateLimitDetails>;

/**
 * Headers the app sends. The locale is not among them: it is the first part
 * of the path, `/api/mobile/rider/v1/{locale}/…`. No `X-Workspace`: a rider
 * has exactly one place to work.
 */
export const REQUEST_HEADERS = {
  appVersion: "X-App-Version",
  appBuild: "X-App-Build",
  appPlatform: "X-App-Platform",
  installId: "X-Install-Id",
  idempotencyKey: "Idempotency-Key",
} as const;

export const RESPONSE_HEADERS = {
  requestId: "X-Request-Id",
} as const;

export const API_BASE_PATH = "/api/mobile/rider/v1";
