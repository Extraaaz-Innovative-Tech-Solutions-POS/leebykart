import "server-only";

import { Types } from "mongoose";
import { AuthorizationError, NotFoundError, ValidationError } from "@/lib/api/errors";
import type { AuditContext } from "@/lib/audit";
import { Product } from "@/models/product.model";
import { Vendor } from "@/models/vendor.model";
import { NetworkCatalogueItem, NetworkUnlistedRequest, type CatalogueItemRecord, type UnlistedRequestRecord } from "@/models/network/catalogue.model";
import { NetworkOrder, type NetworkOrderRecord } from "@/models/network/network-order.model";
import type { NetworkViewer } from "@/lib/extraaaz/access";
import { aiAllowance, networkAiText } from "@/lib/extraaaz/ai";
import { profitAt, rankSuppliers, suggestPrice, type SourcingItem } from "@/lib/extraaaz/ai-rules";
import { brandForOrganisation } from "@/lib/extraaaz/branding";
import { decideUnlisted, sellerFloor } from "@/lib/extraaaz/catalogue";
import { loadVisibleOrder } from "@/lib/extraaaz/orders";
import { SETTLEMENT } from "@/lib/extraaaz/policy";
import { scoreOrder } from "@/lib/extraaaz/rto-score";

/**
 * The network's AI screens (FR-41, AI-1–AI-5). Each builds its prompt from
 * the asking tenant's own data, meters the call against that tenant, and
 * returns a suggestion a person confirms. None of these imports the ledger:
 * an AI answer cannot post money, change a plan, or approve a withdrawal.
 */

/** The organisation an AI call is metered against. */
export function meterOrganisation(viewer: NetworkViewer): string | null {
  if (viewer.scope.level === "organisation") return viewer.scope.organisationId;
  if (viewer.scope.level === "vendor") return viewer.scope.organisationId;
  return null;
}

const rupees = (paise: number) => `₹${(paise / 100).toFixed(2)}`;

function requireSeller(viewer: NetworkViewer): string {
  if (viewer.scope.level !== "vendor" || viewer.scope.vendorKind !== "seller") throw new AuthorizationError("This is a seller tool");
  return viewer.scope.vendorId;
}

async function loadItem(id: string) {
  if (!Types.ObjectId.isValid(id)) throw new NotFoundError("Catalogue item");
  const item = await NetworkCatalogueItem.findById(id).lean<CatalogueItemRecord>();
  if (!item) throw new NotFoundError("Catalogue item");
  return item;
}

/**
 * Profit calculator and price suggestion (FR-41, AI-2): the live base price,
 * the seller's plan, and what the network actually sold it for. The seller
 * confirms the price on the listing; nothing is saved here.
 */
export async function priceSuggestion(viewer: NetworkViewer, input: { catalogueItemId: string; pricePaise?: number; explain?: boolean }) {
  const sellerVendorId = requireSeller(viewer);
  const item = await loadItem(input.catalogueItemId);
  const { floor, rates } = await sellerFloor(sellerVendorId, item);
  const since = new Date(Date.now() - 60 * 86_400_000);
  const recent = await NetworkOrder.aggregate<{ price: number }>([
    { $match: { "lines.productId": item.productId, createdAt: { $gte: since }, status: { $nin: ["cancelled"] } } },
    { $unwind: "$lines" },
    { $match: { "lines.productId": item.productId } },
    { $project: { price: "$lines.unitPricePaise" } },
    { $limit: 500 },
  ]);
  const suggestion = suggestPrice({ floorPaise: floor, ceilingPaise: item.ceilingPaise, recentPricesPaise: recent.map((r) => r.price) });
  const calc = (pricePaise: number) =>
    profitAt({ pricePaise, basePricePaise: item.basePricePaise, gstRateBp: item.gstRateBp, rates, hasFranchise: true, hasDistributor: true });
  const result = {
    floorPaise: floor,
    ceilingPaise: item.ceilingPaise ?? null,
    basePricePaise: item.basePricePaise,
    gstRateBp: item.gstRateBp,
    rates,
    recentSales: recent.length,
    suggestion: { ...suggestion, profit: calc(suggestion.pricePaise) },
    atPrice: input.pricePaise ? { pricePaise: input.pricePaise, profit: calc(input.pricePaise) } : null,
    explanation: null as string | null,
    aiMessage: null as string | null,
  };
  if (input.explain) {
    const answer = await networkAiText({
      organisationId: meterOrganisation(viewer),
      feature: "price_suggestion",
      instructions:
        "You help an Indian online seller choose a selling price. Explain in at most four short sentences why the suggested price is sensible, using only the numbers given. Do not invent numbers.",
      prompt: JSON.stringify({
        supplierCost: rupees(item.basePricePaise),
        gstPercent: item.gstRateBp / 100,
        floor: rupees(floor),
        ceiling: item.ceilingPaise ? rupees(item.ceilingPaise) : null,
        recentNetworkSales: recent.length,
        suggested: rupees(suggestion.pricePaise),
        basis: suggestion.basis,
        sellerKeepsAtSuggested: result.suggestion.profit.ok ? rupees(result.suggestion.profit.sellerPaise) : null,
      }),
    });
    if (answer.ok) result.explanation = answer.text;
    else result.aiMessage = answer.message;
  }
  return result;
}

