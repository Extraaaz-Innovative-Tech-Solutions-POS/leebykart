// Direct model imports and no `server-only`, like post-events.ts, which reads
// this module: a plain script (the backfill, `pnpm loyalty:ledger`) must be able
// to load it.
import { CustomerProfile } from "@/models/customer-profile.model";
import { LedgerEntry } from "@/models/ledger-entry.model";
import { LoyaltyLedgerState } from "@/models/loyalty-ledger-state.model";
import { getSettingsLean } from "@/models/settings.model";
import { StoreCreditTransaction } from "@/models/store-credit.model";
import { LEDGER_ACCOUNT } from "@/lib/finance/accounts";
import { postLedgerEntries } from "@/lib/finance/ledger";
import { loyaltyPointsPostings } from "@/lib/finance/postings";
import { currencyMinimumPrice, quantizeToCurrency } from "@/lib/intl/money";
import { redeemPolicy } from "@/lib/loyalty/redeem";

/**
 * Loyalty points on the books as a liability.
 *
 * Points shoppers hold are owed to them the way store credit is: a cost of the
 * store's own promotion from the moment they can be spent, until they are spent,
 * expire or are taken back. The account is `loyalty_points_payable`
 * (`LEDGER_ACCOUNT`), and it is kept at what the points are worth today — a
 * change to what a point is worth moves it (`revalueLoyaltyLiability`).
 *
 * The books do not carry points until the store says so. Running the opening
 * does that once: it records the day, then books what shoppers already hold
 * against equity (`opening_loyalty_equity`), not against this period's cost,
 * because that promotion was paid for when the points were earned, before the
 * books counted them. From that day every movement of points posts itself
 * (`postLoyaltyPointsEvent`), and a sale or a refund judged by its own date.
 */

const STATE_ID = "liability";
/** A "not yet" answer is re-asked this often; a date, once found, never changes. */
const NOT_YET_TTL_MS = 30_000;

/**
 * How far ahead of the opening the day the books start is set, and how long the
 * opening then waits: twice the time a running server may go on believing the
 * books do not carry points yet (`NOT_YET_TTL_MS`). A sale or a refund dated from
 * the day on has to be posted by a server that knows about it, and nothing is
 * counted until every server does. The command passes it; library callers and
 * tests that have no other server to wait for pass nothing.
 */
export const LOYALTY_LEDGER_SETTLE_MS = NOT_YET_TTL_MS * 2;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

let cached: { value: Date | null; at: number } | null = null;

/** The day the books started carrying points as a liability, or null while they do not. */
export async function loyaltyLiabilityFrom(): Promise<Date | null> {
  if (cached && (cached.value || Date.now() - cached.at < NOT_YET_TTL_MS)) return cached.value;
  const state = await LoyaltyLedgerState.findById(STATE_ID)
    .select("liabilityFrom")
    .lean<{ liabilityFrom?: Date } | null>();
  cached = { value: state?.liabilityFrom ? new Date(state.liabilityFrom) : null, at: Date.now() };
  return cached.value;
}

export function resetLoyaltyLiabilityCache() {
  cached = null;
}

/** What a point is worth to this store, and the currency the books carry it in. */
export async function loyaltyPointWorth(): Promise<{ currency: string; pointValue: number }> {
  const settings = await getSettingsLean();
  return {
    currency: String(settings?.general?.defaultCurrency || "USD").toUpperCase(),
    pointValue: redeemPolicy(settings?.orders).pointValue,
  };
}

export interface LoyaltyLiabilityMeasure {
  currency: string;
  pointValue: number;
  /** What shoppers can spend now: the balances on their profiles, guests' too. */
  available: number;
  /** Taken for a checkout whose payment has not landed yet: still theirs until it does. */
  held: number;
  /**
   * Waiting on an order's return window: not theirs to spend yet, and not on the
   * books. Counted in the same pass over the profiles, for the overview.
   */
  waiting: number;
  points: number;
  /** `points` at `pointValue`, to the currency's smallest unit. */
  amount: number;
}

/**
 * What shoppers hold, counted from the profiles and the open holds.
 *
 * Pending points are not counted: they are not the shopper's yet, and a refund
 * can still take them back. Points held for a checkout are, because the sale
 * that spends them has not posted yet. They are read off the hold itself, which
 * stands from the moment points are taken — for a card payment that is up to two
 * hours before its order exists, so counting orders would miss them.
 */
