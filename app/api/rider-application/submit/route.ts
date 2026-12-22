import { withApi } from "@/lib/api/handler";
import { successResponse } from "@/lib/api/response";
import { loadApplicantAccount, readApplicantState, submitApplication } from "@/lib/delivery/application";
import { presentState } from "@/lib/delivery/application-view";
import { deliveryCopy } from "@/lib/delivery/copy";
import { localeOrDefault } from "@/lib/delivery/onboarding-notify";

/** POST /api/rider-application/submit — submit the application, or resubmit it after changes (module spec §3). */
export const POST = withApi(
  { auth: "user", rateLimit: { action: "rider-application:submit", preset: "moderate" }, demo: "block-mutations" },
  async ({ request, session }) => {
    const locale = await localeOrDefault(request.nextUrl.searchParams.get("locale"));
    await submitApplication({ account: await loadApplicantAccount(session.user.id), locale });
    const state = await readApplicantState({ userId: session.user.id, source: "website" });
    return successResponse(presentState(state, await deliveryCopy(locale)), "Application submitted");
  },
);
