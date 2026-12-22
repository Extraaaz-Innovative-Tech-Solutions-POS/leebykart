import { riderDeviceRegisterRoute } from "@/lib/api-core/rider/devices";
import { riderPrivateRoute } from "@/lib/api-next/routes";

export const POST = riderPrivateRoute(riderDeviceRegisterRoute);
