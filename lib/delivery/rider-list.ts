import { connectDB } from "@/lib/db";
import { countForQuery, listResult, resolveListSort, type ListResult } from "@/lib/api/list-query";
import type { RiderListQuery } from "@/lib/validations/list-query";
import { DeliveryJob, DELIVERY_JOB_STATUS, OPEN_DELIVERY_JOB_STATUSES } from "@/models/delivery-job.model";
import { RiderProfile } from "@/models/rider-profile.model";
import { RiderWallet } from "@/models/rider-wallet.model";
import { getSettings } from "@/models/settings.model";
import { User } from "@/models/user.model";
import { periodBounds, periodKey, resolveTimeZone } from "./periods";

/**
 * The store's riders as /admin/riders lists them, shared by the page's server
 * component and GET /api/admin/riders so both read one query string the same
 * way. Each row carries today's work (open jobs, deliveries since midnight in
 * the delivery time zone) and the cash the rider holds, which whoever may view
 * dispatch sees (module spec §2); what they have earned only reaches people
 * who may view rider pay.
 */

export interface RiderListRow {
  userId: string;
  name: string;
  email?: string;
  image?: string;
  vehicleType?: string;
  numberPlate?: string;
  onDuty: boolean;
  isActive: boolean;
  /** A document needed for work has expired: no duty, no new jobs. */
  documentsPaused: boolean;
  lastDeliveredAt?: string;
  openJobs: number;
  deliveredToday: number;
  cashHeld: number;
  /** Present only for a viewer who may see rider pay. */
  earnings?: number;
}

type ProfileRow = {
  userId: unknown;
  vehicleType?: string;
  numberPlate?: string;
  onDuty?: boolean;
  isActive?: boolean;
  documentsPausedAt?: Date;
  lastDeliveredAt?: Date;
  user?: { name?: string; email?: string; image?: string };
};

const DUTY_FILTER: Record<NonNullable<RiderListQuery["status"]>, Record<string, unknown>> = {
  on_duty: { isActive: true, onDuty: true },
  off_duty: { isActive: true, onDuty: false },
  switched_off: { isActive: false },
};

/** Today's bounds in the store's delivery time zone. */
async function deliveryToday() {
  const timeZone = resolveTimeZone((await getSettings()).delivery?.timeZone);
  return periodBounds("day", periodKey("day", new Date(), timeZone), timeZone);
}

