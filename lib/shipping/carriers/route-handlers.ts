import "server-only";

import * as z from "zod";
import { NextRequest } from "next/server";
import { Vendor } from "@/models";
import { Shipment, type IShipment } from "@/models/shipment.model";
import { ShipmentJob } from "@/models/shipment-job.model";
import { getSettings, type ISettings } from "@/models/settings.model";
import { successResponse } from "@/lib/api/response";
import { NotFoundError, ValidationError } from "@/lib/api/errors";
import { returnToSenderOptions } from "@/lib/orders/return-to-sender";
import { validateBody } from "@/lib/api/validate";
import { audit, createAuditContext } from "@/lib/audit";
import { auditOrderShipment } from "@/lib/orders/audit-order";
import { generateShippingLabelPdf } from "@/lib/shipping/shipping-label-pdf";
import { shipmentItemsForOrder } from "@/lib/shipping/shipments";
import { applyShipmentTrackingToOrder } from "@/lib/shipping/tracking-cascade";
import { ORDER_STATUS } from "@/config/app.config";
import {
  CARRIER_CAPABILITIES,
  CARRIER_PROVIDERS,
  DIMENSION_UNITS,
  PARCEL_WEIGHT_UNITS,
  isTestLabel,
  type CarrierProvider,
} from "@/lib/shipping/carrier-config";
import { resolveShipFrom } from "@/lib/shipping/shipments";
import { normalizeCountryCode } from "./address";
import { CarrierError } from "./errors";
import { labelCashOnDelivery } from "./build-request";
import {
  capableCarrierProviders,
  purchaseShipmentLabel,
  rateShopSubOrder,
  refreshShipmentTracking,
  voidShipmentLabel,
} from "./fulfillment";
import { enabledCarrierProviders } from "./credentials";
import { processShipmentJobs, retryShipmentJob } from "./shipment-worker";
import { physicalLineFlags } from "./physical-lines";
import { loadOwnedShipment, type ShipmentScope } from "./order-scope";
import type { Address, IVendor, SubOrder } from "@/types";

/**
 * The carrier fulfillment endpoints, written once.
 *
 * Admin and vendor mount the same handlers with a different scope resolver;
 * duplicating five routes across two trees is exactly how the existing
 * shipments/label routes drifted apart, and these ones spend money.
 */

const ParcelSchema = z.object({
  length: z.number().positive(),
  width: z.number().positive(),
  height: z.number().positive(),
  dimensionUnit: z.enum(DIMENSION_UNITS),
  weight: z.number().positive(),
  weightUnit: z.enum(PARCEL_WEIGHT_UNITS),
});

const RatesSchema = z.object({
  subOrderId: z.string().optional(),
  provider: z.enum(CARRIER_PROVIDERS).optional(),
  packageId: z.string().max(100).optional(),
  parcel: ParcelSchema.optional(),
});

const PurchaseSchema = z.object({
  rateId: z.string().min(1).max(200),
  serviceToken: z.string().max(120).optional(),
});

/** Resolves who is calling and what they may touch. */
export type ScopeResolver = (params: {
  request: NextRequest;
  session: { user: { id: string; role: string } };
  orderId: string;
  subOrderId?: string;
  /** Read-only actions need a lighter permission than mutating ones. */
  intent: "read" | "write";
  /**
   * False where the action does not need a consignment named up front — every
   * handler but rate shopping, since a shipment carries its own sub-order id
   * and a listing covers the whole order.
   */
  requireSubOrder?: boolean;
}) => Promise<ShipmentScope>;

/**
 * A carrier fault is the merchant's to fix (bad address, missing pickup
 * location, expired rate), so it surfaces as a 4xx with the provider's own
 * words rather than an opaque 500 with a stack trace in the logs.
 */
function rethrowAsValidation(error: unknown): never {
  if (error instanceof CarrierError) {
    throw new ValidationError(error.message);
  }
  throw error;
}

