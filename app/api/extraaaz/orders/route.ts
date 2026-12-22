import { successResponse } from "@/lib/api/response";
import { listNetworkOrders } from "@/lib/extraaaz/orders";
import { networkRoute, searchParam } from "@/lib/extraaaz/route";

export const GET = networkRoute("orders:read", async ({ request, viewer }) => {
  const orders = await listNetworkOrders(viewer, {
    status: searchParam(request, "status"),
    source: searchParam(request, "source"),
    search: searchParam(request, "search"),
    ndr: searchParam(request, "ndr") === "1",
    exception: searchParam(request, "exception") === "1",
  });
  return successResponse({ orders });
});
