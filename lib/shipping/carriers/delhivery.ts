import { carrierSupportsOrigin } from "@/lib/shipping/carrier-config";
import { CARRIER_ERROR_CODES, CarrierError, classifyHttpStatus, parseRetryAfter, type CarrierFailure } from "./errors";
import type { CarrierAdapter, CarrierContext, CarrierLabel, CarrierTrackingEvent, CarrierWebhookEnvelope } from "./types";
import {
  buildDelhiveryShipment,
  delhiveryBaseUrl,
  delhiveryCreateBody,
  delhiveryTrackingUrl,
  normalizeDelhiveryStatus,
} from "./delhivery-format";

class DelhiveryHttpError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly retryAfter?: number,
  ) {
    super(message);
  }
}

function auth(ctx: CarrierContext) {
  const token = ctx.delhivery?.token;
  if (!token) {
    throw new CarrierError({
      provider: "delhivery",
      code: CARRIER_ERROR_CODES.NOT_CONFIGURED,
      message: "Delhivery has no API token (set DELHIVERY_API_TOKEN)",
      permanent: true,
    });
  }
  return token;
}

async function call<T>(ctx: CarrierContext, method: "GET" | "POST", path: string, body?: string, contentType = "application/json"): Promise<T> {
  const res = await fetch(`${delhiveryBaseUrl(ctx.mode)}${path}`, {
    method,
    headers: {
      authorization: `Token ${auth(ctx)}`,
      accept: "application/json",
      ...(body ? { "content-type": contentType } : {}),
    },
    body,
    signal: AbortSignal.timeout(25_000),
  });
  const text = await res.text();
  if (!res.ok) {
    throw new DelhiveryHttpError(`Delhivery answered ${res.status}: ${text.slice(0, 300)}`, res.status, parseRetryAfter(res.headers.get("retry-after")));
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new DelhiveryHttpError(`Delhivery sent an unreadable answer: ${text.slice(0, 200)}`, 502);
  }
}

type TrackResponse = {
  ShipmentData?: Array<{
    Shipment?: {
      AWB?: string;
      Status?: { Status?: string; StatusType?: string; StatusDateTime?: string; StatusLocation?: string; Instructions?: string };
      Scans?: Array<{ ScanDetail?: { Scan?: string; ScanType?: string; ScanDateTime?: string; ScannedLocation?: string; Instructions?: string } }>;
      ExpectedDeliveryDate?: string;
    };
  }>;
};

/** Ask Delhivery to try an undelivered parcel again (its NDR action API). */
export async function delhiveryReattempt(ctx: CarrierContext, awb: string) {
  return call<{ request_id?: string; status?: boolean }>(
    ctx,
    "POST",
    "/api/p/update",
    JSON.stringify({ data: [{ waybill: awb, act: "RE-ATTEMPT" }] }),
  );
}

