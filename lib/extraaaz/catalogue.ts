import "server-only";

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { Types } from "mongoose";
import { AuthenticationError, AuthorizationError, ConflictError, NotFoundError, ValidationError } from "@/lib/api/errors";
import type { AuditContext } from "@/lib/audit";
import { Product } from "@/models/product.model";
import { Vendor } from "@/models/vendor.model";
import {
  NetworkCatalogueItem,
  NetworkListing,
  NetworkUnlistedRequest,
  type CatalogueItemRecord,
  type ListingRecord,
  type UnlistedRequestRecord,
} from "@/models/network/catalogue.model";
import { NetworkOrganisation, type OrganisationRecord } from "@/models/network/organisation.model";
import type { NetworkViewer } from "@/lib/extraaaz/access";
import { networkAudit } from "@/lib/extraaaz/audit";
import { resolveRates } from "@/lib/extraaaz/commission";
import { planForOrganisation, planRules } from "@/lib/extraaaz/commission-plans";
import { vendorOrgPath } from "@/lib/extraaaz/organisations";
import { DEFAULT_PRICE_FLOOR_MARKUP_BP, GST } from "@/lib/extraaaz/policy";
import { allowedCategories, assertListingPrice, priceFloorPaise, PriceRuleError, visibleTo } from "@/lib/extraaaz/pricing";
import { profitAt, suggestPrice } from "@/lib/extraaaz/ai-rules";
import { scopeFilter } from "@/lib/extraaaz/tree";

const toPaise = (major: number | null | undefined) => Math.round((major ?? 0) * 100);

type ProductLean = {
  _id: Types.ObjectId;
  vendorId: Types.ObjectId;
  name: string;
  slug?: string;
  sku?: string;
  price: number;
  cost?: number;
  stock: number;
  images?: string[];
  category?: Types.ObjectId;
  categories?: Types.ObjectId[];
  taxRate?: number;
  status?: string;
  shipping?: { weight?: number; hsCode?: string };
  variants?: Array<{ _id?: unknown; sku?: string; stock?: number; price?: number }>;
  locationInventory?: Array<{ locationId: unknown; quantity?: number }>;
};

function productStock(p: Pick<ProductLean, "stock" | "variants">) {
  if (p.variants?.length) return p.variants.reduce((s, v) => s + (v.stock ?? 0), 0);
  return p.stock ?? 0;
}

async function requireSupplierOrPlatform(viewer: NetworkViewer, supplierVendorId: string) {
  if (viewer.scope.level === "platform") return;
  if (viewer.scope.level === "vendor" && viewer.scope.vendorKind === "supplier" && viewer.scope.vendorId === supplierVendorId) return;
  throw new AuthorizationError("Only the supplier or the platform manages this catalogue item");
}

type RatedItem = Pick<CatalogueItemRecord, "categoryIds" | "supplierVendorId" | "basePricePaise">;

/**
 * Everything about a seller's branch that its rates depend on, read once:
 * `ratesFor` then prices any number of items without another query.
 */
async function sellerRateContext(sellerVendorId: string) {
  const seller = await vendorOrgPath(sellerVendorId);
  const orgs = seller.path.length
    ? await NetworkOrganisation.find({ _id: { $in: seller.path } })
        .select("kind rateBp commissionPlanId path catalogueCategoryIds")
        .lean<OrganisationRecord[]>()
    : [];
  const franchise = orgs.find((o) => o.kind === "franchise");
  const distributor = orgs.find((o) => o.kind === "distributor");
  const nearest = [...orgs].sort((a, b) => b.path.length - a.path.length)[0] ?? null;
  const rules = planRules(await planForOrganisation(nearest));
  const chain = [...orgs].sort((a, b) => a.path.length - b.path.length).map((o) => o.catalogueCategoryIds ?? []);
  return {
    path: seller.path,
    suspended: seller.suspended,
    categories: allowedCategories(chain),
    ratesFor(item: RatedItem) {
      const rates = resolveRates(
        rules,
        { linePaise: item.basePricePaise, categoryIds: item.categoryIds ?? [], supplierVendorId: item.supplierVendorId },
        { franchiseRateBp: franchise?.rateBp ?? null, distributorRateBp: distributor?.rateBp ?? null },
      );
      return { ...rates, franchiseBp: franchise ? rates.franchiseBp : 0, distributorBp: distributor ? rates.distributorBp : 0 };
    },
  };
}

