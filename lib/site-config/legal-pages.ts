import {
  isLegacyReturnPolicy,
  isShippedReturnPolicy,
  legacyReturnPolicySections,
} from "@/lib/site-config/legacy-return-policy";
import { slugify } from "@/lib/strings";
import { isRecord } from "@/lib/utils";

/**
 * The legal pages — Terms of Service, Privacy Policy, Return and Refund
 * Policy, Cookie Policy, Accessibility and the Affiliate Program Terms —
 * kept as an intro plus a list of sections the merchant writes, reorders
 * and switches off (Admin → Online Store → Pages). The storefront builds its
 * table of contents from the section titles, so the merchant never
 * maintains one by hand.
 *
 * Before sections existed each page was one HTML string, and the returns
 * page a set of fixed fields. A stored page with no `sections` is read from
 * what it has: still the shipped copy ("Add your store's terms…") means the
 * starter sections; anything the merchant wrote becomes sections — HTML
 * split at its H2 headings, the old returns fields one section each. The
 * first save writes the sections and the old shape is never read again.
 */
export const LEGAL_PAGE_KEYS = [
  "terms",
  "privacy",
  "returns",
  "cookies",
  "accessibility",
  "affiliate-terms",
] as const;

export type LegalPageKey = (typeof LEGAL_PAGE_KEYS)[number];

export function isLegalPageKey(value: unknown): value is LegalPageKey {
  return (LEGAL_PAGE_KEYS as readonly unknown[]).includes(value);
}

export interface LegalPageSection {
  id: string;
  /** Plain text. Empty for text that sits under no heading of its own. */
  title: string;
  /** Rich text (HTML), sanitized when it is shown. */
  content: string;
  /** Off hides it from the storefront without deleting it. */
  visible: boolean;
}

export interface LegalPageData {
  title: string;
  /** Plain text under the page title. */
  intro: string;
  sections: LegalPageSection[];
  /** The store's email and phone under the last section. */
  showContact: boolean;
  visible: boolean;
  /**
   * When the text last changed — title, intro or any section — as an ISO
   * time, stamped by the server (`mergeLegalPagePatch`). Empty until the
   * first such save: the page shows no "Updated" date it cannot vouch for.
   */
  updatedAt: string;
  /**
   * The visible text as one HTML document, rebuilt on every read for the
   * readers that take a page whole: the app API and the AI sales agent.
   * Derived, never edited — a save writes `sections`.
   */
  content: string;
}

export interface LegalSectionSuggestion {
  title: string;
  content: string;
}

export const LEGAL_PAGE_LIMITS = {
  sections: 40,
  sectionTitle: 160,
  intro: 600,
} as const;

interface LegalStarter {
  title: string;
  intro: string;
  sections: LegalPageSection[];
  /** Offered under "Add section", each until the page has a section of that title. */
  suggestions: LegalSectionSuggestion[];
  /**
   * The one-string page every install shipped with, heading and sentence.
   * The returns page shipped as fixed fields instead
   * (lib/site-config/legacy-return-policy.ts).
   */
  placeholder?: { heading: string; text: string };
}

const section = (
  id: string,
  title: string,
  content: string,
  visible = true,
): LegalPageSection => ({ id, title, content, visible });

/**
 * A general template, not legal advice — the builder says so under the list.
 * `{storeName}` and `{windowDays}` are filled at render, so the copy reads
 * right under any store name and return window.
 */