export function createRateShopHandler(resolveScope: ScopeResolver) {
  return async ({
    request,
    params,
    session,
  }: {
    request: NextRequest;
    params: { id: string };
    session: { user: { id: string; role: string } };
  }) => {
    const body = await validateBody(request, RatesSchema);
    const scope = await resolveScope({
      request,
      session,
      orderId: params.id,
      subOrderId: body.subOrderId,
      intent: "write",
      requireSubOrder: true,
    });

    try {
      const result = await rateShopSubOrder({
        order: scope.order,
        subOrder: scope.subOrder!,
        actorId: session.user.id,
        customerEmail: scope.customerEmail,
        provider: body.provider,
        packageId: body.packageId,
        parcelOverride: body.parcel,
      });

      return successResponse({
        shipmentId: String(result.shipment._id),
        provider: result.shipment.provider,
        mode: result.shipment.providerMode,
        quotes: result.quotes,
        quotedAt: result.shipment.quotedAt,
        parcel: result.parcel,
        packing: result.packing,
      });
    } catch (error) {
      rethrowAsValidation(error);
    }
  };
}

export function createPurchaseHandler(resolveScope: ScopeResolver) {
  return async ({
    request,
    params,
    session,
  }: {
    request: NextRequest;
    params: { id: string; shipmentId: string };
    session: { user: { id: string; role: string } };
  }) => {
    const body = await validateBody(request, PurchaseSchema);
    const scope = await resolveScope({
      request,
      session,
      orderId: params.id,
      intent: "write",
      requireSubOrder: false,
    });
    const existing = await loadOwnedShipment({
      shipmentId: params.shipmentId,
      orderId: params.id,
      vendorId: scope.vendorId,
    });

    // A vendor route pins the sub-order to the vendor; an admin may be acting
    // on any of them, so the shipment decides which one this is about.
    const subOrder =
      scope.order.subOrders?.find(
        (entry) => String(entry._id) === String(existing.subOrderId),
      ) || scope.subOrder;
    // A carrier shipment always names its consignment, so failing here means
    // the sub-order was removed from under it — not something to buy a label
    // against.
    if (!subOrder) throw new NotFoundError("Sub-order");

    try {
      const { shipment, alreadyOwned } = await purchaseShipmentLabel({
        shipmentId: params.shipmentId,
        order: scope.order,
        subOrder,
        rateId: body.rateId,
        serviceToken: body.serviceToken,
        actorId: session.user.id,
        customerEmail: scope.customerEmail,
      });

      // A test label records the parcel and nothing else: the order is not
      // moved and the customer is not sent a tracking number that no courier
      // will ever scan (see `isTestLabel`).
      if (!alreadyOwned && shipment.trackingNumber && !isTestLabel(shipment)) {
        const settings = await getSettings();
        // Buying the label is the act that produces a tracking number, so the
        // order carries it immediately. Waiting for the carrier's first scan
        // would leave the customer with no tracking at all — and the sub-order
        // with no `trackingNumber`, which is what auto-ship reads to decide a
        // parcel is already handled.
        await applyShipmentTrackingToOrder({
          orderId: params.id,
          subOrderId: existing.subOrderId
            ? String(existing.subOrderId)
            : undefined,
          trackingNumber: shipment.trackingNumber,
          carrier: shipment.rate?.carrierName || shipment.carrier,
          // The same switch the automated path honours. Off means "record the
          // parcel, I will say when it left" — so the status is not moved.
          targetStatus:
            settings.shipping?.automation?.markOrderShipped !== false
              ? ORDER_STATUS.SHIPPED
              : undefined,
        }).catch(console.error);

        await auditOrderShipment(
          createAuditContext(request, session),
          scope.order,
          {
            carrier: shipment.carrier,
            trackingNumber: shipment.trackingNumber,
          },
        ).catch(console.error);
      }

      // A courier that prints no label was booked, not sold a label: the box
      // still needs the store's own, which is what the merchant does next.
      const booked =
        shipment.provider &&
        !CARRIER_CAPABILITIES[shipment.provider].providesLabel;
      return successResponse(
        shipment,
        alreadyOwned
          ? booked
            ? "This consignment was already booked"
            : "This label was already purchased"
          : isTestLabel(shipment)
            ? "Test label created — the order and its books were left as they were"
            : booked
              ? "Consignment booked — print the label and put it on the parcel"
              : "Shipping label purchased",
      );
    } catch (error) {
      rethrowAsValidation(error);
    }
  };
}