/** The rates a seller's sales split at: the plan on its branch, with each tier's own rate. */
async function sellerRates(sellerVendorId: string, item: RatedItem) {
  const context = await sellerRateContext(sellerVendorId);
  return { rates: context.ratesFor(item), path: context.path, suspended: context.suspended, categories: context.categories };
}

function floorForRates(item: Pick<CatalogueItemRecord, "floorPaise" | "basePricePaise" | "gstRateBp">, rates: ReturnType<typeof resolveRates>) {
  return Math.max(
    item.floorPaise,
    priceFloorPaise({ basePricePaise: item.basePricePaise, gstRateBp: item.gstRateBp, markupBp: DEFAULT_PRICE_FLOOR_MARKUP_BP, rates }),
  );
}

// ---------------------------------------------------------------- catalogue

export interface CatalogueItemInput {
  productId: string;
  basePricePaise?: number;
  gstRateBp?: number;
  hsn?: string;
  ceilingPaise?: number | null;
  weightGrams?: number;
  visibility?: { mode: "all" | "only" | "except"; organisationIds: string[] };
  active?: boolean;
}

/** Offer a supplier product to the network, or change its terms. */
export async function upsertCatalogueItem(viewer: NetworkViewer, input: CatalogueItemInput, context: AuditContext) {
  if (!Types.ObjectId.isValid(input.productId)) throw new NotFoundError("Product");
  const product = await Product.findById(input.productId)
    .select("vendorId name price cost taxRate category categories shipping")
    .lean<ProductLean>();
  if (!product) throw new NotFoundError("Product");
  const supplierVendorId = String(product.vendorId);
  const supplier = await Vendor.findById(supplierVendorId).select("network.kind").lean<{ network?: { kind?: string } }>();
  if (supplier?.network?.kind !== "supplier") {
    throw new ValidationError("Only a network supplier's products can enter the catalogue");
  }
  await requireSupplierOrPlatform(viewer, supplierVendorId);

  const basePricePaise = input.basePricePaise ?? toPaise(product.cost ?? product.price);
  const gstRateBp = input.gstRateBp ?? (product.taxRate != null ? Math.round(product.taxRate * 100) : GST.defaultRateBp);
  const categoryIds = [product.category, ...(product.categories ?? [])].filter(Boolean).map(String);
  const plan = await planForOrganisation(null);
  const base = planRules(plan).base;
  const floorPaise = priceFloorPaise({ basePricePaise, gstRateBp, markupBp: DEFAULT_PRICE_FLOOR_MARKUP_BP, rates: base });
  if (input.ceilingPaise != null && input.ceilingPaise < floorPaise) {
    throw new ValidationError({ ceilingPaise: ["The MRP is under the price floor"] });
  }
  const set = {
    supplierVendorId,
    basePricePaise,
    gstRateBp,
    hsn: input.hsn ?? product.shipping?.hsCode ?? undefined,
    floorPaise,
    ceilingPaise: input.ceilingPaise ?? null,
    categoryIds: [...new Set(categoryIds)],
    weightGrams: input.weightGrams ?? (product.shipping?.weight ? Math.round(product.shipping.weight * 1000) : 500),
    ...(input.visibility ? { visibility: input.visibility } : {}),
    ...(input.active != null ? { active: input.active } : {}),
  };
  const item = await NetworkCatalogueItem.findOneAndUpdate(
    { productId: product._id },
    { $set: set, $setOnInsert: { productId: product._id } },
    { upsert: true, new: true },
  ).lean<CatalogueItemRecord>();
  await networkAudit(context, {
    action: "UPDATE",
    resource: "networkCatalogueItem",
    resourceId: String(item!._id),
    resourceName: product.name,
    summary: `Catalogue terms: base ₹${(basePricePaise / 100).toFixed(2)}, GST ${gstRateBp / 100}%, floor ₹${(floorPaise / 100).toFixed(2)}`,
    after: set,
  });
  // A changed base can put existing listings under their floor: pause them, never reprice silently.
  if (input.basePricePaise != null) await pauseListingsUnderFloor(item!);
  return item!;
}

