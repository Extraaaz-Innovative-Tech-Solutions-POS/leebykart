"use client";

import { LoyaltySettingsTab } from "@/components/admin/settings/sections/loyalty-settings-tab";
import { useAdminSettingsContext } from "@/components/admin/settings/admin-settings-context";
import { SectionLoader } from "@/components/admin/settings/section-loader";
import { pickLoyaltySettings } from "@/components/admin/settings/loyalty-setting-keys";

export default function Page() {
  const { isSaving, dirtySections, updateFieldInSection, saveSection, discardEdits } =
    useAdminSettingsContext();

  return (
    <SectionLoader>
      {(loadedSettings) => (
        <LoyaltySettingsTab
          settings={loadedSettings}
          isSaving={isSaving}
          isDirty={dirtySections.has("loyalty")}
          // Stored in `orders`, but tracked as this page's own, so Order
          // Settings neither saves nor reports an edit made here.
          updateNestedField={(path, value) => updateFieldInSection("loyalty", path, value)}
          onDiscard={discardEdits}
          onSave={() => saveSection("orders", pickLoyaltySettings(loadedSettings.orders))}
        />
      )}
    </SectionLoader>
  );
}
