/**
 * Order Email Notifications
 * Functions to send order-related emails
 */

import { chargedFeeLines, orderFeesTax } from "@/lib/checkout/service-fee";
import { sendEmail } from "@/lib/email/email";
import type { ISettings } from "@/models/settings.model";
import {
  orderConfirmationTemplate,
  orderStatusUpdateTemplate,
} from "@/lib/email/email-templates";
import { trackingUrlForOrder } from "@/lib/orders/order-shipment-view";
import { appBaseUrl } from "@/lib/app-url";
import type { OrderInvoiceSource } from "@/lib/orders/order-invoice";
import { Order } from "@/models";
import {
  isOrderEntitledToDownloads,
  orderHasDigitalItems,
} from "@/lib/orders/order-digital-downloads";

interface OrderItem {
  name: string;
  quantity: number;
  price: number;
  image?: string;
}

interface ShippingAddress {
  fullName: string;
  street: string;
  city: string;
  state: string;
  postalCode: string;
  country: string;
  phone?: string;
}

interface OrderData {
  orderNumber: string;
  customerName: string;
  customerEmail: string;
  items: OrderItem[];
  subtotal: number;
  shipping: number;
  tax: number;
  discount?: number;
  total: number;
  shippingAddress: ShippingAddress;
  paymentMethod: string;
}

/**
 * Send order confirmation email to customer with invoice PDF attached
 */
export async function sendOrderConfirmationEmail(
  order: OrderData,
  settings?: ISettings
): Promise<boolean> {
  // The order page is addressed by id, so the button needs the saved order —
  // it used to be built from the order NUMBER, which that page cannot look up,
  // so every confirmation's main button opened an error. A guest has no
  // account page at all; theirs is the public tracking page, which is also
  // the fallback if the lookup below fails.
  let orderUrl = `${appBaseUrl()}/track-order?orderNumber=${encodeURIComponent(order.orderNumber)}`;
  // Digital orders get a "downloads ready" card. Resolved here (not at the 8
  // gateway call sites) via the order number so every finalizer benefits;
  // any failure just omits the card.
  let downloadsUrl: string | undefined;
  // The whole order rather than a projection: the invoice below is rendered
  // from it, and download entitlement is per consignment — a projection that
  // missed a payment field would misstate either one.
  let saved: OrderInvoiceSource | null = null;
  try {
    saved = await Order.findOne({
      orderNumber: order.orderNumber,
    }).lean<OrderInvoiceSource>();
    const accountOrderUrl = saved
      ? `${appBaseUrl()}/account/orders/${saved._id}`
      : undefined;
    if (saved && !saved.guestEmail && accountOrderUrl) orderUrl = accountOrderUrl;
    if (
      saved &&
      isOrderEntitledToDownloads(saved) &&
      (await orderHasDigitalItems(saved))
    ) {
      downloadsUrl = accountOrderUrl;
    }
  } catch (error) {
    console.error("Failed to resolve the order links for email:", error);
  }

  // Cash on delivery with part paid online: the advance and what the courier
  // collects. Loaded when needed: the view reads the courier's own figure,
  // which lives with the server-only carrier code.
  let codAdvance:
    | { paidOnline: number; dueOnDelivery: number; gateway: string; payRestUrl?: string }
    | undefined;
  if (saved && Number((saved as { codAdvance?: { amount?: number } }).codAdvance?.amount) > 0) {
    try {
      const [{ codAdvanceView }, { codAdvanceGatewayName }] = await Promise.all([
        import("@/lib/orders/cod-advance-view"),
        import("@/lib/payments/cod-advance-settings"),
      ]);
      const view = codAdvanceView(
        saved as unknown as Parameters<typeof codAdvanceView>[0],
        settings?.general?.defaultCurrency || "USD",
      );
      if (view) {
        // The rest can be paid online until the order is booked with a
        // courier (lib/payments/cod-balance.ts): the link that does it.
        const [{ isCodBalancePayable, sellerCollectsPartOfRest }, { orderPayLinkUrl }] = await Promise.all([
          import("@/lib/payments/cod-balance"),
          import("@/lib/payments/preorder-balance-link"),
        ]);
        // Not where a seller collects part of the rest at their own door.
        const payRestUrl =
          isCodBalancePayable(saved as Parameters<typeof isCodBalancePayable>[0]) &&
          !(await sellerCollectsPartOfRest(saved._id).catch(() => true))
            ? orderPayLinkUrl(String(saved._id))
            : undefined;
        codAdvance = {
          paidOnline: view.paidOnline,
          dueOnDelivery: view.dueOnDelivery,
          gateway: codAdvanceGatewayName(view.gateway),
          ...(payRestUrl ? { payRestUrl } : {}),
        };
      }
    } catch (error) {
      console.error("Failed to read the cash-on-delivery advance for email:", error);
    }
  }

  const html = orderConfirmationTemplate({
      ...order,
      ...(codAdvance ? { codAdvance } : {}),
      // The finalizers list the saved order's lines in its own order, so the
      // final-sale mark is read off the same line of the saved order.
      items: order.items.map((item, index) => ({
        ...item,
        finalSale: saved?.items?.[index]?.finalSale === true,
      })),
      // Read off the saved order: the finalizers hand this function their own
      // order shape, and none of them carries the checkout answers.
      customerNote: saved?.customerNote,
      checkoutFields: saved?.checkoutFields,
      // Part of the total; without its row the summary did not add up.
      duty: Number(saved?.customs?.dutyAmount || 0),
      // Also part of the total, and paid to the rider rather than the store.
      tip: Number(saved?.tip || 0),
      // The store's service fee, its tax shown with the rest of the tax so the
      // summary adds up to the total.
      ...(chargedFeeLines(saved?.fees).length > 0
        ? {
            serviceFee: {
              label: chargedFeeLines(saved?.fees)[0]?.label || "",
              amount: chargedFeeLines(saved?.fees).reduce((sum, fee) => sum + Number(fee.amount || 0), 0),
            },
            tax: Number(order.tax || 0) + orderFeesTax(saved),
          }
        : {}),
      orderUrl,
      downloadsUrl,
    }, {
    currency: settings?.general?.defaultCurrency,
    storeName: settings?.general?.storeName,
    logoUrl: settings?.general?.logoUrl,
  });

  // The same invoice the order page downloads. This email used to assemble its
  // own copy and stamp it "Paid" whatever had happened, so a deposit pre-order
  // went out paid in full with no balance on it, and a cash-on-delivery order
  // read paid before any cash had changed hands.
  let attachments;
  if (saved) {
    try {
      // Loaded here rather than at the top of the file: the invoice pulls in
      // the whole PDF renderer, and this module sits on the payment
      // finalizer's import path — every script that touches an order would
      // have to load a PDF engine it never uses, and under `tsx` that
      // renderer does not resolve at all.
      const { generateOrderInvoicePdf } = await import(
        "@/lib/orders/order-invoice"
      );
      const pdfBuffer = await generateOrderInvoicePdf(
        saved,
        settings ?? {},
        order.customerName,
        order.customerEmail,
      );
      attachments = [
        {
          filename: `invoice-${order.orderNumber}.pdf`,
          content: pdfBuffer,
          contentType: "application/pdf",
        },
      ];
    } catch (error) {
      console.error("Failed to generate invoice PDF for email:", error);
      // Send email without attachment if PDF generation fails
    }
  }

  return sendEmail({
    to: order.customerEmail,
    subject: `Order Confirmed - ${order.orderNumber}`,
    html,
    settings,
    attachments,
  });
}

