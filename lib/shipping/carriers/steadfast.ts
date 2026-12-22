import { carrierSupportsOrigin } from "@/lib/shipping/carrier-config";
import { roundMoney } from "@/lib/intl/money";
import { bangladeshMobile } from "@/lib/sms/phone";
import {
  CARRIER_ERROR_CODES,
  CarrierError,
  type CarrierFailure,
} from "./errors";
import { normalizeSteadfastStatus } from "./status-map";
import type {
  CarrierAdapter,
  CarrierAddress,
  CarrierContext,
  CarrierLabel,
  CarrierRateQuote,
  CarrierShipmentRequest,
  CarrierTrackingEvent,
  CarrierWebhookEnvelope,
} from "./types";
import {
  steadfastBalance,
  steadfastCreateOrder,
  steadfastStatusByConsignmentId,
  steadfastStatusByInvoice,
  steadfastStatusByTrackingCode,
  type SteadfastCreateOrderPayload,
} from "./steadfast-client";

/**
 * Steadfast Courier, Bangladesh.
 *
 * A domestic courier with a much smaller API than the other two: one call books
 * a consignment, three look one up, and that is all. There is no rate API, no
 * label and no cancellation — so the quote is the merchant's own figure, the
 * store prints the label, and a void happens in Storify while the consignment
 * itself is cancelled by hand in the Steadfast panel.
 */

/** Steadfast collects cash at the door in taka and nothing else. */
const STEADFAST_CURRENCY = "BDT";

/** Their field limits; longer values are cut rather than refused. */
const MAX_NAME_LENGTH = 100;
const MAX_ADDRESS_LENGTH = 250;
const MAX_DESCRIPTION_LENGTH = 250;

type SteadfastDeliveryType = "home" | "point";

const SERVICE_NAMES: Record<SteadfastDeliveryType, string> = {
  home: "Home delivery",
  point: "Point delivery",
};

/** The public tracking page for a consignment's tracking code. */
export function steadfastTrackingUrl(trackingCode: string): string {
  return `https://steadfast.com.bd/t/${encodeURIComponent(trackingCode)}`;
}

function credentials(ctx: CarrierContext): {
  apiKey: string;
  secretKey: string;
} {
  const apiKey = ctx.steadfast?.apiKey?.trim();
  const secretKey = ctx.steadfast?.secretKey?.trim();
  if (!apiKey || !secretKey) {
    throw new CarrierError({
      provider: "steadfast",
      code: CARRIER_ERROR_CODES.NOT_CONFIGURED,
      message: "Steadfast API key and secret key are not configured",
      permanent: true,
    });
  }
  return { apiKey, secretKey };
}

/**
 * The rider calls the recipient, so a number Steadfast cannot dial is a parcel
 * that cannot be delivered. Asked at quote time as well as at booking, so the
 * merchant hears it before choosing a rate rather than after.
 */
function recipientPhone(address: CarrierAddress): string {
  const mobile = bangladeshMobile(address.phone);
  if (!mobile) {
    throw new CarrierError({
      provider: "steadfast",
      code: CARRIER_ERROR_CODES.INVALID_PHONE,
      message:
        "Steadfast needs a Bangladeshi mobile number (01XXXXXXXXX) for the recipient. Correct the phone on the order's delivery address.",
      permanent: true,
      fields: ["phone"],
    });
  }
  return mobile.local;
}

/**
 * The cash to collect, in taka.
 *
 * `cod` is this consignment's own share of what is still owed — after a
 * deposit, a part payment or store credit — never the order total, so a split
 * or part-paid order collects only what this parcel's buyer still owes. A COD
 * order in any other currency is refused: Steadfast would read the number as
 * taka and collect the wrong amount.
 */
function cashToCollect(request: CarrierShipmentRequest): number {
  if (!request.cod) return 0;
  if (request.cod.currency.toUpperCase() !== STEADFAST_CURRENCY) {
    throw new CarrierError({
      provider: "steadfast",
      code: CARRIER_ERROR_CODES.CURRENCY_NOT_SUPPORTED,
      message: `Steadfast collects cash on delivery in BDT only, and this order is in ${request.cod.currency.toUpperCase()}.`,
      permanent: true,
    });
  }
  return roundMoney(Math.max(0, request.cod.amount));
}

