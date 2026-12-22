import * as z from "zod";
import { USER_ACCOUNT_STATUS } from "@/config/app.config";
import { DASHBOARD_PERIODS } from "@/lib/admin/dashboard-period";
import { DAY_RANGE_PATTERN } from "@/lib/date-filter";

/**
 * Paginated list-query schemas shared by admin API routes and the client-side
 * list views (products, customers, staff, discounts). Separate from `./index`
 * for the same reason as `./auth`: the list views are client components, and
 * the barrel would pull the whole schema catalogue into their bundles.
 */

/**
 * Transform that sanitizes search strings to prevent ReDoS attacks
 * Escapes all regex special characters
 */
const sanitizeSearch = (val: string) =>
  val.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Safe search schema - auto-sanitizes regex special characters
 */
export const SafeSearchSchema = z
  .string()
  .max(100, "Search query too long")
  .transform(sanitizeSearch)
  .optional();

/**
 * Admin list query params with pagination and safe search
 */
export const AdminListQuerySchema = z.object({
  page: z.coerce.number().min(1).max(1000).default(1),
  limit: z.coerce.number().min(1).max(100).default(10),
  search: SafeSearchSchema,
  status: z.string().optional(),
  sortBy: z.string().optional(),
  sortOrder: z.enum(["asc", "desc"]).default("desc"),
});

/**
 * Admin vendor list query params: the Vendors page's filter row. Every select
 * takes "all" too, so a link carrying one still parses instead of dropping
 * every param back to the defaults.
 */
export const AdminVendorListQuerySchema = AdminListQuerySchema.extend({
  /** When the vendor joined: a named period, or two days joined by "_" (see `lib/date-filter.ts`). */
  date: z
    .union([z.enum(DASHBOARD_PERIODS), z.string().regex(DAY_RANGE_PATTERN)])
    .optional(),
  /** The owner's login, which is separate from the vendor's own status. */
  account: z.enum(["all", ...Object.values(USER_ACCOUNT_STATUS)]).optional(),
  /** The storefront's Verified badge. */
  verified: z.enum(["all", "yes", "no"]).optional(),
  /** `storeActive`: whether the storefront is open. */
  store: z.enum(["all", "open", "closed"]).optional(),
  /** Where the commission rate came from (`commissionSource`). */
  commission: z.enum(["all", "default", "plan", "manual"]).optional(),
  /** Whether the seller pays for the loyalty points spent on their goods (`loyaltyFunding.enabled`). */
  loyaltyFunding: z.enum(["all", "yes", "no"]).optional(),
});

export type AdminVendorListQuery = z.infer<typeof AdminVendorListQuerySchema>;

/** The filter row's params; each select's "all" is no filter. */
export type AdminVendorListFilters = Pick<
  AdminVendorListQuery,
  "date" | "account" | "verified" | "store" | "commission" | "loyaltyFunding"
>;

/** The filter row's params out of a parsed query, for passing on unchanged. */
export function pickVendorListFilters(
  query: AdminVendorListFilters,
): AdminVendorListFilters {
  const { date, account, verified, store, commission, loyaltyFunding } = query;
  return { date, account, verified, store, commission, loyaltyFunding };
}

/**
 * Product list query params with filters
 */
export const ProductListQuerySchema = AdminListQuerySchema.extend({
  category: z.string().optional(),
  vendor: z.string().optional(),
  source: z.enum(["all", "admin", "vendor"]).optional(),
  minPrice: z.coerce.number().min(0).optional(),
  maxPrice: z.coerce.number().min(0).optional(),
  featured: z.coerce.boolean().optional(),
  inStock: z.coerce.boolean().optional(),
  /** Only products with a compare-at price above their price — deals. */
  onSale: z.coerce.boolean().optional(),
  /**
   * Products a sponsored placement could actually render: active AND published
   * to the online store. The boost booking forms offer nothing else — a
   * POS-only product is refused at the end of the flow, which is the worst
   * moment to learn it.
   */
  boostable: z.coerce.boolean().optional(),
});

/**
 * Boost campaigns list: the admin view adds a seller filter and a rung filter.
 * `position` stays a string so the select's "all" passes through like
 * `vendor`'s does; the list query reads a positive integer out of it or
 * ignores it.
 */
