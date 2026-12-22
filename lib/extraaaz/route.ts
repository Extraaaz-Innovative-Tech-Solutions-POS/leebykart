import "server-only";

import type { NextRequest, NextResponse } from "next/server";
import { withApi, type ApiSession } from "@/lib/api/handler";
import type { AuditContext } from "@/lib/audit";
import { resolveNetworkViewer, type NetworkViewer } from "@/lib/extraaaz/access";
import { networkAuditContext } from "@/lib/extraaaz/audit";

interface NetworkRouteContext<TParams> {
  request: NextRequest;
  params: TParams;
  session: ApiSession;
  viewer: NetworkViewer;
  audit: () => AuditContext;
}

/**
 * A network route: signed in, rate limited, with the caller resolved to their
 * place in the tree. The store's own team is also held to its role by
 * TEAM_API_RULES under /api/extraaaz.
 */
export function networkRoute<TParams = Record<string, never>>(
  action: string,
  handler: (ctx: NetworkRouteContext<TParams>) => Promise<NextResponse | Response>,
  options: { preset?: "strict" | "moderate" | "lenient"; demo?: "block-mutations" | "allow" } = {},
) {
  return withApi<TParams>(
    {
      auth: "user",
      rateLimit: { action: `extraaaz:${action}`, preset: options.preset ?? "moderate" },
      ...(options.demo ? { demo: options.demo } : {}),
    },
    async ({ request, params, session }) => {
      const viewer = await resolveNetworkViewer(session, request);
      return handler({
        request,
        params,
        session,
        viewer,
        audit: () => networkAuditContext(request, session),
      });
    },
  );
}

export function searchParam(request: NextRequest, name: string): string | undefined {
  const value = request.nextUrl.searchParams.get(name);
  return value && value.trim() ? value.trim() : undefined;
}