async function pauseListingsUnderFloor(item: CatalogueItemRecord) {
  const listings = await NetworkListing.find({ catalogueItemId: item._id, status: "published" }).lean<ListingRecord[]>();
  for (const listing of listings) {
    const { rates } = await sellerRates(listing.sellerVendorId, item);
    const floor = floorForRates(item, rates);
    if (listing.pricePaise < floor) {
      await NetworkListing.updateOne({ _id: listing._id }, { $set: { status: "paused" } });
      if (listing.storefrontProductId) await Product.updateOne({ _id: listing.storefrontProductId }, { $set: { status: "draft" } });
    }
  }
}

export interface CatalogueRow {
  _id: string;
  productId: string;
  name: string;
  image: string | null;
  sku: string | null;
  stock: number;
  supplierVendorId: string;
  supplierName: string;
  basePricePaise: number;
  gstRateBp: number;
  floorPaise: number;
  ceilingPaise: number | null;
  categoryIds: string[];
  visibility: { mode: string; organisationIds: string[] };
  active: boolean;
  addedAt: string | null;
  listing?: {
    _id: string;
    pricePaise: number;
    status: string;
    storefront: boolean;
    /** The storefront copy's slug, for the seller's share link. */
    storefrontSlug: string | null;
  } | null;
  /** For a seller: their own lowest price, a suggested shelf price, and what each leaves them. */
  seller?: {
    floorPaise: number;
    suggestedPricePaise: number;
    earnAtSuggestedPaise: number | null;
    earnAtListingPaise: number | null;
    rates: ReturnType<typeof resolveRates>;
  } | null;
}

