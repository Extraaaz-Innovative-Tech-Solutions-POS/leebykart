import * as z from "zod";
import { successResponse } from "@/lib/api/response";
import { validateBody } from "@/lib/api/validate";
import { TICKET_CATEGORIES } from "@/models/network/ticket.model";
import { escalateTicket, listTickets, openTicket, replyTicket, setTicketStatus } from "@/lib/extraaaz/tickets";
import { networkRoute, searchParam } from "@/lib/extraaaz/route";

const BodySchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("open"),
    subject: z.string().trim().min(3).max(200),
    message: z.string().trim().min(3).max(5000),
    category: z.enum(TICKET_CATEGORIES).optional(),
    networkOrderId: z.string().optional(),
  }),
  z.object({ action: z.literal("reply"), id: z.string().min(1), text: z.string().trim().min(1).max(5000), internal: z.boolean().optional() }),
  z.object({ action: z.literal("escalate"), id: z.string().min(1), note: z.string().trim().min(3).max(1000) }),
  z.object({ action: z.literal("status"), id: z.string().min(1), status: z.enum(["resolved", "closed", "open"]) }),
]);

export const GET = networkRoute("tickets:read", async ({ request, viewer }) => {
  return successResponse({ tickets: await listTickets(viewer, searchParam(request, "status")) });
});

export const POST = networkRoute("tickets:write", async ({ request, viewer, audit }) => {
  const body = await validateBody(request, BodySchema);
  switch (body.action) {
    case "open": {
      const { action: _a, ...input } = body;
      return successResponse({ ticket: await openTicket(viewer, input, audit()) }, "Ticket opened");
    }
    case "reply":
      await replyTicket(viewer, body.id, body);
      return successResponse({ ok: true }, "Reply sent");
    case "escalate":
      await escalateTicket(viewer, body.id, body.note, audit());
      return successResponse({ ok: true }, "Escalated");
    case "status":
      await setTicketStatus(viewer, body.id, body.status, audit());
      return successResponse({ ok: true }, `Ticket ${body.status}`);
  }
});
