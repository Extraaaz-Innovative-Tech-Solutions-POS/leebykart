import { profitAt, shelfPrice, suggestPrice } from "@/lib/extraaaz/ai-rules";
import type { WaterfallRates } from "@/lib/finance/waterfall";
import type { CatalogueItem, SellerOrder, SellerViewer, StatementRow, WalletSummary, Withdrawal } from "@/components/seller/seller-data";

/** Sample data for the design gallery: realistic shapes and Indian prices, run through the real money maths. */

const RATES: WaterfallRates = { platformBp: 800, franchiseBp: 300, distributorBp: 200 };
const DAY = 86_400_000;
const at = (daysAgo: number) => new Date(Date.now() - daysAgo * DAY).toISOString();
const photo = (id: string) => `https://images.unsplash.com/${id}?auto=format&fit=crop&w=640&q=70`;

export const DEMO_VIEWER: SellerViewer = {
  member: true,
  scope: { level: "vendor", vendorId: "demo-seller", vendorKind: "seller", organisationId: null },
  vendor: { storeName: "Priya's Picks", logo: null },
  userName: "Priya Sharma",
  brand: { name: "Lee by Kart", logoUrl: null, primaryColor: "#f2610d", poweredByVisible: false },
};

const earn = (pricePaise: number, basePricePaise: number, gstRateBp: number) => {
  const p = profitAt({ pricePaise, basePricePaise, gstRateBp, rates: RATES, hasFranchise: true, hasDistributor: true });
  return p.ok ? p.sellerPaise : null;
};

function item(
  n: number,
  name: string,
  image: string,
  baseRupees: number,
  opts: { gst?: number; mrpRupees?: number; stock?: number; listing?: { rupees: number; status: "published" | "paused" } } = {},
): CatalogueItem {
  const basePricePaise = baseRupees * 100;
  const gstRateBp = opts.gst ?? 1800;
  const floorPaise = shelfPrice(Math.round(basePricePaise * (1 + gstRateBp / 10_000) * 1.15));
  const ceilingPaise = opts.mrpRupees ? opts.mrpRupees * 100 : null;
  const suggested = suggestPrice({ floorPaise, ceilingPaise, recentPricesPaise: [] }).pricePaise;
  const listingPrice = opts.listing ? opts.listing.rupees * 100 : null;
  return {
    _id: `demo-${n}`,
    productId: `demo-product-${n}`,
    name,
    image,
    sku: `LBK-${1000 + n}`,
    stock: opts.stock ?? 40,
    supplierName: "Lee by Kart",
    basePricePaise,
    gstRateBp,
    floorPaise,
    ceilingPaise,
    addedAt: at(n),
    listing:
      opts.listing && listingPrice
        ? { _id: `listing-${n}`, pricePaise: listingPrice, status: opts.listing.status, storefront: true, storefrontSlug: `demo-${n}` }
        : null,
    seller: {
      floorPaise,
      suggestedPricePaise: suggested,
      earnAtSuggestedPaise: earn(suggested, basePricePaise, gstRateBp),
      earnAtListingPaise: listingPrice ? earn(listingPrice, basePricePaise, gstRateBp) : null,
      rates: RATES,
    },
  };
}

export const DEMO_ITEMS: CatalogueItem[] = [
  item(1, "Classic red running shoes", photo("photo-1542291026-7eec264c27ff"), 1150, { mrpRupees: 2999, listing: { rupees: 1999, status: "published" } }),
  item(2, "Minimal analog wrist watch", photo("photo-1523275335684-37898b6baf30"), 890, { mrpRupees: 2499 }),
  item(3, "Wireless over-ear headphones", photo("photo-1505740420928-5e560c06d30e"), 1640, { mrpRupees: 3999, listing: { rupees: 2799, status: "published" } }),
  item(4, "Polarised aviator sunglasses", photo("photo-1572635196237-14b3f281503f"), 420, { mrpRupees: 1299 }),
  item(5, "Instant film camera", photo("photo-1526170375885-4d8ecf77b99f"), 3200, { mrpRupees: 6499, stock: 0 }),
  item(6, "Everyday white sneakers", photo("photo-1491553895911-0055eca6402d"), 980, { mrpRupees: 2499, listing: { rupees: 1399, status: "paused" } }),
  item(7, "Smart fitness watch", photo("photo-1546868871-7041f2a55e12"), 1850, { mrpRupees: 4999 }),
  item(8, "Vitamin C face serum", photo("photo-1620916566398-39f1143ab7be"), 240, { gst: 1800, mrpRupees: 799, listing: { rupees: 549, status: "published" } }),
  item(9, "Leather tote handbag", photo("photo-1584917865442-de89df76afd3"), 1320, { gst: 1200, mrpRupees: 3499 }),
  item(10, "Daily skincare trio", photo("photo-1556228578-8c89e6adf883"), 560, { mrpRupees: 1499 }),
];

