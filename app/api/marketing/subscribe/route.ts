import { USER_ROLES } from "@/config/app.config";
import { ValidationError } from "@/lib/api/errors";
import { withApi } from "@/lib/api/handler";
import { getClientIP } from "@/lib/api/rate-limit-middleware";
import { successResponse } from "@/lib/api/response";
import { signUpForNewsletter } from "@/lib/customers/newsletter-signup";
import { CampaignBannerSignupSchema } from "@/lib/validations";

/**
 * A visitor's email through the footer's newsletter form. Public, so it is
 * rate limited per address of origin, answers a filled honeypot as if it had
 * worked, and refuses on a demo site (it sends email). The body is the
 * campaign banner form's own — email, locale and the honeypot.
 */
export const POST = withApi(
  {
    auth: "optional",
    rateLimit: { action: "marketing:subscribe", preset: "strict" },
    demo: "block-mutations",
  },
  async ({ request, session }) => {
    const parsed = CampaignBannerSignupSchema.safeParse(await request.json());
    if (!parsed.success) {
      throw new ValidationError({ email: ["Enter a valid email address"] });
    }
    const { email, locale, website } = parsed.data;

    // The hidden field: a person never fills it. Look like success, do nothing.
    if (website) return successResponse({ subscribed: true });

    const signedIn =
      session?.user.role === USER_ROLES.CUSTOMER &&
      session.user.email.toLowerCase() === email;
    await signUpForNewsletter({
      email,
      userId: signedIn ? session.user.id : null,
      ip: getClientIP(request),
      locale,
    });
    return successResponse({ subscribed: true });
  },
);
