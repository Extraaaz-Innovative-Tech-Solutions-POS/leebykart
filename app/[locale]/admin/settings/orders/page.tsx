"use client";

import { OrdersSettingsTab } from "@/components/admin/settings/sections/orders-settings-tab";
import { useAdminSettingsContext } from "@/components/admin/settings/admin-settings-context";
import { SectionLoader } from "@/components/admin/settings/section-loader";
import { withoutLoyaltySettings } from "@/components/admin/settings/loyalty-setting-keys";

export default function Page() {
  const {
    isSaving,
    dirtySections,
    updateNestedField,
    saveSection,
    discardEdits,
  } = useAdminSettingsContext();

  return (
    <SectionLoader>
      {(loadedSettings) => (
        <OrdersSettingsTab
          settings={loadedSettings}
          isSaving={isSaving}
          isDirty={dirtySections.has("orders")}
          updateNestedField={updateNestedField}
          onDiscard={discardEdits}
          onSave={() => {
            // The commission is Vendors → Configuration's to edit and the
            // loyalty rules Settings → Loyalty's; this page sends neither (an
            // unsaved edit made there stays that page's).
            const { commission, ...orders } = loadedSettings.orders;
            return saveSection("orders", withoutLoyaltySettings(orders));
          }}
        />
      )}
    </SectionLoader>
  );
}
