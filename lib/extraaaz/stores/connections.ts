import "server-only";

import { randomBytes } from "node:crypto";
import { Types } from "mongoose";
import { AuthorizationError, NotFoundError, ValidationError } from "@/lib/api/errors";
import type { AuditContext } from "@/lib/audit";
import { encryptSecret } from "@/lib/auth/secret-box";
import { StoreConnection, type StoreConnectionRecord } from "@/models/network/store.model";
import { NetworkListing } from "@/models/network/catalogue.model";
import { NetworkOrganisation, type OrganisationRecord } from "@/models/network/organisation.model";
import { Vendor } from "@/models/vendor.model";
import type { NetworkViewer } from "@/lib/extraaaz/access";
import { networkAudit } from "@/lib/extraaaz/audit";
import { vendorOrgPath } from "@/lib/extraaaz/organisations";
import { sendNetworkEmail, vendorEmail } from "@/lib/extraaaz/notify";
import { scopeFilter } from "@/lib/extraaaz/tree";
import { appUrl, type StoreAdapter } from "@/lib/extraaaz/stores/adapter";
import { wooAdapter } from "@/lib/extraaaz/stores/woocommerce";
import { exchangeShopifyCode, shopifyAdapter, shopifyAppCredentials, SHOPIFY_SCOPES, tokenFields } from "@/lib/extraaaz/stores/shopify";
import { isShopDomain, normaliseSiteUrl, verifyShopifyQuery } from "@/lib/extraaaz/stores/signatures";

/** After this many failures in a row the connection is marked in error and the seller and parent are told (FR-19). */
const FAILURES_BEFORE_ALERT = 3;

export function adapterFor(platform: string): StoreAdapter {
  return platform === "shopify" ? shopifyAdapter : wooAdapter;
}

function requireSeller(viewer: NetworkViewer): string {
  if (viewer.scope.level !== "vendor" || viewer.scope.vendorKind !== "seller") {
    throw new AuthorizationError("Only a seller connects a store");
  }
  return viewer.scope.vendorId;
}

const seal = (value: string) => encryptSecret(value, "NETWORK_ENCRYPTION_KEY");

/** Public view of a connection: no credentials. */
export function redactConnection(c: StoreConnectionRecord) {
  return {
    _id: String(c._id),
    sellerVendorId: c.sellerVendorId,
    platform: c.platform,
    shopDomain: c.shopDomain,
    name: c.name,
    status: c.status,
    health: c.health,
    installedAt: c.installedAt,
    webhooks: (c.webhookIds ?? []).length,
    tokenExpiresAt: c.credentials?.expiresAt ?? null,
  };
}

export async function listConnections(viewer: NetworkViewer) {
  const rows = await StoreConnection.find({ ...scopeFilter(viewer.scope, ["sellerVendorId"]), status: { $ne: "disconnected" } })
    .sort({ createdAt: -1 })
    .limit(300)
    .lean<StoreConnectionRecord[]>();
  return rows.map(redactConnection);
}

export async function loadOwnConnection(viewer: NetworkViewer, id: string): Promise<StoreConnectionRecord> {
  if (!Types.ObjectId.isValid(id)) throw new NotFoundError("Store connection");
  const c = await StoreConnection.findOne({ _id: id, ...scopeFilter(viewer.scope, ["sellerVendorId"]) }).lean<StoreConnectionRecord>();
  if (!c) throw new NotFoundError("Store connection");
  return c;
}

/** Record the outcome of a call to a store. Never throws. */
export async function recordHealth(connectionId: Types.ObjectId | string, ok: boolean, error?: unknown) {
  try {
    if (ok) {
      await StoreConnection.updateOne(
        { _id: connectionId },
        { $set: { "health.lastSuccessAt": new Date(), "health.consecutiveFailures": 0, status: "active" } },
      );
      return;
    }
    const message = error instanceof Error ? error.message : String(error ?? "Unknown error");
    const c = await StoreConnection.findOneAndUpdate(
      { _id: connectionId },
      { $set: { "health.lastErrorAt": new Date(), "health.lastError": message.slice(0, 500) }, $inc: { "health.consecutiveFailures": 1 } },
      { new: true },
    ).lean<StoreConnectionRecord>();
    if (!c || (c.health?.consecutiveFailures ?? 0) < FAILURES_BEFORE_ALERT) return;
    const lastAlert = c.health?.alertedAt ? new Date(c.health.alertedAt).getTime() : 0;
    await StoreConnection.updateOne({ _id: c._id }, { $set: { status: "error" } });
    if (Date.now() - lastAlert < 24 * 3600_000) return;
    await StoreConnection.updateOne({ _id: c._id }, { $set: { "health.alertedAt": new Date() } });
    await alertConnectionDown(c, message);
  } catch (e) {
    console.error("Network: could not record store health", String(connectionId), e);
  }
}

