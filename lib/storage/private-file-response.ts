import { NextResponse } from "next/server";
import { notFoundResponse } from "@/lib/api/response";
import { getStorageService } from "@/lib/storage";

const DOWNLOAD_URL_TTL_SECONDS = 300;

/** RFC 6266 Content-Disposition with a UTF-8 fallback for non-ASCII names. */
function disposition(kind: "attachment" | "inline", filename: string): string {
  const ascii = filename.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}

/**
 * A privately stored file, opened for someone who may see it: a 302 to a
 * link that expires in five minutes where the provider can sign one, the bytes
 * streamed (never cached) where it cannot. A file that is gone reads as
 * missing, not as a server error.
 *
 * Whether this person may see this file is the caller's to decide before
 * asking; the key must also be one of the module's own (`isRiderProofKey`,
 * `isRiderDocumentKey`), which keeps a crafted key out of other private files.
 */
export async function privateFileResponse(
  key: string,
  options: { filename?: string; inline?: boolean; contentType?: string } = {},
): Promise<Response> {
  const storage = await getStorageService();
  const filename = options.filename || key.split("/").pop() || "file";
  const kind = options.inline ? "inline" : "attachment";

  let download;
  try {
    download = await storage.getPrivateDownload(key, {
      expiresInSeconds: DOWNLOAD_URL_TTL_SECONDS,
      filename,
      disposition: kind,
    });
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return notFoundResponse("File");
    throw error;
  }
  if (download.kind === "redirect") return NextResponse.redirect(download.url, 302);

  const headers = new Headers({
    "Content-Type": options.contentType || "application/octet-stream",
    "Content-Disposition": disposition(kind, filename),
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  });
  if (download.size) headers.set("Content-Length", String(download.size));
  return new Response(download.body, { headers });
}
