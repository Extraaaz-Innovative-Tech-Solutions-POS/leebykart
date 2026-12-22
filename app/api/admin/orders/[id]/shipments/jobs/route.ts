import { withApi } from "@/lib/api/handler";
import { createShipmentJobsListHandler } from "@/lib/shipping/carriers/route-handlers";
import { adminShipmentScope } from "@/lib/shipping/carriers/scopes";

/** GET .../shipments/jobs — the carrier work queue's rows for this order. */
export const GET = withApi<{ id: string }>(
  { auth: "user" },
  createShipmentJobsListHandler(adminShipmentScope),
);
