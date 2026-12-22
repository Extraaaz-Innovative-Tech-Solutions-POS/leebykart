import { riderDeviceUnregisterRoute } from "@/lib/api-core/rider/devices";
import { riderPrivateRoute } from "@/lib/api-next/routes";

export const DELETE = riderPrivateRoute(riderDeviceUnregisterRoute);