/** RTO risk (AI-3): the heuristic score with its reasons, and optionally a plain-language read of them. */
export async function rtoAssist(viewer: NetworkViewer, input: { orderId: string; explain?: boolean }) {
  const order = await loadVisibleOrder(viewer, input.orderId);
  const scored = await scoreOrder(order);
  let explanation: string | null = null;
  let aiMessage: string | null = null;
  if (input.explain) {
    const answer = await networkAiText({
      organisationId: meterOrganisation(viewer),
      feature: "rto_score",
      instructions:
        "You advise an Indian e-commerce operations team on return-to-origin risk. In two or three sentences, say what to do before shipping this order (call to confirm, ask for prepaid, ship as is). Use only the reasons given.",
      prompt: JSON.stringify({ payment: order.payment, value: rupees(order.totalPaise), score: scored.score, reasons: scored.reasons }),
    });
    if (answer.ok) explanation = answer.text;
    else aiMessage = answer.message;
  }
  return { score: scored.score, reasons: scored.reasons, overridden: Boolean(order.rtoScoreOverridden), explanation, aiMessage };
}

/**
 * Rank suppliers for an unlisted request (AI-4). The ranking is computed;
 * the model, when there is allowance, only rewrites the reasons for a
 * person, who still picks the supplier.
 */
export async function sourcingRank(viewer: NetworkViewer, input: { requestId: string }, context: AuditContext) {
  if (viewer.scope.level !== "platform") throw new AuthorizationError("The platform works the sourcing queue");
  if (!Types.ObjectId.isValid(input.requestId)) throw new NotFoundError("Request");
  const request = await NetworkUnlistedRequest.findById(input.requestId).lean<UnlistedRequestRecord>();
  if (!request) throw new NotFoundError("Request");
  const items = await NetworkCatalogueItem.find({ active: true }).limit(2000).lean<CatalogueItemRecord[]>();
  const [products, suppliers] = await Promise.all([
    Product.find({ _id: { $in: items.map((i) => i.productId) } })
      .select("name stock variants.stock")
      .lean<Array<{ _id: Types.ObjectId; name: string; stock?: number; variants?: Array<{ stock?: number }> }>>(),
    Vendor.find({ _id: { $in: [...new Set(items.map((i) => i.supplierVendorId))] } }).select("storeName").lean<Array<{ _id: Types.ObjectId; storeName: string }>>(),
  ]);
  const productById = new Map(products.map((p) => [String(p._id), p]));
  const supplierName = new Map(suppliers.map((s) => [String(s._id), s.storeName]));
  const pool: SourcingItem[] = items.map((i) => {
    const p = productById.get(String(i.productId));
    return {
      supplierVendorId: i.supplierVendorId,
      supplierName: supplierName.get(i.supplierVendorId) ?? "Supplier",
      title: p?.name ?? "",
      categoryIds: (i.categoryIds ?? []).map(String),
      basePricePaise: i.basePricePaise,
      gstRateBp: i.gstRateBp,
      stock: p ? (p.variants?.length ? p.variants.reduce((s, v) => s + (v.stock ?? 0), 0) : p.stock ?? 0) : 0,
    };
  });
  const ranked = rankSuppliers(
    { title: request.title, description: request.description, categoryId: request.categoryId, targetPricePaise: request.targetPricePaise },
    pool,
  );
  let source: "ai" | "rule" = "rule";
  let aiMessage: string | null = null;
  if (ranked.length) {
    const answer = await networkAiText({
      organisationId: null,
      feature: "sourcing_rank",
      instructions:
        "You help a marketplace team pick a supplier for a product request. For each supplier given, write one short reason (under 20 words) why it may fit. Answer as lines `supplierVendorId: reason`, keeping the given order. Do not add suppliers.",
      prompt: JSON.stringify({ request: { title: request.title, description: request.description, target: request.targetPricePaise ? rupees(request.targetPricePaise) : null }, candidates: ranked }),
    });
    if (answer.ok) {
      for (const line of answer.text.split(/\r?\n/)) {
        const m = /^\s*([a-f0-9]{24})\s*[:\-–]\s*(.+)$/i.exec(line);
        const row = m ? ranked.find((r) => r.supplierVendorId === m[1]) : undefined;
        if (row && m) row.reason = m[2]!.trim().slice(0, 300);
      }
      source = "ai";
    } else aiMessage = answer.message;
  }
  const candidates = ranked.map((r) => ({ ...r, source }));
  await decideUnlisted(viewer, input.requestId, { status: request.status === "open" ? "sourcing" : (request.status as "sourcing"), candidates }, context);
  return { candidates, aiMessage };
}

