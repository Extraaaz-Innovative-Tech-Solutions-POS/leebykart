import * as z from "zod";
import { ValidationError } from "@/lib/api/errors";
import { OUT_OF_STOCK_DISPLAY_VALUES } from "@/lib/catalog/catalog-display";
import { CONTENT_PAGE_KEYS } from "@/lib/site-config/content-pages-config";
import {
  credentialPathsForSection,
  deleteCredentialPath,
  readCredentialPath,
  setCredentialPath,
} from "@/lib/settings/credential-fields";

/**
 * The settings sections an admin may write, and the keys each accepts.
 *
 * One zod object per section is the single source the PUT route validates
 * against, the sanitiser lists sections from, and the client type mirrors.
 * Keys are `unknown` at this level on purpose: the per-section validators and
 * the Mongoose schema decide values, this decides *shape* — an unknown key is
 * dropped (never rejected, so a stale browser tab posting an old field is
 * ignored), a non-object payload is refused. Tighten a key to a real type
 * here when its validator moves out of the route.
 */
function section<const K extends readonly string[]>(keys: K) {
  return z.object(
    Object.fromEntries(keys.map((key) => [key, z.unknown().optional()])) as {
      [Key in K[number]]: z.ZodOptional<z.ZodUnknown>;
    },
  );
}

/** An IANA time zone name ("Asia/Dhaka"), or empty for UTC. */
function isTimeZone(value: string): boolean {
  if (!value) return true;
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

const DeliveryZoneSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().trim().min(1).max(100),
    branchId: z.string().nullable().optional(),
    color: z
      .string()
      .trim()
      .regex(/^#[0-9a-fA-F]{3,8}$/)
      .optional(),
    priority: z.number().int().min(-1000).max(1000).optional(),
    // [latitude, longitude] points of a closed ring; empty when the zone is address rules only.
    polygon: z
      .array(z.tuple([z.number().min(-90).max(90), z.number().min(-180).max(180)]))
      .max(500)
      .optional(),
    states: z.array(z.string().trim().min(1).max(100)).max(100).optional(),
    cities: z.array(z.string().trim().min(1).max(100)).max(200).optional(),
    postcodes: z.array(z.string().trim().min(1).max(32)).max(500).optional(),
  })
  .refine((zone) => !zone.polygon || zone.polygon.length === 0 || zone.polygon.length >= 3, {
    message: "A zone's area needs at least three points.",
  });

const TimeOfDay = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:mm.");
const NullableCount = z.number().min(0).nullable().optional();

const RiderPayGuaranteeSchema = z.object({
  id: z.string().min(1),
  name: z.string().trim().min(1).max(100),
  days: z.array(z.number().int().min(0).max(6)).max(7),
  from: TimeOfDay,
  to: TimeOfDay,
  amount: z.number().min(0),
  conditions: z
    .object({
      minOnlineMinutes: NullableCount,
      minAcceptanceRate: z.number().min(0).max(100).nullable().optional(),
      minDeliveries: NullableCount,
      maxDeclines: NullableCount,
    })
    .optional(),
});

const RiderPayPlanSchema = z.object({
  id: z.string().min(1),
  name: z.string().trim().min(1).max(100),
  isDefault: z.boolean().optional(),
  fixed: z.number().min(0).optional(),
  commissionPercent: z.number().min(0).max(100).optional(),
  perKm: z.number().min(0).optional(),
  includedKm: z.number().min(0).optional(),
  minimum: z.number().min(0).nullable().optional(),
  maximum: z.number().min(0).nullable().optional(),
  distanceFallbackAmount: z.number().min(0).optional(),
  commissionBase: z.enum(["delivery_charge", "order_value"]).optional(),
  zoneRates: z
    .array(
      z.object({
        zoneId: z.string().min(1),
        fixed: z.number().min(0).nullable().optional(),
        commissionPercent: z.number().min(0).max(100).nullable().optional(),
        perKm: z.number().min(0).nullable().optional(),
      }),
    )
    .max(100)
    .optional(),
  failedAttemptPay: z.number().min(0).optional(),
  returnPay: z.number().min(0).optional(),
  monthlySalary: z.number().min(0).optional(),
  targets: z
    .array(
      z.object({
        id: z.string().min(1),
        period: z.enum(["day", "week", "month"]),
        deliveries: z.number().int().min(1),
        bonus: z.number().min(0),
      }),
    )
    .max(30)
    .optional(),
  guarantees: z.array(RiderPayGuaranteeSchema).max(20).optional(),
  riderFee: z
    .object({ kind: z.enum(["fixed", "share_of_delivery_fee"]), amount: z.number().min(0) })
    .nullable()
    .optional(),
});