export const BoostCampaignListQuerySchema = AdminListQuerySchema.extend({
  vendor: z.string().optional(),
  position: z.string().max(4).optional(),
});

export const CustomerListQuerySchema = AdminListQuerySchema.extend({
  loyaltyTier: z.enum(["bronze", "silver", "gold", "platinum"]).optional(),
  /**
   * Email marketing consent state. The URL says `subscription` (what the
   * filter control is called); the query takes this name, the same rename
   * `tier` → `loyaltyTier` has always used.
   */
  emailSubscription: z
    .enum([
      "not_subscribed",
      "pending",
      "subscribed",
      "unsubscribed",
      "invalid",
      "redacted",
    ])
    .optional(),
  tag: z.string().max(50).optional(),
  minSpent: z.coerce.number().min(0).optional(),
  maxSpent: z.coerce.number().min(0).optional(),
});


/**
 * The dispatch board (/admin/dispatch). `view` is the board's tab: the jobs
 * that need attention (the default), the consignments still waiting for a job
 * ("ready"), the queue, the active jobs and the finished ones. `status`
 * narrows a view to one of its statuses; a link with only a finished status
 * (`?status=returned`, from a notification) opens the finished jobs. The rider
 * filter is `riderId`: the map's own `?rider=` is the rider it shows.
 */
export const DispatchJobListQuerySchema = AdminListQuerySchema.extend({
  view: z.enum(["attention", "ready", "queue", "active", "done"]).optional(),
  status: z
    .enum(["unassigned", "assigned", "picked_up", "failed_attempt", "delivered", "returned", "cancelled"])
    .optional(),
  branchId: z.string().max(40).optional(),
  zoneId: z.string().max(80).optional(),
  riderId: z.string().max(40).optional(),
  /** When the job was created: a named period, or two days joined by "_" (see `lib/date-filter.ts`). */
  date: z
    .union([z.enum(DASHBOARD_PERIODS), z.string().regex(DAY_RANGE_PATTERN)])
    .optional(),
});

export type DispatchJobListQuery = z.infer<typeof DispatchJobListQuerySchema>;

/**
 * One rider's jobs (the Jobs tab of /admin/riders/[id]): left out, every job;
 * else the ones still open, or one finished state. `search` is an order number.
 */
export const RiderJobListQuerySchema = AdminListQuerySchema.extend({
  status: z.enum(["open", "delivered", "returned", "cancelled"]).optional(),
});

export type RiderJobListQuery = z.infer<typeof RiderJobListQuerySchema>;

/**
 * The store's riders (/admin/riders), by duty: on duty, off duty, or switched
 * off. `vehicle` takes the values of `RIDER_VEHICLE_TYPE`, spelled out here so
 * the schema stays free of model code.
 */
export const RiderListQuerySchema = AdminListQuerySchema.extend({
  status: z.enum(["on_duty", "off_duty", "switched_off"]).optional(),
  vehicle: z.enum(["all", "bicycle", "motorbike", "car", "van", "on_foot"]).optional(),
});

export type RiderListQuery = z.infer<typeof RiderListQuerySchema>;

/**
 * Rider applications (/admin/rider-applications). Left out, `status` is the
 * work queue (sent in and not decided, or with the applicant to fix); "any" is
 * every application, and "invitations" lists the invitations sent instead.
 */
export const RiderApplicationListQuerySchema = AdminListQuerySchema.extend({
  status: z
    .enum(["waiting", "approved", "rejected", "withdrawn", "draft", "any", "invitations"])
    .optional(),
  source: z.enum(["all", "app", "website", "invite"]).optional(),
});

export type RiderApplicationListQuery = z.infer<typeof RiderApplicationListQuerySchema>;

/** Rider payouts (/admin/rider-payouts), by status, by how they began, and by rider. */
export const RiderPayoutListQuerySchema = AdminListQuerySchema.extend({
  status: z.enum(["requested", "pending", "paid", "failed", "cancelled"]).optional(),
  source: z.enum(["all", "store", "rider_request", "schedule", "handover"]).optional(),
  rider: z.string().max(40).optional(),
});

export type RiderPayoutListQuery = z.infer<typeof RiderPayoutListQuerySchema>;