/** What the viewer may see and list (FR-8). A seller sees its own floor and listing beside each item. */
export async function listCatalogue(viewer: NetworkViewer, filters: { search?: string; categoryId?: string } = {}): Promise<CatalogueRow[]> {
  const query: Record<string, unknown> = {};
  if (viewer.scope.level === "vendor" && viewer.scope.vendorKind === "supplier") query.supplierVendorId = viewer.scope.vendorId;
  else if (viewer.scope.level !== "platform") query.active = true;
  if (filters.categoryId) query.categoryIds = filters.categoryId;
  const items = await NetworkCatalogueItem.find(query).sort({ updatedAt: -1 }).limit(1000).lean<CatalogueItemRecord[]>();

  let path: string[] = [];
  let categories: Set<string> | null = null;
  let sellerId: string | null = null;
  let sellerContext: Awaited<ReturnType<typeof sellerRateContext>> | null = null;
  if (viewer.scope.level === "vendor" && viewer.scope.vendorKind === "seller") {
    sellerId = viewer.scope.vendorId;
    sellerContext = await sellerRateContext(sellerId);
    path = sellerContext.path;
    categories = sellerContext.categories;
  } else if (viewer.scope.level === "organisation" && viewer.organisation) {
    path = [...viewer.organisation.path.map(String), String(viewer.organisation._id)];
  }
  const visible = items.filter((item) => {
    if (viewer.scope.level === "platform" || (viewer.scope.level === "vendor" && viewer.scope.vendorKind === "supplier")) return true;
    if (!visibleTo(item.visibility, path)) return false;
    if (categories && !(item.categoryIds ?? []).some((c) => categories!.has(String(c)))) return false;
    return true;
  });

  const products = await Product.find({ _id: { $in: visible.map((i) => i.productId) } })
    .select("name images sku stock variants.stock")
    .lean<ProductLean[]>();
  const byProduct = new Map(products.map((p) => [String(p._id), p]));
  const suppliers = await Vendor.find({ _id: { $in: [...new Set(visible.map((i) => i.supplierVendorId))] } })
    .select("storeName")
    .lean<Array<{ _id: Types.ObjectId; storeName: string }>>();
  const supplierName = new Map(suppliers.map((s) => [String(s._id), s.storeName]));
  const listings = sellerId
    ? await NetworkListing.find({ sellerVendorId: sellerId, catalogueItemId: { $in: visible.map((i) => i._id) } }).lean<ListingRecord[]>()
    : [];
  const listingByItem = new Map(listings.map((l) => [String(l.catalogueItemId), l]));
  const copyIds = listings.map((l) => l.storefrontProductId).filter(Boolean);
  const copies = copyIds.length
    ? await Product.find({ _id: { $in: copyIds } }).select("slug").lean<Array<{ _id: Types.ObjectId; slug?: string }>>()
    : [];
  const slugByCopy = new Map(copies.map((c) => [String(c._id), c.slug ?? null]));
  const search = filters.search?.toLowerCase().trim();

  const sellerTerms = (item: CatalogueItemRecord, listing: ListingRecord | undefined): CatalogueRow["seller"] => {
    if (!sellerContext) return null;
    const rates = sellerContext.ratesFor(item);
    const floorPaise = floorForRates(item, rates);
    const suggestedPricePaise = suggestPrice({ floorPaise, ceilingPaise: item.ceilingPaise, recentPricesPaise: [] }).pricePaise;
    const earn = (pricePaise: number) => {
      const profit = profitAt({ pricePaise, basePricePaise: item.basePricePaise, gstRateBp: item.gstRateBp, rates, hasFranchise: true, hasDistributor: true });
      return profit.ok ? profit.sellerPaise : null;
    };
    return {
      floorPaise,
      suggestedPricePaise,
      earnAtSuggestedPaise: earn(suggestedPricePaise),
      earnAtListingPaise: listing ? earn(listing.pricePaise) : null,
      rates,
    };
  };

  return visible
    .map((item) => {
      const p = byProduct.get(String(item.productId));
      const listing = listingByItem.get(String(item._id));
      return {
        _id: String(item._id),
        productId: String(item.productId),
        name: p?.name ?? "(removed product)",
        image: p?.images?.[0] ?? null,
        sku: p?.sku ?? null,
        stock: p ? productStock(p) : 0,
        supplierVendorId: item.supplierVendorId,
        supplierName: supplierName.get(item.supplierVendorId) ?? "",
        basePricePaise: item.basePricePaise,
        gstRateBp: item.gstRateBp,
        floorPaise: item.floorPaise,
        ceilingPaise: item.ceilingPaise ?? null,
        categoryIds: (item.categoryIds ?? []).map(String),
        visibility: { mode: item.visibility?.mode ?? "all", organisationIds: (item.visibility?.organisationIds ?? []).map(String) },
        active: item.active ?? true,
        addedAt: (item as { createdAt?: Date }).createdAt?.toISOString() ?? null,
        listing: listing
          ? {
              _id: String(listing._id),
              pricePaise: listing.pricePaise,
              status: listing.status ?? "draft",
              storefront: Boolean(listing.channels?.storefront),
              storefrontSlug: listing.storefrontProductId ? (slugByCopy.get(String(listing.storefrontProductId)) ?? null) : null,
            }
          : null,
        seller: sellerTerms(item, listing),
      };
    })
    .filter((row) => !search || row.name.toLowerCase().includes(search) || (row.sku ?? "").toLowerCase().includes(search));
}

/** A supplier's own products not yet in the catalogue, for the "offer to the network" picker. */
export async function catalogueCandidates(viewer: NetworkViewer, supplierVendorId?: string) {
  const vendorId = viewer.scope.level === "vendor" ? viewer.scope.vendorId : supplierVendorId;
  if (!vendorId) {
    const suppliers = await Vendor.find({ "network.kind": "supplier" }).distinct("_id");
    return Product.find({ vendorId: { $in: suppliers } }).select("name sku price cost stock vendorId").limit(300).lean();
  }
  await requireSupplierOrPlatform(viewer, vendorId);
  const offered = await NetworkCatalogueItem.find({ supplierVendorId: vendorId }).distinct("productId");
  return Product.find({ vendorId, _id: { $nin: offered } }).select("name sku price cost stock vendorId").limit(300).lean();
}

