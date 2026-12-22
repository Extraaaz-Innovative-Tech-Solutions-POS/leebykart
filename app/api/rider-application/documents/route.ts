import { withApi } from "@/lib/api/handler";
import { ApiError, ValidationError } from "@/lib/api/errors";
import { successResponse } from "@/lib/api/response";
import { loadApplicantAccount, attachApplicationDocument } from "@/lib/delivery/application";
import { documentLabels, presentApplicationDocument } from "@/lib/delivery/application-view";
import { deliveryCopy } from "@/lib/delivery/copy";
import { localeOrDefault } from "@/lib/delivery/onboarding-notify";
import { RIDER_UPLOAD_MAX_BYTES } from "@/lib/delivery/private-files";

/** The form around the file: its boundaries, the key and the date. */
const FORM_OVERHEAD_BYTES = 512 * 1024;

/**
 * POST /api/rider-application/documents — one document (multipart: `file`,
 * `key`, `expiresOn`), kept privately (module spec §3, §20). Sending the same
 * document again replaces it.
 */
export const POST = withApi(
  { auth: "user", rateLimit: { action: "rider-application:documents", preset: "moderate" }, demo: "block-mutations" },
  async ({ request, session }) => {
    const declared = Number(request.headers.get("content-length"));
    if (Number.isFinite(declared) && declared > RIDER_UPLOAD_MAX_BYTES + FORM_OVERHEAD_BYTES) {
      const tooLarge = new ApiError(`Files can be at most ${RIDER_UPLOAD_MAX_BYTES / (1024 * 1024)} MB.`, 413);
      tooLarge.details = { reason: "UPLOAD_TOO_LARGE" };
      throw tooLarge;
    }
    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      throw new ValidationError({ file: ["Send the file as multipart/form-data."] });
    }
    const key = form.get("key");
    const expiresOn = form.get("expiresOn");
    if (typeof key !== "string" || !key.trim()) throw new ValidationError({ key: ["Say which document this is."] });

    const locale = await localeOrDefault(request.nextUrl.searchParams.get("locale"));
    const { document, form: applicationForm } = await attachApplicationDocument({
      account: await loadApplicantAccount(session.user.id),
      source: "website",
      locale,
      key: key.trim(),
      file: form.get("file"),
      expiresOn: typeof expiresOn === "string" ? expiresOn : undefined,
    });
    return successResponse(
      presentApplicationDocument(document, documentLabels(applicationForm, await deliveryCopy(locale))),
      "Document saved",
      201,
    );
  },
);
