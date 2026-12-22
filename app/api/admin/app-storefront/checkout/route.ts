import { withApi } from "@/lib/api/handler";
import { successResponse } from "@/lib/api/response";
import { validateBody } from "@/lib/api/validate";
import { normalizeAppCheckout } from "@/lib/app-storefront/checkout";
import { getAppStorefrontForAdmin } from "@/lib/app-storefront/get-app-storefront";
import { audit, createAuditContext } from "@/lib/audit";
import { CACHE_TAGS, revalidateCacheTags } from "@/lib/cache-invalidation";
import { STORE_BUILDER_DEMO_MODE_MESSAGE } from "@/lib/demo-mode-shared";
import { APP_STOREFRONT_KEY, AppStorefront } from "@/models/app-storefront.model";
import * as z from "zod";

/** What the store changed in the checkout for the shopper app. */
export const GET = withApi({ auth: "admin" }, async () => {
  const { checkout } = await getAppStorefrontForAdmin();
  return successResponse({ checkout });
});

// Which settings may differ, and with what values, is normalizeAppCheckout's.
const CheckoutBodySchema = z.object({ checkout: z.record(z.string(), z.unknown()) });

export const PUT = withApi(
  {
    auth: "admin",
    rateLimit: { action: "admin:app-storefront:checkout" },
    demo: "block-mutations",
    demoMessage: STORE_BUILDER_DEMO_MODE_MESSAGE,
  },
  async ({ request, session }) => {
    const body = await validateBody(request, CheckoutBodySchema);
    const checkout = normalizeAppCheckout(body.checkout);

    await AppStorefront.updateOne(
      { key: APP_STOREFRONT_KEY },
      {
        $set: { checkout, updatedBy: session.user.id },
        $setOnInsert: { key: APP_STOREFRONT_KEY },
      },
      { upsert: true },
    );
    // The app's checkout forms read these on their next request.
    revalidateCacheTags([CACHE_TAGS.appStorefront]);

    await audit(createAuditContext(request, session), {
      action: "UPDATE",
      resource: "settings",
      resourceName: "app-checkout",
      changes: { summary: "Updated the shopper app's checkout" },
    });

    return successResponse({ checkout });
  },
);