// ----------------------------------------------------------------- listings

export interface ListingInput {
  catalogueItemId: string;
  pricePaise: number;
  title?: string;
  description?: string;
  storefront?: boolean;
  publish?: boolean;
}

/** The floor that applies to this seller for this item. */
export async function sellerFloor(sellerVendorId: string, item: CatalogueItemRecord) {
  const seller = await sellerRates(sellerVendorId, item);
  return { floor: floorForRates(item, seller.rates), ...seller };
}

/** A seller lists, reprices, publishes or pauses an item. Publishing under the floor is refused (FR-9). */
export async function saveListing(viewer: NetworkViewer, input: ListingInput, context: AuditContext) {
  if (viewer.scope.level !== "vendor" || viewer.scope.vendorKind !== "seller") throw new AuthorizationError("Only a seller lists products");
  const sellerVendorId = viewer.scope.vendorId;
  if (!Types.ObjectId.isValid(input.catalogueItemId)) throw new NotFoundError("Catalogue item");
  const item = await NetworkCatalogueItem.findById(input.catalogueItemId).lean<CatalogueItemRecord>();
  if (!item || !item.active) throw new NotFoundError("Catalogue item");
  const seller = await sellerFloor(sellerVendorId, item);
  if (seller.suspended) throw new AuthorizationError("Your branch is suspended");
  if (!visibleTo(item.visibility, seller.path) || (seller.categories && !(item.categoryIds ?? []).some((c) => seller.categories!.has(String(c))))) {
    throw new NotFoundError("Catalogue item");
  }
  try {
    assertListingPrice(input.pricePaise, seller.floor, item.ceilingPaise);
  } catch (error) {
    if (error instanceof PriceRuleError) throw new ValidationError({ pricePaise: [error.message] });
    throw error;
  }

  const status = input.publish === false ? "paused" : input.publish ? "published" : undefined;
  const listing = await NetworkListing.findOneAndUpdate(
    { sellerVendorId, catalogueItemId: item._id },
    {
      $set: {
        pricePaise: input.pricePaise,
        orgPath: seller.path,
        ...(input.title != null ? { title: input.title } : {}),
        ...(input.description != null ? { description: input.description } : {}),
        ...(input.storefront != null ? { "channels.storefront": input.storefront } : {}),
        ...(status ? { status } : {}),
        ...(status === "published" ? { publishedAt: new Date() } : {}),
      },
      $setOnInsert: { productId: item.productId, supplierVendorId: item.supplierVendorId, sellerVendorId, catalogueItemId: item._id },
    },
    { upsert: true, new: true },
  ).lean<ListingRecord>();

  await syncStorefrontCopy(listing!);
  try {
    const { pushListing } = await import("@/lib/extraaaz/stores/sync");
    await pushListing(String(listing!._id));
  } catch (error) {
    console.error("Network: pushing a listing to connected stores failed", String(listing!._id), error);
  }
  await networkAudit(context, {
    action: "UPDATE",
    resource: "networkListing",
    resourceId: String(listing!._id),
    summary: `Listing at ₹${(input.pricePaise / 100).toFixed(2)} (floor ₹${(seller.floor / 100).toFixed(2)})${status ? `, ${status}` : ""}`,
  });
  return NetworkListing.findById(listing!._id).lean<ListingRecord>();
}

export async function listListings(viewer: NetworkViewer) {
  const filter = viewer.scope.level === "vendor" ? scopeFilter(viewer.scope, ["sellerVendorId", "supplierVendorId"]) : scopeFilter(viewer.scope);
  const listings = await NetworkListing.find(filter).sort({ updatedAt: -1 }).limit(500).lean<ListingRecord[]>();
  const products = await Product.find({ _id: { $in: listings.map((l) => l.productId) } }).select("name images").lean<ProductLean[]>();
  const names = new Map(products.map((p) => [String(p._id), p]));
  return listings.map((l) => ({
    ...l,
    name: l.title || names.get(String(l.productId))?.name || "",
    image: names.get(String(l.productId))?.images?.[0] ?? null,
  }));
}

