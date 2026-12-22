/**
 * GET /api/admin/affiliates/documents?key=… — serve a privately stored
 * affiliate tax/KYC document to an admin. Same shape as
 * app/api/admin/vendors/documents/route.ts: S3/R2 installs get a 302 to a
 * short-lived signed URL, local storage streams the bytes. Gated by the
 * existing /api/admin/affiliates permission rule (longest-prefix match in
 * lib/access/team-route-permissions.ts) — the spec's "only admins with the
 * permission can open it".
 */

import { NextResponse } from "next/server";
import { withApi } from "@/lib/api/handler";
import { ValidationError } from "@/lib/api/errors";
import { notFoundResponse } from "@/lib/api/response";
import { getStorageService } from "@/lib/storage";
import { isAffiliateTaxDocumentKey } from "@/lib/affiliate/tax-documents";

const DOWNLOAD_URL_TTL_SECONDS = 300;

/** RFC 6266 Content-Disposition with a UTF-8 fallback for non-ASCII names. */
function attachmentDisposition(filename: string): string {
  const ascii = filename.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}

export const GET = withApi(
  { auth: "admin", rateLimit: { action: "admin:affiliate-documents:file", preset: "moderate" } },
  async ({ request }) => {
    const key = new URL(request.url).searchParams.get("key") || "";

    // The prefix + segment check is the authorization boundary within private
    // storage: it stops a crafted key from reaching other private files.
    if (!isAffiliateTaxDocumentKey(key)) {
      throw new ValidationError("Invalid document key");
    }

    const storage = await getStorageService();
    const filename = key.split("/").pop() || "document";

    let download;
    try {
      download = await storage.getPrivateDownload(key, {
        expiresInSeconds: DOWNLOAD_URL_TTL_SECONDS,
        filename,
      });
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === "ENOENT") {
        return notFoundResponse("Document");
      }
      throw error;
    }

    if (download.kind === "redirect") {
      return NextResponse.redirect(download.url, 302);
    }

    const headers = new Headers({
      "Content-Type": "application/octet-stream",
      "Content-Disposition": attachmentDisposition(filename),
      "Cache-Control": "private, no-store",
    });
    if (download.size) headers.set("Content-Length", String(download.size));
    return new Response(download.body, { headers });
  },
);
