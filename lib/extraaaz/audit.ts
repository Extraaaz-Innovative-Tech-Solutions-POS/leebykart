import "server-only";

import type { NextRequest } from "next/server";
import { audit, createAuditContext, createSystemAuditContext, type AuditContext } from "@/lib/audit";
import type { AuditAction, AuditResource } from "@/config/audit.config";
import type { ApiSession } from "@/lib/api/handler";

export function networkAuditContext(request?: NextRequest, session?: ApiSession | null): AuditContext {
  if (!request || !session) return createSystemAuditContext();
  return createAuditContext(request, session);
}

/** One audit row for a network decision. Never throws: auditing must not undo the change. */
export async function networkAudit(
  context: AuditContext,
  params: {
    action: AuditAction;
    resource: AuditResource;
    resourceId: string;
    resourceName?: string;
    summary: string;
    before?: Record<string, unknown>;
    after?: Record<string, unknown>;
    metadata?: Record<string, unknown>;
  },
) {
  await audit(context, {
    action: params.action,
    resource: params.resource,
    resourceId: params.resourceId,
    resourceName: params.resourceName,
    changes: { before: params.before, after: params.after, summary: params.summary },
    metadata: params.metadata,
  });
}
