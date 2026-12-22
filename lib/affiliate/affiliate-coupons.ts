import { createTrackingCode } from "@/lib/catalog/promotion-codes";
import { createCouponWithCode } from "@/lib/catalog/promotion-codes";
import "server-only";
import { Types } from "mongoose";
import {
  Coupon,
  TrackingCode,
  TRACKING_CODE_PROGRAM,
  TRACKING_CODE_STATUS,
  type ITrackingCode,
} from "@/models";
import { COUPON_SOURCE, CouponStatus, CouponType } from "@/models/coupon.model";
import { ConflictError, NotFoundError, ValidationError } from "@/lib/api/errors";
import { getAffiliateSettings } from "@/lib/affiliate/settings";
import { getStoreCurrency } from "@/lib/intl/server-currency";
import {
  isReservedTrackingCode,
  isTrackingCodeAvailable,
  isValidTrackingCode,
  normalizeTrackingCode,
} from "@/lib/affiliate/codes";

/** What `/account/affiliate` and the affiliate detail page both need to show. */
export interface AffiliateCouponView {
  code: string;
  percent: number;
  status: "active" | "disabled";
  trackingCodeId: string;
}

function toView(coupon: {
  code: string;
  value: number;
  status: CouponStatus;
  trackingCodeId?: unknown;
}): AffiliateCouponView {
  return {
    code: coupon.code,
    percent: coupon.value,
    status: coupon.status === CouponStatus.ACTIVE ? "active" : "disabled",
    trackingCodeId: coupon.trackingCodeId ? String(coupon.trackingCodeId) : "",
  };
}

/** The affiliate's own coupon, if they have made one — any status. */
export async function getAffiliateCoupon(
  affiliateId: string | Types.ObjectId,
): Promise<AffiliateCouponView | null> {
  const coupon = await Coupon.findOne({
    source: COUPON_SOURCE.AFFILIATE,
    affiliateId,
  }).lean();
  return coupon ? toView(coupon) : null;
}

/**
 * The per-currency cap resolved to one number for the coupon being created,
 * in the store's current currency — the same flat `maxDiscount` every other
 * coupon stores. `maxByCurrency` exists so the setting survives a currency
 * change; a coupon made before one keeps the cap it was given, like every
 * other frozen-at-creation figure in this program.
 */
async function resolveMaxDiscount(maxByCurrency: Record<string, number>): Promise<number | undefined> {
  const currency = await getStoreCurrency();
  const cap = maxByCurrency[currency.code];
  return typeof cap === "number" ? cap : undefined;
}

/**
 * A new personal coupon for this affiliate: their main code, or another
 * available one. Refused when one already exists (any status) — disabling
 * is the admin's own action (`disableAffiliateCoupon`); this session does
 * not build a way to replace a coupon's code once made.
 */
export async function createAffiliateCoupon(params: {
  affiliateId: string | Types.ObjectId;
  ownerUserId: string | Types.ObjectId;
  /** Who is making this coupon — the affiliate themselves, or an admin. */
  actorUserId: string;
  /** Defaults to the affiliate's main tracking code. */
  code?: string;
}): Promise<AffiliateCouponView> {
  const settings = await getAffiliateSettings();
  if (!settings.affiliateCoupon.enabled) {
    throw new ValidationError("The affiliate coupon feature is not enabled.");
  }

  const existing = await Coupon.findOne({
    source: COUPON_SOURCE.AFFILIATE,
    affiliateId: params.affiliateId,
  }).lean();
  if (existing) {
    throw new ConflictError("This affiliate already has a personal coupon code.");
  }

  const mainCode = await TrackingCode.findOne({
    affiliateId: params.affiliateId,
    isMain: true,
  });
  if (!mainCode) throw new NotFoundError("Tracking code");

  const requested = params.code ? normalizeTrackingCode(params.code) : mainCode.code;

  let trackingCode: ITrackingCode;
  if (requested === mainCode.code) {
    trackingCode = mainCode;
  } else {
    if (!isValidTrackingCode(requested) || isReservedTrackingCode(requested)) {
      throw new ValidationError({ code: ["Not a valid code."] });
    }
    if (!(await isTrackingCodeAvailable(requested))) {
      throw new ConflictError("That code is already taken.");
    }
    trackingCode = await createTrackingCode({
      code: requested,
      program: TRACKING_CODE_PROGRAM.AFFILIATE,
      ownerUserId: params.ownerUserId,
      affiliateId: params.affiliateId,
      isMain: false,
      status: TRACKING_CODE_STATUS.ACTIVE,
    });
  }

  const maxDiscount = await resolveMaxDiscount(settings.affiliateCoupon.maxByCurrency);

  const coupon = await createCouponWithCode({
    code: trackingCode.code,
    type: CouponType.PERCENTAGE,
    value: settings.affiliateCoupon.percent,
    maxDiscount,
    perUserLimit: 1,
    status: CouponStatus.ACTIVE,
    source: COUPON_SOURCE.AFFILIATE,
    affiliateId: params.affiliateId,
    trackingCodeId: trackingCode._id,
    fundedBy: "platform",
    listed: false,
    createdBy: params.actorUserId,
  });

  return toView(coupon);
}

/**
 * Turns the affiliate's coupon off. If it rides a dedicated code (not the
 * main one — the affiliate typed something else when they made it), that
 * code is disabled too, so it stops working as a `/r/CODE` link as well;
 * the main code is never touched here, since it keeps crediting ordinary
 * links regardless of the coupon's own state.
 */
export async function disableAffiliateCoupon(
  affiliateId: string | Types.ObjectId,
): Promise<void> {
  const coupon = await Coupon.findOne({
    source: COUPON_SOURCE.AFFILIATE,
    affiliateId,
  });
  if (!coupon) throw new NotFoundError("Coupon");

  coupon.status = CouponStatus.INACTIVE;
  await coupon.save();

  if (coupon.trackingCodeId) {
    const mainCode = await TrackingCode.findOne({ affiliateId, isMain: true })
      .select("_id")
      .lean();
    if (!mainCode || String(mainCode._id) !== String(coupon.trackingCodeId)) {
      await TrackingCode.findByIdAndUpdate(coupon.trackingCodeId, {
        status: TRACKING_CODE_STATUS.DISABLED,
      });
    }
  }
}
