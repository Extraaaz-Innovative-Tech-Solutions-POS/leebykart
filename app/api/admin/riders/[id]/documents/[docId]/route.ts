import { Types } from "mongoose";
import { withApi } from "@/lib/api/handler";
import { notFoundResponse } from "@/lib/api/response";
import { connectDB } from "@/lib/db";
import { isRiderDocumentKey } from "@/lib/delivery/private-files";
import { privateFileResponse } from "@/lib/storage/private-file-response";
import { RiderDocument } from "@/models/rider-document.model";

/**
 * GET /api/admin/riders/[id]/documents/[docId]?file=renewal — a rider's
 * document (or, with `file=renewal`, the renewal waiting for review), for a
 * reviewer (module spec §3, §20): a link that expires in five minutes, or the
 * file streamed where the storage cannot sign one. Never cached.
 */
export const GET = withApi<{ id: string; docId: string }>(
  { auth: "admin", rateLimit: { action: "admin:riders:document", preset: "moderate" } },
  async ({ request, params }) => {
    if (!Types.ObjectId.isValid(params.id) || !Types.ObjectId.isValid(params.docId)) return notFoundResponse("Document");
    await connectDB();
    const document = await RiderDocument.findOne({ _id: params.docId, riderId: params.id })
      .select("+current.storageKey +renewal.storageKey")
      .lean<{
        current: { storageKey?: string; fileName: string; mimeType: string };
        renewal?: { storageKey?: string; fileName: string; mimeType: string };
      } | null>();
    const file = request.nextUrl.searchParams.get("file") === "renewal" ? document?.renewal : document?.current;
    if (!file?.storageKey || !isRiderDocumentKey(file.storageKey)) return notFoundResponse("Document");
    return privateFileResponse(file.storageKey, { filename: file.fileName, inline: true, contentType: file.mimeType });
  },
);