/** Statuses worth a dedicated email; anything else uses the generic notice. */
const STATUS_EMAIL_SUBJECTS: Record<string, string> = {
  processing: "Order Update - Being Prepared",
  shipped: "Order Shipped - On the Way",
  delivered: "Order Delivered",
  cancelled: "Order Cancelled",
};

export function hasOrderStatusEmail(status: string): boolean {
  return status in STATUS_EMAIL_SUBJECTS;
}

interface OrderTracking {
  trackingNumber?: string;
  carrier?: string;
  /** The carrier's own tracking page, when it gave us one. */
  trackingUrl?: string;
}

/**
 * The parcel an order's customer should be told about: its tracking number,
 * courier and — the part the order itself never learns — the courier's
 * tracking page, which lives on the shipment.
 *
 * On a split order the order-level fields are a summary of the most recent
 * shipment; prefer them, but fall back to the first sub-order that has one so
 * a vendor-driven shipment is not reported as untracked.
 */
export async function resolveOrderTracking(order: {
  _id: unknown;
  trackingNumber?: string;
  carrier?: string;
  subOrders?: Array<{ trackingNumber?: string; carrier?: string }>;
}): Promise<OrderTracking> {
  const subOrderWithTracking = order.subOrders?.find((sub) => sub.trackingNumber);
  const trackingNumber = order.trackingNumber || subOrderWithTracking?.trackingNumber;
  const carrier = order.carrier || subOrderWithTracking?.carrier;
  const trackingUrl = await trackingUrlForOrder({
    orderId: order._id,
    trackingNumber,
    carrier,
  }).catch(() => undefined);
  return { trackingNumber, carrier, trackingUrl };
}

/**
 * Send the purpose-built status email (see `hasOrderStatusEmail`).
 *
 * Resolves true once the email is handed to the outbox — even when its first
 * delivery attempt fails, because the outbox retries it. Answering false
 * there made the notifier send the generic notice as well, and the customer
 * got both once the retry went through.
 */
export async function sendOrderStatusEmail(params: {
  orderNumber: string;
  /** Absolute: the account order page, or the public tracking page for a guest. */
  orderUrl: string;
  status: string;
  customerEmail: string;
  tracking?: OrderTracking;
  /** What the courier collects on a cash-on-delivery advance order, formatted. */
  cashDue?: string;
  settings?: ISettings;
  /** See `sendEmail`. */
  dedupeKey?: string;
}): Promise<boolean> {
  const customerEmail = params.customerEmail.trim();
  if (!customerEmail) return false;

  const subject =
    STATUS_EMAIL_SUBJECTS[params.status] || `Order Update - ${params.orderNumber}`;
  await sendEmail({
    to: customerEmail,
    subject: `${subject} - ${params.orderNumber}`,
    html: orderStatusUpdateTemplate(
      {
        orderNumber: params.orderNumber,
        orderUrl: params.orderUrl,
        newStatus: params.status,
        ...params.tracking,
        ...(params.cashDue ? { cashDue: params.cashDue } : {}),
      },
      {
        storeName: params.settings?.general?.storeName,
        logoUrl: params.settings?.general?.logoUrl,
      },
    ),
    settings: params.settings,
    dedupeKey: params.dedupeKey,
  });
  return true;
}