export function createVoidHandler(resolveScope: ScopeResolver) {
  return async ({
    request,
    params,
    session,
  }: {
    request: NextRequest;
    params: { id: string; shipmentId: string };
    session: { user: { id: string; role: string } };
  }) => {
    const scope = await resolveScope({
      request,
      session,
      orderId: params.id,
      intent: "write",
      requireSubOrder: false,
    });
    await loadOwnedShipment({
      shipmentId: params.shipmentId,
      orderId: params.id,
      vendorId: scope.vendorId,
    });

    try {
      const result = await voidShipmentLabel({ shipmentId: params.shipmentId });

      // Once, here, for the admin, staff and vendor routes alike. A refused
      // void (already voided, delivered, no carrier label) threw above and
      // leaves no row. The refund is part of the sentence because a voided
      // label is money the carrier may or may not hand back.
      const { shipment } = result;
      const carrier = shipment.rate?.carrierName || shipment.carrier;
      const parts = [carrier, shipment.trackingNumber].filter(Boolean);
      await audit(
        createAuditContext(request, session, { vendorId: scope.vendorId }),
        {
          action: "UPDATE",
          resource: "order",
          resourceId: String(scope.order._id),
          resourceName: scope.order.orderNumber
            ? `Order #${scope.order.orderNumber}`
            : undefined,
          changes: {
            summary: `Shipping label voided${
              parts.length ? ` — ${parts.join(" · ")}` : ""
            } (${
              result.refunded
                ? "the carrier confirmed the refund"
                : result.refundPending
                  ? "the carrier is still deciding the refund"
                  : "the carrier does not refund this shipment"
            })`,
          },
          metadata: {
            shipmentId: params.shipmentId,
            carrier,
            trackingNumber: shipment.trackingNumber,
            refunded: result.refunded,
            refundPending: result.refundPending,
          },
        },
      );

      // A carrier with no cancel API was not asked anything: the booking is
      // cancelled here, and the sentence saying where to cancel it for real is
      // the one the merchant needs.
      const cancelledHereOnly =
        shipment.provider && !CARRIER_CAPABILITIES[shipment.provider].canVoid;
      return successResponse(
        {
          shipment: result.shipment,
          refunded: result.refunded,
          refundPending: result.refundPending,
          state: result.state,
        },
        cancelledHereOnly
          ? `Cancelled in Storify. ${result.state}.`
          : result.refunded
            ? "Label cancelled and refund requested"
            : result.refundPending
              ? "Label cancelled — the carrier is still deciding the refund, and the cost comes off the books once it confirms"
              : "Label cancelled — the carrier does not refund this shipment",
      );
    } catch (error) {
      rethrowAsValidation(error);
    }
  };
}

export function createRefreshTrackingHandler(resolveScope: ScopeResolver) {
  return async ({
    request,
    params,
    session,
  }: {
    request: NextRequest;
    params: { id: string; shipmentId: string };
    session: { user: { id: string; role: string } };
  }) => {
    const scope = await resolveScope({
      request,
      session,
      orderId: params.id,
      // A write, despite the name: it spends a carrier API call and rewrites
      // the parcel's status and event log. Viewing an order must not be enough
      // to burn someone else's rate limit.
      intent: "write",
      requireSubOrder: false,
    });
    await loadOwnedShipment({
      shipmentId: params.shipmentId,
      orderId: params.id,
      vendorId: scope.vendorId,
    });

    try {
      const result = await refreshShipmentTracking({
        shipmentId: params.shipmentId,
      });
      return successResponse(result.shipment);
    } catch (error) {
      rethrowAsValidation(error);
    }
  };
}

/**
 * Stream a label.
 *
 * Proxied server-side rather than redirecting: Shiprocket's label URLs expire,
 * Shippo's are unauthenticated, and the existing QZ Tray thermal print path
 * needs a same-origin blob. Falls back to the internally generated PDF so one
 * button serves both the manual and the carrier flow.
 */