/**
 * Whether the destination is in Steadfast's Inside Dhaka zone.
 *
 * Read from the city first: Dhaka *division* covers Gazipur and Narayanganj,
 * which Steadfast prices as outside, so a state field reading "Dhaka" proves
 * nothing when a city is there to ask. The quote is the merchant's estimate
 * either way — Steadfast bills its own charge on the consignment.
 */
function isInsideDhaka(address: CarrierAddress): boolean {
  const place = (address.city || address.state || "").trim();
  return /\bdhaka\b/i.test(place) || place.includes("ঢাকা");
}

function deliveryTypeOf(token: string | undefined): SteadfastDeliveryType {
  return token === "point" ? "point" : "home";
}

/** The address as one line, without repeating a city that is also the state. */
function recipientAddress(address: CarrierAddress): string {
  const parts: string[] = [];
  for (const part of [
    address.street1,
    address.street2,
    address.city,
    address.state,
    address.postalCode,
  ]) {
    const value = part?.trim();
    if (!value) continue;
    if (parts.some((seen) => seen.toLowerCase() === value.toLowerCase())) {
      continue;
    }
    parts.push(value);
  }
  return parts.join(", ").slice(0, MAX_ADDRESS_LENGTH);
}

/**
 * Exported for tests: `cod_amount` is the money the rider takes from the
 * customer, so what goes in it matters more than anything else here.
 */
export function buildSteadfastOrderPayload(
  request: CarrierShipmentRequest,
  deliveryType: SteadfastDeliveryType,
): SteadfastCreateOrderPayload {
  const items = request.items || [];
  const lots = items.reduce(
    (sum, item) => sum + (Number(item.quantity) || 0),
    0,
  );
  const description = items
    .map((item) =>
      item.quantity > 1 ? `${item.name} x${item.quantity}` : item.name,
    )
    .filter(Boolean)
    .join(", ")
    .slice(0, MAX_DESCRIPTION_LENGTH);

  return {
    invoice: request.reference,
    recipient_name: request.shipTo.name.trim().slice(0, MAX_NAME_LENGTH),
    recipient_phone: recipientPhone(request.shipTo),
    recipient_address: recipientAddress(request.shipTo),
    cod_amount: cashToCollect(request),
    ...(description ? { item_description: description } : {}),
    ...(lots > 0 ? { total_lot: lots } : {}),
    delivery_type: deliveryType === "point" ? 1 : 0,
  };
}

/** Both handles a booking needs, or nothing if either is missing. */
function handlesFrom(
  value:
    | { consignment_id?: number | string; tracking_code?: string }
    | undefined
    | null,
): { consignmentId: string; trackingCode: string } | undefined {
  const consignmentId =
    value?.consignment_id === undefined || value.consignment_id === null
      ? ""
      : String(value.consignment_id).trim();
  const trackingCode = String(value?.tracking_code || "").trim();
  if (!consignmentId || !trackingCode) return undefined;
  return { consignmentId, trackingCode };
}

/**
 * What a status means, in a sentence. Stored on the event, and shown as the
 * parcel's exception when the status is one — so the exceptional ones say what
 * the merchant has to do.
 */
const STATUS_DESCRIPTIONS: Record<string, string> = {
  in_review: "Booked; Steadfast is reviewing the consignment",
  pending: "With Steadfast for delivery",
  hold: "On hold at Steadfast",
  delivered_approval_pending: "Delivered; waiting for Steadfast's approval",
  partial_delivered_approval_pending:
    "Partly delivered; waiting for Steadfast's approval",
  cancelled_approval_pending: "Cancelled; waiting for Steadfast's approval",
  unknown_approval_pending: "Waiting for Steadfast's approval",
  delivered: "Delivered",
  partial_delivered:
    "Partly delivered: the customer kept only part of the parcel. Check the Steadfast panel and settle the order by hand — it is not marked paid.",
  cancelled: "Cancelled by Steadfast; the parcel is coming back",
  unknown: "Steadfast does not know where this parcel is",
};

function describeStatus(status: string): string {
  return STATUS_DESCRIPTIONS[status.toLowerCase()] || status;
}

