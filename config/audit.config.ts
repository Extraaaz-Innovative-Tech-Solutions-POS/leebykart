/**
 * The audit log's vocabulary: what can be done, and to what.
 *
 * Runtime-free, like the rest of `config/`, so the Activity Log's filters and
 * badges can name an action without pulling mongoose into a client bundle.
 * `models/audit-log.model.ts` builds its schema enums from these lists and
 * re-exports them, so the schema, the TypeScript unions and the filters cannot
 * drift apart — the action list used to be written out twice, and only the
 * mongoose copy was enforced at write time.
 */

export const AUDIT_ACTIONS = [
  "CREATE",
  "UPDATE",
  "DELETE",
  "LOGIN",
  "LOGOUT",
  "LOGIN_FAILED",
  "PASSWORD_CHANGE",
  "PASSWORD_RESET",
  /** Two-factor sign-in turned on or off, or its backup codes regenerated. */
  "TWO_FACTOR_CHANGE",
  "SETTINGS_CHANGE",
  "STATUS_CHANGE",
  /**
   * A status moved somewhere the workflow does not allow — an admin correcting
   * a misclick. Deliberately its own action rather than a `STATUS_CHANGE` with
   * a note: "who has been overriding the state machine, and why" is a question
   * a compliance reviewer asks directly, and it should be a filter, not a
   * search through the summaries of every ordinary transition.
   */
  "STATUS_OVERRIDE",
  "ROLE_CHANGE",
  "PERMISSION_CHANGE",
  "APPROVAL",
  "REJECTION",
  "SUSPENSION",
  "PAYMENT",
  "REFUND",
  "EXPORT",
  "BULK_ACTION",
  /** A team invitation emailed — by an admin or by a vendor. */
  "INVITE_SENT",
  /**
   * Taking back a reward already given, after the fact (a referral found to
   * be fraud once its credit or points had already landed). Its own action
   * rather than `REJECTION` — that is a referral never rewarded in the first
   * place, and "who clawed back what, after it was already paid" is its own
   * compliance question.
   */
  "REVOKE",
  /**
   * A request a member of the team was refused: a page their role does not
   * reach, a permission they may not give, a member above them
   * (lib/access/access-denied-audit.ts). Written with `success: false`.
   */
  "ACCESS_DENIED",
  /** Delivery v2: a rider's delivery profile edited (by the rider, or an admin). */
  "RIDER_PROFILE_UPDATED",
  /** Delivery v2: a rider went on, off or on a break (duty), or was taken off by a document or a deactivation. */
  "RIDER_DUTY_CHANGED",
  /** Delivery v2: a job was offered to a rider. */
  "OFFER_OFFERED",
  /** Delivery v2: a rider accepted an offer. */
  "OFFER_ACCEPTED",
  /** Delivery v2: a rider declined an offer. */
  "OFFER_DECLINED",
  /** Delivery v2: an offer ran out of time unanswered. */
  "OFFER_EXPIRED",
  /** Delivery v2: a rider started an online top-up of their wallet. */
  "TOP_UP_STARTED",
  /** Delivery v2: an online top-up was captured and posted. */
  "TOP_UP_PAID",
  /** Delivery v2: an admin recorded a top-up received another way. */
  "TOP_UP_RECORDED",
  /** Delivery v2: a top-up was refunded or never settled, and its entry put back. */
  "TOP_UP_REVERSED",
  /** Delivery v2: the pay plan charged a rider its per-job commission. */
  "COMMISSION_CHARGED",
  /** Delivery v2: a minimum guarantee made up a rider's shortfall for a window. */
  "GUARANTEE_PAID",
  /** Delivery v2: cash change from a delivery was added to a customer's store credit. */
  "CASH_CHANGE_ISSUED",
  /** Delivery v2: a rider asked for a payout. */
  "PAYOUT_REQUESTED",
] as const;

/** Types of actions that can be audited. */
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

