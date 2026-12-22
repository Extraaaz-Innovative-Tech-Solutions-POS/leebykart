import { riderNotificationListRoute, riderNotificationsMarkReadRoute } from "@/lib/api-core/rider/notifications";
import { riderPrivateRoute } from "@/lib/api-next/routes";

export const GET = riderPrivateRoute(riderNotificationListRoute);
export const PATCH = riderPrivateRoute(riderNotificationsMarkReadRoute);
