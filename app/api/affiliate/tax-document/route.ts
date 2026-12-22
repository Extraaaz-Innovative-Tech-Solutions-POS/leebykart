/**
 * POST /api/affiliate/tax-document — an affiliate's own tax/KYC document
 * upload, ahead of POST /api/affiliate/tax. Private storage, like the vendor
 * verification documents (lib/affiliate/tax-documents.ts mirrors
 * lib/vendors/vendor-documents.ts); the response carries a storage key, never
 * a URL.
 */

import "server-only";
import { withApi } from "@/lib/api/handler";
import { ValidationError } from "@/lib/api/errors";
import { successResponse } from "@/lib/api/response";
import { getStorageConfig, getStorageService, validateUpload } from "@/lib/storage";
import {
  AFFILIATE_TAX_DOCUMENT_MAX_SIZE_MB,
  AFFILIATE_TAX_DOCUMENT_MIME_TYPES,
  affiliateTaxDocumentScope,
} from "@/lib/affiliate/tax-documents";

export const POST = withApi(
  { auth: "user", rateLimit: { action: "affiliate:tax-document:upload", preset: "moderate" } },
  async ({ request, session }) => {
    const formData = await request.formData();
    const file = formData.get("file");
    if (!(file instanceof File)) throw new ValidationError("No file provided");

    const mimeType = file.type || "application/octet-stream";
    if (!(AFFILIATE_TAX_DOCUMENT_MIME_TYPES as readonly string[]).includes(mimeType)) {
      throw new ValidationError("Only PDF, PNG, JPG or WebP files are allowed");
    }
    if (file.size > AFFILIATE_TAX_DOCUMENT_MAX_SIZE_MB * 1024 * 1024) {
      throw new ValidationError(`File is larger than ${AFFILIATE_TAX_DOCUMENT_MAX_SIZE_MB}MB`);
    }

    const config = await getStorageConfig();
    const validation = validateUpload(config, file.size, mimeType);
    if (!validation.valid) throw new ValidationError(validation.error || "Upload rejected");

    const storage = await getStorageService();
    const buffer = Buffer.from(await file.arrayBuffer());
    const result = await storage.uploadPrivateFile(buffer, {
      fileName: file.name,
      contentType: mimeType,
      fileSize: file.size,
      customPath: affiliateTaxDocumentScope(session.user.id),
      metadata: {
        uploadedBy: session.user.id,
        originalName: file.name,
        purpose: "affiliate-tax",
      },
    });

    return successResponse({ key: result.key, filename: file.name, mimeType, size: file.size });
  },
);