export function createLabelHandler(resolveScope: ScopeResolver) {
  return async ({
    request,
    params,
    session,
  }: {
    request: NextRequest;
    params: { id: string; shipmentId: string };
    session: { user: { id: string; role: string } };
  }) => {
    const scope = await resolveScope({
      request,
      session,
      orderId: params.id,
      intent: "read",
      requireSubOrder: false,
    });
    const shipment = await loadOwnedShipment({
      shipmentId: params.shipmentId,
      orderId: params.id,
      vendorId: scope.vendorId,
    });

    // A carrier parcel has a label only once one is bought, and a voided one's
    // is dead. Both used to come back anyway: a draft fell through to the
    // generated PDF below — footer "CARRIER LABEL", the order number printed as
    // the tracking number — and a voided parcel handed back the label its
    // carrier had just cancelled. Either one, printed and stuck on a box, sends
    // goods out on a label no courier will honour.
    if (shipment.provider) {
      if (
        shipment.purchase?.state === "voided" ||
        shipment.status === "cancelled"
      ) {
        throw new ValidationError(
          "This label was cancelled and can no longer be printed.",
        );
      }
      // A carrier that prints nothing (Steadfast) has no URL by design; its
      // booked parcel prints the store's own label below.
      if (
        shipment.purchase?.state !== "purchased" ||
        (!shipment.labelUrl && shipment.label?.source !== "internal")
      ) {
        throw new ValidationError(
          "This parcel has no carrier label yet. Buy one before printing.",
        );
      }
    }

    const filename = `shipping-label-${scope.order.orderNumber}.pdf`;

    if (shipment.label?.source === "carrier" && shipment.labelUrl) {
      const upstream = await fetch(shipment.labelUrl, { cache: "no-store" });
      if (!upstream.ok || !upstream.body) {
        throw new ValidationError(
          "The carrier label is no longer available. Refresh the shipment and try again.",
        );
      }
      return new Response(upstream.body, {
        headers: {
          "Content-Type":
            upstream.headers.get("content-type") || "application/pdf",
          "Content-Disposition": `attachment; filename="${filename}"`,
          "Cache-Control": "no-store, private",
        },
      });
    }

    const vendorId = shipment.vendorId ? String(shipment.vendorId) : undefined;
    const items = shipmentItemsForOrder(scope.order, vendorId);
    // Booked with a courier that prints nothing: this label goes on the box in
    // place of one, so it carries what the rider scans and asks about.
    const consignmentId =
      shipment.provider && shipment.label?.source === "internal"
        ? shipment.providerShipmentId || shipment.providerTransactionId
        : undefined;
    const pdf = await generateShippingLabelPdf({
      orderNumber: scope.order.orderNumber,
      carrier: shipment.carrier,
      service: shipment.service,
      trackingNumber: shipment.trackingNumber || scope.order.orderNumber,
      from: labelAddress(shipment.shipFrom, "Store"),
      to: labelAddress(shipment.shipTo, "Customer"),
      items: items.map((item) => ({
        name: item.name,
        sku: item.sku,
        quantity: item.quantity,
      })),
      parcel: shipment.parcel,
      // "Not carrier postage" is true of a hand-entered parcel only. A booked
      // one is the courier's consignment, whoever drew the label.
      internalLabel: !shipment.provider && shipment.label.source === "internal",
      courierBooking: consignmentId
        ? { consignmentId, invoice: shipment.providerOrderId }
        : undefined,
      cashOnDelivery: await labelCashOnDelivery(
        scope.order,
        (scope.order.subOrders || []).find(
          (entry) => String(entry._id) === String(shipment.subOrderId),
        ) ?? scope.subOrder,
      ),
    });

    return new Response(new Uint8Array(pdf), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store, private",
      },
    });
  };
}

function labelAddress(address: Address, fallbackName: string) {
  return {
    name: address.fullName || fallbackName,
    street: address.street || "",
    apartment: address.apartment,
    city: address.city || "",
    state: address.state || "",
    postalCode: address.postalCode || "",
    country: address.country || "",
    phone: address.phone,
  };
}

/** Shipments for an order, newest first, scoped to what the caller may see. */
export function createListHandler(resolveScope: ScopeResolver) {
  return async ({
    request,
    params,
    session,
  }: {
    request: NextRequest;
    params: { id: string };
    session: { user: { id: string; role: string } };
  }) => {
    const scope = await resolveScope({
      request,
      session,
      orderId: params.id,
      intent: "read",
      requireSubOrder: false,
    });

    const shipments = await Shipment.find({
      orderId: params.id,
      ...(scope.vendorId ? { vendorId: scope.vendorId } : {}),
    })
      .sort({ createdAt: -1 })
      .lean();

    const settings = await getSettings();
    // Which of this order's consignments the caller may hand to a courier, what
    // to call them, and whether any carrier account could take one. Resolved
    // here rather than guessed at by the panel: only the server knows the
    // seller names, whether a consignment has anything to put in a box, and
    // which vendors ship on carrier accounts of their own.
    const dispatch = await dispatchOptions(scope, settings);
    const order = scope.order as typeof scope.order & {
      addressHold?: { state?: string; message?: string };
    };
    return successResponse({
      shipments,
      autoShip: autoShipBySubOrder(scope, shipments),
      consignments: dispatch.consignments,
      // Whether shipping waits on the address, so the panel can say why its
      // courier button is gone rather than leave it to be discovered.
      addressHold:
        order.addressHold?.state === "open"
          ? { state: "open", message: order.addressHold.message }
          : undefined,
      // Each parcel out for delivery that could come back undelivered: what
      // calling it off would refund and whether its return shipping may be
      // kept (lib/orders/return-to-sender.ts). Store staff only: a vendor
      // does not refund the shopper from this panel.
      returnToSender: scope.vendorId
        ? undefined
        : await returnToSenderOptions(scope.order, shipments),
      currency: order.currency || settings.general?.defaultCurrency,
      carriersEnabled: Boolean(settings.shipping?.carriers?.enabled),
      carriersConnected: dispatch.carriersConnected,
      packages: settings.shipping?.packages || [],
      storeCurrency: settings.general?.defaultCurrency,
      // A hand-entered parcel has no carrier-supplied tracking page, so the
      // panel resolves one the same way the customer's screens do.
      courierTrackingLinks: settings.shipping?.courierTrackingLinks || [],
    });
  };
}