/**
 * Keep the seller-owned storefront product in step with a listing: created
 * on first publish, priced at the listing, stocked from the supplier, and
 * set to draft when the listing pauses. Fulfilment stays with the supplier.
 */
export async function syncStorefrontCopy(listing: ListingRecord) {
  const wanted = listing.status === "published" && listing.channels?.storefront;
  if (!wanted) {
    if (listing.storefrontProductId) await Product.updateOne({ _id: listing.storefrontProductId }, { $set: { status: "draft" } });
    return;
  }
  const source = await Product.findById(listing.productId).lean<Record<string, unknown> & ProductLean>();
  if (!source) return;
  const price = listing.pricePaise / 100;
  const stock = productStock(source);
  if (listing.storefrontProductId && (await Product.exists({ _id: listing.storefrontProductId }))) {
    await Product.updateOne(
      { _id: listing.storefrontProductId },
      {
        $set: {
          price,
          stock,
          status: "active",
          "publishing.onlineStore": true,
          ...(listing.title ? { name: listing.title } : {}),
          ...(listing.description ? { description: listing.description } : {}),
        },
      },
    );
    return;
  }
  const copy: Record<string, unknown> = { ...source };
  for (const key of [
    "_id", "__v", "createdAt", "updatedAt", "rating", "reviewCount", "soldCount", "salesCount", "search",
    "inventoryFinanceGeneration", "inventoryFinanceCurrency", "locationInventory", "skuNormalized",
  ]) delete copy[key];
  copy.variants = (source.variants ?? []).map((v) => {
    const { _id, locationInventory, skuNormalized, barcodeNormalized, ...rest } = v as Record<string, unknown>;
    void _id; void locationInventory; void skuNormalized; void barcodeNormalized;
    return { ...rest, price };
  });
  copy.barcode = undefined;
  copy.vendorId = new Types.ObjectId(listing.sellerVendorId);
  copy.productSource = "vendor";
  copy.price = price;
  copy.cost = undefined;
  copy.stock = stock;
  copy.status = "active";
  copy.publishing = { onlineStore: true, pointOfSale: false };
  if (listing.title) copy.name = listing.title;
  if (listing.description) copy.description = listing.description;
  const created = await Product.create(copy);
  await NetworkListing.updateOne({ _id: listing._id }, { $set: { storefrontProductId: created._id } });
}

/**
 * Supplier stock changed: every storefront copy and every connected store
 * follows (FR-10, FR-17). The supplier's product is the only stock of record.
 */
export async function syncSupplierStock(productId: string | Types.ObjectId) {
  const product = await Product.findById(productId).select("stock variants.stock").lean<ProductLean>();
  if (!product) return;
  const stock = productStock(product);
  const listings = await NetworkListing.find({ productId: product._id }).lean<ListingRecord[]>();
  const copies = listings.map((l) => l.storefrontProductId).filter(Boolean);
  if (copies.length) await Product.updateMany({ _id: { $in: copies } }, { $set: { stock } });
  try {
    const { pushStock } = await import("@/lib/extraaaz/stores/sync");
    for (const listing of listings) await pushStock(String(listing._id), stock);
  } catch (error) {
    console.error("Network: pushing stock to connected stores failed", String(product._id), error);
  }
}

// ------------------------------------------------------- supplier API key

const KEY_PREFIX = "exz_sup_";

function hashKey(key: string) {
  return createHash("sha256").update(key).digest("hex");
}