export async function measureLoyaltyLiability(): Promise<LoyaltyLiabilityMeasure> {
  const { currency, pointValue } = await loyaltyPointWorth();
  const [balances, holds] = await Promise.all([
    CustomerProfile.aggregate<{ points: number; waiting: number }>([
      { $match: { $or: [{ loyaltyPoints: { $gt: 0 } }, { pendingLoyaltyPoints: { $gt: 0 } }] } },
      {
        $group: {
          _id: null,
          points: { $sum: { $max: [0, { $ifNull: ["$loyaltyPoints", 0] }] } },
          waiting: { $sum: { $max: [0, { $ifNull: ["$pendingLoyaltyPoints", 0] }] } },
        },
      },
    ]),
    StoreCreditTransaction.aggregate<{ points: number }>([
      { $match: { type: "redeem", status: "held", "loyalty.points": { $gt: 0 } } },
      { $group: { _id: null, points: { $sum: "$loyalty.points" } } },
    ]),
  ]);
  const available = Math.max(0, Math.floor(balances[0]?.points ?? 0));
  const held = Math.max(0, Math.floor(holds[0]?.points ?? 0));
  const waiting = Math.max(0, Math.floor(balances[0]?.waiting ?? 0));
  const points = available + held;
  return {
    currency,
    pointValue,
    available,
    held,
    waiting,
    points,
    amount: quantizeToCurrency(points * pointValue, currency),
  };
}

/** What the ledger says is owed to shoppers in points, across both books. */
export async function ledgerLoyaltyPayable(currency: string, asOf: Date = new Date()): Promise<number> {
  const account = LEDGER_ACCOUNT.LOYALTY_POINTS_PAYABLE;
  const rows = await LedgerEntry.aggregate<{ _id: null; balance: number }>([
    {
      $match: {
        currency: currency.toUpperCase(),
        date: { $lte: asOf },
        $or: [{ debit: account }, { credit: account }],
      },
    },
    {
      $group: {
        _id: null,
        balance: {
          $sum: { $cond: [{ $eq: ["$credit", account] }, "$amount", { $multiply: ["$amount", -1] }] },
        },
      },
    },
  ]);
  return quantizeToCurrency(rows[0]?.balance ?? 0, currency);
}

export interface LoyaltyLiabilityRun {
  mode: "opening" | "revaluation";
  /** Whether anything was written (a dry run, or nothing to correct, writes nothing). */
  applied: boolean;
  /** The day the books started carrying points; null until an opening has run. */
  liabilityFrom: Date | null;
  measure: LoyaltyLiabilityMeasure;
  /** What the ledger says is owed now. */
  ledger: number;
  /** What it takes to make the ledger say what shoppers hold; 0 when it already does. */
  delta: number;
  /** Entries written. */
  written: number;
}

/**
 * Bring the ledger's figure for points owed to what shoppers actually hold.
 *
 * `opening` starts the books carrying points: it records the day (once, a
 * little ahead, and waits for it — see `LOYALTY_LEDGER_SETTLE_MS`), lets the
 * postings the loyalty ledger already holds since then catch up, and books the
 * difference against equity. Run again later it books only what has drifted
 * since, so a movement that raced the first run is corrected, not counted twice.
 *
 * `revaluation` runs after the store changes what a point is worth: the same
 * difference, against the promotion, because it is a change in the cost of
 * points already granted. It does nothing until an opening has run.
 *
 * Dry-run by default: nothing is written unless `apply`.
 */
export async function trueUpLoyaltyLiability(params: {
  mode: "opening" | "revaluation";
  apply?: boolean;
  now?: Date;
  /** What a point was worth before, for the entry's note on a revaluation. */
  previousPointValue?: number;
  /** How far ahead the start day is set, and how long the opening waits for it; see `LOYALTY_LEDGER_SETTLE_MS`. */
  settleMs?: number;
}): Promise<LoyaltyLiabilityRun> {
  const apply = params.apply === true;
  let now = params.now ?? new Date();
  resetLoyaltyLiabilityCache();
  let from = await loyaltyLiabilityFrom();

  if (params.mode === "opening" && apply && !from) {
    // Recorded before anything is counted: a movement after this instant posts
    // itself, so the count that follows only has to cover what came before it.
    await LoyaltyLedgerState.updateOne(
      { _id: STATE_ID },
      { $setOnInsert: { liabilityFrom: new Date(now.getTime() + Math.max(0, params.settleMs ?? 0)) } },
      { upsert: true },
    );
    resetLoyaltyLiabilityCache();
    from = await loyaltyLiabilityFrom();
  }
  // Nothing is counted until the day has come, so that every running server has
  // looked again and knows the books carry points (also when another run set it).
  if (apply && from && from.getTime() > Date.now()) {
    await sleep(from.getTime() - Date.now() + 50);
    now = new Date();
    resetLoyaltyLiabilityCache();
  }
  if (params.mode === "revaluation" && !from) {
    const measure = await measureLoyaltyLiability();
    return { mode: params.mode, applied: false, liabilityFrom: null, measure, ledger: 0, delta: 0, written: 0 };
  }

  if (from && apply) {
    // Rows written since the day the books started, whose postings have not
    // landed yet: the count below would otherwise include them twice.
    const { postLoyaltyPointsSince } = await import("@/lib/finance/post-events");
    await postLoyaltyPointsSince(from);
  }

  const measure = await measureLoyaltyLiability();
  const ledger = await ledgerLoyaltyPayable(measure.currency, now);
  const delta = quantizeToCurrency(measure.amount - ledger, measure.currency);
  let written = 0;
  if (apply && delta !== 0 && (params.mode === "revaluation" || from)) {
    const opening = params.mode === "opening";
    // Numbered by how many there already are: two runs started together read the
    // same number and book the same difference once, while every later run gets
    // a number of its own, so a difference that comes round again is still booked.
    const sequence = await LedgerEntry.countDocuments({
      key: { $regex: /^loyalty_points:(opening|revaluation):/ },
    });
    written = await postLedgerEntries(
      loyaltyPointsPostings({
        id: params.mode,
        part: String(sequence),
        amount: delta,
        currency: measure.currency,
        date: now,
        against: opening ? "opening" : "promotions",
        note: opening
          ? `Loyalty points shoppers hold, brought onto the books: ${measure.points} points at ${measure.pointValue} each`
          : `Loyalty points revalued: a point is now worth ${measure.pointValue}${
              params.previousPointValue ? ` (was ${params.previousPointValue})` : ""
            }`,
      }),
      { strict: true },
    );
  }
  return { mode: params.mode, applied: written > 0, liabilityFrom: from, measure, ledger, delta, written };
}

