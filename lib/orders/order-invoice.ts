import { addDays, format } from "date-fns";
import { chargedFeeLines, orderFeesTax } from "@/lib/checkout/service-fee";
import { DEFAULT_CURRENCY, DEFAULT_STORE_NAME } from "@/config/branding.config";
import { ORDER_STATUS, PAYMENT_STATUS } from "@/config/app.config";
import { quantizeToCurrency } from "@/lib/intl/money";
import { generateInvoicePdf } from "@/lib/orders/invoice-pdf";
import type { InvoiceData, InvoiceItem } from "@/lib/orders/invoice-pdf";
import { codAdvanceView } from "@/lib/orders/cod-advance-view";
import {
  PAY_LATER_PAYMENT_METHOD,
  getPreorderBalanceDeadline,
  getPreorderBalanceDue,
  getPreorderCollectedAmount,
} from "@/lib/orders/order-payment-status";
import { resolvePreorderPolicy } from "@/lib/orders/preorder-gating";
import { isPosWalkIn, posWalkInName } from "@/lib/orders/pos-walk-in";
import { isCodAdvanceOrder } from "@/lib/payments/cod-advance";
import { orderCreditApplied } from "@/lib/store-credit/order-credit";
import type { ISettingsData } from "@/models/settings.model";
import type { Address, IOrder, OrderItem } from "@/types";

type InvoiceCustomer = {
  name?: string;
  email?: string;
};

export type OrderInvoiceSource = Omit<IOrder, "customerId"> & {
  customerId?: InvoiceCustomer | unknown;
};

type InvoiceSettings = Partial<Pick<ISettingsData, "general" | "preorder">>;

function mapOrderPaymentStatusToInvoiceStatus(
  status: string,
): InvoiceData["status"] {
  switch (status) {
    case "paid":
      return "Paid";
    case "partially_paid":
      return "Partially paid";
    case "refunded":
    case "partially_refunded":
    // Nothing was ever collected and nothing will be: closer to a cancelled
    // invoice than to one still awaiting payment.
    case "expired":
      return "Cancelled";
    default:
      return "Pending";
  }
}

/**
 * What a deposit or pay-later pre-order has paid and still owes.
 *
 * Such an order is not paid in one piece: checkout takes `total` less
 * `preorderOutstandingAmount` and the rest is asked for later. The invoice
 * printed only the total, so a shopper who had paid a deposit held a document
 * that read as the whole amount still owed — while the order page it was
 * downloaded from said "Paid so far" and "Balance due". The balance is the
 * figure that page shows, and the amount paid is what the refund flow would
 * send back — not `total - balance`, which on a cancelled order counts a
 * balance that never arrived as paid.
 *
 * Absent for every other order, and for a pre-order whose checkout payment has
 * not been captured yet: nothing has been paid there, and the total already
 * says what is owed.
 */
function buildPreorderPayment(
  order: OrderInvoiceSource,
): InvoiceData["payment"] {
  if (!(Number(order.preorderOutstandingAmount || 0) > 0)) return undefined;
  if (
    String(order.paymentStatus || PAYMENT_STATUS.PENDING) ===
    PAYMENT_STATUS.PENDING
  ) {
    // A pay-later order is pending by design — nothing was due at checkout —
    // and its whole total is the balance, due by the pre-order deadline. Left
    // out here it printed "due in 30 days" from the order date, a date the
    // order page, the reminders and the expiry job all contradict.
    if (order.paymentMethod !== PAY_LATER_PAYMENT_METHOD) return undefined;
    return {
      amountPaid: 0,
      amountRefunded: 0,
      balanceDue: getPreorderBalanceDue(order),
    };
  }
  const amountPaid = getPreorderCollectedAmount(order);
  return {
    amountPaid,
    amountRefunded: Math.min(
      Math.max(0, Number(order.refundedTotal || 0)),
      amountPaid,
    ),
    balanceDue: getPreorderBalanceDue(order),
  };
}

/** A consignment's payment states once its door has handed the cash over. */
const DOOR_SETTLED: string[] = [
  PAYMENT_STATUS.PAID,
  PAYMENT_STATUS.PARTIALLY_REFUNDED,
  PAYMENT_STATUS.REFUNDED,
];

/**
 * What a cash-on-delivery order sold with an advance has paid and what its
 * couriers still collect (lib/payments/cod-advance.ts).
 *
 * It printed only the total under "Partially paid": a shopper who had paid
 * the advance online held a document that said neither what they paid nor
 * what to keep ready at the door. Paid is everything that arrived — the store
 * credit on the order, the advance, the rest when it was paid online, and the
 * cash each door handed over (`codCollectedAmount`, stamped at delivery). Due
 * is what the couriers are still asked for, the figure the order page shows
 * (`codAdvanceView`).
 *
 * Absent until the advance arrives: a mobile-money advance still waiting on
 * its prompt has paid nothing, and the total already says what is owed.
 */
function buildCodAdvancePayment(
  order: OrderInvoiceSource,
  fallbackCurrency: string,
): InvoiceData["payment"] {
  const view = codAdvanceView(
    order as Parameters<typeof codAdvanceView>[0],
    fallbackCurrency,
  );
  if (!view) return undefined;
  const doorCash = (order.subOrders || []).reduce((sum, sub) => {
    if (!sub || sub.status === ORDER_STATUS.CANCELLED) return sum;
    if (!DOOR_SETTLED.includes(String(sub.paymentStatus || ""))) return sum;
    return sum + Math.max(0, Number(sub.codCollectedAmount) || 0);
  }, 0);
  const amountPaid = quantizeToCurrency(
    orderCreditApplied(order) + view.paidOnline + doorCash,
    String(order.currency || fallbackCurrency).toUpperCase(),
  );
  return {
    amountPaid,
    amountRefunded: Math.min(
      Math.max(0, Number(order.refundedTotal || 0)),
      amountPaid,
    ),
    balanceDue: view.dueOnDelivery,
    ...(view.dueOnDelivery > 0 ? { dueOnDelivery: true } : {}),
  };
}

