import { withApi } from "@/lib/api/handler";
import { createShipmentJobRetryHandler } from "@/lib/shipping/carriers/route-handlers";
import { adminShipmentScope } from "@/lib/shipping/carriers/scopes";

/** POST .../shipments/jobs/[jobId]/retry — runs a stuck or failed job again now. */
export const POST = withApi<{ id: string; jobId: string }>(
  {
    auth: "user",
    demo: "block-mutations",
    rateLimit: { action: "admin:orders:retry-shipment-job", preset: "strict" },
  },
  createShipmentJobRetryHandler(adminShipmentScope),
);
