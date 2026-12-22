import { API_BASE_PATH } from "@/contracts/mobile/rider/v1/common";
import type { ClientInfo } from "@/lib/api-core/client-info";
import type { MobileSession } from "@/lib/api-core/ports";
import type { AuditContext } from "@/lib/audit";

/**
 * Who a Rider API handler is acting as, for the Activity Log: the shopper
 * app's (lib/api-core/shop/audit-context.ts) with the Rider app's name.
 */
export function riderAppAuditContext(input: {
  session: MobileSession;
  client: ClientInfo;
  requestId?: string;
  locale: string;
  method: string;
  /** The endpoint's path under the locale: `/me`. */
  path: string;
}): AuditContext {
  const { session, client, requestId, locale, method, path } = input;
  return {
    userId: session.user.id,
    userEmail: session.user.email,
    userRole: session.user.role,
    origin: {
      ...(client.ip ? { ip: client.ip } : {}),
      ...(requestId ? { requestId } : {}),
      method,
      path: `${API_BASE_PATH}/${locale}${path}`,
      userAgent: ["Storify Rider app", client.platform, client.appVersion].filter(Boolean).join(" "),
    },
  };
}
