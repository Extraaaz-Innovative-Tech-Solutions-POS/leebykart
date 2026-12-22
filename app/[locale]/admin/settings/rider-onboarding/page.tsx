"use client";

import { RiderOnboardingSettingsTab } from "@/components/admin/settings/sections/rider-onboarding-settings-tab";
import { useAdminSettingsContext } from "@/components/admin/settings/admin-settings-context";
import { SectionLoader } from "@/components/admin/settings/section-loader";

export default function Page() {
  const {
    isSaving,
    dirtySections,
    updateFieldInSection,
    saveSection,
    discardEdits,
  } = useAdminSettingsContext();

  return (
    <SectionLoader>
      {(loadedSettings) => (
        <RiderOnboardingSettingsTab
          settings={loadedSettings}
          isSaving={isSaving}
          isDirty={dirtySections.has("riderOnboarding")}
          updateField={(path, value) =>
            updateFieldInSection("riderOnboarding", path, value)
          }
          onSave={() =>
            saveSection("riderOnboarding", loadedSettings.riderOnboarding || {})
          }
          onDiscard={discardEdits}
        />
      )}
    </SectionLoader>
  );
}
