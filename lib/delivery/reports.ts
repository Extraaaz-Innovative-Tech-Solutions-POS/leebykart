import { connectDB } from "@/lib/db";
import { csvLine } from "@/lib/catalog/csv";
import { quantizeToCurrency } from "@/lib/intl/money";
import { DeliveryJob, DELIVERY_JOB_STATUS } from "@/models/delivery-job.model";
import { RIDER_PAYOUT_STATUS, RiderPayout } from "@/models/rider-payout.model";
import { RiderProfile } from "@/models/rider-profile.model";
import { RiderWalletEntry } from "@/models/rider-wallet-entry.model";
import { getSettings } from "@/models/settings.model";
import { User } from "@/models/user.model";

/**
 * Per-rider report (module spec §12, "Delivery · Reports"): deliveries,
 * success rate, failure reasons, km, earnings by type, tips, cash in and out
 * and payouts, for a period. The numbers come from the jobs, the wallet's
 * append-only statement and the payouts themselves, so they agree with what
 * the rider sees in the app.
 */
export interface RiderReportRow {
  riderId: string;
  name: string;
  email?: string;
  deliveries: number;
  /** Parcels brought back after their attempts ran out (or an order cancelled). */
  returned: number;
  failedAttempts: number;
  /** Delivered of delivered plus returned; 0 with nothing finished. */
  successRate: number;
  failureReasons: Record<string, number>;
  km: number;
  earnings: {
    deliveryPay: number;
    attemptPay: number;
    returnPay: number;
    tips: number;
    bonuses: number;
    salary: number;
    deductions: number;
    total: number;
  };
  cashCollected: number;
  cashHandedIn: number;
  cashWrittenOff: number;
  payoutsPaid: number;
}

export interface RiderReport {
  from: string;
  to: string;
  currency: string;
  rows: RiderReportRow[];
  totals: Omit<RiderReportRow, "riderId" | "name" | "email" | "successRate" | "failureReasons"> & {
    successRate: number;
    failureReasons: Record<string, number>;
  };
}

const EMPTY_EARNINGS = { deliveryPay: 0, attemptPay: 0, returnPay: 0, tips: 0, bonuses: 0, salary: 0, deductions: 0, total: 0 };

function blank(riderId: string, name: string, email?: string): RiderReportRow {
  return {
    riderId,
    name,
    email,
    deliveries: 0,
    returned: 0,
    failedAttempts: 0,
    successRate: 0,
    failureReasons: {},
    km: 0,
    earnings: { ...EMPTY_EARNINGS },
    cashCollected: 0,
    cashHandedIn: 0,
    cashWrittenOff: 0,
    payoutsPaid: 0,
  };
}

const rate = (delivered: number, returned: number) =>
  delivered + returned === 0 ? 0 : Math.round((delivered / (delivered + returned)) * 1000) / 1000;

