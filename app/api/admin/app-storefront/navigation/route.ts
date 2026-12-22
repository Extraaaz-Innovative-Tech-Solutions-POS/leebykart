import { withApi } from "@/lib/api/handler";
import { successResponse } from "@/lib/api/response";
import { validateBody } from "@/lib/api/validate";
import { getAppStorefrontForAdmin } from "@/lib/app-storefront/get-app-storefront";
import { normalizeAppNavigation } from "@/lib/app-storefront/navigation";
import { audit, createAuditContext } from "@/lib/audit";
import { CACHE_TAGS, revalidateCacheTags } from "@/lib/cache-invalidation";
import { STORE_BUILDER_DEMO_MODE_MESSAGE } from "@/lib/demo-mode-shared";
import { APP_STOREFRONT_KEY, AppStorefront } from "@/models/app-storefront.model";
import * as z from "zod";

/** The shopper app's navigation (Online Store → Mobile App → Navigation). */
export const GET = withApi({ auth: "admin" }, async () => {
  const { navigation } = await getAppStorefrontForAdmin();
  return successResponse({ navigation });
});

// What is a tab, and the rules of the bar, are normalizeAppNavigation's.
const NavigationBodySchema = z.object({
  navigation: z.object({ tabs: z.array(z.string()).max(20) }),
});

export const PUT = withApi(
  {
    auth: "admin",
    rateLimit: { action: "admin:app-storefront:navigation" },
    demo: "block-mutations",
    demoMessage: STORE_BUILDER_DEMO_MODE_MESSAGE,
  },
  async ({ request, session }) => {
    const body = await validateBody(request, NavigationBodySchema);
    const navigation = normalizeAppNavigation(body.navigation);

    await AppStorefront.updateOne(
      { key: APP_STOREFRONT_KEY },
      {
        $set: { navigation, updatedBy: session.user.id },
        $setOnInsert: { key: APP_STOREFRONT_KEY },
      },
      { upsert: true },
    );
    // Reaches GET /config, which carries the layout to the app.
    revalidateCacheTags([CACHE_TAGS.appStorefront]);

    await audit(createAuditContext(request, session), {
      action: "UPDATE",
      resource: "settings",
      resourceName: "app-navigation",
      changes: { summary: "Updated the shopper app's navigation" },
    });

    return successResponse({ navigation });
  },
);
