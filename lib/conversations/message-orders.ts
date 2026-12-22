import { Types } from "mongoose";
import { placedOrderMatch } from "@/lib/orders/order-payment-status";
import type { IConversationMessageOrder } from "@/models/conversation-message.model";
import { Order } from "@/models";

/** What a shared order reads of the order itself. */
const SHARED_ORDER_FIELDS =
  "_id orderNumber status total currency createdAt items.vendorId items.name items.image items.quantity subOrders.vendorId subOrders.items.vendorId subOrders.items.name subOrders.items.image subOrders.items.quantity";

/** How many of a shopper's orders the picker offers: their latest. */
const SHAREABLE_ORDER_LIMIT = 20;

interface OrderLine {
  vendorId?: unknown;
  name?: string;
  image?: string;
  quantity?: number;
}

interface SharedOrderRow {
  _id: Types.ObjectId;
  orderNumber: string;
  status: string;
  total?: number;
  currency?: string;
  createdAt: Date;
  items?: OrderLine[];
  subOrders?: Array<{ vendorId?: unknown; items?: OrderLine[] }>;
}

/** The goods of an order: its lines, else the lines of its sellers' consignments. */
function orderLines(row: SharedOrderRow): OrderLine[] {
  if (row.items?.length) return row.items;
  return (row.subOrders ?? []).flatMap((sub) =>
    (sub.items ?? []).map((line) => ({
      ...line,
      vendorId: line.vendorId ?? sub.vendorId,
    })),
  );
}

/**
 * An order as a message carries it, or `null` when the conversation's store
 * has nothing in it (a seller is asked about their own goods only).
 *
 * In a seller's conversation the card counts and names that seller's goods
 * alone, and shows the total only when the order is theirs entirely: an order
 * that also holds other sellers' goods would otherwise tell this seller what
 * they sold.
 */
export function messageOrderOf(
  row: SharedOrderRow,
  ownerVendorId: string | undefined,
  fallbackCurrency: string,
): IConversationMessageOrder | null {
  const lines = orderLines(row);
  const owned = ownerVendorId
    ? lines.filter((line) => String(line.vendorId ?? "") === ownerVendorId)
    : lines;
  if (ownerVendorId && owned.length === 0) return null;
  const first = owned[0];
  const showTotal =
    typeof row.total === "number" && (!ownerVendorId || owned.length === lines.length);
  return {
    orderId: row._id,
    orderNumber: row.orderNumber,
    status: row.status,
    ...(showTotal ? { total: row.total } : {}),
    currency: row.currency || fallbackCurrency,
    itemCount: owned.reduce((sum, line) => sum + (line.quantity ?? 1), 0),
    ...(first?.name ? { itemName: first.name.slice(0, 500) } : {}),
    ...(first?.image ? { imageUrl: first.image } : {}),
    placedAt: row.createdAt,
  };
}

/** The shopper's own orders that hold goods of the store the conversation is with. */
function shopperOrdersQuery(customerUserId: string, ownerVendorId?: string) {
  return {
    customerId: new Types.ObjectId(customerUserId),
    // An abandoned gateway checkout is not an order they placed.
    ...placedOrderMatch(),
    ...(ownerVendorId
      ? {
          $or: [
            { "items.vendorId": new Types.ObjectId(ownerVendorId) },
            { "subOrders.vendorId": new Types.ObjectId(ownerVendorId) },
          ],
        }
      : {}),
  };
}

/** One of the shopper's orders as a message would carry it; `null` when it is not shareable. */
export async function snapshotShopperOrder(params: {
  orderId: string;
  customerUserId: string;
  ownerVendorId?: string;
  fallbackCurrency: string;
}): Promise<IConversationMessageOrder | null> {
  if (!Types.ObjectId.isValid(params.orderId)) return null;
  const row = await Order.findOne({
    ...shopperOrdersQuery(params.customerUserId, params.ownerVendorId),
    _id: new Types.ObjectId(params.orderId),
  })
    .select(SHARED_ORDER_FIELDS)
    .lean<SharedOrderRow | null>();
  return row
    ? messageOrderOf(row, params.ownerVendorId, params.fallbackCurrency)
    : null;
}

/** The shopper's latest orders that the conversation's store may be asked about. */
export async function listShopperOrders(params: {
  customerUserId: string;
  ownerVendorId?: string;
  fallbackCurrency: string;
}): Promise<IConversationMessageOrder[]> {
  const rows = await Order.find(
    shopperOrdersQuery(params.customerUserId, params.ownerVendorId),
  )
    .sort({ createdAt: -1, _id: -1 })
    .limit(SHAREABLE_ORDER_LIMIT)
    .select(SHARED_ORDER_FIELDS)
    .lean<SharedOrderRow[]>();
  return rows
    .map((row) => messageOrderOf(row, params.ownerVendorId, params.fallbackCurrency))
    .filter((order): order is IConversationMessageOrder => order !== null);
}
