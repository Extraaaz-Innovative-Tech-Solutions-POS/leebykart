import { withApi } from "@/lib/api/handler";
import { createShipmentJobsListHandler } from "@/lib/shipping/carriers/route-handlers";
import { vendorShipmentScope } from "@/lib/shipping/carriers/scopes";

/** GET .../shipments/jobs — mirrors the admin listing, scoped to this vendor's own jobs. */
export const GET = withApi<{ id: string }>(
  { auth: "user" },
  createShipmentJobsListHandler(vendorShipmentScope),
);
