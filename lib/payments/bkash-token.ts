import crypto from "crypto";
import { Settings, type IBkashTokenSlot } from "@/models/settings.model";
import { GatewayApiError } from "@/lib/payments/gateway-api-error";
import {
  grantBkashToken,
  isBkashTokenRejected,
  refreshBkashToken,
  type BkashCredentials,
  type BkashToken,
} from "@/lib/payments/bkash";

/**
 * The bKash `id_token`, shared by every instance of the app.
 *
 * bKash blocks a merchant account for an hour once it grants or refreshes more
 * than two tokens in one. A token cached per process cannot keep to that: each
 * cold start, each serverless instance would mint its own, and a busy store
 * would lock itself out of bKash at its busiest. So the token lives in the
 * settings document (`payment.bkash.tokenCache.<mode>`, the Shiprocket token's
 * pattern), one per mode, and:
 *
 *  - it is used until 50 minutes into its hour, then refreshed (bKash asks
 *    for a refresh between 50 and 55 minutes) — and a token still inside its
 *    hour is used rather than minting past the limit;
 *  - minting is single-flight: an atomic lease on the slot (`claimedAt`) lets
 *    one request mint while the others wait for its token;
 *  - every grant or refresh is counted (`mints`) before it is sent, and a
 *    third in the same hour is refused here rather than sent.
 *
 * Written straight to the collection, never through a hydrated settings
 * document, and stripped from every admin payload (`credential-fields.ts`).
 */

const LIMIT_WINDOW_MS = 60 * 60 * 1000;
const MAX_MINTS_PER_WINDOW = 2;
/** Into a token's hour, when bKash wants it refreshed. */
const REFRESH_AFTER_MS = 50 * 60 * 1000;
/** Never present a token this close to bKash's own expiry. */
const EXPIRY_SKEW_MS = 60 * 1000;
/** How long one request may hold the minting lease. */
const CLAIM_LEASE_MS = 30 * 1000;
/** How long a request waits for another's token before giving up. */
const PEER_WAIT_MS = 10 * 1000;
const PEER_POLL_MS = 500;
/** Mint times kept: enough to count an hour, never a growing list. */
const MINTS_KEPT = 4;

/** Which credentials a cached token belongs to — never the secrets themselves. */
function accountOf(creds: BkashCredentials): string {
  return crypto
    .createHash("sha256")
    .update(`${creds.mode}:${creds.username}:${creds.appKey}`)
    .digest("hex")
    .slice(0, 32);
}

function slotPath(creds: BkashCredentials) {
  return `payment.bkash.tokenCache.${creds.mode}`;
}

async function readSlot(creds: BkashCredentials): Promise<IBkashTokenSlot | undefined> {
  const doc = await Settings.findOne({})
    .select(slotPath(creds))
    .lean<{ payment?: { bkash?: { tokenCache?: Record<string, IBkashTokenSlot> } } } | null>();
  return doc?.payment?.bkash?.tokenCache?.[creds.mode];
}

function recentMints(slot: IBkashTokenSlot | undefined, now: number): Date[] {
  return (slot?.mints || [])
    .map((value) => new Date(value))
    .filter((at) => now - at.getTime() < LIMIT_WINDOW_MS);
}

type Usable = { token: string; needsRefresh: boolean };

/** The slot's token, if it belongs to these credentials and is still inside its hour. */
function usableToken(
  slot: IBkashTokenSlot | undefined,
  creds: BkashCredentials,
  now: number,
): Usable | null {
  if (!slot?.idToken || slot.account !== accountOf(creds) || !slot.expiresAt) {
    return null;
  }
  const expiresAt = new Date(slot.expiresAt).getTime();
  if (!(expiresAt - EXPIRY_SKEW_MS > now)) return null;
  const issuedAt = slot.issuedAt ? new Date(slot.issuedAt).getTime() : 0;
  return { token: slot.idToken, needsRefresh: now - issuedAt >= REFRESH_AFTER_MS };
}

function tokenLimitError() {
  return new GatewayApiError(
    "bKash token limit reached: bKash allows two new tokens an hour, so this account must wait a few minutes.",
    429,
  );
}

/** One mint per account per process at a time; the lease covers the rest. */
const inFlight = new Map<string, Promise<string>>();

/**
 * A usable `id_token` for these credentials: the shared one while it is fresh,
 * otherwise a refreshed or newly granted one, within bKash's limit.
 *
 * `rejected` is a token bKash just refused: one that is still the cached one
 * is replaced, but a different one — another request already replaced it —
 * is simply used.
 */
export async function bkashIdToken(
  creds: BkashCredentials,
  options: { rejected?: string } = {},
): Promise<string> {
  const now = Date.now();
  const slot = await readSlot(creds);
  const current = usableToken(slot, creds, now);
  if (current && current.token !== options.rejected && !current.needsRefresh) {
    return current.token;
  }

  const key = `${accountOf(creds)}:${options.rejected || ""}`;
  const pending = inFlight.get(key);
  if (pending) return pending;
  const run = mintToken(creds, options.rejected).finally(() => inFlight.delete(key));
  inFlight.set(key, run);
  return run;
}

