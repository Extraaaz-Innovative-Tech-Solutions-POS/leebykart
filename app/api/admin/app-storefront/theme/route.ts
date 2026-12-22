import { withApi } from "@/lib/api/handler";
import { successResponse } from "@/lib/api/response";
import { validateBody } from "@/lib/api/validate";
import { getAppStorefrontForAdmin } from "@/lib/app-storefront/get-app-storefront";
import { normalizeAppTheme } from "@/lib/app-storefront/theme";
import { audit, createAuditContext } from "@/lib/audit";
import { CACHE_TAGS, revalidateCacheTags } from "@/lib/cache-invalidation";
import { STORE_BUILDER_DEMO_MODE_MESSAGE } from "@/lib/demo-mode-shared";
import { APP_STOREFRONT_KEY, AppStorefront } from "@/models/app-storefront.model";
import * as z from "zod";

/** The shopper app's theme (Online Store → Mobile App → Themes). */
export const GET = withApi({ auth: "admin" }, async () => {
  const { theme } = await getAppStorefrontForAdmin();
  return successResponse({ theme });
});

// The colours themselves are checked by normalizeAppTheme: a token the app
// does not have, or a value it cannot read, is dropped rather than refused.
const ThemeBodySchema = z.object({
  theme: z.object({
    mode: z.enum(["store", "light", "dark"]),
    colors: z.object({
      light: z.record(z.string(), z.string()),
      dark: z.record(z.string(), z.string()),
    }),
  }),
});

export const PUT = withApi(
  {
    auth: "admin",
    rateLimit: { action: "admin:app-storefront:theme" },
    demo: "block-mutations",
    demoMessage: STORE_BUILDER_DEMO_MODE_MESSAGE,
  },
  async ({ request, session }) => {
    const body = await validateBody(request, ThemeBodySchema);
    const theme = normalizeAppTheme(body.theme);

    await AppStorefront.updateOne(
      { key: APP_STOREFRONT_KEY },
      {
        $set: { theme, updatedBy: session.user.id },
        $setOnInsert: { key: APP_STOREFRONT_KEY },
      },
      { upsert: true },
    );
    // Reaches GET /config, which carries the theme to the app.
    revalidateCacheTags([CACHE_TAGS.appStorefront]);

    await audit(createAuditContext(request, session), {
      action: "UPDATE",
      resource: "settings",
      resourceName: "app-theme",
      changes: { summary: "Updated the shopper app's theme" },
    });

    return successResponse({ theme });
  },
);
