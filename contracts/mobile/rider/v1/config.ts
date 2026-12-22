import * as z from "zod";
import { ImageSet } from "./common";

/**
 * GET /config, the one route a session-less app install may call: what the
 * Rider app needs to know about the store before anybody signs in. The same for
 * everybody, so it is cached hard on the device and on the server. Shaped like
 * the business app's, with what is the Rider app's own added: whether the store
 * takes applications from the app, and how to draw its map.
 */

export const Language = z.object({
  /** The locale as it appears in the path and in the store's settings. */
  code: z.string(),
  /** The language's name in English, and in the language itself. */
  name: z.string(),
  nativeName: z.string(),
  direction: z.enum(["ltr", "rtl"]),
});
export type Language = z.infer<typeof Language>;

/** The two colours a store sets for its brand, for one theme. */
export const BrandColors = z.object({
  primary: z.string(),
  primaryForeground: z.string(),
});
export type BrandColors = z.infer<typeof BrandColors>;

/** Versions of the Rider app for one platform, set by the store's admin (Settings → Mobile app). */
export const AppRelease = z.object({
  /** Below this version the app must be updated before it can change anything. */
  minVersion: z.string().optional(),
  latestVersion: z.string().optional(),
  storeUrl: z.string().optional(),
});
export type AppRelease = z.infer<typeof AppRelease>;

/** The store's password rules, so sign-up and a password change can be checked before anything is sent. */
export const PasswordPolicy = z.object({
  minLength: z.number().int(),
  maxLength: z.number().int(),
  requireUppercase: z.boolean(),
  requireNumber: z.boolean(),
  requireSpecialCharacter: z.boolean(),
});
export type PasswordPolicy = z.infer<typeof PasswordPolicy>;

/**
 * The store's maps (module spec §11), which every map in the app draws from.
 *
 * - `osm`: raster tiles from `tileUrl`, an `{z}/{x}/{y}` template, with the
 *   `attribution` to print on the map.
 * - `google`: Google Maps' 2D Map Tiles. Create a session with
 *   `POST {google.sessionUrl}?key={google.key}` and the body
 *   `{ "mapType": "roadmap", "language": "<locale>", "region": "<country>" }`,
 *   then draw `google.tileUrl` with `?session={session}&key={google.key}`
 *   added. The key is the store's browser key, public by design and restricted
 *   at Google to the store's own apps.
 *
 * `styleUrl` and `styleUrlDark` (when the store serves them) are MapLibre style
 * documents, light and dark, that carry the store's map look; draw with them in
 * preference to `tileUrl`, which stays for older apps and as the fallback.
 *
 * `liveTracking` is the store's rule for sharing positions: with `off` the app
 * sends none (`RiderMe.tracking.enabled` says the same for this rider).
 */
export const MapsConfig = z.object({
  provider: z.enum(["osm", "google"]),
  tileUrl: z.string().optional(),
  styleUrl: z.string().optional(),
  styleUrlDark: z.string().optional(),
  attribution: z.string().optional(),
  google: z
    .object({
      key: z.string(),
      sessionUrl: z.string(),
      tileUrl: z.string(),
    })
    .optional(),
  liveTracking: z.enum(["dispatch_and_customers", "dispatch_only", "off"]),
});
export type MapsConfig = z.infer<typeof MapsConfig>;

export const Config = z.object({
  riderDeliveryEnabled: z.boolean(),
  store: z.object({
    name: z.string(),
    logo: ImageSet.optional(),
    /** The logo for a dark background, when the store uploaded one. */
    logoDark: ImageSet.optional(),
    /** The store's square mark, for a small tile where the wide `logo` would not fit. */
    icon: ImageSet.optional(),
    /** The storefront on the web. */
    websiteUrl: z.string(),
  }),
  locale: z.object({
    /** The locale this response was written in (the one in the path). */
    current: z.string(),
    default: z.string(),
    languages: z.array(Language),
  }),
  /** A store sells and pays in one currency. */
  currency: z.object({
    code: z.string(),
  }),
  theme: z.object({
    /** The theme the store opens in. */
    mode: z.enum(["light", "dark"]),
    brand: z.object({
      light: BrandColors,
      dark: BrandColors,
    }),
  }),
  /** The Rider app's versions (Settings → Mobile app → Rider app). */
  app: z.object({
    ios: AppRelease,
    android: AppRelease,
  }),
  maps: MapsConfig,
  pages: z.object({
    privacyPolicyUrl: z.string().optional(),
    termsUrl: z.string().optional(),
    /** The public page that says how to delete an account, from the app or without it. Always there: app stores ask for it. */
    accountDeletionUrl: z.string(),
  }),
  auth: z.object({
    passwordPolicy: PasswordPolicy,
    /**
     * A new account must verify its email address before it can be used. A
     * sign-up from the app still signs the person in, but every endpoint that
     * needs them answers 403 `EMAIL_NOT_VERIFIED` until the link in the email
     * is opened: after sign-up, show "check your email".
     */
    emailVerificationRequired: z.boolean(),
  }),
  applications: z.object({
    /**
     * The store takes applications to become a rider from the app (Settings →
     * Rider onboarding is on, and the app is one of its doors). Off: do not
     * show "Become a rider" on the sign-in screen. A person who already has an
     * application can still sign in, and one holding an invitation (while the
     * store's invitations are on) can still sign up and sign in with the
     * invited email: an invitation is a door of its own.
     */
    fromApp: z.boolean(),
  }),
  /**
   * Settings → Store credit → cash change: on a cash job a rider may add the
   * customer's change to their store wallet (`changeToWallet` on deliver), up to
   * `maximum` per delivery (0: no cap). Left out by an older server; read as off.
   * The server decides: its refusal wins.
   */
  cashChange: z.object({ enabled: z.boolean(), maximum: z.number() }).optional(),
  /**
   * Settings → Delivery → Rider chat: riders and customers write to each other
   * about a job (chat.ts). Off: no Chat tab, and jobs carry no `chat`. Left
   * out by an older server; read as off.
   */
  chat: z.object({ enabled: z.boolean() }).optional(),
});
export type Config = z.infer<typeof Config>;