/**
 * The last auto-ship decision for each consignment the caller may see, minus
 * any that already has an active, purchased shipment.
 *
 * A merchant asking "why didn't this auto-ship?" does not need the answer once
 * a label is actually in hand — manually bought or not — so the badge is
 * suppressed here rather than by clearing the stored decision, which would
 * need every label-purchasing path to remember to clear it.
 */
function autoShipBySubOrder(
  scope: ShipmentScope,
  shipments: Array<Pick<IShipment, "subOrderId" | "provider" | "purchase" | "status">>,
): Record<string, NonNullable<SubOrder["autoShip"]>> {
  const subOrders = (scope.order.subOrders || []).filter(
    (entry) =>
      entry._id &&
      entry.autoShip &&
      (!scope.vendorId || String(entry.vendorId) === scope.vendorId),
  );
  const result: Record<string, NonNullable<SubOrder["autoShip"]>> = {};
  for (const subOrder of subOrders) {
    const hasActiveLabel = shipments.some(
      (shipment) =>
        String(shipment.subOrderId || "") === String(subOrder._id) &&
        shipment.provider &&
        shipment.purchase?.state === "purchased" &&
        shipment.status !== "cancelled",
    );
    if (hasActiveLabel) continue;
    result[String(subOrder._id)] = subOrder.autoShip!;
  }
  return result;
}

/**
 * What the Shipments panel needs to decide whether to offer a courier at all.
 *
 * A vendor sees only its own consignment, so the list is one entry long and the
 * panel keeps behaving as it always has. An admin on a split order sees every
 * one — without this the panel had no way to name a sub-order, and rate
 * shopping refused the whole order because it could not tell which parcel was
 * meant.
 *
 * `shippable` is decided here, beside the same rule `assertShippable` enforces,
 * so a digital-only or collected-in-store consignment is never offered a
 * courier in the first place.
 */
