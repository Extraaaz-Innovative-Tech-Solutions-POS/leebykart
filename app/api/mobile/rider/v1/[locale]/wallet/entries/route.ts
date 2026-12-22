import { riderWalletEntriesRoute } from "@/lib/api-core/rider/wallet";
import { riderPrivateRoute } from "@/lib/api-next/routes";

export const GET = riderPrivateRoute(riderWalletEntriesRoute);
