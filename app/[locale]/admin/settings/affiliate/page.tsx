"use client";

import { AffiliateSettingsTab } from "@/components/admin/settings/sections/affiliate-settings-tab";
import { useAdminSettingsContext } from "@/components/admin/settings/admin-settings-context";
import { SectionLoader } from "@/components/admin/settings/section-loader";

export default function Page() {
  const { isSaving, dirtySections, updateNestedField, saveSection, discardEdits } =
    useAdminSettingsContext();

  return (
    <SectionLoader>
      {(loadedSettings) => (
        <AffiliateSettingsTab
          settings={loadedSettings}
          isSaving={isSaving}
          isDirty={dirtySections.has("affiliate")}
          updateNestedField={updateNestedField}
          onDiscard={discardEdits}
          onSave={() => saveSection("affiliate", loadedSettings.affiliate)}
        />
      )}
    </SectionLoader>
  );
}
