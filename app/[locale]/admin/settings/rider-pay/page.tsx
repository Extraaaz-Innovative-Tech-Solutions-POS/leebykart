"use client";

import { RiderPaySettingsTab } from "@/components/admin/settings/sections/rider-pay-settings-tab";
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
        <RiderPaySettingsTab
          settings={loadedSettings}
          isSaving={isSaving}
          isDirty={dirtySections.has("riderPay")}
          updateField={(path, value) =>
            updateFieldInSection("riderPay", path, value)
          }
          // The whole section, with the plans whole: the server stamps each
          // plan's version and keeps the stored one for a plan saved unchanged.
          onSave={() =>
            saveSection("riderPay", {
              ...loadedSettings.riderPay,
              plans: (loadedSettings.riderPay?.plans ?? []).map(
                ({ updatedAt: _version, ...plan }) => plan,
              ),
            })
          }
          onDiscard={discardEdits}
        />
      )}
    </SectionLoader>
  );
}