export const SETTINGS_SECTION_SCHEMAS = {
  general: section([
    "storeName",
    "storeDescription",
    "storeEmail",
    "storePhone",
    "storeDomain",
    "storeAddress",
    "logoUrl",
    "darkModeLogoUrl",
    "faviconUrl",
    "appIconUrl",
    "defaultLanguage",
    "defaultCurrency",
    "supportedLanguages",
    "countryAvailability",
  ] as const),
  // No colours: `appearance.primaryColor` / `secondaryColor` / `accentColor`
  // mirror the LIVE theme's own key colours and only Theme settings → Colors
  // (and a theme switch) write them; a form still sending them is ignored.
  appearance: section([
    "theme",
    "presetColor",
    "customPresets",
  ] as const),
  payment: section([
    "stripe",
    "paypal",
    "razorpay",
    "paystack",
    "pesapal",
    "iotec",
    "orange_money",
    "mtn_momo",
    "sslcommerz",
    "bkash",
    "paymate",
    "cod",
    // The human check behind the card-testing guard (`lib/checkout/turnstile.ts`).
    // `attemptGateways` is deliberately absent: it is an operator's rollout
    // switch, set in the database, not a store setting.
    "turnstile",
  ] as const),
  email: section([
    "enabled",
    "smtp",
    "fromEmail",
    "fromName",
    "replyTo",
    "logRetentionDays",
  ] as const),
  sms: section([
    "enabled",
    "twilio",
    "mimsms",
    "defaultCountry",
    "includeLinks",
    "logRetentionDays",
  ] as const),
  // `taxRate` is not here: Settings → Tax writes it (lib/tax/tax-settings.ts).
  orders: section([
    "prefix",
    "freeShippingThreshold",
    "defaultShippingCost",
    "loyaltyEnabled",
    "loyaltySpendPerPoint",
    "loyaltyRedeemEnabled",
    "loyaltyPointValue",
    "loyaltyRedeemMaxPercent",
    "loyaltyRedeemMinPoints",
    "loyaltyVendorFundingEnabled",
    "loyaltyVendorSharePercent",
    "loyaltyExpiryEnabled",
    "loyaltyExpiryDays",
    "loyaltyExpiryReminderDays",
    "loyaltyTierWindowMonths",
    "loyaltyTierSilverPoints",
    "loyaltyTierGoldPoints",
    "loyaltyTierPlatinumPoints",
    "loyaltyTierSilverBonus",
    "loyaltyTierGoldBonus",
    "loyaltyTierPlatinumBonus",
    "commission",
    "returns",
  ] as const),
  // Saved whole and validated by `taxSettingsProblem` (lib/tax/tax-settings.ts).
  tax: section(["classes", "regions", "calculation", "marketplace"] as const),
  shipping: section([
    "enabled",
    "weightUnit",
    "origin",
    "delivery",
    "zones",
    "fallbackRate",
    "customs",
    "vendorShipping",
    "codCollectedBy",
    "carriers",
    "packages",
    "automation",
    "addressHold",
    "courierTrackingLinks",
  ] as const),
  // No `robotsTxt`: it had a schema field and an allow-list entry but no field
  // in the SEO tab and no reader — `app/robots.ts` builds its rules from
  // constants. Left as free text it is also a loaded gun: one stray
  // `Disallow: /` de-indexes the whole store.
  seo: section(["metaTitle", "metaDescription", "metaKeywords", "ogImage"] as const),
  /** Saved slide templates (Online Store → Sliders → save as template). */
  sliderTemplates: section(["items"] as const),
  social: section([
    "facebookUrl",
    "twitterUrl",
    "instagramUrl",
    "youtubeUrl",
    "linkedinUrl",
    "tiktokUrl",
    "share",
  ] as const),
  analytics: section([
    "googleAnalyticsId",
    "googleTagManagerId",
    "facebookPixelId",
    "tiktokPixelId",
    "plausibleDomain",
    "plausibleApiKey",
    "plausibleSelfHosted",
    "plausibleBaseUrl",
    "cookieConsent",
  ] as const).extend({
    facebookPixelId: z.string().trim().regex(/^\d*$/, "Meta Pixel ID must contain only digits").optional(),
  }),
  maintenance: section([
    "enabled",
    "title",
    "message",
    "backgroundImageUrl",
    "countdownEnabled",
    "countdownEndsAt",
    "allowedIPs",
  ] as const),
  security: section([
    "emailVerificationRequired",
    "emailVerificationForVendors",
    "twoFactorEnabled",
    "twoFactorRequiredForAdmin",
    "twoFactorRequiredForVendors",
    "twoFactorRequiredForStaff",
    "googleOAuthEnabled",
    "googleClientId",
    "googleClientSecret",
    "facebookOAuthEnabled",
    "facebookAppId",
    "facebookAppSecret",
    "sessionMaxAgeDays",
    "maxLoginAttempts",
    "lockoutDurationMinutes",
    "rateLimiting",
    "minPasswordLength",
    "requireUppercase",
    "requireNumbers",
    "requireSpecialChars",
  ] as const),
  pos: section([
    "enabled",
    "allowAdminSales",
    "allowVendorSales",
    "allowSellerSales",
    "defaultPosLocationId",
    "customize",
    "checkout",
    "orders",
    "offline",
  ] as const),
  multiVendorMode: section([
    "enabled",
    "canManageProducts",
    "canViewOrders",
    "canManageOrders",
    "canManageStoreSettings",
    "canViewAnalytics",
    "canManageDiscounts",
    "canManagePayouts",
    "canAccessPOS",
    "packPolicy",
  ] as const),
  preorder: section([
    "enabled",
    "requireVendorApproval",
    "maxLeadDays",
    "maxDepositPercent",
    "expiryGraceDays",
    "autoRelease",
    "autoReleaseDelayDays",
    "balanceChargeNoticeHours",
    "reservePercent",
    "reserveDays",
  ] as const),
  // Typed: `zones` is an array the route writes whole, past the Mongoose
  // validators, and the daily pay run reads `timeZone` straight into `Intl`.
  delivery: z.object({
    enabled: z.boolean().optional(),
    createJobs: z.enum(["processing", "manual"]).optional(),
    autoAssign: z.boolean().optional(),
    maxActiveJobsDefault: z.number().int().min(1).max(50).optional(),
    otpRequiredFor: z.enum(["cod", "all"]).optional(),
    proofPhoto: z.enum(["off", "optional", "required"]).optional(),
    attemptsBeforeReturn: z.number().int().min(1).max(10).optional(),
    cashLimit: z.number().min(0).optional(),
    roadFactor: z.number().min(1).max(3).optional(),
    riderSeesCustomerPhone: z.boolean().optional(),
    riderChat: z.boolean().optional(),
    timeZone: z.string().trim().max(64).refine(isTimeZone, { message: "Not a time zone." }).optional(),
    zones: z.array(DeliveryZoneSchema).max(100).optional(),
    dispatch: z
      .object({
        mode: z.enum(["direct", "offer"]).optional(),
        offerTimeoutSeconds: z.number().int().min(15).max(180).optional(),
        maxOfferRounds: z.number().int().min(1).max(20).optional(),
        searchRadiusKm: z.number().min(0.5).max(200).optional(),
        escalateAfterMinutes: z.number().int().min(1).max(240).optional(),
        weights: z
          .object({
            distance: z.number().min(0).max(1).optional(),
            load: z.number().min(0).max(1).optional(),
            fairness: z.number().min(0).max(1).optional(),
            acceptance: z.number().min(0).max(1).optional(),
          })
          .optional(),
        stacking: z
          .object({
            enabled: z.boolean().optional(),
            maxPerRider: z.number().int().min(1).max(10).optional(),
            windowMinutes: z.number().int().min(1).max(120).optional(),
            maxDetourKm: z.number().min(0).max(50).optional(),
          })
          .optional(),
      })
      .optional(),
  }),
  // Typed, like catalog/mobileApp above: `plans` is an array the route writes
  // with `set()`, past any Mongoose validator, so a malformed plan would
  // otherwise save and only fail the moment a job tries to use it.
  riderPay: z.object({
    plans: z.array(RiderPayPlanSchema).max(20).optional(),
    nettingDefault: z.boolean().optional(),
    payoutRequests: z
      .object({
        enabled: z.boolean().optional(),
        minimum: z.number().min(0).optional(),
        maxPerWeek: z.number().int().min(0).max(100).optional(),
      })
      .optional(),
    scheduledPayouts: z
      .object({
        frequency: z.enum(["off", "weekly", "biweekly", "monthly"]).optional(),
        minimum: z.number().min(0).optional(),
        weekday: z.number().int().min(0).max(6).optional(),
        day: z.number().int().min(1).max(28).optional(),
        cutOff: TimeOfDay.optional(),
        autoApprove: z.boolean().optional(),
      })
      .optional(),
    wallet: z.object({ minimumBalance: z.number().nullable().optional() }).optional(),
    topUps: z
      .object({
        enabled: z.boolean().optional(),
        gateways: z.array(z.string().trim().min(1).max(64)).max(20).optional(),
        minimum: z.number().min(0).optional(),
        maximum: z.number().min(0).optional(),
        presets: z.array(z.number().min(0)).max(8).optional(),
      })
      .optional(),
    tips: z
      .object({
        enabled: z.boolean().optional(),
        presets: z.array(z.number().min(0)).max(8).optional(),
        maximum: z.number().min(0).optional(),
      })
      .optional(),
  }),
  // Typed: the reminder days are read as numbers by the document sweep.
  riderOnboarding: z.object({
    enabled: z.boolean().optional(),
    sources: z
      .object({ app: z.boolean().optional(), website: z.boolean().optional(), invite: z.boolean().optional() })
      .optional(),
    reapplyAfterDays: z.number().int().min(0).max(3650).optional(),
    documentReminderDays: z.array(z.number().int().min(1).max(365)).max(6).optional(),
    documentRetentionDays: z.number().int().min(1).max(3650).optional(),
  }),
  // Typed: URLs are fetched by the server, so each must be an https address;
  // the keys are credentials (applyCredentialUpdateMarkers).
  maps: z.object({
    provider: z.enum(["osm", "google"]).optional(),
    osm: z
      .object({
        tileUrl: z.string().trim().max(500).optional(),
        routingUrl: z.string().trim().max(500).optional(),
        routingKey: z.string().max(500).nullable().optional(),
      })
      .optional(),
    google: z
      .object({
        serverKey: z.string().max(1000).nullable().optional(),
        browserKey: z.string().trim().max(500).optional(),
        trafficAware: z.boolean().optional(),
      })
      .optional(),
    deliveryPin: z.enum(["off", "optional", "required"]).optional(),
    liveTracking: z.enum(["dispatch_and_customers", "dispatch_only", "off"]).optional(),
    locationHistoryDays: z.number().int().min(1).max(365).optional(),
    style: z
      .object({
        source: z.enum(["openfreemap", "custom", "raster"]).optional(),
        styleUrl: z.string().trim().max(500).optional(),
        styleUrlDark: z.string().trim().max(500).optional(),
      })
      .optional(),
  }),
  storeCredit: z.object({
    cashChange: z
      .object({ enabled: z.boolean().optional(), maximum: z.number().min(0).optional() })
      .optional(),
  }),
  vendorConfig: section([
    "plansEnabled",
    "allowRegistration",
    "requirePlanSelection",
    "requiredDocuments",
    "defaultPlanId",
    "paymentMethods",
    "showQuoteContactToVendors",
    "showAbandonedCheckoutsToVendors",
    "abandonedOffers",
  ] as const),
  // Typed rather than `unknown`: `findOneAndUpdate` runs no Mongoose
  // validators, so the schema's `enum` would not stop an unrecognised value
  // being written — and the storefront reader normalises anything it does
  // not recognise back to "show", which would present as the switch silently
  // refusing to hold its setting.
  // The product features are typed for the same reason: a string "false"
  // would be truthy, and read back as a switch that will not turn off.
  catalog: z.object({
    outOfStockDisplay: z.enum(OUT_OF_STOCK_DISPLAY_VALUES).optional(),
    physicalProducts: z.boolean().optional(),
    digitalProducts: z.boolean().optional(),
    priceOnRequest: z.boolean().optional(),
  }),
  // Typed for the catalog's reason: the route writes with `set()` and runs no
  // Mongoose validators, and a string "false" would switch an API on.
  // Formats are checked by validateMobileAppSettings (lib/settings/mobile-app.ts).
  mobileApp: z.object({
    shop: z
      .object({
        enabled: z.boolean().optional(),
        scheme: z.string().optional(),
        ios: z
          .object({
            bundleId: z.string().optional(),
            teamId: z.string().optional(),
            appStoreUrl: z.string().optional(),
            minVersion: z.string().optional(),
            latestVersion: z.string().optional(),
          })
          .optional(),
        android: z
          .object({
            packageName: z.string().optional(),
            sha256CertFingerprints: z.array(z.string()).optional(),
            playStoreUrl: z.string().optional(),
            minVersion: z.string().optional(),
            latestVersion: z.string().optional(),
          })
          .optional(),
        allowDigitalPurchases: z.boolean().optional(),
        // A credential: "" keeps the stored token, null removes it
        // (applyCredentialUpdateMarkers).
        expoAccessToken: z.string().nullable().optional(),
      })
      .optional(),
    // The business app and the Rider app: no link files and no push token of
    // their own (push goes out with the one token above).
    biz: z
      .object({
        enabled: z.boolean().optional(),
        scheme: z.string().optional(),
        ios: z
          .object({
            bundleId: z.string().optional(),
            appStoreUrl: z.string().optional(),
            minVersion: z.string().optional(),
            latestVersion: z.string().optional(),
          })
          .optional(),
        android: z
          .object({
            packageName: z.string().optional(),
            playStoreUrl: z.string().optional(),
            minVersion: z.string().optional(),
            latestVersion: z.string().optional(),
          })
          .optional(),
      })
      .optional(),
    rider: z
      .object({
        enabled: z.boolean().optional(),
        scheme: z.string().optional(),
        // The team ID and signing fingerprints let the Rider app open the
        // store's become-a-rider links (invitations).
        ios: z
          .object({
            bundleId: z.string().optional(),
            teamId: z.string().optional(),
            appStoreUrl: z.string().optional(),
            minVersion: z.string().optional(),
            latestVersion: z.string().optional(),
          })
          .optional(),
        android: z
          .object({
            packageName: z.string().optional(),
            sha256CertFingerprints: z.array(z.string()).optional(),
            playStoreUrl: z.string().optional(),
            minVersion: z.string().optional(),
            latestVersion: z.string().optional(),
          })
          .optional(),
      })
      .optional(),
  }),
  boosting: section([
    "enabled",
    "paymentMethods",
    "placements",
    "listingSlots",
    "productPageSlots",
    "hideOutOfStock",
    "holdMinutes",
    "bookingHorizonDays",
    "maxBookingDays",
  ] as const),
  // No admin page writes this section yet (P1-3). Listed now so the shape
  // registers with the sanitiser and section-versions fingerprinting from
  // the start — see lib/affiliate/settings.ts.
  affiliate: section([
    "enabled",
    "applicationsOpen",
    "attributionWindowDays",
    "platformRate",
    "categoryRates",
    "perOrderCapByCurrency",
    "minPayoutByCurrency",
    "payoutDayOfMonth",
    "payoutMethods",
    "creditBonusPercent",
    "vendorExtra",
    "couponSiteRateFactor",
    "affiliateCoupon",
    "requireTaxInfo",
    "landing",
  ] as const),
  referral: section([
    "enabled",
    "friendDiscount",
    "rewardType",
    "rewardByCurrency",
    "rewardPoints",
    "creditExpiryDays",
    "yearlyCap",
    "referrerMinDeliveredOrders",
    "fraud",
  ] as const),
  notifications: section(["admin", "staff", "vendor", "customer"] as const),
  // The deprecated flat credential keys (accountId, endpoint, region,
  // bucketName, accessKeyId, secretAccessKey, publicUrl) are deliberately
  // absent: credentials now live under "r2"/"s3" and nothing may write back to
  // the old location. Unknown keys are dropped, so a stale browser tab posting
  // the old shape is ignored rather than rejected.
  storage: section([
    "provider",
    "r2",
    "s3",
    "minio",
    "digitalocean",
    "maxFileSizeMB",
    "maxImageSizeMB",
    "maxVideoSizeMB",
    "maxModelSizeMB",
    "allowedMimeTypes",
    "pathPrefix",
  ] as const),
  aiSalesAgent: section([
    "enabled",
    "model",
    "temperature",
    "reasoningEffort",
    "maxRecommendations",
    "monthlyTokenBudget",
    "agentName",
    "greeting",
    "tone",
    "instructions",
    "escalationMessage",
    "widget",
    "capabilities",
    "providerModels",
  ] as const),
  // The brand kit is edited on the AI tab and read by both social-export
  // routes; leaving it off this list discarded the colours and logo while
  // the tab reported success.
  aiAuthoring: section([
    "enabled",
    "provider",
    "apiKey",
    "providers",
    "textModel",
    "imageModel",
    "surfaces",
    "imageDefaults",
    "brandVoice",
    "brandKit",
    "access",
    "limits",
  ] as const),
  header: section([
    "builder",
    "layout",
    "brand",
    "colors",
    "search",
    "market",
    "mobile",
    "widgets",
    "categoryMenu",
    "collectionsMenu",
    "utilityMenu",
    "pagesMenu",
  ] as const),
  footer: section([
    // The footer AS A LAYOUT, as `header` keeps its own above. It must be
    // listed: the route REPLACES the whole footer object with the
    // normalizer's output (app/api/admin/settings/route.ts), so a key the
    // allow-list strips is not merely unsaved, it is erased from a document
    // that already had it — a merchant who built a layout and then saved
    // anything from the footer form would lose it, with a 200 back.
    "builder",
    "layout",
    "brand",
    "colors",
    "widgets",
    "contact",
    "social",
    "linkColumns",
    "copyright",
    "paymentMethods",
  ] as const),
  checkout: section(
    [
      "layout",
      "trust",
      "policyLinks",
      "contact",
      "fields",
      "orderNote",
      "customFields",
      "accounts",
      "abandonedCheckouts",
      "stockHold",
      "serviceFee",
    ] as const,
  ),
  // `version` must survive the allow-list: without it every save reads
  // back as a pre-v2 card, whose "brand" element is renamed to "seller".
  productCard: section(
    ["version", "template", "groups", "visibility", "action", "style"] as const,
  ),
  homePage: section(["sectionOrder", "sections"] as const),
  // Every built-in page (terms, privacy, …, about) plus the custom list. The
  // page editors each PUT `{ section: "contentPages", data: { about } }`, so
  // a key missing here does not fail the save — zod strips it and the route
  // reports success over an unchanged document.
  contentPages: section([...CONTENT_PAGE_KEYS, "customPages"] as const),
} as const;