async function alertConnectionDown(c: StoreConnectionRecord, message: string) {
  const vendor = await Vendor.findById(c.sellerVendorId).select("storeName").lean<{ email?: string | null; storeName?: string }>();
  if (vendor) vendor.email = await vendorEmail(c.sellerVendorId);
  const parentId = (c.orgPath ?? []).at(-1) ?? null;
  const parent = parentId ? await NetworkOrganisation.findById(parentId).select("kyc.email name").lean<OrganisationRecord>() : null;
  const body = `${vendor?.storeName ?? "A seller"}'s ${c.platform} store ${c.shopDomain} has failed ${c.health?.consecutiveFailures ?? FAILURES_BEFORE_ALERT} times in a row. Last error: ${message}`;
  const recipients = [vendor?.email, parent?.kyc?.email].filter((x): x is string => Boolean(x));
  for (const to of recipients) {
    await sendNetworkEmail({
      organisationId: parentId,
      to,
      subject: `Store connection needs attention: ${c.shopDomain}`,
      heading: "A connected store stopped syncing",
      body,
      actionLabel: "Open store connections",
      actionUrl: `${appUrl()}/network`,
      dedupeKey: `store-down:${c._id}:${new Date().toISOString().slice(0, 10)}:${to}`,
    });
  }
}

/** Wrap a store call: health is recorded either way, the error still surfaces. */
export async function withHealth<T>(c: StoreConnectionRecord, run: () => Promise<T>): Promise<T> {
  try {
    const result = await run();
    await recordHealth(c._id, true);
    return result;
  } catch (error) {
    await recordHealth(c._id, false, error);
    throw error;
  }
}

// ------------------------------------------------------------- WooCommerce

export async function connectWoo(
  viewer: NetworkViewer,
  input: { siteUrl: string; consumerKey: string; consumerSecret: string },
  context: AuditContext,
) {
  const sellerVendorId = requireSeller(viewer);
  const site = normaliseSiteUrl(input.siteUrl);
  if (!site) throw new ValidationError({ siteUrl: ["Enter the store's address, like https://shop.example.com"] });
  if (!/^ck_[a-f0-9]{20,}$/i.test(input.consumerKey.trim()) || !/^cs_[a-f0-9]{20,}$/i.test(input.consumerSecret.trim())) {
    throw new ValidationError({ consumerKey: ["Paste the REST API consumer key (ck_…) and secret (cs_…) with read/write access"] });
  }
  const seller = await vendorOrgPath(sellerVendorId);
  if (seller.suspended) throw new AuthorizationError("Your branch is suspended");
  const webhookSecret = randomBytes(24).toString("hex");
  const c = await StoreConnection.findOneAndUpdate(
    { platform: "woocommerce", shopDomain: site, sellerVendorId },
    {
      $set: {
        orgPath: seller.path,
        status: "pending",
        "credentials.key": seal(input.consumerKey.trim()),
        "credentials.secret": seal(input.consumerSecret.trim()),
        webhookSecret: seal(webhookSecret),
        createdBy: viewer.userId,
        uninstalledAt: null,
      },
    },
    { upsert: true, new: true },
  ).lean<StoreConnectionRecord>();
  const info = await withHealth(c!, () => wooAdapter.test(c!));
  const hooks = await withHealth(c!, () => wooAdapter.registerWebhooks(c!, appUrl()));
  await StoreConnection.updateOne(
    { _id: c!._id },
    { $set: { name: info.name, status: "active", webhookIds: hooks, installedAt: new Date() } },
  );
  await networkAudit(context, {
    action: "CREATE",
    resource: "storeConnection",
    resourceId: String(c!._id),
    resourceName: site,
    summary: `WooCommerce store connected (${hooks.length} webhooks)`,
  });
  return { connection: redactConnection((await StoreConnection.findById(c!._id).lean<StoreConnectionRecord>())!), webhookSecret };
}

