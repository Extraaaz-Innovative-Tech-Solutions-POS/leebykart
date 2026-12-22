import { withApi } from "@/lib/api/handler";
import { successResponse } from "@/lib/api/response";
import { brandForOrganisation, organisationForHost } from "@/lib/extraaaz/branding";

/**
 * The brand for the host the request arrived on (WL-2), for screens shown
 * before sign-in: `acme.leebykart.in` shows Acme's name, logo and colours.
 */
export const GET = withApi({ auth: "optional", rateLimit: { action: "extraaaz:brand", preset: "lenient" } }, async ({ request }) => {
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  const org = await organisationForHost(host);
  const brand = await brandForOrganisation(org ? String(org._id) : null);
  return successResponse({ brand, organisationId: org ? String(org._id) : null });
});
