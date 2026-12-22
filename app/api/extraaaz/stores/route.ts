import * as z from "zod";
import { successResponse } from "@/lib/api/response";
import { validateBody } from "@/lib/api/validate";
import { StoreEvent } from "@/models/network/store.model";
import { connectWoo, disconnect, listConnections, loadOwnConnection, startShopifyInstall, testConnection } from "@/lib/extraaaz/stores/connections";
import { pushListing } from "@/lib/extraaaz/stores/sync";
import { NetworkListing } from "@/models/network/catalogue.model";
import { networkRoute, searchParam } from "@/lib/extraaaz/route";

const BodySchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("connect_woo"),
    siteUrl: z.string().trim().min(8).max(300),
    consumerKey: z.string().trim().min(10).max(200),
    consumerSecret: z.string().trim().min(10).max(200),
  }),
  z.object({ action: z.literal("shopify_install"), shop: z.string().trim().min(5).max(200) }),
  z.object({ action: z.literal("test"), id: z.string().min(1) }),
  z.object({ action: z.literal("disconnect"), id: z.string().min(1) }),
  z.object({ action: z.literal("push_all"), id: z.string().min(1) }),
]);

export const GET = networkRoute("stores:read", async ({ request, viewer }) => {
  const connections = await listConnections(viewer);
  const id = searchParam(request, "events");
  if (id) {
    const c = await loadOwnConnection(viewer, id);
    const events = await StoreEvent.find({ connectionId: c._id })
      .sort({ createdAt: -1 })
      .limit(50)
      .select("topic status attempts error createdAt processedAt networkOrderId")
      .lean();
    return successResponse({ connections, events });
  }
  return successResponse({ connections });
});

export const POST = networkRoute(
  "stores:write",
  async ({ request, viewer, audit }) => {
    const body = await validateBody(request, BodySchema);
    switch (body.action) {
      case "connect_woo": {
        const result = await connectWoo(viewer, body, audit());
        return successResponse(result, "WooCommerce store connected");
      }
      case "shopify_install":
        return successResponse({ url: await startShopifyInstall(viewer, body.shop) }, "Continue in Shopify");
      case "test":
        return successResponse(await testConnection(viewer, body.id), "The store answered");
      case "disconnect":
        await disconnect(viewer, body.id, audit());
        return successResponse({ ok: true }, "Store disconnected");
      case "push_all": {
        const c = await loadOwnConnection(viewer, body.id);
        const listings = await NetworkListing.find({ sellerVendorId: c.sellerVendorId, status: "published" }).select("_id").lean();
        let ok = 0;
        let failed = 0;
        for (const l of listings) {
          const results = await pushListing(String(l._id), String(c._id));
          ok += results.filter((r) => r.ok).length;
          failed += results.filter((r) => !r.ok).length;
        }
        return successResponse({ ok, failed }, `Pushed ${ok} product(s)${failed ? `, ${failed} failed` : ""}`);
      }
    }
  },
  { preset: "strict" },
);