const LEGAL_STARTERS: Record<LegalPageKey, LegalStarter> = {
  terms: {
    title: "Terms of Service",
    intro:
      "These terms explain how you can use {storeName} and what you can expect from us. By creating an account or placing an order, you agree to them.",
    sections: [
      section(
        "terms-using",
        "Using {storeName}",
        "<p>By browsing the store, creating an account or placing an order, you agree to these terms. If you do not agree, please do not use the store. You must be 18 or older, or have a parent or guardian's permission.</p>",
      ),
      section(
        "terms-account",
        "Your account",
        "<p>You are responsible for keeping your password safe and for everything that happens under your account. Tell us right away if you think someone else has used it. We may suspend accounts that break these terms.</p>",
      ),
      section(
        "terms-orders",
        "Orders and payments",
        "<p>An order is confirmed only when you receive our confirmation email. Prices include the taxes shown at checkout. Payment is taken when you place the order, unless you chose to pay on delivery.</p><ul><li><p>We may cancel an order if an item is unavailable or a price was listed in error.</p></li><li><p>If we cancel an order you have paid for, you are refunded in full.</p></li></ul>",
      ),
      section(
        "terms-shipping",
        "Shipping and returns",
        '<p>Delivery times are estimates, not guarantees. You can return eligible items within {windowDays} days of delivery. The full rules are in our <a href="/returns">Return and Refund Policy</a>.</p>',
      ),
      section(
        "terms-sellers",
        "Buying from sellers",
        "<p>{storeName} is a marketplace. Some items are sold and shipped by independent sellers, and your contract for those items is with the seller. We handle payment, support and refunds on their behalf.</p>",
      ),
      section(
        "terms-reviews",
        "Reviews and content",
        "<p>When you post a review or a photo, you confirm it is honest and yours to share, and you let us show it on the store. We remove content that is abusive, misleading or unlawful.</p>",
      ),
      section(
        "terms-liability",
        "Limits of our liability",
        "<p>We work hard to keep the store accurate and available, but we cannot promise it will always be free of errors. To the extent the law allows, we are not liable for indirect losses. Nothing here limits your legal rights as a consumer.</p>",
      ),
      section(
        "terms-changes",
        "Changes to these terms",
        "<p>We may update these terms from time to time. If you keep using the store after an update, you accept the new version.</p>",
      ),
      section(
        "terms-law",
        "Governing law",
        "<p>These terms are governed by the laws of [YOUR COUNTRY]. Any dispute is handled by the courts of [YOUR CITY].</p>",
        false,
      ),
    ],
    suggestions: [
      {
        title: "Selling on {storeName}",
        content:
          "<p>Sellers who list products here also agree to our seller terms. They are responsible for describing their products accurately, shipping orders on time and following the law that applies to what they sell.</p>",
      },
      {
        title: "Pre-orders",
        content:
          "<p>Some items can be ordered before they are in stock. The product page shows the expected date and whether you pay a deposit or the full price now. If the date moves, we tell you, and you can cancel for a full refund.</p>",
      },
      {
        title: "Prohibited items",
        content:
          "<p>Items that are illegal, counterfeit, stolen or unsafe may not be listed or bought on {storeName}. We remove such listings and may close the accounts behind them.</p>",
      },
      {
        title: "Intellectual property",
        content:
          "<p>The store's name, logo, design and content belong to {storeName} or to the sellers who supplied them. You may not copy or reuse them without permission.</p>",
      },
      {
        title: "Governing law",
        content:
          "<p>These terms are governed by the laws of [YOUR COUNTRY]. Any dispute is handled by the courts of [YOUR CITY].</p>",
      },
    ],
    placeholder: {
      heading: "Terms of Service",
      text: "Add your store's terms of service here.",
    },
  },
  privacy: {
    title: "Privacy Policy",
    intro:
      "This policy explains what personal data {storeName} collects, why we collect it and the choices you have.",
    sections: [
      section(
        "privacy-collect",
        "What we collect",
        "<p>When you create an account, place an order or contact us, we collect the details you give us: your name, email address, phone number, delivery address and order history. We also collect basic technical data, such as your device type and the pages you visit.</p>",
      ),
      section(
        "privacy-use",
        "How we use it",
        "<p>We use your details to process and deliver your orders, to help you when you contact us, to keep your account secure and to improve the store. If you agree to receive marketing, we also send you offers by email, and you can unsubscribe at any time.</p>",
      ),
      section(
        "privacy-share",
        "Who we share it with",
        "<p>We share only what is needed to complete your order: with the sellers who fulfil it, the delivery companies that bring it to you and the payment providers that process your payment. We never sell your personal data.</p>",
      ),
      section(
        "privacy-cookies",
        "Cookies",
        '<p>We use cookies to keep you signed in, remember your cart and understand how the store is used. Our <a href="/cookies">Cookie Policy</a> explains them and how to change your choices.</p>',
      ),
      section(
        "privacy-retention",
        "How long we keep it",
        "<p>We keep your details while your account is open, and order records for as long as the law requires. After that, we delete or anonymise them.</p>",
      ),
      section(
        "privacy-rights",
        "Your rights",
        "<p>You can see and correct your details in your account at any time. You can also ask us for a copy of your data, ask us to delete it, or object to how we use it.</p>",
      ),
      section(
        "privacy-changes",
        "Changes to this policy",
        "<p>We may update this policy from time to time. If a change affects how we use your data, we will tell you before it takes effect.</p>",
      ),
    ],
    suggestions: [
      {
        title: "Keeping your data safe",
        content:
          "<p>We protect your data with encryption, access controls and trusted payment providers. Card details are handled by the payment provider and are never stored by us.</p>",
      },
      {
        title: "Children's privacy",
        content:
          "<p>{storeName} is not meant for children under 13, and we do not knowingly collect their data. If you believe a child has given us personal data, contact us and we will delete it.</p>",
      },
      {
        title: "International transfers",
        content:
          "<p>Some of our service providers are based in other countries. When your data is transferred abroad, we make sure it stays protected as the law requires.</p>",
      },
    ],
    placeholder: {
      heading: "Privacy Policy",
      text: "Add your privacy policy details here.",
    },
  },
  returns: {
    title: "Return and Refund Policy",
    intro:
      "We want every {storeName} order to feel right. This page explains when items can be returned, how a return works and how refunds are paid.",
    sections: [
      section(
        "returns-window",
        "Return window",
        "<p>You can ask to return eligible items within {windowDays} days of delivery. Some products have a different window, which the product page and your order show.</p>",
      ),
      section(
        "returns-how",
        "How a return works",
        '<ol><li><p><strong>Open your order.</strong> Go to <a href="/account/orders">My orders</a>. Checked out as a guest? Sign in or create an account with your checkout email, and your orders are there.</p></li><li><p><strong>Choose the items.</strong> Select the items and quantities to return, pick a reason and add a note if it helps.</p></li><li><p><strong>Wait for review.</strong> We, or the seller, check the request against the return window and the condition of the item.</p></li><li><p><strong>Send it back.</strong> Once it is approved, your order page shows where to send it, a return label, or that nothing needs sending. Add the tracking number there.</p></li><li><p><strong>Get your refund.</strong> Once the item arrives and is inspected, the refund is issued.</p></li></ol>',
      ),
      section(
        "returns-eligible",
        "What can be returned",
        "<ul><li><p>Delivered physical products, requested within {windowDays} days of delivery.</p></li><li><p>Items in unused, clean and resaleable condition, unless they arrived damaged or faulty.</p></li><li><p>Items with their original packaging, tags, accessories and documents.</p></li><li><p>Part of an order, as long as those items have not already been returned or refunded.</p></li></ul>",
      ),
      section(
        "returns-excluded",
        "What can't be returned",
        "<ul><li><p>Digital goods, services, downloads and gift cards.</p></li><li><p>Products marked final sale. The product page and your cart say so before you pay.</p></li><li><p>Perishable, hygiene-sensitive or intimate items, and opened sealed goods, unless they are faulty.</p></li><li><p>Items damaged by misuse or missing parts.</p></li></ul>",
      ),
      section(
        "returns-refunds",
        "Refunds",
        "<p>Refunds go back to your original payment method when possible. Cash on delivery, mobile money and other manual payments are refunded by our team, and we will ask you where to send the money.</p><p>If only part of an order is returned, the refund covers those items. Shipping, taxes, discounts and fees may be adjusted to match the items returned and the condition they arrive in.</p>",
      ),
      section(
        "returns-before",
        "Before you send anything",
        "<p>Please wait for approval and the return instructions. Items sent back without approval take longer to identify and may not be refunded.</p>",
      ),
    ],
    suggestions: [
      {
        title: "Items from sellers",
        content:
          "<p>Items sold by an independent seller go back to that seller. Your order page shows where to send each item.</p>",
      },
      {
        title: "Damaged or wrong items",
        content:
          "<p>If an item arrives damaged, faulty or not as described, request a return from your order within {windowDays} days of delivery and tell us what happened. These items can be returned even if they have been opened.</p>",
      },
      {
        title: "Return statuses",
        content:
          "<ul><li><p><strong>Requested.</strong> Your request is waiting for review.</p></li><li><p><strong>Approved.</strong> The return is accepted and the instructions are on your order.</p></li><li><p><strong>In transit.</strong> The item is on its way back.</p></li><li><p><strong>Received.</strong> The item has arrived and is waiting for inspection.</p></li><li><p><strong>Refunded.</strong> The refund has been issued.</p></li></ul>",
      },
    ],
  },
  cookies: {
    title: "Cookie Policy",
    intro:
      "This policy explains how {storeName} uses cookies and similar technologies, and how you can control them.",
    sections: [
      section(
        "cookies-what",
        "What cookies are",
        "<p>Cookies are small text files a website saves in your browser. They let the store remember you as you move between pages and when you come back.</p>",
      ),
      section(
        "cookies-needed",
        "Cookies we always use",
        "<p>Some cookies are needed for the store to work. They keep you signed in, remember your cart and language, and protect checkout. These cannot be switched off.</p>",
      ),
      section(
        "cookies-analytics",
        "Analytics cookies",
        "<p>With your permission, we use analytics cookies to learn which pages are visited and how the store is used, so we can improve it.</p>",
      ),
      section(
        "cookies-marketing",
        "Marketing cookies",
        "<p>With your permission, marketing cookies let us and our advertising partners show you relevant offers on other websites and measure how well they work.</p>",
      ),
      section(
        "cookies-choices",
        "Changing your choices",
        "<p>You can change your choices at any time with the Cookie settings link at the bottom of every page. You can also delete cookies in your browser's settings.</p>",
      ),
      section(
        "cookies-changes",
        "Changes to this policy",
        "<p>We may update this policy when we change the cookies we use.</p>",
      ),
    ],
    suggestions: [
      {
        title: "Third-party cookies",
        content:
          "<p>Some cookies are set by services we use, such as payment providers, embedded videos and maps. Their own policies explain how they use them.</p>",
      },
    ],
    placeholder: {
      heading: "Cookie Policy",
      text: "Describe the cookies your site uses and why.",
    },
  },
  accessibility: {
    title: "Accessibility",
    intro:
      "We want everyone to be able to shop at {storeName}, whatever device or assistive technology they use.",
    sections: [
      section(
        "accessibility-commitment",
        "Our commitment",
        "<p>We aim to meet the Web Content Accessibility Guidelines (WCAG) 2.1 at level AA, and we keep accessibility in mind when we add new pages and features.</p>",
      ),
      section(
        "accessibility-features",
        "What we do",
        "<p>The store can be used with a keyboard and with screen readers. Images have text descriptions, text has enough contrast to read, and pages still work when you zoom in.</p>",
      ),
      section(
        "accessibility-limits",
        "Known limitations",
        "<p>Some content, such as product photos and documents supplied by sellers, may not be fully accessible yet. We are working with sellers to improve it.</p>",
      ),
      section(
        "accessibility-feedback",
        "Feedback and help",
        "<p>If something on the store is hard to use, please tell us. We will help you complete your order another way and work to fix the problem.</p>",
      ),
    ],
    suggestions: [
      {
        title: "Compatibility",
        content:
          "<p>The store is designed to work with the latest versions of major browsers and with common screen readers, such as NVDA, JAWS and VoiceOver.</p>",
      },
    ],
    placeholder: {
      heading: "Accessibility",
      text: "Share your accessibility standards and support contact details.",
    },
  },
  "affiliate-terms": {
    title: "Affiliate Program Terms",
    intro:
      "These terms apply to everyone in the {storeName} affiliate program. By applying, you agree to them.",
    sections: [
      section(
        "affiliate-joining",
        "Joining the program",
        "<p>Anyone with a customer account can apply. We review every application and may decline one without giving a reason. You must be 18 or older.</p>",
      ),
      section(
        "affiliate-earning",
        "How you earn",
        "<p>You earn a commission on orders placed through your link or code. Your rate, and how long a click still counts, are shown in your affiliate dashboard.</p>",
      ),
      section(
        "affiliate-approval",
        "When a commission is approved",
        "<p>A commission waits until the order can no longer be returned, then it is approved. If an order is cancelled, refunded or returned, its commission is removed.</p>",
      ),
      section(
        "affiliate-payouts",
        "Payouts",
        "<p>Approved commissions are paid once a month, when your balance reaches the minimum shown in your dashboard. You need a confirmed payout method, and tax details if we ask for them.</p>",
      ),
      section(
        "affiliate-rules",
        "What you must not do",
        "<ul><li><p>Buy through your own link or code.</p></li><li><p>Use misleading ads, spam or fake reviews.</p></li><li><p>Bid on our store name in search ads, or pretend to be us.</p></li></ul>",
      ),
      section(
        "affiliate-ending",
        "Leaving the program",
        "<p>You can leave at any time. We may suspend or close an affiliate account that breaks these terms, and commissions earned through a breach are not paid.</p>",
      ),
      section(
        "affiliate-changes",
        "Changes to these terms",
        "<p>We may update these terms from time to time. If you keep promoting the store after an update, you accept the new version.</p>",
      ),
    ],
    suggestions: [
      {
        title: "Coupon codes",
        content:
          "<p>Your coupon code gives shoppers the discount shown in your dashboard. An order counts for you when the shopper uses your code, even without your link.</p>",
      },
      {
        title: "Taxes",
        content:
          "<p>You are responsible for any tax due on what you earn. We may ask for your tax details before we pay you.</p>",
      },
    ],
    placeholder: {
      heading: "Affiliate Program Terms",
      text: "Add the terms an affiliate must accept here: how the commission is earned, when it is paid, and what an affiliate must not do (buying through their own link, misleading advertising, spam).",
    },
  },
};

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