async function dispatchOptions(
  scope: ShipmentScope,
  settings: ISettings,
): Promise<{
  consignments: Array<{
    id: string;
    label: string;
    shippable: boolean;
    carriers: CarrierProvider[];
  }>;
  carriersConnected: boolean;
}> {
  const subOrders = (scope.order.subOrders || []).filter(
    (entry) =>
      entry._id &&
      (!scope.vendorId || String(entry.vendorId) === scope.vendorId),
  );

  // Every vendor whose parcel is in scope, because a vendor shipping on its own
  // account may be the only holder of usable credentials — reading the
  // platform's alone would hide the button from precisely the store that had
  // done the work to make its lane shippable.
  const vendorIds = [
    ...new Set(
      subOrders.map((entry) => String(entry.vendorId || "")).filter(Boolean),
    ),
  ];
  const vendors = vendorIds.length
    ? await Vendor.find({ _id: { $in: vendorIds } })
        // `address` and the origin as well as the carriers: which carriers can
        // take a parcel depends on where it leaves from.
        .select("storeName address shipping")
        .lean<Array<Pick<IVendor, "shipping" | "address" | "storeName"> & { _id: unknown }>>()
    : [];
  const byId = new Map(vendors.map((vendor) => [String(vendor._id), vendor]));

  const connected = await Promise.all([
    enabledCarrierProviders(settings),
    ...vendors.map((vendor) => enabledCarrierProviders(settings, vendor)),
  ]);

  // The carriers each consignment could go with, the default first — asked
  // the way the rate route will ask it, so the dialog never offers a carrier
  // that would then refuse the lane.
  const destinationCountry = normalizeCountryCode(
    scope.order.shippingAddress?.country,
  );
  const carriersFor = async (vendorId: string): Promise<CarrierProvider[]> => {
    const vendor = byId.get(vendorId) ?? null;
    const origin = resolveShipFrom({ vendor, settings }).address.country;
    const { capable } = await capableCarrierProviders({
      settings,
      vendor,
      originCountry: normalizeCountryCode(origin),
      destinationCountry,
    });
    return capable;
  };
  const carriers = await Promise.all(
    subOrders.map((entry) => carriersFor(String(entry.vendorId || ""))),
  );

  // One product lookup for every consignment's lines, then split back apart.
  const lines = subOrders.flatMap((entry) => entry.items || []);
  const flags =
    scope.order.digitalOnly === true
      ? lines.map(() => false)
      : await physicalLineFlags(lines);
  let offset = 0;
  const hasPhysical = subOrders.map((entry) => {
    const count = (entry.items || []).length;
    const any = flags.slice(offset, offset + count).some(Boolean);
    offset += count;
    return any;
  });

  return {
    consignments: subOrders.map((entry, index) => ({
      id: String(entry._id),
      // A store name only helps where there is a choice to make; a single
      // consignment is never ambiguous.
      label:
        (subOrders.length > 1 &&
          byId.get(String(entry.vendorId))?.storeName) ||
        `Consignment ${index + 1}`,
      shippable:
        entry.status !== "cancelled" &&
        entry.fulfillment?.method !== "pickup" &&
        hasPhysical[index]!,
      carriers: carriers[index]!,
    })),
    carriersConnected: connected.some((providers) => providers.length > 0),
  };
}

/**
 * The carrier work queue's rows for one order — otherwise invisible: nothing
 * before this read `ShipmentJob` outside the worker and the webhooks that
 * write it, so a stuck, retrying or dead-lettered job had no screen a
 * merchant or vendor could look at.
 */
export function createShipmentJobsListHandler(resolveScope: ScopeResolver) {
  return async ({
    request,
    params,
    session,
  }: {
    request: NextRequest;
    params: { id: string };
    session: { user: { id: string; role: string } };
  }) => {
    const scope = await resolveScope({
      request,
      session,
      orderId: params.id,
      intent: "read",
      requireSubOrder: false,
    });

    // Vendor-scoped the same way every other carrier route is: a job with no
    // vendor on it (none of the current enqueue sites leave it unset, but
    // nothing enforces that at the schema level) is an admin-only row rather
    // than a guess at who it belongs to.
    const jobs = await ShipmentJob.find({
      orderId: scope.order._id,
      ...(scope.vendorId ? { vendorId: scope.vendorId } : {}),
    })
      .sort({ createdAt: -1 })
      .limit(20)
      .select(
        "_id kind status provider subOrderId shipmentId attempts nextAttemptAt lastError lastErrorCode result deadLetteredAt createdAt updatedAt",
      )
      .lean();

    return successResponse({ jobs });
  };
}

/**
 * Force one of this order's jobs to run again right now.
 *
 * A dead-lettered job never revives itself — that is the point of a dead
 * letter — so this is the only way a merchant gets a stuck `void_label` or
 * `auto_ship` moving again without a developer reaching into the database.
 */
export function createShipmentJobRetryHandler(resolveScope: ScopeResolver) {
  return async ({
    request,
    params,
    session,
  }: {
    request: NextRequest;
    params: { id: string; jobId: string };
    session: { user: { id: string; role: string } };
  }) => {
    const scope = await resolveScope({
      request,
      session,
      orderId: params.id,
      intent: "write",
      requireSubOrder: false,
    });

    const job = await ShipmentJob.findOne({
      _id: params.jobId,
      orderId: scope.order._id,
      ...(scope.vendorId ? { vendorId: scope.vendorId } : {}),
    }).lean();
    if (!job) throw new NotFoundError("Job");

    await retryShipmentJob(job._id);
    // Drained inline so a click shows its own outcome rather than waiting for
    // the next cron pass — the same reason `queueAutoShipForOrder` drains
    // right after it enqueues.
    await processShipmentJobs(1).catch(console.error);

    const refreshed = await ShipmentJob.findById(job._id).lean();
    return successResponse(refreshed);
  };
}
