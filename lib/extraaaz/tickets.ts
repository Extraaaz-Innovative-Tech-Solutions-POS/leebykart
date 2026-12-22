import "server-only";

import { Types } from "mongoose";
import { AuthorizationError, ConflictError, NotFoundError, ValidationError } from "@/lib/api/errors";
import type { AuditContext } from "@/lib/audit";
import { NetworkTicket, type NetworkTicketRecord, TICKET_CATEGORIES } from "@/models/network/ticket.model";
import { NetworkOrganisation, type OrganisationRecord } from "@/models/network/organisation.model";
import { nextSequence } from "@/models/network/withdrawal.model";
import type { NetworkViewer } from "@/lib/extraaaz/access";
import { networkAudit } from "@/lib/extraaaz/audit";
import { sendNetworkEmail, vendorEmail } from "@/lib/extraaaz/notify";
import { vendorOrgPath } from "@/lib/extraaaz/organisations";
import { scopeFilter } from "@/lib/extraaaz/tree";
import { firstHolder, nextHop } from "@/lib/extraaaz/ticket-route";

const appUrl = () => (process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000").replace(/\/+$/, "");

async function organisationEmail(id: string | null): Promise<{ email: string | null; name: string }> {
  if (!id) return { email: process.env.EXTRAAAZ_SUPPORT_EMAIL || null, name: "the platform" };
  const org = await NetworkOrganisation.findById(id).select("name kind kyc.email brand.supportEmail").lean<OrganisationRecord>();
  return { email: (org?.brand as { supportEmail?: string } | undefined)?.supportEmail || org?.kyc?.email || null, name: org?.name ?? "the branch" };
}

async function notifyHolder(ticket: NetworkTicketRecord, subject: string, body: string) {
  const holder = await organisationEmail(ticket.assignedTo ?? null);
  if (!holder.email) return;
  await sendNetworkEmail({
    organisationId: ticket.assignedTo ?? null,
    to: holder.email,
    subject,
    heading: subject,
    body,
    actionLabel: "Open the ticket",
    actionUrl: `${appUrl()}/network?tab=tickets`,
    dedupeKey: `ticket:${ticket._id}:${subject}:${ticket.messages?.length ?? 0}`,
  }).catch(() => undefined);
}

async function notifyRequester(ticket: NetworkTicketRecord, subject: string, body: string) {
  const to = ticket.requesterVendorId ? await vendorEmail(ticket.requesterVendorId) : (await organisationEmail(ticket.requesterOrganisationId ?? null)).email;
  if (!to) return;
  await sendNetworkEmail({
    organisationId: ticket.orgPath?.[ticket.orgPath.length - 1] ?? null,
    to,
    subject,
    heading: subject,
    body,
    actionLabel: "Open the ticket",
    actionUrl: `${appUrl()}/network?tab=tickets`,
    dedupeKey: `ticket:${ticket._id}:req:${subject}:${ticket.messages?.length ?? 0}`,
  }).catch(() => undefined);
}

export async function listTickets(viewer: NetworkViewer, status?: string) {
  const filter: Record<string, unknown> =
    viewer.scope.level === "vendor" ? { requesterVendorId: viewer.scope.vendorId } : scopeFilter(viewer.scope, ["requesterVendorId"]);
  if (status) filter.status = status;
  const rows = await NetworkTicket.find(filter).sort({ updatedAt: -1 }).limit(300).lean<NetworkTicketRecord[]>();
  if (viewer.scope.level === "vendor") return rows.map((t) => ({ ...t, messages: (t.messages ?? []).filter((m) => !m.internal) }));
  return rows;
}

async function loadTicket(viewer: NetworkViewer, id: string) {
  if (!Types.ObjectId.isValid(id)) throw new NotFoundError("Ticket");
  const ticket = await NetworkTicket.findById(id).lean<NetworkTicketRecord>();
  if (!ticket) throw new NotFoundError("Ticket");
  const scope = viewer.scope;
  const visible =
    scope.level === "platform" ||
    (scope.level === "vendor" && ticket.requesterVendorId === scope.vendorId) ||
    (scope.level === "organisation" && (ticket.orgPath ?? []).includes(scope.organisationId));
  if (!visible) throw new NotFoundError("Ticket");
  return ticket;
}

/** Whether the viewer is the one holding the ticket now. */
function holds(viewer: NetworkViewer, ticket: NetworkTicketRecord) {
  if (viewer.scope.level === "platform") return true;
  return viewer.scope.level === "organisation" && ticket.assignedTo === viewer.scope.organisationId;
}

/** A seller (or a branch) opens a ticket; it lands with the nearest branch above. */
export async function openTicket(
  viewer: NetworkViewer,
  input: { subject: string; message: string; category?: (typeof TICKET_CATEGORIES)[number]; networkOrderId?: string },
  context: AuditContext,
) {
  if (viewer.scope.level === "platform") throw new ValidationError("The platform answers tickets; it does not open them");
  let path: string[];
  let requesterVendorId: string | undefined;
  let requesterOrganisationId: string | undefined;
  if (viewer.scope.level === "vendor") {
    requesterVendorId = viewer.scope.vendorId;
    path = (await vendorOrgPath(viewer.scope.vendorId)).path;
  } else {
    requesterOrganisationId = viewer.scope.organisationId;
    path = [...(viewer.organisation?.path ?? []).map(String), viewer.scope.organisationId];
  }
  const assignedTo = firstHolder(path, requesterOrganisationId);
  const doc = await NetworkTicket.create({
    number: `TK-${String(await nextSequence("network-ticket")).padStart(6, "0")}`,
    subject: input.subject,
    category: input.category ?? "other",
    openedBy: viewer.userId,
    requesterVendorId,
    requesterOrganisationId,
    orgPath: path,
    assignedTo,
    networkOrderId: input.networkOrderId && Types.ObjectId.isValid(input.networkOrderId) ? new Types.ObjectId(input.networkOrderId) : undefined,
    messages: [{ by: viewer.userId, text: input.message }],
    hops: [{ to: assignedTo ?? "platform", by: viewer.userId, note: "Opened" }],
  });
  const ticket = doc.toObject() as NetworkTicketRecord;
  await notifyHolder(ticket, `New ticket ${ticket.number}: ${ticket.subject}`, input.message.slice(0, 1000));
  await networkAudit(context, { action: "CREATE", resource: "networkTicket", resourceId: String(ticket._id), resourceName: ticket.number, summary: `Ticket opened: ${input.subject}` });
  return ticket;
}

export async function replyTicket(viewer: NetworkViewer, id: string, input: { text: string; internal?: boolean }) {
  const ticket = await loadTicket(viewer, id);
  if (ticket.status === "closed") throw new ConflictError("This ticket is closed");
  const internal = Boolean(input.internal) && viewer.scope.level !== "vendor";
  const fromRequester = viewer.scope.level === "vendor" || (viewer.scope.level === "organisation" && viewer.scope.organisationId === ticket.requesterOrganisationId);
  await NetworkTicket.updateOne(
    { _id: ticket._id },
    { $push: { messages: { at: new Date(), by: viewer.userId, text: input.text, internal } }, $set: { status: fromRequester ? "open" : internal ? ticket.status : "waiting" } },
  );
  const fresh = (await NetworkTicket.findById(ticket._id).lean<NetworkTicketRecord>())!;
  if (fromRequester) await notifyHolder(fresh, `Reply on ${ticket.number}`, input.text.slice(0, 1000));
  else if (!internal) await notifyRequester(fresh, `Reply on your ticket ${ticket.number}`, input.text.slice(0, 1000));
}

/** Move the ticket one hop up the tree (FR-43); each hop is logged and the new holder emailed. */
export async function escalateTicket(viewer: NetworkViewer, id: string, note: string, context: AuditContext) {
  const ticket = await loadTicket(viewer, id);
  if (!holds(viewer, ticket)) throw new AuthorizationError("Only the branch holding the ticket escalates it");
  if (ticket.assignedTo === null) throw new ConflictError("The platform is the top of the tree");
  const to = nextHop((ticket.orgPath ?? []).map(String), ticket.assignedTo ?? null);
  await NetworkTicket.updateOne(
    { _id: ticket._id },
    { $set: { assignedTo: to, status: "open" }, $push: { hops: { at: new Date(), from: ticket.assignedTo, to: to ?? "platform", by: viewer.userId, note } } },
  );
  const fresh = (await NetworkTicket.findById(ticket._id).lean<NetworkTicketRecord>())!;
  await notifyHolder(fresh, `Ticket escalated to you: ${ticket.number}`, `${ticket.subject}\n\n${note}`);
  await networkAudit(context, { action: "UPDATE", resource: "networkTicket", resourceId: String(ticket._id), resourceName: ticket.number, summary: `Escalated to ${to ?? "platform"}`, metadata: { note } });
}

export async function setTicketStatus(viewer: NetworkViewer, id: string, status: "resolved" | "closed" | "open", context: AuditContext) {
  const ticket = await loadTicket(viewer, id);
  const requester = viewer.scope.level === "vendor" || (viewer.scope.level === "organisation" && viewer.scope.organisationId === ticket.requesterOrganisationId);
  if (!holds(viewer, ticket) && !requester) throw new AuthorizationError("Only the holder or the requester changes this ticket");
  await NetworkTicket.updateOne({ _id: ticket._id }, { $set: { status, ...(status === "resolved" ? { resolvedAt: new Date() } : {}) } });
  if (status === "resolved" && !requester) {
    await notifyRequester(ticket, `Ticket ${ticket.number} resolved`, `${ticket.subject} was marked resolved. Reply to reopen it.`);
  }
  await networkAudit(context, { action: "STATUS_CHANGE", resource: "networkTicket", resourceId: String(ticket._id), resourceName: ticket.number, summary: `Ticket ${status}` });
}