export async function buildRiderReport(params: { from: Date; to: Date; riderId?: string }): Promise<RiderReport> {
  await connectDB();
  const settings = await getSettings();
  const currency = settings.general.defaultCurrency;
  const q = (value: number) => quantizeToCurrency(value, currency);
  const inRange = { $gte: params.from, $lt: params.to };
  const riderFilter = params.riderId ? { riderId: params.riderId } : {};

  const [profiles, delivered, returned, attempts, entries, paid] = await Promise.all([
    RiderProfile.find(params.riderId ? { userId: params.riderId } : {}).select("userId").lean<Array<{ userId: unknown }>>(),
    DeliveryJob.aggregate<{ _id: unknown; count: number; km: number }>([
      { $match: { status: DELIVERY_JOB_STATUS.DELIVERED, deliveredAt: inRange, riderId: { $exists: true }, ...riderFilter } },
      { $group: { _id: "$riderId", count: { $sum: 1 }, km: { $sum: { $ifNull: ["$distanceKm", 0] } } } },
    ]),
    DeliveryJob.aggregate<{ _id: unknown; count: number }>([
      { $match: { status: DELIVERY_JOB_STATUS.RETURNED, returnedAt: inRange, riderId: { $exists: true }, ...riderFilter } },
      { $group: { _id: "$riderId", count: { $sum: 1 } } },
    ]),
    DeliveryJob.aggregate<{ _id: { riderId: unknown; reason: string }; count: number }>([
      { $match: { "attempts.at": inRange, riderId: { $exists: true }, ...riderFilter } },
      { $unwind: "$attempts" },
      { $match: { "attempts.at": inRange } },
      { $group: { _id: { riderId: "$riderId", reason: "$attempts.reason" }, count: { $sum: 1 } } },
    ]),
    RiderWalletEntry.aggregate<{ _id: { riderId: unknown; type: string }; amount: number }>([
      { $match: { createdAt: inRange, ...riderFilter } },
      { $group: { _id: { riderId: "$riderId", type: "$type" }, amount: { $sum: "$amount" } } },
    ]),
    RiderPayout.aggregate<{ _id: unknown; amount: number }>([
      { $match: { status: RIDER_PAYOUT_STATUS.PAID, paidAt: inRange, ...riderFilter } },
      { $group: { _id: "$riderId", amount: { $sum: "$amount" } } },
    ]),
  ]);

  const ids = new Set<string>(profiles.map((profile) => String(profile.userId)));
  for (const row of [...delivered, ...returned, ...paid]) ids.add(String(row._id));
  for (const row of attempts) ids.add(String(row._id.riderId));
  for (const row of entries) ids.add(String(row._id.riderId));

  const users = ids.size
    ? await User.find({ _id: { $in: [...ids] } }).select("name email").lean<Array<{ _id: unknown; name?: string; email?: string }>>()
    : [];
  const people = new Map(users.map((user) => [String(user._id), user]));
  const rows = new Map<string, RiderReportRow>();
  for (const id of ids) rows.set(id, blank(id, people.get(id)?.name || people.get(id)?.email || "Rider", people.get(id)?.email));

  for (const row of delivered) {
    const target = rows.get(String(row._id))!;
    target.deliveries = row.count;
    target.km = Math.round(row.km * 100) / 100;
  }
  for (const row of returned) rows.get(String(row._id))!.returned = row.count;
  for (const row of attempts) {
    const target = rows.get(String(row._id.riderId))!;
    target.failedAttempts += row.count;
    target.failureReasons[row._id.reason] = (target.failureReasons[row._id.reason] ?? 0) + row.count;
  }
  for (const row of entries) {
    const target = rows.get(String(row._id.riderId))!;
    const amount = row.amount;
    switch (row._id.type) {
      case "delivery_pay": target.earnings.deliveryPay += amount; break;
      case "attempt_pay": target.earnings.attemptPay += amount; break;
      case "return_pay": target.earnings.returnPay += amount; break;
      case "tip": target.earnings.tips += amount; break;
      case "bonus": target.earnings.bonuses += amount; break;
      case "salary": target.earnings.salary += amount; break;
      case "deduction": target.earnings.deductions += amount; break;
      case "cash_collected": target.cashCollected += amount; break;
      case "cash_handed_in": target.cashHandedIn += amount; break;
      case "shortage_written_off": target.cashWrittenOff += amount; break;
      default: break;
    }
  }
  for (const row of paid) rows.get(String(row._id))!.payoutsPaid = row.amount;

  const list = [...rows.values()].map((row) => {
    const e = row.earnings;
    const earned = e.deliveryPay + e.attemptPay + e.returnPay + e.tips + e.bonuses + e.salary;
    return {
      ...row,
      successRate: rate(row.deliveries, row.returned),
      earnings: {
        deliveryPay: q(e.deliveryPay),
        attemptPay: q(e.attemptPay),
        returnPay: q(e.returnPay),
        tips: q(e.tips),
        bonuses: q(e.bonuses),
        salary: q(e.salary),
        deductions: q(e.deductions),
        total: q(earned - e.deductions),
      },
      cashCollected: q(row.cashCollected),
      cashHandedIn: q(row.cashHandedIn),
      cashWrittenOff: q(row.cashWrittenOff),
      payoutsPaid: q(row.payoutsPaid),
    };
  });
  list.sort((a, b) => b.deliveries - a.deliveries || a.name.localeCompare(b.name));

  const sum = (pick: (row: RiderReportRow) => number) => list.reduce((total, row) => total + pick(row), 0);
  const failureReasons: Record<string, number> = {};
  for (const row of list) for (const [reason, count] of Object.entries(row.failureReasons)) failureReasons[reason] = (failureReasons[reason] ?? 0) + count;
  const deliveries = sum((row) => row.deliveries);
  const returnedTotal = sum((row) => row.returned);
  return {
    from: params.from.toISOString(),
    to: params.to.toISOString(),
    currency,
    rows: list,
    totals: {
      deliveries,
      returned: returnedTotal,
      failedAttempts: sum((row) => row.failedAttempts),
      successRate: rate(deliveries, returnedTotal),
      failureReasons,
      km: Math.round(sum((row) => row.km) * 100) / 100,
      earnings: {
        deliveryPay: q(sum((row) => row.earnings.deliveryPay)),
        attemptPay: q(sum((row) => row.earnings.attemptPay)),
        returnPay: q(sum((row) => row.earnings.returnPay)),
        tips: q(sum((row) => row.earnings.tips)),
        bonuses: q(sum((row) => row.earnings.bonuses)),
        salary: q(sum((row) => row.earnings.salary)),
        deductions: q(sum((row) => row.earnings.deductions)),
        total: q(sum((row) => row.earnings.total)),
      },
      cashCollected: q(sum((row) => row.cashCollected)),
      cashHandedIn: q(sum((row) => row.cashHandedIn)),
      cashWrittenOff: q(sum((row) => row.cashWrittenOff)),
      payoutsPaid: q(sum((row) => row.payoutsPaid)),
    },
  };
}