type SettingsSectionKey = keyof typeof SETTINGS_SECTION_SCHEMAS;

export const SETTINGS_SECTION_KEYS = Object.keys(
  SETTINGS_SECTION_SCHEMAS,
) as SettingsSectionKey[];

export function isSettingsSection(value: unknown): value is SettingsSectionKey {
  return (
    typeof value === "string" &&
    Object.prototype.hasOwnProperty.call(SETTINGS_SECTION_SCHEMAS, value)
  );
}

/**
 * Applies a section's shape to an incoming payload: refuses anything that is
 * not an object, drops keys the section does not know, returns a fresh object
 * (the caller's payload is never mutated).
 */
export function applySectionAllowList(
  section: string,
  data: unknown,
): Record<string, unknown> {
  if (!isSettingsSection(section)) {
    throw new ValidationError(`Invalid section: ${section}`);
  }
  const parsed = SETTINGS_SECTION_SCHEMAS[section].safeParse(data);
  if (!parsed.success) {
    throw new ValidationError(`Invalid payload for section "${section}"`);
  }
  return parsed.data as Record<string, unknown>;
}

/**
 * How the admin form talks about secrets it never receives back: an empty
 * string means "leave the stored value alone" (the key is removed from the
 * update), `null` means "clear it" (the key stays, set to `undefined`, which
 * the dot-path writer turns into an unset). Anything else is a new value.
 */
export function applyCredentialUpdateMarkers(
  section: string,
  data: Record<string, unknown>,
): Record<string, unknown> {
  for (const path of credentialPathsForSection(section)) {
    const value = readCredentialPath(data, path);
    if (value === "") deleteCredentialPath(data, path);
    else if (value === null) setCredentialPath(data, path, undefined);
  }
  return data;
}