export async function fetchRiderList(
  query: RiderListQuery,
  { mayViewPay }: { mayViewPay: boolean },
): Promise<ListResult<RiderListRow>> {
  await connectDB();
  const filter: Record<string, unknown> = { ...(query.status ? DUTY_FILTER[query.status] : {}) };
  if (query.vehicle && query.vehicle !== "all") filter.vehicleType = query.vehicle;
  if (query.search) {
    // A rider is found by their name, email or phone (on their account) or
    // their number plate (on the profile). Only riders' accounts are searched.
    const pattern = new RegExp(query.search, "i");
    const accounts = await User.find({
      _id: { $in: await RiderProfile.distinct("userId") },
      $or: [{ name: pattern }, { email: pattern }, { phone: pattern }],
    })
      .select("_id")
      .lean<Array<{ _id: unknown }>>();
    filter.$or = [{ userId: { $in: accounts.map((account) => account._id) } }, { numberPlate: pattern }];
  }

  const sort = resolveListSort({
    sortBy: query.sortBy,
    sortOrder: query.sortOrder,
    allowed: ["createdAt", "lastDeliveredAt"],
  });
  const [profiles, total] = await Promise.all([
    RiderProfile.find(filter)
      .select("userId vehicleType numberPlate onDuty isActive documentsPausedAt lastDeliveredAt")
      .populate("user", "name email image")
      .sort(sort)
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .lean<ProfileRow[]>(),
    countForQuery(RiderProfile, filter),
  ]);

  const ids = profiles.map((profile) => profile.userId);
  const today = await deliveryToday();
  const [open, delivered, wallets] = await Promise.all([
    DeliveryJob.aggregate<{ _id: unknown; count: number }>([
      { $match: { riderId: { $in: ids }, status: { $in: OPEN_DELIVERY_JOB_STATUSES } } },
      { $group: { _id: "$riderId", count: { $sum: 1 } } },
    ]),
    DeliveryJob.aggregate<{ _id: unknown; count: number }>([
      {
        $match: {
          riderId: { $in: ids },
          status: DELIVERY_JOB_STATUS.DELIVERED,
          deliveredAt: { $gte: today.start, $lt: today.end },
        },
      },
      { $group: { _id: "$riderId", count: { $sum: 1 } } },
    ]),
    RiderWallet.find({ riderId: { $in: ids } })
      .select("riderId earnings cashHeld")
      .lean<Array<{ riderId: unknown; earnings: number; cashHeld: number }>>(),
  ]);
  const openOf = new Map(open.map((row) => [String(row._id), row.count]));
  const deliveredOf = new Map(delivered.map((row) => [String(row._id), row.count]));
  const walletOf = new Map(wallets.map((row) => [String(row.riderId), row]));

  const items = profiles.map((profile): RiderListRow => {
    const id = String(profile.userId);
    const wallet = walletOf.get(id);
    return {
      userId: id,
      name: profile.user?.name || profile.user?.email || "Rider",
      ...(profile.user?.email ? { email: profile.user.email } : {}),
      ...(profile.user?.image ? { image: profile.user.image } : {}),
      ...(profile.vehicleType ? { vehicleType: profile.vehicleType } : {}),
      ...(profile.numberPlate ? { numberPlate: profile.numberPlate } : {}),
      onDuty: Boolean(profile.onDuty),
      isActive: profile.isActive !== false,
      documentsPaused: Boolean(profile.documentsPausedAt),
      ...(profile.lastDeliveredAt ? { lastDeliveredAt: new Date(profile.lastDeliveredAt).toISOString() } : {}),
      openJobs: openOf.get(id) ?? 0,
      deliveredToday: deliveredOf.get(id) ?? 0,
      cashHeld: wallet?.cashHeld ?? 0,
      ...(mayViewPay ? { earnings: wallet?.earnings ?? 0 } : {}),
    };
  });
  return listResult(items, query.page, query.limit, total);
}

export interface RiderStats {
  total: number;
  onDuty: number;
  offDuty: number;
  switchedOff: number;
  /** Cash on delivery every rider together still holds for the store. */
  cashHeld: number;
}

export async function fetchRiderStats(): Promise<RiderStats> {
  await connectDB();
  const [[duty], [wallets]] = await Promise.all([
    RiderProfile.aggregate<{ total: number; onDuty: number; switchedOff: number }>([
      {
        $group: {
          _id: null,
          total: { $sum: 1 },
          onDuty: { $sum: { $cond: [{ $and: [{ $ne: ["$isActive", false] }, { $eq: ["$onDuty", true] }] }, 1, 0] } },
          switchedOff: { $sum: { $cond: [{ $eq: ["$isActive", false] }, 1, 0] } },
        },
      },
    ]),
    RiderWallet.aggregate<{ cashHeld: number }>([{ $group: { _id: null, cashHeld: { $sum: "$cashHeld" } } }]),
  ]);
  const total = duty?.total ?? 0;
  const onDuty = duty?.onDuty ?? 0;
  const switchedOff = duty?.switchedOff ?? 0;
  return { total, onDuty, offDuty: total - onDuty - switchedOff, switchedOff, cashHeld: wallets?.cashHeld ?? 0 };
}

export interface RiderOption {
  id: string;
  name: string;
  onDuty: boolean;
  isActive: boolean;
}

/** Every rider by name: the dispatch board's assign picker and the rider filters. */
export async function fetchRiderOptions(): Promise<RiderOption[]> {
  await connectDB();
  const profiles = await RiderProfile.find({})
    .select("userId onDuty isActive")
    .populate("user", "name email")
    .limit(500)
    .lean<ProfileRow[]>();
  return profiles
    .map((profile) => ({
      id: String(profile.userId),
      name: profile.user?.name || profile.user?.email || "Rider",
      onDuty: Boolean(profile.onDuty),
      isActive: profile.isActive !== false,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