export const steadfastAdapter: CarrierAdapter = {
  provider: "steadfast",

  supports(params) {
    if (!carrierSupportsOrigin("steadfast", params.originCountry)) {
      return false;
    }
    // Domestic only: a destination outside Bangladesh is not one it delivers to.
    return carrierSupportsOrigin("steadfast", params.destinationCountry);
  },

  /**
   * One quote, built locally. Steadfast publishes no rate API, so the price is
   * the charge the merchant entered for the zone, and 0 when they entered none
   * — a lane it can serve must never come back as "no rates".
   */
  async getRates(ctx, request) {
    credentials(ctx);
    // Refused here, before a rate is chosen, rather than at booking.
    recipientPhone(request.shipTo);
    cashToCollect(request);

    const type = deliveryTypeOf(ctx.steadfast?.defaultDeliveryType);
    const charge = isInsideDhaka(request.shipTo)
      ? ctx.steadfast?.insideDhakaCharge
      : ctx.steadfast?.outsideDhakaCharge;

    const quote: CarrierRateQuote = {
      provider: "steadfast",
      rateId: `steadfast:${type}`,
      carrierName: "Steadfast",
      serviceName: SERVICE_NAMES[type],
      serviceToken: type,
      amount: Math.max(0, Number(charge) || 0),
      currency: STEADFAST_CURRENCY,
    };
    return [quote];
  },

  /**
   * One call, `create_order`, made resumable around its one way to fail
   * badly: a consignment Steadfast created whose response we never read. The
   * invoice is unique per booking, so a retry is refused as a repeat and the
   * existing consignment is looked up by it instead of booked twice.
   */
  async purchaseLabel(ctx, params) {
    const auth = credentials(ctx);
    const resume = { ...(params.resume || {}) };
    const invoice = params.request.reference;

    const checkpoint = async () => {
      await params.onProgress?.({ ...resume }).catch(() => undefined);
    };

    if (!resume.providerShipmentId || !resume.trackingNumber) {
      const payload = buildSteadfastOrderPayload(
        params.request,
        deliveryTypeOf(params.quote.serviceToken),
      );

      let handles: { consignmentId: string; trackingCode: string } | undefined;
      try {
        const created = await steadfastCreateOrder({ auth, payload });
        handles = handlesFrom(created.consignment);
        if (!handles) {
          throw new CarrierError({
            provider: "steadfast",
            code: CARRIER_ERROR_CODES.PROVIDER_ERROR,
            message:
              created.message ||
              "Steadfast did not return a consignment id and tracking code",
            permanent: false,
          });
        }
      } catch (error) {
        const existing = await steadfastStatusByInvoice({
          auth,
          invoice,
        }).catch(() => null);
        // Nothing under this invoice: the booking really did fail, and the
        // original error says why.
        if (!existing?.delivery_status) throw error;

        // From here on a consignment exists. Its invoice is recorded first, so
        // whatever is thrown below leaves a booking this parcel can be voided
        // from rather than a failure that looks like nothing happened.
        resume.providerOrderId = invoice;
        await checkpoint();

        if (normalizeSteadfastStatus(existing.delivery_status) === "returned") {
          throw new CarrierError({
            provider: "steadfast",
            code: CARRIER_ERROR_CODES.PROVIDER_ERROR,
            message: `Steadfast consignment ${invoice} was cancelled (${existing.delivery_status}) and cannot be shipped again under the same invoice. Cancel this shipment in Storify, then send it again.`,
            permanent: true,
          });
        }

        handles =
          handlesFrom(existing.consignment) ?? handlesFrom(existing);
        if (!handles) {
          // The status lookups promise the status alone, so a lost response
          // may not be recoverable. Booking again would make a second
          // consignment for the same box; stopping is the safe answer.
          throw new CarrierError({
            provider: "steadfast",
            code: CARRIER_ERROR_CODES.PROVIDER_ERROR,
            message: `Steadfast already has a consignment for invoice ${invoice} (${existing.delivery_status}), but did not say which one. Cancel it in the Steadfast panel, then cancel this shipment in Storify and send it again.`,
            permanent: true,
          });
        }
      }

      resume.providerShipmentId = handles.consignmentId;
      resume.providerTransactionId = handles.consignmentId;
      resume.trackingNumber = handles.trackingCode;
      resume.providerOrderId = invoice;
      await checkpoint();
    }

    const label: CarrierLabel = {
      transactionId: resume.providerTransactionId || resume.providerShipmentId!,
      trackingNumber: resume.trackingNumber!,
      trackingUrl: steadfastTrackingUrl(resume.trackingNumber!),
      // Steadfast prints nothing; the store's own label goes on the box.
      labelFormat: "PDF",
      carrierName: "Steadfast",
      serviceName: params.quote.serviceName,
      amount: params.quote.amount,
      currency: params.quote.currency,
      resume,
    };
    return label;
  },

  /**
   * The current status, appended to the history the parcel already has.
   *
   * Steadfast answers with `delivery_status` and nothing else — no scans, no
   * times — and the caller replaces the parcel's events with what this
   * returns. Returning the one status alone would erase every earlier one.
   */
  async track(ctx, params) {
    const auth = credentials(ctx);
    const result = params.shipmentId
      ? await steadfastStatusByConsignmentId({
          auth,
          consignmentId: params.shipmentId,
        })
      : await steadfastStatusByTrackingCode({
          auth,
          trackingCode: params.trackingNumber,
        });

    const providerStatus = String(result.delivery_status || "").trim();
    const status = normalizeSteadfastStatus(providerStatus);

    const events: CarrierTrackingEvent[] = [...(params.history || [])].sort(
      (a, b) => new Date(a.at).getTime() - new Date(b.at).getTime(),
    );
    const last = events[events.length - 1];
    // A poll that finds the same status is not a new event.
    if (providerStatus && last?.providerStatus !== providerStatus) {
      events.push({
        at: new Date(),
        status,
        providerStatus,
        description: describeStatus(providerStatus),
      });
    }

    return { status, events };
  },

  /**
   * Steadfast has no cancellation API, so this voids the booking in Storify
   * only and says where the consignment itself has to be cancelled.
   *
   * Nothing is paid when booking — Steadfast takes its charge out of the cash
   * it remits — so a parcel voided before pickup cost nothing. One the rider
   * has already collected comes back as a return, which Steadfast does charge
   * for, so its cost stays on the books.
   */
  async voidLabel(_ctx, params) {
    const consignment = params.transactionId || params.awb || params.orderId;
    return {
      refunded: !params.pickedUp,
      state: consignment
        ? `Cancel consignment ${consignment} in the Steadfast panel — Steadfast has no API to cancel it`
        : "Cancel the consignment in the Steadfast panel — Steadfast has no API to cancel it",
    };
  },

  async testConnection(ctx) {
    const auth = credentials(ctx);
    const balance = await steadfastBalance({ auth });
    const amount = Number(balance.current_balance);
    return {
      ok: true as const,
      account: Number.isFinite(amount)
        ? `Balance ${amount} ${STEADFAST_CURRENCY}`
        : undefined,
      // Steadfast has no sandbox: every account is a live one.
      mode: "live" as const,
    };
  },

  classify(error): CarrierFailure | undefined {
    if (error instanceof CarrierError && error.provider === "steadfast") {
      return error.toFailure();
    }
    return undefined;
  },

  parseWebhook({ rawBody }): CarrierWebhookEnvelope | null {
    let payload: unknown;
    try {
      payload = JSON.parse(rawBody);
    } catch {
      return null;
    }
    const body = payload as {
      notification_type?: string;
      consignment_id?: number | string;
      invoice?: string;
      status?: string;
      tracking_message?: string;
      updated_at?: string;
    };
    const consignmentId =
      body?.consignment_id === undefined || body.consignment_id === null
        ? ""
        : String(body.consignment_id).trim();
    const invoice = String(body?.invoice || "").trim();
    if (!consignmentId && !invoice) return null;

    const type = String(body.notification_type || "delivery_status").trim();
    const eventId = [
      consignmentId || invoice,
      type,
      body.status || body.tracking_message || "",
      body.updated_at || "",
    ]
      .join(":")
      .slice(0, 200);

    return {
      provider: "steadfast",
      eventId,
      type,
      objectId: consignmentId || undefined,
      reference: invoice || undefined,
      // Steadfast has no test environment.
      test: false,
    };
  },
};
