import { ArrowLeft } from "lucide-react";
import { getTranslations, setRequestLocale } from "next-intl/server";
import Link from "@/components/language/link";
import { FormFlowBuilder } from "@/components/admin/onboarding-flow-builder";
import { Card, CardContent } from "@/components/ui/card";
import { connectDB } from "@/lib/db";
import { RIDER_CUSTOM_FIELD_TYPES, RIDER_FLOW } from "@/lib/delivery/application-form";
import { loadOnboardingSettings } from "@/lib/delivery/onboarding-settings";
import { buildEditableTemplate } from "@/lib/vendors/onboarding-template-editor";
import { getOnboardingTemplate } from "@/models/onboardingTemplate.model";

/**
 * Settings → Rider onboarding → Application form: the become-a-rider form in
 * the store's form builder (module spec §3, §14). Which questions and
 * documents are asked, which must be given and which may be skipped, and the
 * store's own; saved through PUT /api/admin/riders/application-form, which
 * clamps what may not change. The website and the Rider app both ask a step's
 * required fields before going on, and submitting checks them all again.
 */
export default async function RiderApplicationFormPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("admin.settings.riderOnboarding");

  await connectDB();
  const [stored, onboarding] = await Promise.all([getOnboardingTemplate("rider"), loadOnboardingSettings()]);
  const template = buildEditableTemplate(stored, [], RIDER_FLOW);

  return (
    <div className="mx-auto w-full max-w-5xl space-y-4">
      <Link
        href="/admin/settings/rider-onboarding"
        className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5 text-sm"
      >
        <ArrowLeft className="size-3.5" />
        {t("form.back")}
      </Link>
      <FormFlowBuilder
        initialTemplate={template}
        endpoint="/api/admin/riders/application-form"
        title={t("form.title")}
        description={t("form.description")}
        notice={
          onboarding.enabled ? null : (
            <Card>
              <CardContent className="py-3">
                <p className="text-muted-foreground text-sm">{t("form.offNote")}</p>
              </CardContent>
            </Card>
          )
        }
        customFieldTypes={RIDER_CUSTOM_FIELD_TYPES}
        savedMessage={t("form.saved")}
        failedMessage={t("form.saveFailed")}
        documentSwitches={{ askExpiry: t("form.askExpiry"), neededForWork: t("form.neededForWork") }}
      />
    </div>
  );
}
