import { withApi } from "@/lib/api/handler";
import { successResponse } from "@/lib/api/response";
import { validateBody } from "@/lib/api/validate";
import { SaveApplicationRequest } from "@/contracts/mobile/rider/v1/application";
import { loadApplicantAccount, readApplicantState, saveApplication } from "@/lib/delivery/application";
import { presentState } from "@/lib/delivery/application-view";
import { deliveryCopy } from "@/lib/delivery/copy";
import { localeOrDefault } from "@/lib/delivery/onboarding-notify";

/**
 * The website's "Become a rider" page (module spec §3, §19): the same
 * application the Rider app fills in, for visitors who have an account and
 * customers. The answers are the Rider API's (contracts/mobile/rider/v1/
 * application.ts); the session is the website's own.
 *
 * GET /api/rider-application?locale=&invite= — the form, their application
 * and whether they can apply. `invite` is an invitation link's token.
 */
export const GET = withApi(
  { auth: "user", rateLimit: { action: "rider-application:get", preset: "lenient" } },
  async ({ request, session }) => {
    const search = request.nextUrl.searchParams;
    const locale = await localeOrDefault(search.get("locale"));
    const state = await readApplicantState({
      userId: session.user.id,
      source: "website",
      inviteToken: search.get("invite") ?? undefined,
    });
    return successResponse(presentState(state, await deliveryCopy(locale)));
  },
);

/** PUT /api/rider-application — save answers as a draft; the first save starts the application. */
export const PUT = withApi(
  { auth: "user", rateLimit: { action: "rider-application:save", preset: "moderate" }, demo: "block-mutations" },
  async ({ request, session }) => {
    const body = await validateBody(request, SaveApplicationRequest);
    const locale = await localeOrDefault(request.nextUrl.searchParams.get("locale"));
    await saveApplication({
      account: await loadApplicantAccount(session.user.id),
      source: "website",
      locale,
      answers: body.answers,
      inviteToken: body.inviteToken,
    });
    const state = await readApplicantState({ userId: session.user.id, source: "website" });
    return successResponse(presentState(state, await deliveryCopy(locale)));
  },
);