export const delhiveryAdapter: CarrierAdapter = {
  provider: "delhivery",

  supports(params) {
    return carrierSupportsOrigin("delhivery", params.originCountry) && carrierSupportsOrigin("delhivery", params.destinationCountry);
  },

  async getRates(ctx, request) {
    const to = request.shipTo.postalCode;
    const from = request.shipFrom.postalCode;
    const serviceable = await call<{ delivery_codes?: Array<{ postal_code?: { pin?: number; cod?: string; pre_paid?: string } }> }>(
      ctx,
      "GET",
      `/c/api/pin-codes/json/?filter_codes=${encodeURIComponent(to)}`,
    );
    const pin = serviceable.delivery_codes?.[0]?.postal_code;
    const cod = (request.cod?.amount ?? 0) > 0;
    if (!pin || (cod ? pin.cod !== "Y" : pin.pre_paid !== "Y")) return [];
    const grams = Math.max(
      100,
      Math.round(request.parcels.reduce((s, p) => s + (p.weightUnit === "kg" ? p.weight * 1000 : p.weight), 0)),
    );
    const charges = await call<Array<{ total_amount?: number }>>(
      ctx,
      "GET",
      `/api/kinko/v1/invoice/charges/.json?md=S&ss=Delivered&d_pin=${encodeURIComponent(to)}&o_pin=${encodeURIComponent(from)}&cgm=${grams}&pt=${cod ? "COD" : "Pre-paid"}${cod ? `&cod=${request.cod!.amount}` : ""}`,
    ).catch(() => [] as Array<{ total_amount?: number }>);
    return [
      {
        provider: "delhivery",
        rateId: "delhivery:surface",
        carrierName: "Delhivery",
        serviceName: "Surface",
        serviceToken: "surface",
        amount: Number(charges[0]?.total_amount ?? 0),
        currency: "INR",
      },
    ];
  },

  async purchaseLabel(ctx, params) {
    const resume = { ...(params.resume || {}) };
    if (!resume.trackingNumber) {
      const pickup = ctx.delhivery?.pickupLocationName;
      if (!pickup) {
        throw new CarrierError({
          provider: "delhivery",
          code: CARRIER_ERROR_CODES.SHIP_FROM_INCOMPLETE,
          message: "Name the Delhivery pickup warehouse (DELHIVERY_PICKUP_LOCATION)",
          permanent: true,
        });
      }
      const created = await call<{ success?: boolean; rmk?: string; packages?: Array<{ waybill?: string; status?: string; remarks?: string[] }> }>(
        ctx,
        "POST",
        "/api/cmu/create.json",
        delhiveryCreateBody(buildDelhiveryShipment(params.request, pickup)),
        "application/x-www-form-urlencoded",
      );
      const pkg = created.packages?.[0];
      if (!pkg?.waybill || pkg.status === "Fail") {
        throw new CarrierError({
          provider: "delhivery",
          code: CARRIER_ERROR_CODES.PROVIDER_ERROR,
          message: `Delhivery refused the shipment: ${(pkg?.remarks ?? []).join("; ") || created.rmk || "no reason given"}`,
          permanent: true,
        });
      }
      resume.trackingNumber = pkg.waybill;
      resume.providerTransactionId = pkg.waybill;
      await params.onProgress?.({ ...resume }).catch(() => undefined);
    }
    const slip = await call<{ packages?: Array<{ pdf_download_link?: string }> }>(
      ctx,
      "GET",
      `/api/p/packing_slip?wbns=${encodeURIComponent(resume.trackingNumber!)}&pdf=true`,
    ).catch(() => ({ packages: [] }) as { packages?: Array<{ pdf_download_link?: string }> });
    const label: CarrierLabel = {
      transactionId: resume.providerTransactionId || resume.trackingNumber!,
      trackingNumber: resume.trackingNumber!,
      trackingUrl: delhiveryTrackingUrl(resume.trackingNumber!),
      labelUrl: slip.packages?.[0]?.pdf_download_link,
      labelFormat: "PDF",
      carrierName: "Delhivery",
      serviceName: params.quote.serviceName,
      amount: params.quote.amount,
      currency: params.quote.currency,
      resume,
    };
    return label;
  },

  async track(ctx, params) {
    const data = await call<TrackResponse>(ctx, "GET", `/api/v1/packages/json/?waybill=${encodeURIComponent(params.trackingNumber)}`);
    const shipment = data.ShipmentData?.[0]?.Shipment;
    const events: CarrierTrackingEvent[] = (shipment?.Scans ?? [])
      .map((s) => s.ScanDetail)
      .filter((s): s is NonNullable<typeof s> => Boolean(s?.ScanDateTime))
      .map((s) => ({
        at: new Date(s.ScanDateTime!),
        status: normalizeDelhiveryStatus(s.Scan, s.ScanType),
        providerStatus: s.Scan,
        description: s.Instructions || s.Scan,
        location: s.ScannedLocation,
      }));
    const status = normalizeDelhiveryStatus(shipment?.Status?.Status, shipment?.Status?.StatusType);
    return {
      status,
      eta: shipment?.ExpectedDeliveryDate ? new Date(shipment.ExpectedDeliveryDate) : undefined,
      events: events.length ? events : params.history ?? [],
    };
  },

  async voidLabel(ctx, params) {
    const awb = params.awb || params.transactionId;
    if (!awb) return { refunded: false, state: "No waybill to cancel" };
    const result = await call<{ status?: boolean; remark?: string }>(
      ctx,
      "POST",
      "/api/p/edit",
      JSON.stringify({ waybill: awb, cancellation: "true" }),
    );
    return { refunded: Boolean(result.status) && !params.pickedUp, state: result.remark || (result.status ? "Cancelled" : "Not cancelled") };
  },

  async testConnection(ctx) {
    await call(ctx, "GET", "/c/api/pin-codes/json/?filter_codes=110001");
    return { ok: true as const, mode: ctx.mode };
  },

  classify(error): CarrierFailure | undefined {
    if (error instanceof CarrierError && error.provider === "delhivery") return error.toFailure();
    if (error instanceof DelhiveryHttpError) return { ...classifyHttpStatus(error.status, error.retryAfter), operatorMessage: error.message };
    return undefined;
  },

  /** Delhivery's scan push: one shipment status per call. */
  parseWebhook({ rawBody }): CarrierWebhookEnvelope | null {
    let body: { Shipment?: { AWB?: string; Status?: { Status?: string; StatusDateTime?: string } } };
    try {
      body = JSON.parse(rawBody);
    } catch {
      return null;
    }
    const awb = body.Shipment?.AWB;
    if (!awb) return null;
    return {
      provider: "delhivery",
      eventId: `${awb}:${body.Shipment?.Status?.Status ?? ""}:${body.Shipment?.Status?.StatusDateTime ?? ""}`.slice(0, 200),
      type: "scan",
      trackingNumber: awb,
      test: false,
    };
  },
};