export const AUDIT_RESOURCES = [
  "user",
  "vendor",
  "product",
  "order",
  "coupon",
  "category",
  "settings",
  "session",
  "payment",
  "refund",
  "inventory",
  "location",
  /** A stock transfer between two locations — created, shipped, received. */
  "transfer",
  "collection",
  "review",
  "vendorPlan",
  "vendorOnboardingTemplate",
  "boostPosition",
  "boostCampaign",
  "vendorSubscription",
  "expense",
  "fiscalPeriod",
  "storePage",
  /** A stored file deleted from the Media Library, by its storage key. */
  "media",
  /**
   * A hand-entered ledger correction. The only write in finance with no source
   * document standing behind it, which is exactly why it has to be auditable:
   * the audit row is the record of who decided a balance was wrong.
   */
  "ledgerAdjustment",
  /** A payout to a vendor — created, then moved through its statuses. */
  "payout",
  /** Store credit issued to a customer by hand. */
  "storeCredit",
  /** A chat channel (WhatsApp, Messenger, Instagram, Telegram) connected to an inbox. */
  "messagingChannel",
  /** Commission a vendor owes the platform on sales they collected themselves. */
  "commissionInvoice",
  /** A customer's quote request, and the price an admin offers for it. */
  "quote",
  "brand",
  /** A reusable variant option set (size, colour) shared across products. */
  "globalVariant",
  /** A storefront hero slider. */
  "slider",
  /** A storefront popup or bar (Online Store → Campaign Banner). */
  "campaignBanner",
  /** A printable design: an online invoice, a POS receipt or a courier sticker (Settings → Invoice Settings). */
  "invoiceTemplate",
  /** A storefront navigation menu. */
  "menu",
  "blogPost",
  /** A blog category: a name and a slug that every post in it is filed under. */
  "blogCategory",
  /** A team role (models/team-role.model.ts) — created, its permissions changed, deleted. */
  "teamRole",
  /** A rider delivery job: an OTP override, a corrected distance or pin, a confirmed return. */
  "deliveryJob",
  /** A rider's delivery profile: branches, zones, limits, pay plan, access. */
  "rider",
  /** A rider's wallet: a bonus, a deduction, a written-off cash shortage, cash received. */
  "riderWallet",
  /** A payout to a rider — requested, approved, paid, failed, cancelled. */
  "riderPayout",
  /** An application to become a rider, and the decision on it. */
  "riderApplication",
  /** A rider's document, and the review of a renewal. */
  "riderDocument",
  /** An invitation to apply as a rider. */
  "riderInvite",
  /** A top-up of a rider's wallet — started online, or recorded by an admin. */
  "riderTopUp",
  /** A job offered to a rider, and the answer. */
  "deliveryOffer",
  /** An affiliate application decided (approve/reject/suspend/ban/reinstate), its custom rate changed, or its tax/KYC submission verified or rejected. */
  "affiliate",
  /** A referred friend's row (Refer & Earn) — reviewed, approved or denied from the Referrals queue, or revoked after a reward. */
  "referral",
  /** A franchise or distributor in the Extraaaz network: created, KYC decided, suspended, branded. */
  "networkOrganisation",
  /** A network commission plan: drafted, versioned, activated, assigned. */
  "networkCommissionPlan",
  /** A network wallet withdrawal: requested, approved, paid, rejected. */
  "networkWithdrawal",
  /** A seller's catalogue listing, its price, and the floors it must clear. */
  "networkListing",
  /** A supplier product offered to the network: base price, GST, floor, visibility. */
  "networkCatalogueItem",
  /** A product a seller asked for that nobody lists yet: the sourcing queue. */
  "networkUnlistedRequest",
  /** A seller's WooCommerce or Shopify connection. */
  "storeConnection",
  /** A network order: allocated, shipped, NDR worked, RTO received, COD remitted. */
  "networkOrder",
  /** A manufacturing RFQ through quote, sample, purchase order and dispatch. */
  "networkRfq",
  /** A support ticket moving up the network tree. */
  "networkTicket",
] as const;

/** Types of resources that can be audited. */
export type AuditResource = (typeof AUDIT_RESOURCES)[number];
