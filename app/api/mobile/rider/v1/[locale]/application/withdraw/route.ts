import { riderApplicationWithdrawRoute } from "@/lib/api-core/rider/application";
import { riderPrivateRoute } from "@/lib/api-next/routes";

export const POST = riderPrivateRoute(riderApplicationWithdrawRoute);
