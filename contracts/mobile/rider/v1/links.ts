/**
 * The Rider app's link table: the paths that open one of its screens.
 *
 * Two kinds, kept apart:
 *
 * - `RIDER_WEB_LINK_PATTERNS`: pages of the store's website that the app opens
 *   as its own screens, with and without the language in front
 *   (`/become-a-rider`, `/en/become-a-rider`). The store serves
 *   `/.well-known/apple-app-site-association` and `/.well-known/assetlinks.json`
 *   for them once the Rider app's identity is set (Settings → Mobile app →
 *   Rider app: bundle ID and team ID, package name and signing fingerprints),
 *   so a tap on one opens the app when it is installed and the website when it
 *   is not. An invitation to apply is one: `/{language}/become-a-rider?invite={token}`,
 *   the token read by `GET /application?inviteToken=`.
 * - `RIDER_PUSH_LINK_PATTERNS`: the paths a notification carries (`data.url`,
 *   and `link` in `GET /notifications`), written `/{language}/rider/…`. They
 *   are the app's screens and exist nowhere on the website, so they are not
 *   claimed as links.
 *
 * `:name` stands for one path segment.
 */
export const RIDER_WEB_LINK_PATTERNS = ["/become-a-rider"] as const;

export const RIDER_PUSH_LINK_PATTERNS = [
  /** The job list: a job was taken off the rider, or cancelled before pickup. */
  "/rider/jobs",
  /** One job: it was assigned to the rider, or its order was cancelled while they hold the parcel. */
  "/rider/jobs/:id",
  /** A job's chat with its customer: the customer sent a message (chat.ts). */
  "/rider/jobs/:id/chat",
  /** The cash screen: the cash they hold reached their limit, or a handover was recorded. */
  "/rider/cash",
  /** Their payouts: one was requested, paid or failed. */
  "/rider/payouts",
  /** Their application: it moved, or the store asks for changes. */
  "/rider/application",
  /** Their documents: one is about to expire, has expired, or a renewal was decided. */
  "/rider/documents",
] as const;
