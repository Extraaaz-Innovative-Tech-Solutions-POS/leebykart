"use client";

import { DeliverySettingsTab } from "@/components/admin/settings/sections/delivery-settings-tab";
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
        <DeliverySettingsTab
          settings={loadedSettings}
          isSaving={isSaving}
          isDirty={dirtySections.has("delivery")}
          updateField={(path, value) =>
            updateFieldInSection("delivery", path, value)
          }
          onSave={() => saveSection("delivery", loadedSettings.delivery || {})}
          onDiscard={discardEdits}
        />
      )}
    </SectionLoader>
  );
}
