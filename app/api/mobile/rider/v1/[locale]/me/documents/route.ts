import { riderDocumentListRoute } from "@/lib/api-core/rider/documents";
import { riderPrivateRoute } from "@/lib/api-next/routes";

export const GET = riderPrivateRoute(riderDocumentListRoute);
