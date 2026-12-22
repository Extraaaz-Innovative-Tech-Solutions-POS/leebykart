import { riderUploadRoute } from "@/lib/api-core/rider/uploads";
import { riderPrivateRoute } from "@/lib/api-next/routes";

export const POST = riderPrivateRoute(riderUploadRoute);