/**
 * After the store changes what a point is worth: the liability follows, against
 * the promotion. Does nothing until the books carry points, or when the worth
 * did not change.
 */
export async function revalueLoyaltyLiability(params: {
  before: number;
  after: number;
}): Promise<LoyaltyLiabilityRun | null> {
  if (!(params.before > 0) || !(params.after > 0) || params.before === params.after) return null;
  if (!(await loyaltyLiabilityFrom())) return null;
  return trueUpLoyaltyLiability({
    mode: "revaluation",
    apply: true,
    previousPointValue: params.before,
  });
}

export interface LoyaltyLedgerDrift {
  currency: string;
  /** What shoppers hold, at what a point is worth. */
  measured: number;
  /** What the ledger says is owed in points. */
  ledger: number;
  /** `measured − ledger`: positive when the books owe less than shoppers hold. */
  delta: number;
  /** How far apart they may be before it is worth saying. */
  tolerance: number;
  /** `|delta|` is past the tolerance. */
  significant: boolean;
}

/**
 * How far the books' figure for points owed has drifted from what shoppers
 * hold, or null while the books do not carry points yet.
 *
 * Every movement of points posts itself, so the two agree except where points
 * changed without the loyalty ledger — a script that rewrites balances, a
 * failure part-way — and for the small residue of rounding each movement to the
 * currency's smallest unit and of a worth that has changed since. Those are not
 * corrected on their own: the Finance overview says so, and
 * `pnpm loyalty:ledger --apply` books the difference.
 *
 * The tolerance is a tenth of a percent of the larger figure, and never less
 * than five of the currency's smallest units, so the rounding of a busy store
 * and the few seconds before a movement posts are not reported as drift.
 */
export async function loyaltyLedgerDrift(
  /** The count the caller already made, so a page that also shows it counts the profiles once. */
  counted?: LoyaltyLiabilityMeasure,
): Promise<LoyaltyLedgerDrift | null> {
  if (!(await loyaltyLiabilityFrom())) return null;
  const measure = counted ?? (await measureLoyaltyLiability());
  const ledger = await ledgerLoyaltyPayable(measure.currency);
  const delta = quantizeToCurrency(measure.amount - ledger, measure.currency);
  const unit = currencyMinimumPrice(measure.currency);
  const tolerance = quantizeToCurrency(
    Math.max(Math.max(Math.abs(measure.amount), Math.abs(ledger)) * 0.001, unit * 5),
    measure.currency,
  );
  return {
    currency: measure.currency,
    measured: measure.amount,
    ledger,
    delta,
    tolerance,
    significant: Math.abs(delta) > tolerance,
  };
}

/**
 * After something rewrote balances outside the loyalty ledger (a rebuild of
 * balances from orders, a repair of lots), bring the books back in line: the
 * same count `pnpm loyalty:ledger` makes, booking only the difference against
 * equity. Nothing happens while the books do not carry points, and a second
 * call finds nothing to book. Returns what it did, or null when there was
 * nothing to do it to.
 */
export async function settleLoyaltyLiabilityAfterRestatement(): Promise<LoyaltyLiabilityRun | null> {
  if (!(await loyaltyLiabilityFrom())) return null;
  return trueUpLoyaltyLiability({ mode: "opening", apply: true });
}
