import { decomposeOrder, type PostingOrder } from "@/lib/finance/postings";
import { quantizeToCurrency } from "@/lib/intl/money";
import { allocateCodAdvance, type CodAdvanceRule } from "@/lib/payments/cod-advance";

/**
 * Each consignment's cash at the door before any advance, and its delivery
 * charge — read off the same decomposition the courier's amount
 * (`cashOnDeliveryDue`) and the ledger read, so an advance split here comes
 * off exactly the figure the courier would otherwise have collected.
 *
 * Null when the order cannot be decomposed (no currency, no consignments).
 */
export function codConsignmentCash(
  order: Omit<PostingOrder, "_id">,
): { currency: string; consignments: Array<{ cash: number; delivery: number }> } | null {
  const decomposition = decomposeOrder(order);
  if (!decomposition) return null;
  const { currency } = decomposition;
  return {
    currency,
    consignments: decomposition.shares.map((share) => ({
      cash: Math.max(
        0,
        quantizeToCurrency(
          share.merchandise + share.shipping + share.tax + share.duty + share.fee + share.feeTax - share.storeCredit,
          currency,
        ),
      ),
      delivery: share.shipping,
    })),
  };
}

/**
 * The advance an order takes online, split over its consignments, and what
 * every door then collects in all. Written onto the order when it is built
 * (`subOrders[].advanceShare`, `codBalanceAmount`) and never recomputed
 * quietly afterwards: a cancellation or an edit moves it on purpose.
 */
export function allocateOrderCodAdvance(
  order: Omit<PostingOrder, "_id">,
  params: { online: number; rule: CodAdvanceRule },
): { shares: number[]; balance: number } {
  const cash = codConsignmentCash(order);
  if (!cash) throw new Error("This order cannot be split into consignments");
  const shares = allocateCodAdvance({
    online: params.online,
    currency: cash.currency,
    rule: params.rule,
    consignments: cash.consignments,
  });
  const balance = quantizeToCurrency(
    cash.consignments.reduce((sum, entry, index) => sum + entry.cash - (shares[index] ?? 0), 0),
    cash.currency,
  );
  return { shares, balance };
}
