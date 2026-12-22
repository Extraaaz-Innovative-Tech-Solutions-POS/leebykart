import { withApi } from "@/lib/api/handler";
import { successResponse } from "@/lib/api/response";
import { loadApplicantAccount, readApplicantState, withdrawApplication } from "@/lib/delivery/application";
import { presentState } from "@/lib/delivery/application-view";
import { deliveryCopy } from "@/lib/delivery/copy";
import { localeOrDefault } from "@/lib/delivery/onboarding-notify";

/** POST /api/rider-application/withdraw — withdraw the application before a decision (module spec §3). */
export const POST = withApi(
  { auth: "user", rateLimit: { action: "rider-application:withdraw", preset: "moderate" }, demo: "block-mutations" },
  async ({ request, session }) => {
    const locale = await localeOrDefault(request.nextUrl.searchParams.get("locale"));
    await withdrawApplication({ account: await loadApplicantAccount(session.user.id) });
    const state = await readApplicantState({ userId: session.user.id, source: "website" });
    return successResponse(presentState(state, await deliveryCopy(locale)), "Application withdrawn");
  },
);