/** Whether a token for these credentials is cached and inside its hour — no call. */
export async function bkashHasCachedToken(creds: BkashCredentials): Promise<boolean> {
  return Boolean(usableToken(await readSlot(creds), creds, Date.now()));
}

async function mintToken(
  creds: BkashCredentials,
  rejected: string | undefined,
): Promise<string> {
  const path = slotPath(creds);
  const account = accountOf(creds);
  const claimTime = new Date();

  // The lease: only one request, across every instance, mints at a time.
  const claimed = await Settings.findOneAndUpdate(
    {
      $or: [
        { [`${path}.claimedAt`]: { $exists: false } },
        { [`${path}.claimedAt`]: null },
        { [`${path}.claimedAt`]: { $lt: new Date(claimTime.getTime() - CLAIM_LEASE_MS) } },
      ],
    },
    { $set: { [`${path}.claimedAt`]: claimTime } },
    { returnDocument: "after", projection: { [path]: 1 } },
  ).lean<{ payment?: { bkash?: { tokenCache?: Record<string, IBkashTokenSlot> } } } | null>();
  if (!claimed) return waitForPeerToken(creds, rejected);

  const slot = claimed.payment?.bkash?.tokenCache?.[creds.mode];
  const release = (set: Record<string, unknown> = {}) =>
    Settings.updateOne({}, { $set: { [`${path}.claimedAt`]: null, ...set } }).catch(
      (error) => console.error("Failed to release the bKash token lease:", error),
    );

  // Read again under the lease: another request may have minted meanwhile.
  const now = Date.now();
  const current = usableToken(slot, creds, now);
  if (current && current.token !== rejected && !current.needsRefresh) {
    await release();
    return current.token;
  }

  const mints = recentMints(slot?.account === account ? slot : undefined, now);
  const counted = async () => {
    if (mints.length >= MAX_MINTS_PER_WINDOW) {
      throw tokenLimitError();
    }
    mints.push(new Date());
    // Counted before it is sent: bKash counts the call, not its answer.
    await Settings.updateOne(
      {},
      { $set: { [`${path}.mints`]: mints.slice(-MINTS_KEPT), [`${path}.account`]: account } },
    );
  };

  try {
    let minted: BkashToken;
    const refreshToken = slot?.account === account ? slot.refreshToken : undefined;
    try {
      // A token still inside its hour is not worth a block of the account.
      if (mints.length >= MAX_MINTS_PER_WINDOW && current && current.token !== rejected) {
        await release();
        return current.token;
      }
      await counted();
      minted = refreshToken
        ? await refreshBkashToken(creds, refreshToken).catch(async (error) => {
            // A refresh token bKash no longer honours: grant instead, if the
            // limit allows one more.
            if (!isBkashTokenRejected(error) && !(error instanceof GatewayApiError && error.status < 500)) {
              throw error;
            }
            await counted();
            return grantBkashToken(creds);
          })
        : await grantBkashToken(creds);
    } catch (error) {
      await release({ [`${path}.mints`]: mints.slice(-MINTS_KEPT) });
      throw error;
    }

    const issuedAt = new Date();
    await Settings.updateOne(
      {},
      {
        $set: {
          [path]: {
            account,
            idToken: minted.idToken,
            refreshToken: minted.refreshToken || refreshToken,
            issuedAt,
            expiresAt: new Date(issuedAt.getTime() + minted.expiresIn * 1000),
            mints: mints.slice(-MINTS_KEPT),
            claimedAt: null,
          },
        },
      },
    );
    return minted.idToken;
  } catch (error) {
    if (error instanceof GatewayApiError && error.status === 429 && current) {
      // Over the limit with a token still inside its hour: use it.
      if (current.token !== rejected) return current.token;
    }
    throw error;
  }
}

/** Another request holds the lease: wait for the token it mints. */
async function waitForPeerToken(
  creds: BkashCredentials,
  rejected: string | undefined,
): Promise<string> {
  const deadline = Date.now() + PEER_WAIT_MS;
  let last: Usable | null = null;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, PEER_POLL_MS));
    const slot = await readSlot(creds);
    last = usableToken(slot, creds, Date.now());
    if (last && last.token !== rejected && (!last.needsRefresh || !slot?.claimedAt)) {
      return last.token;
    }
  }
  if (last && last.token !== rejected) return last.token;
  throw new GatewayApiError(
    "bKash token is being renewed by another request. Please try again.",
    503,
  );
}

/**
 * Runs one bKash call with the shared token, and once more with a fresh one
 * when bKash refuses the token itself (expired early, revoked) — never on any
 * other error, so an Execute is never repeated for a reason that reached it.
 */
export async function withBkashToken<T>(
  creds: BkashCredentials,
  call: (token: string) => Promise<T>,
): Promise<T> {
  const token = await bkashIdToken(creds);
  try {
    return await call(token);
  } catch (error) {
    if (!isBkashTokenRejected(error)) throw error;
    return call(await bkashIdToken(creds, { rejected: token }));
  }
}