const order = (
  n: number,
  status: string,
  daysAgo: number,
  itemIndex: number,
  payment: "cod" | "prepaid",
  city: string,
  state: string,
): SellerOrder => {
  const it = DEMO_ITEMS[itemIndex]!;
  const price = it.listing?.pricePaise ?? it.seller!.suggestedPricePaise;
  return {
    _id: `order-${n}`,
    number: `LBK-24${String(n).padStart(4, "0")}`,
    source: "storefront",
    status,
    payment,
    totalPaise: price,
    createdAt: at(daysAgo),
    customer: { name: "Customer", address: { city, state } },
    lines: [{ title: it.name, quantity: 1, unitPricePaise: price }],
    split: { totals: { sellerPaise: earn(price, it.basePricePaise, it.gstRateBp) ?? 0 } },
    shipments: status === "received" ? [] : [{ carrier: "Delhivery", awb: `DL${9000 + n}`, trackingUrl: "https://www.delhivery.com/" }],
  };
};

export const DEMO_ORDERS: SellerOrder[] = [
  order(1, "received", 0.1, 0, "cod", "Pune", "Maharashtra"),
  order(2, "allocated", 0.6, 2, "prepaid", "Jaipur", "Rajasthan"),
  order(3, "ndr", 2, 7, "cod", "Lucknow", "Uttar Pradesh"),
  order(4, "shipped", 2.5, 0, "prepaid", "Bengaluru", "Karnataka"),
  order(5, "delivered", 5, 2, "cod", "Indore", "Madhya Pradesh"),
  order(6, "delivered", 9, 7, "prepaid", "Kochi", "Kerala"),
  order(7, "rto_delivered", 12, 0, "cod", "Patna", "Bihar"),
];

export const DEMO_WALLET: WalletSummary = {
  balancePaise: 3_486_00,
  heldPaise: 1_152_00,
  availablePaise: 2_334_00,
  pendingWithdrawalPaise: 0,
};

export const DEMO_STATEMENT: StatementRow[] = [
  { date: at(20), key: "s1", event: "sale", note: "LBK-240006", creditPaise: 1_480_00, debitPaise: 0, runningPaise: 1_480_00, availableAt: at(13), networkOrderId: "order-6" },
  { date: at(14), key: "s2", event: "withdrawal_paid", note: "To HDFC ••4821", creditPaise: 0, debitPaise: 1_000_00, runningPaise: 480_00, availableAt: null, networkOrderId: null },
  { date: at(9), key: "s3", event: "sale", note: "LBK-240006", creditPaise: 96_00, debitPaise: 0, runningPaise: 576_00, availableAt: at(2), networkOrderId: "order-6" },
  { date: at(5), key: "s4", event: "sale", note: "LBK-240005", creditPaise: 758_00, debitPaise: 0, runningPaise: 1_334_00, availableAt: at(0.5), networkOrderId: "order-5" },
  { date: at(2.5), key: "s5", event: "sale", note: "LBK-240004", creditPaise: 576_00, debitPaise: 0, runningPaise: 1_910_00, availableAt: null, networkOrderId: "order-4" },
  { date: at(0.6), key: "s6", event: "sale", note: "LBK-240002", creditPaise: 576_00, debitPaise: 0, runningPaise: 2_486_00, availableAt: null, networkOrderId: "order-2" },
];

export const DEMO_WITHDRAWALS: Withdrawal[] = [
  { _id: "w1", amountPaise: 1_000_00, status: "paid", utr: "HDFC0004821933", createdAt: at(15) },
];

export const DEMO_EXPLANATION =
  "Your cost with GST is covered with room to spare at the suggested price. It ends in 9, which shoppers read as a deal, and it stays well under the MRP so customers see a clear saving. Nobody in the network has sold this yet, so the suggestion starts from a healthy markup over your lowest price.";
