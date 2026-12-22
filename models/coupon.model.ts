/**
 * Coupon Model
 * Discount coupons and promotional codes
 */

import mongoose, { Schema, Document, Model } from "mongoose";
import { financeSessionPlugin } from "@/lib/finance/session-plugin";

export enum CouponType {
  PERCENTAGE = "percentage",
  FIXED = "fixed",
  FREE_SHIPPING = "free_shipping",
}

export enum CouponStatus {
  ACTIVE = "active",
  INACTIVE = "inactive",
  EXPIRED = "expired",
}

/** Where a code the store made itself came from. */
export const COUPON_SOURCE = {
  /** A vendor's discount to a shopper who abandoned a checkout with its goods. */
  ABANDONED_OFFER: "abandoned_offer",
  /** A friend's single-use discount, minted when a referral is claimed (P2-1). */
  REFERRAL: "referral",
  /** An approved affiliate's own personal code (P4-1) — see `affiliateId`/`trackingCodeId`. */
  AFFILIATE: "affiliate",
} as const;

/**
 * The codes merchants made: what every Discounts list, its counts and the
 * store-page coupon picker read. The store's own one-off codes — an
 * abandoned-checkout offer, a friend's referral discount, an affiliate's own
 * code — stay out; nobody edits or advertises them from a Discounts screen.
 */
export const MERCHANT_COUPON_FILTER = {
  source: {
    $nin: [COUPON_SOURCE.ABANDONED_OFFER, COUPON_SOURCE.REFERRAL, COUPON_SOURCE.AFFILIATE],
  },
} as const;

interface ICoupon extends Document {
  code: string;
  label?: string;
  description?: string;
  type: CouponType;
  value: number;
  minOrderAmount?: number;
  maxDiscount?: number | null;
  usageLimit?: number | null;
  usedCount: number;
  reservationVersion?: number;
  /** Legacy holds from before CouponUse reservations: key → preparation deadline. */
  holds?: Map<string, Date>;
  perUserLimit?: number | null;
  startDate: Date;
  endDate: Date;
  status: CouponStatus;
  vendorId?: mongoose.Types.ObjectId;
  /** Who pays for the discount — see the schema. */
  fundedBy?: "platform" | "vendor";
  applicableProducts?: mongoose.Types.ObjectId[];
  applicableCategories?: mongoose.Types.ObjectId[];
  excludedProducts?: mongoose.Types.ObjectId[];
  listed?: boolean;
  /** Set on a code the store made itself — see `COUPON_SOURCE`. */
  source?: (typeof COUPON_SOURCE)[keyof typeof COUPON_SOURCE];
  /** The abandoned checkout an offer code was made for. */
  abandonedCheckoutId?: mongoose.Types.ObjectId;
  /** The affiliate this code is the personal coupon of (P4-1). */
  affiliateId?: mongoose.Types.ObjectId;
  /** The `TrackingCode` row behind this code — the affiliate's main code, or one minted for it. */
  trackingCodeId?: mongoose.Types.ObjectId;
  /**
   * Refused when the shopper — by account, or by the normalized email on a
   * guest cart — has an earlier paid, non-cancelled order. A general coupon
   * rule, not only the referral program's: any merchant may check it on a
   * "new customers only" promotion (`lib/catalog/coupons.ts`'s
   * `hasEarlierPaidOrder`).
   */
  firstOrderOnly?: boolean;
  /** The referral this coupon is the friend's discount for (P2-1). */
  referralId?: mongoose.Types.ObjectId;
  /** Only this shopper may use it: their checkout email, lower-cased. */
  restrictedToEmail?: string;
  /** ...or their account, when they were signed in. */
  restrictedToUserId?: mongoose.Types.ObjectId;
  createdBy: string;
  createdAt: Date;
  updatedAt: Date;
}

