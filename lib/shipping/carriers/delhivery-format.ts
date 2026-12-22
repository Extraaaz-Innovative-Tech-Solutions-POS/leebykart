import type { CarrierShipmentRequest, NormalizedTrackingStatus } from "./types";

/**
 * Delhivery's B2C shapes, kept free of I/O so they can be tested alone.
 * https://one.delhivery.com/developer-portal
 */

export function delhiveryBaseUrl(mode: string | undefined) {
  return mode === "test" ? "https://staging-express.delhivery.com" : "https://track.delhivery.com";
}

export function delhiveryTrackingUrl(awb: string) {
  return `https://www.delhivery.com/track-v2/package/${encodeURIComponent(awb)}`;
}

/** Delhivery scan statuses to the shared vocabulary. RTO is a return, not a failure. */
export function normalizeDelhiveryStatus(status: string | undefined, statusType?: string): NormalizedTrackingStatus {
  const s = (status ?? "").toLowerCase().trim();
  const type = (statusType ?? "").toUpperCase();
  if (type === "RT" || s.startsWith("rto") || s === "returned") return "returned";
  if (type === "DL" || s === "delivered") return "delivered";
  if (s.includes("out for delivery") || s === "dispatched") return "out_for_delivery";
  if (s === "manifested" || s === "not picked" || s === "pending" || s === "open") return "pre_transit";
  if (s.includes("in transit") || s === "in transit" || type === "UD") return "in_transit";
  if (s.includes("lost") || s.includes("cancel")) return "failure";
  return s ? "in_transit" : "unknown";
}

/** An undelivered scan with an NDR reason (Delhivery `StatusType: UD` plus an instruction). */
export function isNdrScan(scan: { StatusType?: string; Instructions?: string; Status?: string }) {
  return (
    (scan.StatusType ?? "").toUpperCase() === "UD" &&
    /(not available|refused|address|incomplete|door locked|rescheduled|cod amount|unreachable|attempt)/i.test(
      `${scan.Instructions ?? ""} ${scan.Status ?? ""}`,
    )
  );
}

export function buildDelhiveryShipment(request: CarrierShipmentRequest, pickupLocationName: string) {
  const weightGrams = Math.max(
    100,
    Math.round(
      request.parcels.reduce((sum, p) => {
        const w = p.weightUnit === "kg" ? p.weight * 1000 : p.weightUnit === "lb" ? p.weight * 453.592 : p.weightUnit === "oz" ? p.weight * 28.3495 : p.weight;
        return sum + w;
      }, 0),
    ),
  );
  const first = request.parcels[0];
  const cm = (v: number | undefined) => (first?.dimensionUnit === "in" ? Math.round((v ?? 0) * 2.54) : Math.round(v ?? 0));
  const to = request.shipTo;
  const cod = request.cod?.amount ?? 0;
  return {
    shipments: [
      {
        name: to.name,
        add: [to.street1, to.street2].filter(Boolean).join(", "),
        pin: to.postalCode,
        city: to.city,
        state: to.state,
        country: "India",
        phone: (to.phone ?? "").replace(/\D/g, "").slice(-10),
        order: request.reference,
        payment_mode: cod > 0 ? "COD" : "Prepaid",
        cod_amount: cod > 0 ? cod.toFixed(2) : "0",
        total_amount: (request.declaredValue?.amount ?? cod).toFixed(2),
        products_desc: (request.items ?? []).map((i) => i.name).join(", ").slice(0, 200),
        quantity: String((request.items ?? []).reduce((s, i) => s + i.quantity, 0) || 1),
        weight: String(weightGrams),
        shipment_length: String(cm(first?.length)),
        shipment_width: String(cm(first?.width)),
        shipment_height: String(cm(first?.height)),
        shipping_mode: "Surface",
        seller_name: request.shipFrom.company || request.shipFrom.name,
        seller_add: [request.shipFrom.street1, request.shipFrom.city, request.shipFrom.postalCode].filter(Boolean).join(", "),
        return_pin: request.shipFrom.postalCode,
        return_city: request.shipFrom.city,
        return_phone: (request.shipFrom.phone ?? "").replace(/\D/g, "").slice(-10),
        return_add: request.shipFrom.street1,
        return_state: request.shipFrom.state,
        return_country: "India",
      },
    ],
    pickup_location: { name: pickupLocationName },
  };
}

/** Delhivery takes the create call as a form field named `data` holding JSON. */
export function delhiveryCreateBody(payload: unknown) {
  return `format=json&data=${encodeURIComponent(JSON.stringify(payload))}`;
}