/**
 * Seller help (FR-44, AI-5): answers from the tenant's help page and that
 * seller's own recent orders. It reads; it cannot act.
 */
export async function sellerHelp(viewer: NetworkViewer, input: { question: string }) {
  const question = input.question.trim();
  if (question.length < 3) throw new ValidationError("Ask a question");
  const organisationId = meterOrganisation(viewer);
  const brand = await brandForOrganisation(organisationId);
  const orders =
    viewer.scope.level === "vendor"
      ? await NetworkOrder.find({ $or: [{ sellerVendorId: viewer.scope.vendorId }, { supplierVendorIds: viewer.scope.vendorId }] })
          .sort({ createdAt: -1 })
          .limit(20)
          .select("number externalNumber status payment totalPaise createdAt shipments.carrier shipments.awb shipments.status exception")
          .lean<NetworkOrderRecord[]>()
      : [];
  const context = {
    helpPage: brand.helpPage ?? "",
    support: { email: brand.supportEmail, phone: brand.supportPhone },
    rules: {
      settlement: `Earnings are held until ${Math.max(SETTLEMENT.cycleDays, SETTLEMENT.rtoWindowDays)} days after delivery, then become withdrawable.`,
      minimumWithdrawal: rupees(SETTLEMENT.minimumWithdrawalPaise),
      rto: "A returned parcel reverses the sale and charges both legs of shipping to the seller.",
    },
    recentOrders: orders.map((o) => ({
      number: o.number,
      store: o.externalNumber,
      status: o.status,
      payment: o.payment,
      total: rupees(o.totalPaise),
      date: new Date(o.createdAt).toISOString().slice(0, 10),
      courier: (o.shipments ?? []).map((s) => `${s.carrier ?? ""} ${s.awb ?? ""} ${s.status ?? ""}`.trim()).join("; "),
      exception: o.exception ?? undefined,
    })),
  };
  const answer = await networkAiText({
    organisationId,
    feature: "seller_help",
    instructions: `You are the help assistant for ${brand.name}, a seller network in India. Answer the seller's question in plain, short sentences using only the help page, the rules and the seller's own orders given. If the answer is not there, say so and give the support contact. Never promise refunds, payouts or changes; you cannot take actions.`,
    prompt: JSON.stringify({ question, ...context }),
  });
  if (answer.ok) return { answer: answer.text, fromAi: true };
  return {
    answer: `${answer.message}${brand.helpPage ? `\n\nFrom the help page:\n${brand.helpPage.slice(0, 1500)}` : ""}${brand.supportEmail ? `\n\nSupport: ${brand.supportEmail}` : ""}`,
    fromAi: false,
  };
}

/** Listing copy (AI-1) drafted from the supplier's product; the seller edits before publishing. */
export async function listingCopy(viewer: NetworkViewer, input: { catalogueItemId: string }) {
  requireSeller(viewer);
  const item = await loadItem(input.catalogueItemId);
  const product = await Product.findById(item.productId)
    .select("name description shortDescription")
    .lean<{ name: string; description?: string; shortDescription?: string }>();
  if (!product) throw new NotFoundError("Product");
  const answer = await networkAiText({
    organisationId: meterOrganisation(viewer),
    feature: "listing_copy",
    instructions:
      "Write marketplace listing copy for an Indian shopper. First line: a title under 80 characters. Then a blank line. Then a description of 60–120 words with 3–5 bullet points of real features from the input only. No prices, no claims not in the input.",
    prompt: JSON.stringify({ name: product.name, description: (product.description ?? product.shortDescription ?? "").replace(/<[^>]+>/g, " ").slice(0, 4000) }),
  });
  if (!answer.ok) return { title: product.name, description: "", aiMessage: answer.message };
  const [first, ...rest] = answer.text.trim().split(/\r?\n/);
  return { title: (first ?? product.name).replace(/^title:\s*/i, "").trim().slice(0, 200), description: rest.join("\n").trim(), aiMessage: null };
}

export async function allowanceFor(viewer: NetworkViewer) {
  return aiAllowance(meterOrganisation(viewer));
}
