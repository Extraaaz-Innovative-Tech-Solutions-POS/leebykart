import { isRecord } from "@/lib/utils";

/**
 * The Return and Refund Policy as it was stored before it became a sectioned
 * legal page (lib/site-config/legal-pages.ts): fixed fields for a hero, a
 * window card, steps, lists, refund rules and statuses. Kept only to read a
 * page saved in that shape — the shipped copy below means the merchant never
 * wrote one, anything else is turned into sections so no word is lost.
 */

/** Every install shipped with this; a stored page equal to it was never written. */
const SHIPPED_RETURN_POLICY = {
  title: "Return and Refund Policy",
  eyebrow: "Returns and refunds",
  description:
    "We want every {storeName} order to feel clear after checkout. This page explains when items can be returned, how refund reviews work, and what happens after an approved return reaches us.",
  primaryActionLabel: "View my orders",
  secondaryActionLabel: "Track an order",
  returnWindowLabel: "Return window",
  // `{windowDays}` is the window Settings → Orders enforces.
  returnWindowValue: "{windowDays} days from delivery",
  summaryItems: [
    {
      id: "summary-eligible",
      text: "Eligible delivered items can be returned after review.",
    },
    {
      id: "summary-refunds",
      text: "Refunds are issued after approval and inspection.",
    },
    {
      id: "summary-exclusions",
      text: "Items marked final sale and digital goods can't be returned.",
    },
  ],
  howItWorksTitle: "How a return works",
  howItWorksDescription:
    "Returns and refunds are separate steps. A return request handles eligibility, shipment, and inspection. A refund sends or records the money after the return is approved.",
  steps: [
    {
      id: "step-open-order",
      title: "Open your order",
      description:
        "Go to your order history. Checked out as a guest? Sign in or create an account with your checkout email, and your orders are there.",
    },
    {
      id: "step-choose-items",
      title: "Choose eligible items",
      description:
        "Select the items and quantities to return, pick a reason, and add a note if it helps.",
    },
    {
      id: "step-review",
      title: "Wait for review",
      description:
        "Our team, and the vendor when applicable, reviews the request against the return window and item condition.",
    },
    {
      id: "step-send-back",
      title: "Send the item back",
      description:
        "Once it is approved, your order page shows where to send it, a return label, or that nothing needs sending. Add the tracking number there, and keep your carrier receipt until the return is closed.",
    },
    {
      id: "step-inspection",
      title: "Inspection and refund",
      description:
        "Once received and inspected, eligible refunds are issued to the original payment method or recorded manually.",
    },
  ],
  eligibleTitle: "Eligible returns",
  eligibleItems: [
    {
      id: "eligible-delivered",
      text: "Delivered physical products requested within {windowDays} days of delivery.",
    },
    {
      id: "eligible-condition",
      text: "Items in unused, clean, and resaleable condition unless they arrived damaged or defective.",
    },
    {
      id: "eligible-packaging",
      text: "Items with original packaging, tags, accessories, and included documents.",
    },
    {
      id: "eligible-partial",
      text: "Partial quantities from an order, as long as they have not already been returned or refunded.",
    },
  ],
  excludedTitle: "Items that may not qualify",
  excludedItems: [
    {
      id: "excluded-digital",
      text: "Digital goods, services, downloadable products, and gift cards.",
    },
    {
      id: "excluded-final-sale",
      text: "Products marked final sale — the product page and your cart say so before you pay.",
    },
    {
      id: "excluded-sensitive",
      text: "Perishable, hygiene-sensitive, intimate, or opened sealed goods when not defective.",
    },
    {
      id: "excluded-damaged",
      text: "Items damaged by misuse, missing parts, or returned outside the approved window.",
    },
  ],
  refundRulesTitle: "Refund rules",
  refundRulesDescription:
    "Refunds are capped at the remaining refundable order balance. Shipping, taxes, discounts, and fees may be adjusted based on the approved items and the condition received.",
  refundRules: [
    {
      id: "refund-original-method",
      title: "Original payment method",
      description:
        "Card, PayPal, Razorpay, Paystack, and Pesapal refunds are sent back through the original payment provider when possible.",
    },
    {
      id: "refund-partial",
      title: "Partial refunds",
      description:
        "If only part of an order is returned, the refund may include the item amount, eligible tax, and selected fees.",
    },
    {
      id: "refund-manual",
      title: "Manual refunds",
      description:
        "Cash on delivery, cash, mobile money, POS, and manual payments are refunded by the store team outside the payment gateway; you'll be asked where to send the money.",
    },
    {
      id: "refund-inventory",
      title: "Inventory review",
      description:
        "Refunds and inventory are separate decisions. Items are restocked only after inspection confirms they can be resold.",
    },
  ],
  statusesTitle: "Return request statuses",
  statusesDescription:
    "These are the typical states you may see as the return moves from request review to refund completion.",
  statuses: [
    {
      id: "status-requested",
      label: "Requested",
      description: "Your return request has been submitted for review.",
    },
    {
      id: "status-approved",
      label: "Approved",
      description:
        "The return is accepted and return instructions are provided.",
    },
    {
      id: "status-in-transit",
      label: "In transit",
      description:
        "The returned item is on its way back to the store or vendor.",
    },
    {
      id: "status-received",
      label: "Received",
      description:
        "The returned item has arrived and is waiting for inspection.",
    },
    {
      id: "status-refund-pending",
      label: "Refund pending",
      description:
        "The approved refund is being prepared or sent to the payment provider.",
    },
    {
      id: "status-refunded",
      label: "Refunded",
      description: "The refund has been issued or manually recorded.",
    },
  ],
  beforeReturnTitle: "Before sending anything back",
  beforeReturnDescription:
    "Please wait for approval and return instructions. Items sent back without approval can take longer to identify and may not qualify for refund processing.",
  helpTitle: "Need help?",
  ctaTitle: "Ready to review an order?",
  ctaDescription:
    "Start from your order history. Checked out as a guest? Sign in or create an account with your checkout email, and your orders appear there automatically.",
  ctaPrimaryLabel: "My orders",
  ctaSecondaryLabel: "Track order",
  visible: true,
} as const;