/** Issue (or rotate) a supplier's API key. Shown once; only its hash is stored. */
export async function issueSupplierKey(viewer: NetworkViewer, context: AuditContext, supplierVendorId?: string) {
  const vendorId = viewer.scope.level === "vendor" ? viewer.scope.vendorId : supplierVendorId;
  if (!vendorId) throw new ValidationError("Name the supplier");
  await requireSupplierOrPlatform(viewer, vendorId);
  const vendor = await Vendor.findById(vendorId).select("network.kind storeName").lean<{ storeName: string; network?: { kind?: string } }>();
  if (vendor?.network?.kind !== "supplier") throw new ValidationError("Only suppliers get a stock API key");
  const key = `${KEY_PREFIX}${randomBytes(24).toString("base64url")}`;
  await Vendor.updateOne({ _id: vendorId }, { $set: { "network.apiKeyHash": hashKey(key), "network.apiKeyPrefix": key.slice(0, 12) } });
  await networkAudit(context, { action: "UPDATE", resource: "vendor", resourceId: vendorId, resourceName: vendor.storeName, summary: "Supplier API key issued" });
  return { key, prefix: key.slice(0, 12) };
}

/** The supplier a `Bearer exz_sup_…` key belongs to. */
export async function authenticateSupplierKey(authorization: string | null): Promise<string> {
  const key = authorization?.replace(/^Bearer\s+/i, "").trim() ?? "";
  if (!key.startsWith(KEY_PREFIX)) throw new AuthenticationError("A supplier API key is required");
  const hash = hashKey(key);
  const vendor = await Vendor.findOne({ "network.apiKeyHash": hash, "network.kind": "supplier" })
    .select("+network.apiKeyHash network.suspendedAt")
    .lean<{ _id: Types.ObjectId; network?: { apiKeyHash?: string; suspendedAt?: Date | null } }>();
  const stored = vendor?.network?.apiKeyHash ?? "";
  if (!vendor || stored.length !== hash.length || !timingSafeEqual(Buffer.from(stored), Buffer.from(hash))) {
    throw new AuthenticationError("This API key is not valid");
  }
  if (vendor.network?.suspendedAt) throw new AuthorizationError("This supplier is suspended");
  return String(vendor._id);
}

export interface SupplierStockUpdate {
  sku: string;
  stock?: number;
  /** Per location, when the supplier keeps several warehouses. */
  locations?: Array<{ locationId: string; quantity: number }>;
  basePricePaise?: number;
}

/** Apply a supplier's stock (and optionally base price) update by SKU. */
export async function applySupplierStock(supplierVendorId: string, updates: SupplierStockUpdate[]) {
  const results: Array<{ sku: string; ok: boolean; error?: string }> = [];
  for (const u of updates) {
    const sku = u.sku.trim().toUpperCase();
    const product = await Product.findOne({ vendorId: supplierVendorId, $or: [{ sku }, { "variants.sku": sku }] })
      .select("_id sku variants._id variants.sku")
      .lean<ProductLean>();
    if (!product) {
      results.push({ sku, ok: false, error: "No product with this SKU" });
      continue;
    }
    const doc = await Product.findById(product._id);
    if (!doc) continue;
    const variantIndex = product.sku === sku ? -1 : (product.variants ?? []).findIndex((v) => v.sku === sku);
    if (u.locations?.length) {
      const rows = u.locations.map((l) => ({ locationId: new Types.ObjectId(l.locationId), quantity: Math.max(0, Math.floor(l.quantity)) }));
      if (variantIndex >= 0) doc.set(`variants.${variantIndex}.locationInventory`, rows);
      else doc.set("locationInventory", rows);
    } else if (u.stock != null) {
      const stock = Math.max(0, Math.floor(u.stock));
      if (variantIndex >= 0) doc.set(`variants.${variantIndex}.stock`, stock);
      else {
        doc.set("locationInventory", []);
        doc.set("stock", stock);
      }
    }
    await doc.save();
    if (u.basePricePaise != null) {
      await NetworkCatalogueItem.updateOne({ productId: product._id }, { $set: { basePricePaise: Math.round(u.basePricePaise) } });
      const item = await NetworkCatalogueItem.findOne({ productId: product._id }).lean<CatalogueItemRecord>();
      if (item) {
        const base = planRules(await planForOrganisation(null)).base;
        const floorPaise = priceFloorPaise({ basePricePaise: item.basePricePaise, gstRateBp: item.gstRateBp, markupBp: DEFAULT_PRICE_FLOOR_MARKUP_BP, rates: base });
        await NetworkCatalogueItem.updateOne({ _id: item._id }, { $set: { floorPaise } });
        await pauseListingsUnderFloor({ ...item, floorPaise });
      }
    }
    await syncSupplierStock(product._id);
    results.push({ sku, ok: true });
  }
  return results;
}

