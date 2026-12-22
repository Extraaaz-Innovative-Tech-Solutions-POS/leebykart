/**
 * GET /config: what the app needs to know about the store before it shows
 * anything. The same for every shopper, so it is cached hard on the device.
 */
import * as z from "zod";

import { ImageSet, PaymentProtection } from "./common";
import { PasswordPolicy } from "./me";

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

/** Versions of the app for one platform, set by the store's admin. */
export const AppRelease = z.object({
  /** Below this version the app must be updated before it can be used. */
  minVersion: z.string().optional(),
  latestVersion: z.string().optional(),
  storeUrl: z.string().optional(),
});
export type AppRelease = z.infer<typeof AppRelease>;

export const Config = z.object({
  store: z.object({
    name: z.string(),
    logo: ImageSet.optional(),
    /** The logo for a dark background, when the store uploaded one. */
    logoDark: ImageSet.optional(),
    /**
     * The store's square mark (its installed-app icon, else its favicon), for
     * a round avatar where the wide `logo` would not fit. Left out when the
     * store set neither: the app falls back to the name's first letter.
     */
    icon: ImageSet.optional(),
    /** The storefront on the web, for pages the app opens in a browser. */
    websiteUrl: z.string(),
  }),
  locale: z.object({
    /** The locale this response was written in (the one in the path). */
    current: z.string(),
    default: z.string(),
    languages: z.array(Language),
  }),
  /** A store sells in one currency. */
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
    /**
     * The colours the store set for the app's design tokens (Online Store →
     * Mobile App → Themes), per theme, by token name (`surface`,
     * `surface-alt`, `link` …) as `#rrggbb`. Applied over `brand`; a token
     * left out keeps the app's own colour. Absent when none are set.
     */
    colors: z
      .object({
        light: z.record(z.string(), z.string()),
        dark: z.record(z.string(), z.string()),
      })
      .optional(),
  }),
  /**
   * How the store arranged the app's navigation (Online Store → Mobile App →
   * Navigation). Absent until it has: the app keeps its own layout. The app
   * checks it (at most five tabs, Home and Account always there) and drops a
   * destination it does not know, so a new one is an additive change.
   */
  layout: z
    .object({
      /** The tab bar, in order. */
      tabs: z.array(z.object({ destination: z.string() })),
    })
    .optional(),
  features: z.object({
    multiVendor: z.boolean(),
    wishlist: z.boolean(),
    reviews: z.boolean(),
    guestCheckout: z.boolean(),
    /**
     * Products may be sold by quote ("Request a quote"): offer the shopper's
     * quotes (GET /me/quotes). A store that switches it off keeps the quotes
     * already sent; they stay reachable by their links.
     */
    quotes: z.boolean(),
    /**
     * Products may be sold as pre-orders: offer the shopper's pre-orders
     * (GET /orders with `preOrders`). Pre-orders already placed stay
     * reachable by their links when it is switched off.
     */
    preOrders: z.boolean(),
    /**
     * The store runs loyalty points: offer the shopper's points (GET
     * /me/loyalty) and spending them at checkout. Off, nobody earns or spends
     * points and /me/loyalty says `enabled: false`; balances are kept for when
     * it is switched on again.
     */
    loyalty: z.boolean(),
  }),
  /**
   * The store's maps (module spec §11), which every map in the app draws from:
   * OpenStreetMap's tiles (`tileUrl`, with the `attribution` to print) or
   * Google Maps (`googleBrowserKey`, restricted to the store's own apps and
   * domains at Google). `deliveryPin` says whether checkout asks for the
   * pin on the map (`required`: an order a store rider will carry is refused
   * without one), `liveTracking` whether the shopper can follow their rider.
   * Both are `off` while the store's rider delivery is off.
   */
  maps: z.object({
    provider: z.enum(["osm", "google"]),
    tileUrl: z.string().optional(),
    /** MapLibre style documents, light and dark, with the store's map look; preferred over `tileUrl`, which stays as the fallback. */
    styleUrl: z.string().optional(),
    styleUrlDark: z.string().optional(),
    attribution: z.string().optional(),
    googleBrowserKey: z.string().optional(),
    deliveryPin: z.enum(["off", "optional", "required"]),
    liveTracking: z.enum(["dispatch_and_customers", "dispatch_only", "off"]),
  }),
  app: z.object({
    ios: AppRelease,
    android: AppRelease,
  }),
  /**
   * The store's payment protection for the cart, under its checkout button.
   * Absent when the store does not show it in the cart. A product's own is
   * on its detail (`ProductDetail.protection`), the checkout's on the quote.
   */
  protection: PaymentProtection.optional(),
  pages: z.object({
    privacyPolicyUrl: z.string().optional(),
    termsUrl: z.string().optional(),
    /**
     * The public page that says how to delete an account, from the app or
     * without it. Always there: app stores ask for it.
     */
    accountDeletionUrl: z.string(),
  }),
  auth: z.object({
    /**
     * The store's password rules, so sign-up and a password change can be
     * checked before anything is sent.
     */
    passwordPolicy: PasswordPolicy,
    /**
     * A new account must verify its email address before it can be used.
     * Sign-up still signs the shopper in, but every endpoint that needs them
     * answers 403 `EMAIL_NOT_VERIFIED` until the link in the email is opened
     * (endpoints a guest may use treat them as signed out meanwhile): after
     * sign-up, show "check your email" instead of the account.
     */
    emailVerificationRequired: z.boolean(),
    /**
     * Present while the store has "Continue with Google" on. The app signs
     * the shopper in with the phone's Google SDK, configured with
     * `webClientId` (the store's own Google OAuth client: public, it is in
     * every Google sign-in URL), and posts the ID token it gets to the auth
     * server: `POST /api/auth/sign-in/social` with
     * `{ provider: "google", idToken: { token } }`. The store accepts a token
     * only when its audience is this client. The answer is a session, as
     * after email sign-in. Absent: no Google button.
     */
    google: z
      .object({
        webClientId: z.string(),
      })
      .optional(),
  }),
});
export type Config = z.infer<typeof Config>;