const LIST_FIELDS = [
  "summaryItems",
  "steps",
  "eligibleItems",
  "excludedItems",
  "refundRules",
  "statuses",
] as const;

/** Does a stored `returns` value have the old fixed-field shape? */
export function isLegacyReturnPolicy(value: Record<string, unknown>): boolean {
  return (
    !Array.isArray(value.sections) &&
    (typeof value.description === "string" ||
      typeof value.howItWorksTitle === "string" ||
      LIST_FIELDS.some((field) => Array.isArray(value[field])))
  );
}

/** The words of a stored page, field by field, ids and switches left out. */
function wordsOf(value: unknown): string[] {
  if (typeof value === "string") return [value.trim()];
  if (Array.isArray(value)) return value.flatMap(wordsOf);
  if (isRecord(value)) {
    return Object.entries(value)
      .filter(([key]) => key !== "id" && key !== "visible")
      .flatMap(([, entry]) => wordsOf(entry));
  }
  return [];
}

/** Still the shipped copy, field for field? The title alone may differ. */
export function isShippedReturnPolicy(value: Record<string, unknown>): boolean {
  const shipped = SHIPPED_RETURN_POLICY as unknown as Record<string, unknown>;
  return Object.keys(shipped)
    .filter((key) => key !== "title" && key !== "visible")
    .every(
      (key) =>
        value[key] === undefined ||
        JSON.stringify(wordsOf(value[key])) ===
          JSON.stringify(wordsOf(shipped[key])),
    );
}

const text = (value: unknown) =>
  typeof value === "string" ? value.trim() : "";

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const paragraph = (value: string) =>
  value ? `<p>${escapeHtml(value)}</p>` : "";

/** `<strong>Title.</strong> text`, or whichever half the entry has. */
function entryLine(title: string, body: string): string {
  if (title && body) {
    const stop = /[.!?:]$/.test(title) ? "" : ".";
    return `<strong>${escapeHtml(title)}${stop}</strong> ${escapeHtml(body)}`;
  }
  return escapeHtml(title || body);
}

function list(
  tag: "ul" | "ol",
  value: unknown,
  /** null for entries that are one line of text. */
  titleKey: string | null,
  bodyKey: string,
): string {
  const items = (Array.isArray(value) ? value : [])
    .filter(isRecord)
    .map((item) =>
      entryLine(titleKey ? text(item[titleKey]) : "", text(item[bodyKey])),
    )
    .filter(Boolean);
  if (items.length === 0) return "";
  return `<${tag}>${items.map((item) => `<li><p>${item}</p></li>`).join("")}</${tag}>`;
}

export interface LegacyReturnSection {
  title: string;
  content: string;
}

/**
 * A page the merchant wrote in the old shape, as an intro and sections in
 * the order the old page showed them. The hero buttons, the closing call to
 * action and the help heading were the page's furniture, not its policy,
 * and are left out; the new page has its own contact card.
 */
export function legacyReturnPolicySections(value: Record<string, unknown>): {
  intro: string;
  sections: LegacyReturnSection[];
} {
  const sections: LegacyReturnSection[] = [
    {
      title: text(value.returnWindowLabel) || "Return window",
      content:
        paragraph(text(value.returnWindowValue)) +
        list("ul", value.summaryItems, null, "text"),
    },
    {
      title: text(value.howItWorksTitle),
      content:
        paragraph(text(value.howItWorksDescription)) +
        list("ol", value.steps, "title", "description"),
    },
    {
      title: text(value.eligibleTitle),
      content: list("ul", value.eligibleItems, null, "text"),
    },
    {
      title: text(value.excludedTitle),
      content: list("ul", value.excludedItems, null, "text"),
    },
    {
      title: text(value.refundRulesTitle),
      content:
        paragraph(text(value.refundRulesDescription)) +
        list("ul", value.refundRules, "title", "description"),
    },
    {
      title: text(value.statusesTitle),
      content:
        paragraph(text(value.statusesDescription)) +
        list("ul", value.statuses, "label", "description"),
    },
    {
      title: text(value.beforeReturnTitle),
      content: paragraph(text(value.beforeReturnDescription)),
    },
  ];
  return {
    intro: text(value.description),
    sections: sections.filter((section) => section.content),
  };
}