/** Exported for tests; callers render through `generateOrderInvoicePdf`. */
export function buildOrderInvoiceData(
  order: OrderInvoiceSource,
  settings: InvoiceSettings,
  customerName?: string,
  customerEmail?: string,
): InvoiceData {
  const currency = settings.general?.defaultCurrency || DEFAULT_CURRENCY;
  const storeName = settings.general?.storeName || DEFAULT_STORE_NAME;
  const storeEmail = settings.general?.storeEmail || "";
  const storePhone = settings.general?.storePhone || "";
  const storeAddress = settings.general?.storeAddress || "";
  const logoUrl = settings.general?.logoUrl || "";
  const createdAt = new Date(order.createdAt);
  const preorderPayment = buildPreorderPayment(order);
  const advanceOrder = isCodAdvanceOrder(order);
  const payment =
    preorderPayment ??
    (advanceOrder ? buildCodAdvancePayment(order, currency) : undefined);
  // An open balance falls due when the pre-order policy says so — the date the
  // order page shows and the expiry job cancels on — not 30 days after
  // checkout. With no release date to count from there is no date to print,
  // and inventing one could tell the shopper they have longer than they do.
  // The rest of a cash-on-delivery advance is due at the door, on no date.
  const dueDate = advanceOrder
    ? undefined
    : preorderPayment && preorderPayment.balanceDue > 0
      ? getPreorderBalanceDeadline(
          order,
          resolvePreorderPolicy(settings.preorder).expiryGraceDays,
        )
      : addDays(createdAt, 30);
  const customer = getInvoiceCustomer(order.customerId);
  const shipping = order.shippingAddress;
  // A counter sale with no customer chosen is filed under its cashier, so the
  // invoice the POS terminal opens after the sale printed the cashier's name
  // and email as Bill to. It names nobody, whatever a caller passes.
  const walkIn = isPosWalkIn(order);

  const items: InvoiceItem[] = order.items.map((item: OrderItem) => ({
    name: item.name,
    quantity: item.quantity,
    unitPrice: item.price,
    total: item.price * item.quantity,
  }));

  return {
    invoiceNumber: order.orderNumber,
    status: mapOrderPaymentStatusToInvoiceStatus(order.paymentStatus),
    dateCreated: format(createdAt, "dd MMM yyyy"),
    dueDate: dueDate ? format(dueDate, "dd MMM yyyy") : undefined,
    from: {
      name: storeName,
      street: storeAddress,
      city: "",
      postalCode: "",
      country: "",
      phone: storePhone,
      email: storeEmail || undefined,
    },
    to: buildInvoiceAddress(
      shipping,
      walkIn
        ? (posWalkInName(order) ?? "Walk-in customer")
        : customerName || customer?.name || shipping.fullName || "Customer",
      walkIn ? undefined : customerEmail || customer?.email,
    ),
    items,
    subtotal: order.subtotal,
    shipping: order.shippingCost,
    discount: order.discount,
    // The service fee's own tax is printed with the rest of the tax, so the
    // rows add up to the total; the fee itself has a row of its own.
    tax: Number(order.tax || 0) + orderFeesTax(order),
    ...(chargedFeeLines(order.fees).length > 0
      ? {
          serviceFee: {
            label: chargedFeeLines(order.fees)[0]?.label || "Service fee",
            amount: chargedFeeLines(order.fees).reduce((sum, fee) => sum + Number(fee.amount || 0), 0),
          },
        }
      : {}),
    duty: Number(order.customs?.dutyAmount || 0),
    // The online tip for the store's rider is inside `total`; without its own
    // row the lines above would not add up to it.
    ...(Number(order.tip || 0) > 0 ? { tip: Number(order.tip) } : {}),
    total: order.total,
    payment,
    currency,
    supportEmail: storeEmail || undefined,
    logoUrl: logoUrl || undefined,
    storeName,
  };
}

/**
 * Renders an order's invoice. Every invoice route and the confirmation email
 * build the document here; `customerName` / `customerEmail` let a caller that
 * knows better (a signed-in session, a guest's address) override what the
 * populated customer carries.
 */
export async function generateOrderInvoicePdf(
  order: OrderInvoiceSource,
  settings: InvoiceSettings,
  customerName?: string,
  customerEmail?: string,
) {
  return generateInvoicePdf(
    buildOrderInvoiceData(order, settings, customerName, customerEmail),
  );
}

function buildInvoiceAddress(
  address: Address,
  name: string,
  email?: string,
): InvoiceData["to"] {
  return {
    name,
    street: address.street,
    city: address.city,
    state: address.state,
    postalCode: address.postalCode,
    country: address.country,
    phone: address.phone,
    email,
  };
}

function getInvoiceCustomer(value: unknown): InvoiceCustomer | null {
  if (!value || typeof value !== "object") return null;
  const customer = value as InvoiceCustomer;
  return {
    name: typeof customer.name === "string" ? customer.name : undefined,
    email: typeof customer.email === "string" ? customer.email : undefined,
  };
}
