/**
 * The link table: which paths of the storefront on the web the app opens as
 * its own screens.
 *
 * A push notification, a universal link and a home block all carry a web path
 * (with or without the locale in front). The app's screens use the same paths
 * as the website, so a path in this list opens as it is; any other path opens
 * in a browser.
 *
 * `:name` stands for one path segment.
 *
 * The list grows with the app's screens.
 */
export const APP_LINK_PATTERNS = [
  "/",
  "/products",
  "/products/:slug",
  "/categories",
  "/categories/:slug",
  "/brands",
  "/brands/:slug",
  "/collections",
  "/collections/:slug",
  "/vendors",
  "/vendors/:slug",
  "/cart",
  "/track-order",
  "/account",
  "/account/profile",
  /** The chat: `?conversation={id}` names one (chat.ts). */
  "/account/inbox",
  /** Order and return notifications link here (orders.ts). */
  "/account/orders",
  /** The orders with a pre-order in them (GET /orders with `preOrders`). */
  "/account/orders/:id",
  "/account/notifications",
  "/account/wishlist",
  "/account/addresses",
  "/account/preferences",
  "/account/security",
  "/login",
  /** The store's own pages (content.ts). */
  "/privacy",
  "/terms",
  "/cookies",
  "/accessibility",
  "/faq",
  "/about",
  "/contact",
  /** The return policy (GET /return-policy). */
  "/returns",
  "/pages/:handle",
  /** The blog: `?category=` and `?tag=` narrow the list. */
  "/blog",
  "/blog/:slug",
  /** The comparison: `?products=a,b` names the products, as on the website (compare.ts). */
  "/compare",
  /**
   * How to delete an account, public on the website. In the app a signed-in
   * shopper lands on the delete-account screen, a guest on a page that says how.
   */
  "/account-deletion",
  /** Additional native shopper screens; query strings are preserved by the client. */
  "/search",
  "/register",
  "/forgot-password",
  "/checkout",
  "/sell",
  "/account/inbox/:id",
  "/account/tracking",
  "/account/orders/pre-orders",
  "/account/orders/:id/tracking",
  "/account/orders/:id/rider-chat/:jobId",
  "/account/addresses/new",
  "/account/addresses/:id",
  "/account/security/password",
  "/account/security/delete",
  "/account/security/two-factor",
  "/account/security/sessions",
  "/account/settings",
  "/account/settings/language",
  "/account/returns",
  "/account/returns/:id",
  "/account/returns/request/:orderId",
  "/account/reviews",
  "/account/promos",
  "/account/help",
  "/account/quotes",
  "/account/wallet",
  "/account/points",
  "/account/refer",
  "/account/affiliate",
  "/account/affiliate/apply",
  "/products/:slug/description",
  "/products/:slug/specification",
  "/products/:slug/reviews",
  "/products/:slug/write-review",
] as const;

export type AppLinkPattern = (typeof APP_LINK_PATTERNS)[number];
