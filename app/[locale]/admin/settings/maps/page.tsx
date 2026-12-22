"use client";

import { MapsSettingsTab } from "@/components/admin/settings/sections/maps-settings-tab";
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
        <MapsSettingsTab
          settings={loadedSettings}
          isSaving={isSaving}
          isDirty={dirtySections.has("maps")}
          updateField={(path, value) => updateFieldInSection("maps", path, value)}
          onSave={() => saveSection("maps", loadedSettings.maps || {})}
          onDiscard={discardEdits}
        />
      )}
    </SectionLoader>
  );
}