// ---------------------------------------------------- unlisted products

export async function createUnlistedRequest(
  viewer: NetworkViewer,
  input: { title: string; description?: string; imageUrl?: string; categoryId?: string; targetPricePaise?: number; quantity?: number },
  context: AuditContext,
) {
  if (viewer.scope.level === "platform") throw new ValidationError("The platform sources directly; requests come from the network");
  let path: string[] = [];
  let requesterVendorId: string | undefined;
  let requesterOrganisationId: string | undefined;
  if (viewer.scope.level === "vendor") {
    requesterVendorId = viewer.scope.vendorId;
    path = (await vendorOrgPath(viewer.scope.vendorId)).path;
  } else if (viewer.organisation) {
    requesterOrganisationId = String(viewer.organisation._id);
    path = [...viewer.organisation.path.map(String), requesterOrganisationId];
  }
  const doc = await NetworkUnlistedRequest.create({ ...input, requesterVendorId, requesterOrganisationId, orgPath: path });
  await networkAudit(context, { action: "CREATE", resource: "networkUnlistedRequest", resourceId: String(doc._id), resourceName: input.title, summary: "Unlisted product requested" });
  return doc.toObject() as UnlistedRequestRecord;
}

export async function listUnlisted(viewer: NetworkViewer, status?: string) {
  const query: Record<string, unknown> = {};
  if (viewer.scope.level === "organisation") query.orgPath = viewer.scope.organisationId;
  else if (viewer.scope.level === "vendor") {
    if (viewer.scope.vendorKind === "supplier") query.chosenSupplierVendorId = viewer.scope.vendorId;
    else query.requesterVendorId = viewer.scope.vendorId;
  }
  if (status) query.status = status;
  return NetworkUnlistedRequest.find(query).sort({ createdAt: -1 }).limit(300).lean<UnlistedRequestRecord[]>();
}

/** The platform works the queue: source, match to a supplier's catalogue item, or reject (FR-12). */
export async function decideUnlisted(
  viewer: NetworkViewer,
  id: string,
  input: {
    status: "sourcing" | "matched" | "rejected";
    note?: string;
    chosenSupplierVendorId?: string;
    catalogueItemId?: string;
    candidates?: Array<{ supplierVendorId: string; name?: string; score?: number; reason?: string; source?: "ai" | "rule" | "manual" }>;
  },
  context: AuditContext,
) {
  if (viewer.scope.level !== "platform") throw new AuthorizationError("Only the platform works the sourcing queue");
  if (!Types.ObjectId.isValid(id)) throw new NotFoundError("Request");
  const request = await NetworkUnlistedRequest.findById(id).lean<UnlistedRequestRecord>();
  if (!request) throw new NotFoundError("Request");
  if (request.status === "matched" || request.status === "rejected") throw new ConflictError("This request is closed");
  if (input.status === "matched" && !input.catalogueItemId) throw new ValidationError({ catalogueItemId: ["Pick the catalogue item it matched"] });
  await NetworkUnlistedRequest.updateOne(
    { _id: id },
    {
      $set: {
        status: input.status,
        note: input.note,
        decidedBy: viewer.userId,
        ...(input.chosenSupplierVendorId ? { chosenSupplierVendorId: input.chosenSupplierVendorId } : {}),
        ...(input.catalogueItemId ? { catalogueItemId: new Types.ObjectId(input.catalogueItemId) } : {}),
        ...(input.candidates ? { candidates: input.candidates } : {}),
      },
    },
  );
  await networkAudit(context, {
    action: input.status === "rejected" ? "REJECTION" : "UPDATE",
    resource: "networkUnlistedRequest",
    resourceId: id,
    resourceName: request.title,
    summary: `Sourcing request ${input.status}`,
  });
}
