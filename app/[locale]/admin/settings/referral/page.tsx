"use client";

import { ReferralSettingsTab } from "@/components/admin/settings/sections/referral-settings-tab";
import { useAdminSettingsContext } from "@/components/admin/settings/admin-settings-context";
import { SectionLoader } from "@/components/admin/settings/section-loader";

export default function Page() {
  const { isSaving, dirtySections, updateNestedField, saveSection, discardEdits } =
    useAdminSettingsContext();

  return (
    <SectionLoader>
      {(loadedSettings) => (
        <ReferralSettingsTab
          settings={loadedSettings}
          isSaving={isSaving}
          isDirty={dirtySections.has("referral")}
          updateNestedField={updateNestedField}
          onSave={() => saveSection("referral", loadedSettings.referral)}
          onDiscard={discardEdits}
        />
      )}
    </SectionLoader>
  );
}