const FAILURE_REASON_COLUMNS = ["customer_unreachable", "wrong_address", "refused", "not_enough_cash", "other"] as const;

/** The report as CSV lines, one row per rider and a total at the bottom. */
export function riderReportCsv(report: RiderReport): string[] {
  const header = [
    "Rider",
    "Email",
    "Deliveries",
    "Returned",
    "Failed attempts",
    "Success rate",
    ...FAILURE_REASON_COLUMNS.map((reason) => `Failed: ${reason}`),
    "Km",
    `Delivery pay (${report.currency})`,
    "Attempt pay",
    "Return pay",
    "Tips",
    "Bonuses",
    "Salary",
    "Deductions",
    "Total earned",
    "Cash collected",
    "Cash handed in",
    "Cash written off",
    "Payouts paid",
  ];
  const line = (label: string, email: string, row: Omit<RiderReportRow, "riderId" | "name" | "email">) =>
    csvLine([
      label,
      email,
      row.deliveries,
      row.returned,
      row.failedAttempts,
      row.successRate,
      ...FAILURE_REASON_COLUMNS.map((reason) => row.failureReasons[reason] ?? 0),
      row.km,
      row.earnings.deliveryPay,
      row.earnings.attemptPay,
      row.earnings.returnPay,
      row.earnings.tips,
      row.earnings.bonuses,
      row.earnings.salary,
      row.earnings.deductions,
      row.earnings.total,
      row.cashCollected,
      row.cashHandedIn,
      row.cashWrittenOff,
      row.payoutsPaid,
    ]);
  return [
    csvLine(header),
    ...report.rows.map((row) => line(row.name, row.email ?? "", row)),
    line("Total", "", report.totals),
  ];
}