// ----------------------------------------------------------------- Shopify

/** Begin the Shopify install: returns the shop's authorise URL. */
export async function startShopifyInstall(viewer: NetworkViewer, shop: string) {
  const sellerVendorId = requireSeller(viewer);
  const domain = shop.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  if (!isShopDomain(domain)) throw new ValidationError({ shop: ["Enter the shop's myshopify.com address"] });
  const { apiKey } = shopifyAppCredentials();
  const seller = await vendorOrgPath(sellerVendorId);
  if (seller.suspended) throw new AuthorizationError("Your branch is suspended");
  const state = randomBytes(24).toString("hex");
  await StoreConnection.findOneAndUpdate(
    { platform: "shopify", shopDomain: domain, sellerVendorId },
    { $set: { orgPath: seller.path, oauthState: state, createdBy: viewer.userId }, $setOnInsert: { status: "pending" } },
    { upsert: true },
  );
  const url = new URL(`https://${domain}/admin/oauth/authorize`);
  url.searchParams.set("client_id", apiKey);
  url.searchParams.set("scope", SHOPIFY_SCOPES);
  url.searchParams.set("redirect_uri", `${appUrl()}/api/extraaaz/shopify/callback`);
  url.searchParams.set("state", state);
  return url.toString();
}

/** The OAuth redirect: verify, exchange, subscribe webhooks. */
export async function completeShopifyInstall(params: URLSearchParams) {
  const { apiSecret } = shopifyAppCredentials();
  const shop = params.get("shop");
  if (!isShopDomain(shop)) throw new ValidationError("Unknown shop");
  if (!verifyShopifyQuery(params, apiSecret)) throw new AuthorizationError("The Shopify signature did not match");
  const state = params.get("state");
  const code = params.get("code");
  if (!state || !code) throw new ValidationError("The install link is incomplete");
  const c = await StoreConnection.findOne({ platform: "shopify", shopDomain: shop.toLowerCase(), oauthState: state })
    .select("+oauthState")
    .lean<StoreConnectionRecord>();
  if (!c) throw new AuthorizationError("This install link has expired. Start again from the network portal.");
  const token = await exchangeShopifyCode(shop, code);
  const fields = Object.fromEntries(Object.entries(tokenFields(token)).filter(([, v]) => v !== undefined));
  await StoreConnection.updateOne({ _id: c._id }, { $set: { ...fields, installedAt: new Date(), uninstalledAt: null }, $unset: { oauthState: 1 } });
  const fresh = (await StoreConnection.findById(c._id).lean<StoreConnectionRecord>())!;
  const info = await withHealth(fresh, () => shopifyAdapter.test(fresh));
  await StoreConnection.updateOne({ _id: c._id }, { $set: { name: info.name, primaryLocationId: info.primaryLocationId } });
  const withLocation = (await StoreConnection.findById(c._id).lean<StoreConnectionRecord>())!;
  const hooks = await withHealth(withLocation, () => shopifyAdapter.registerWebhooks(withLocation, appUrl()));
  await StoreConnection.updateOne({ _id: c._id }, { $set: { status: "active", webhookIds: hooks } });
  return withLocation;
}

// ------------------------------------------------------------------ common

export async function testConnection(viewer: NetworkViewer, id: string) {
  const c = await loadOwnConnection(viewer, id);
  const info = await withHealth(c, () => adapterFor(c.platform).test(c));
  return info;
}

export async function disconnect(viewer: NetworkViewer, id: string, context: AuditContext) {
  const c = await loadOwnConnection(viewer, id);
  await forgetConnection(c._id, "disconnected");
  await networkAudit(context, {
    action: "DELETE",
    resource: "storeConnection",
    resourceId: String(c._id),
    resourceName: c.shopDomain,
    summary: `${c.platform} store disconnected`,
  });
}

/** Drop the credentials and the listings' links to the store. Orders stay: they are the books. */
export async function forgetConnection(id: Types.ObjectId | string, status: "disconnected" = "disconnected") {
  await StoreConnection.updateOne(
    { _id: id },
    { $set: { status, uninstalledAt: new Date(), webhookIds: [] }, $unset: { credentials: 1, webhookSecret: 1, oauthState: 1 } },
  );
  await NetworkListing.updateMany({ "externalRefs.connectionId": id }, { $pull: { externalRefs: { connectionId: id } } });
}