const CouponSchema = new Schema<ICoupon>(
  {
    code: {
      type: String,
      required: [true, "Coupon code is required"],
      unique: true,
      uppercase: true,
      trim: true,
      maxlength: [20, "Code cannot exceed 20 characters"],
    },
    label: {
      type: String,
      trim: true,
      maxlength: [80, "Label cannot exceed 80 characters"],
    },
    description: {
      type: String,
      maxlength: [200, "Description cannot exceed 200 characters"],
    },
    type: {
      type: String,
      enum: Object.values(CouponType),
      required: true,
      default: CouponType.PERCENTAGE,
    },
    value: {
      type: Number,
      required: [true, "Discount value is required"],
      min: [0, "Value must be positive"],
      validate: {
        validator: function (this: unknown, value: number) {
          const source = this as { type?: CouponType; get?: (key: string) => unknown };
          const type = source.type ?? source.get?.("type");
          return type === CouponType.FREE_SHIPPING || (value > 0 && (type !== CouponType.PERCENTAGE || value <= 100));
        },
        message: "Discount must be positive and a percentage cannot exceed 100",
      },
    },
    minOrderAmount: {
      type: Number,
      default: 0,
    },
    maxDiscount: {
      type: Number,
      default: null,
    },
    usageLimit: {
      type: Number,
      default: null,
      validate: { validator: (value: number | null) => value == null || (Number.isInteger(value) && value >= 1), message: "Usage limit must be a positive integer or null" },
    },
    usedCount: {
      type: Number,
      default: 0,
    },
    reservationVersion: { type: Number, select: false },
    // A use kept for each checkout that has not paid yet, so a limited coupon
    // cannot be handed to more shoppers than it has uses. Keyed by shopper and
    // lapsing on its own — see `holdCouponUse`. Never selected by default: the
    // keys identify shoppers, and coupon lists reach vendors.
    holds: {
      type: Map,
      of: Date,
      default: undefined,
      select: false,
    },
    perUserLimit: {
      type: Number,
      default: 1,
      validate: { validator: (value: number | null) => value == null || (Number.isInteger(value) && value >= 1), message: "Per-customer limit must be a positive integer or null" },
    },
    startDate: {
      type: Date,
      required: true,
      default: Date.now,
    },
    endDate: {
      type: Date,
      // Every coupon but one: an affiliate's own code is disabled with its
      // code, never by a date (P4-1's spec), so it alone carries none.
      required: function (this: ICoupon) {
        return this.source !== COUPON_SOURCE.AFFILIATE;
      },
    },
    status: {
      type: String,
      enum: Object.values(CouponStatus),
      default: CouponStatus.ACTIVE,
    },
    vendorId: {
      type: Schema.Types.ObjectId,
      ref: "Vendor",
      default: null,
    },
    /**
     * Who pays for the goods discount on a seller's items: the store, or the
     * sellers whose items it discounts.
     *
     * The marketplace convention: a seller's own coupon is that seller's cost,
     * a store-wide promotion is the store's. Before this every coupon came out
     * of the sellers' earnings — a site-wide 10% promotion was paid ninety
     * percent by vendors who never chose to run it.
     *
     * Only a store coupon reads it; a vendor's own coupon is always the
     * vendor's, whatever is stored. Absent means the store. Frozen onto each
     * order at checkout (`order.coupon.fundedBy`), so changing it later moves
     * no money on orders already placed.
     *
     * A free-shipping coupon reads it too, on the delivery charge instead of
     * the goods: a store-wide "free delivery this weekend" used to come out of
     * the sellers who carried the parcels, for a promotion they never chose to
     * run. Funded by the store, a seller still earns the charge their parcel
     * was rated at.
     */
    fundedBy: {
      type: String,
      enum: ["platform", "vendor"],
    },
    applicableProducts: [
      {
        type: Schema.Types.ObjectId,
        ref: "Product",
      },
    ],
    applicableCategories: [
      {
        type: Schema.Types.ObjectId,
        ref: "Category",
      },
    ],
    excludedProducts: [
      {
        type: Schema.Types.ObjectId,
        ref: "Product",
      },
    ],
    /**
     * Offered to shoppers: the shopper app's coupon list (GET /coupons) shows
     * it. Off by default, so a code the store hands out privately (an
     * influencer's, a win-back email's) is never shown to everybody; it still
     * works when typed.
     */
    listed: {
      type: Boolean,
      default: false,
    },
    /**
     * A code the store made itself rather than a merchant typing it in: a
     * vendor's offer to a shopper who left its goods in a checkout. Kept out
     * of every Discounts list, count and picker (`MERCHANT_COUPON_FILTER`) —
     * one is made per offer, and they are nobody's to edit or advertise.
     */
    source: {
      type: String,
      enum: Object.values(COUPON_SOURCE),
    },
    abandonedCheckoutId: {
      type: Schema.Types.ObjectId,
      ref: "AbandonedCheckout",
    },
    affiliateId: {
      type: Schema.Types.ObjectId,
      ref: "Affiliate",
    },
    trackingCodeId: {
      type: Schema.Types.ObjectId,
      ref: "TrackingCode",
    },
    firstOrderOnly: {
      type: Boolean,
      default: false,
    },
    referralId: {
      type: Schema.Types.ObjectId,
      ref: "Referral",
    },
    /**
     * Who may use the code: the shopper it was sent to, by the email they
     * gave at checkout or by their account. Checked by
     * `assertCouponOpenToShopper`; anyone else is told the code is invalid.
     */
    restrictedToEmail: {
      type: String,
      trim: true,
      lowercase: true,
    },
    restrictedToUserId: {
      type: Schema.Types.ObjectId,
      ref: "User",
    },
    createdBy: {
      type: String,
      required: true,
    },
  },
  {
    timestamps: true,
  }
);

// Indexes
CouponSchema.plugin(financeSessionPlugin);
// Admin/vendor coupon lists filter by status or vendorId and sort by createdAt;
// the compounds avoid an in-memory sort and supersede the old single-field
// { status } / { vendorId } (code lookups use the unique `code` index above).
CouponSchema.index({ status: 1, createdAt: -1 });
CouponSchema.index({ endDate: 1 });
CouponSchema.index({ vendorId: 1, createdAt: -1 });
// The shopper app's coupon list: the listed, active ones.
CouponSchema.index({ listed: 1, status: 1, endDate: 1 });

// Virtual to check if coupon is valid
CouponSchema.virtual("isValid").get(function () {
  const now = new Date();
  const usageLimit = this.usageLimit;
  return (
    this.status === CouponStatus.ACTIVE &&
    this.startDate <= now &&
    // No `endDate` (an affiliate's own code) never expires by date.
    (!this.endDate || this.endDate >= now) &&
    (usageLimit === null ||
      usageLimit === undefined ||
      this.usedCount < usageLimit)
  );
});

// A dev session that cached the schema before the offer fields existed would
// silently drop them on write — an offer code anyone could use.
if (
  mongoose.models.Coupon &&
  (!mongoose.models.Coupon.schema.path("reservationVersion") ||
    !mongoose.models.Coupon.schema.path("restrictedToEmail") ||
    !mongoose.models.Coupon.schema.path("affiliateId") ||
    !mongoose.models.Coupon.schema.path("firstOrderOnly"))
) {
  delete mongoose.models.Coupon;
}

export const Coupon: Model<ICoupon> =
  mongoose.models.Coupon || mongoose.model<ICoupon>("Coupon", CouponSchema);