function decodeEntities(value: string): string {
  return value.replace(
    /&(#x[0-9a-f]+|#\d+|[a-z]+);/gi,
    (match, entity: string) => {
      if (entity[0] === "#") {
        const code =
          entity[1] === "x" || entity[1] === "X"
            ? Number.parseInt(entity.slice(2), 16)
            : Number.parseInt(entity.slice(1), 10);
        return Number.isFinite(code) ? String.fromCodePoint(code) : match;
      }
      return ENTITIES[entity.toLowerCase()] ?? match;
    },
  );
}

/** The words of an HTML fragment, tags dropped and whitespace collapsed. */
export function legalHtmlText(html: string): string {
  return decodeEntities(html.replace(/<[^>]*>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const sameWords = (a: string, b: string) =>
  a.trim().toLowerCase() === b.trim().toLowerCase();

function cloneSections(sections: LegalPageSection[]): LegalPageSection[] {
  return sections.map((item) => ({ ...item }));
}

/** The page a fresh install shows: the starter intro and sections. */
export function getDefaultLegalPage(key: LegalPageKey): LegalPageData {
  const starter = LEGAL_STARTERS[key];
  const page = {
    title: starter.title,
    intro: starter.intro,
    sections: cloneSections(starter.sections),
    showContact: true,
    visible: true,
    updatedAt: "",
  };
  return { ...page, content: buildLegalPageHtml(page) };
}

/** What "Add section" offers besides a blank one, minus titles the page already has. */
export function legalSectionSuggestions(
  key: LegalPageKey,
  sections: readonly LegalPageSection[],
): LegalSectionSuggestion[] {
  return LEGAL_STARTERS[key].suggestions.filter(
    (suggestion) =>
      !sections.some((item) => sameWords(item.title, suggestion.title)),
  );
}

/** Empty, or still the sentence every install shipped with. */
function isUnwrittenLegacyContent(key: LegalPageKey, html: string): boolean {
  const text = legalHtmlText(html);
  if (!text) return true;
  const placeholder = LEGAL_STARTERS[key].placeholder;
  if (!placeholder) return false;
  const { heading, text: sentence } = placeholder;
  return sameWords(text, `${heading} ${sentence}`) || sameWords(text, sentence);
}

/**
 * A page written as one HTML string, as sections: each H2 opens one, its
 * text the heading's. Text before the first H2 — and under an H2 that only
 * repeats the page title, as the shipped placeholder did — becomes a section
 * with no title, shown without a heading and left out of the contents.
 * Ids are positional, so reading the same string twice gives the same ids.
 */
export function splitLegacyLegalHtml(
  html: string,
  pageTitle: string,
): LegalPageSection[] {
  const parts = html.split(/(<h2\b[^>]*>[\s\S]*?<\/h2>)/i);
  const sections: LegalPageSection[] = [];
  const push = (title: string, content: string) => {
    const body = content.trim();
    const previous = sections.at(-1);
    if (!title && previous && !previous.title) {
      previous.content += body;
      return;
    }
    if (!title && !legalHtmlText(body)) return;
    sections.push({
      id: `section-${sections.length + 1}`,
      title: title.slice(0, LEGAL_PAGE_LIMITS.sectionTitle),
      content: body,
      visible: true,
    });
  };

  push("", parts[0] ?? "");
  for (let index = 1; index < parts.length; index += 2) {
    const heading = legalHtmlText(parts[index] ?? "");
    const body = parts[index + 1] ?? "";
    push(sameWords(heading, pageTitle) ? "" : heading, body);
  }
  return sections.slice(0, LEGAL_PAGE_LIMITS.sections);
}

const SECTION_ID = /^[A-Za-z0-9_-]{1,64}$/;

function normalizeLegalSections(value: unknown[]): LegalPageSection[] {
  const seen = new Set<string>();
  return value
    .filter(isRecord)
    .slice(0, LEGAL_PAGE_LIMITS.sections)
    .map((item, index) => {
      let id =
        typeof item.id === "string" && SECTION_ID.test(item.id)
          ? item.id
          : `section-${index + 1}`;
      while (seen.has(id)) id = `${id}-${index + 1}`;
      seen.add(id);
      return {
        id,
        title:
          typeof item.title === "string"
            ? item.title.slice(0, LEGAL_PAGE_LIMITS.sectionTitle)
            : "",
        content: typeof item.content === "string" ? item.content : "",
        visible: typeof item.visible === "boolean" ? item.visible : true,
      };
    });
}

/**
 * A stored time, or "" — also for the epoch, which the affiliate terms
 * shipped with as "never saved" and no shopper should read as 1970.
 */
function isoTime(value: unknown): string {
  if (typeof value !== "string" || !value) return "";
  const time = Date.parse(value);
  return Number.isNaN(time) || time <= 0 ? "" : new Date(time).toISOString();
}

/** The visible text as one document: the intro, then each section under its heading. */
export function buildLegalPageHtml(
  page: Pick<LegalPageData, "intro" | "sections">,
): string {
  const parts: string[] = [];
  const intro = page.intro.trim();
  if (intro) parts.push(`<p>${escapeHtml(intro)}</p>`);
  for (const item of page.sections) {
    if (!item.visible) continue;
    const title = item.title.trim();
    if (title) parts.push(`<h2>${escapeHtml(title)}</h2>`);
    if (item.content.trim()) parts.push(item.content.trim());
  }
  return parts.join("");
}

export function normalizeLegalPage(
  key: LegalPageKey,
  value: unknown,
): LegalPageData {
  const source = isRecord(value) ? value : {};
  const starter = LEGAL_STARTERS[key];
  const title = typeof source.title === "string" ? source.title : starter.title;

  let intro: string;
  let sections: LegalPageSection[];
  if (Array.isArray(source.sections)) {
    intro = typeof source.intro === "string" ? source.intro : "";
    sections = normalizeLegalSections(source.sections);
  } else if (key === "returns" && isLegacyReturnPolicy(source)) {
    if (isShippedReturnPolicy(source)) {
      intro = starter.intro;
      sections = cloneSections(starter.sections);
    } else {
      const legacy = legacyReturnPolicySections(source);
      intro = legacy.intro;
      sections = legacy.sections.map((item, index) => ({
        id: `section-${index + 1}`,
        title: item.title.slice(0, LEGAL_PAGE_LIMITS.sectionTitle),
        content: item.content,
        visible: true,
      }));
    }
  } else {
    const legacy = typeof source.content === "string" ? source.content : "";
    if (isUnwrittenLegacyContent(key, legacy)) {
      intro = starter.intro;
      sections = cloneSections(starter.sections);
    } else {
      intro = "";
      sections = splitLegacyLegalHtml(legacy, title);
    }
  }

  const page = {
    title,
    intro: intro.slice(0, LEGAL_PAGE_LIMITS.intro),
    sections,
    showContact:
      typeof source.showContact === "boolean" ? source.showContact : true,
    visible: typeof source.visible === "boolean" ? source.visible : true,
    updatedAt: isoTime(source.updatedAt),
  };
  return { ...page, content: buildLegalPageHtml(page) };
}

/** Did the words a shopper reads change? Display switches do not count. */
export function legalPageTextChanged(
  before: LegalPageData,
  after: LegalPageData,
): boolean {
  const words = (page: LegalPageData) =>
    JSON.stringify([
      page.title,
      page.intro,
      page.sections.map((item) => [item.title, item.content, item.visible]),
    ]);
  return words(before) !== words(after);
}

/**
 * One save of a legal page. The derived `content` and any `updatedAt` the
 * editor sends are ignored: the server stamps the time itself, and only
 * when the text changed — switching the page or its contact block on and
 * off moves no "Updated" date.
 */
export function mergeLegalPagePatch(
  key: LegalPageKey,
  current: LegalPageData,
  patch: Record<string, unknown>,
  now: string = new Date().toISOString(),
): LegalPageData {
  const { updatedAt: _updatedAt, content: _content, ...rest } = patch;
  if ("sections" in rest && !Array.isArray(rest.sections)) delete rest.sections;
  const next = normalizeLegalPage(key, { ...current, ...rest });
  return {
    ...next,
    updatedAt: legalPageTextChanged(current, next) ? now : current.updatedAt,
  };
}

/**
 * An address for each titled section, from its words (`orders-and-payments`),
 * unique on the page. A title with no Latin letters to spell one gets its
 * place instead (`section-3`).
 */
export function legalSectionAnchors(titles: readonly string[]): string[] {
  const used = new Set<string>();
  return titles.map((title, index) => {
    const base =
      slugify(title).slice(0, 60).replace(/-$/, "") || `section-${index + 1}`;
    let anchor = base;
    for (let n = 2; used.has(anchor); n += 1) anchor = `${base}-${n}`;
    used.add(anchor);
    return anchor;
  });
}
