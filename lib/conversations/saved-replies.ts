import { Types } from "mongoose";
import { AuthorizationError, NotFoundError, ValidationError } from "@/lib/api/errors";
import { connectDB } from "@/lib/db";
import { assertConversationAccess } from "@/lib/conversations/service";
import type { ConversationViewer } from "@/lib/conversations/types";
import {
  assertStoreConversationPermission,
  isStoreViewer,
} from "@/lib/conversations/viewer";
import {
  SAVED_REPLY_BODY_MAX_LENGTH,
  SAVED_REPLY_TITLE_MAX_LENGTH,
} from "@/lib/conversations/saved-reply-limits";
import { ConversationSavedReply } from "@/models/conversation-saved-reply.model";

export interface SavedReplyDTO {
  _id: string;
  title: string;
  body: string;
}

/** A store's saved replies are capped so the list in the reply box stays a list. */
const MAX_SAVED_REPLIES = 100;

/**
 * The store a conversation belongs to, whose replies are the viewer's to use:
 * the viewer must be on the store's side with the right to reply, and able to
 * open the conversation. A seller's team sees that seller's replies; the
 * platform's team the platform's — an admin reading a seller's thread uses
 * the seller's, so the answers match the store being written for.
 */
async function savedReplyScope(conversationId: string, viewer: ConversationViewer) {
  if (!isStoreViewer(viewer)) {
    throw new AuthorizationError("Only store users can use saved replies");
  }
  if (viewer.kind !== "admin") assertStoreConversationPermission(viewer, "reply");
  await connectDB();
  const conversation = await assertConversationAccess(conversationId, viewer);
  const ownerVendorId = conversation.ownerVendorId
    ? new Types.ObjectId(
        String(
          (conversation.ownerVendorId as { _id?: unknown })._id ??
            conversation.ownerVendorId,
        ),
      )
    : undefined;
  return ownerVendorId
    ? { query: { ownerType: "vendor" as const, ownerVendorId }, ownerVendorId }
    : { query: { ownerType: "platform" as const }, ownerVendorId: undefined };
}

function toDTO(reply: { _id: unknown; title: string; body: string }): SavedReplyDTO {
  return { _id: String(reply._id), title: reply.title, body: reply.body };
}

function cleanReply(input: { title: string; body: string }) {
  const title = input.title.trim();
  const body = input.body.replace(/\r\n?/g, "\n").trim();
  if (!title) throw new ValidationError("Give the reply a title");
  if (!body) throw new ValidationError("Write the reply");
  if (title.length > SAVED_REPLY_TITLE_MAX_LENGTH) {
    throw new ValidationError(
      `The title can be ${SAVED_REPLY_TITLE_MAX_LENGTH} characters at most`,
    );
  }
  if (body.length > SAVED_REPLY_BODY_MAX_LENGTH) {
    throw new ValidationError(
      `The reply can be ${SAVED_REPLY_BODY_MAX_LENGTH} characters at most`,
    );
  }
  return { title, body };
}

export async function listSavedReplies(params: {
  conversationId: string;
  viewer: ConversationViewer;
}): Promise<SavedReplyDTO[]> {
  const scope = await savedReplyScope(params.conversationId, params.viewer);
  const rows = await ConversationSavedReply.find(scope.query)
    .sort({ title: 1, _id: 1 })
    .limit(MAX_SAVED_REPLIES)
    .select("title body")
    .lean<Array<{ _id: unknown; title: string; body: string }>>();
  return rows.map(toDTO);
}

export async function createSavedReply(params: {
  conversationId: string;
  viewer: ConversationViewer;
  title: string;
  body: string;
}): Promise<SavedReplyDTO> {
  const scope = await savedReplyScope(params.conversationId, params.viewer);
  const content = cleanReply(params);
  if ((await ConversationSavedReply.countDocuments(scope.query)) >= MAX_SAVED_REPLIES) {
    throw new ValidationError(
      `A store can keep ${MAX_SAVED_REPLIES} saved replies at most`,
    );
  }
  const reply = await ConversationSavedReply.create({
    ...scope.query,
    ...content,
    createdByUserId: new Types.ObjectId(
      (params.viewer as { userId: string }).userId,
    ),
  });
  return toDTO(reply);
}

export async function updateSavedReply(params: {
  conversationId: string;
  replyId: string;
  viewer: ConversationViewer;
  title: string;
  body: string;
}): Promise<SavedReplyDTO> {
  const scope = await savedReplyScope(params.conversationId, params.viewer);
  if (!Types.ObjectId.isValid(params.replyId)) throw new NotFoundError("Saved reply");
  const reply = await ConversationSavedReply.findOneAndUpdate(
    { ...scope.query, _id: new Types.ObjectId(params.replyId) },
    { $set: cleanReply(params) },
    { returnDocument: "after" },
  );
  if (!reply) throw new NotFoundError("Saved reply");
  return toDTO(reply);
}

export async function deleteSavedReply(params: {
  conversationId: string;
  replyId: string;
  viewer: ConversationViewer;
}): Promise<void> {
  const scope = await savedReplyScope(params.conversationId, params.viewer);
  if (!Types.ObjectId.isValid(params.replyId)) throw new NotFoundError("Saved reply");
  const result = await ConversationSavedReply.deleteOne({
    ...scope.query,
    _id: new Types.ObjectId(params.replyId),
  });
  if (result.deletedCount === 0) throw new NotFoundError("Saved reply");
}
