import { withApi } from "@/lib/api/handler";
import { createShipmentJobRetryHandler } from "@/lib/shipping/carriers/route-handlers";
import { vendorShipmentScope } from "@/lib/shipping/carriers/scopes";

/** POST .../shipments/jobs/[jobId]/retry — mirrors the admin action, scoped to this vendor. */
export const POST = withApi<{ id: string; jobId: string }>(
  {
    auth: "user",
    demo: "block-mutations",
    rateLimit: { action: "vendor:orders:retry-shipment-job", preset: "strict" },
  },
  createShipmentJobRetryHandler(vendorShipmentScope),
);
