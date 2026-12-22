import { connectDB } from "@/lib/db";
import { getOnboardingTemplate } from "@/models/onboardingTemplate.model";
import { RIDER_VEHICLE_TYPE } from "@/models/rider-profile.model";
import { getSettings } from "@/models/settings.model";
import { formStepsFrom, type FormStepSpec, type OptionSets } from "./application-form";
import { listDeliveryBranches } from "./branches";

/**
 * The application form with what only the store can say: its steps and fields
 * (the default form with the store's changes), and the branches and delivery
 * zones an applicant may prefer. Read once per request; an answer is checked
 * against the `options` here, so a branch or zone the store has since removed
 * cannot be chosen.
 */
export interface LoadedApplicationForm {
  steps: FormStepSpec[];
  branches: Array<{ id: string; name: string }>;
  zones: Array<{ id: string; name: string }>;
  options: OptionSets;
}

export async function loadApplicationForm(): Promise<LoadedApplicationForm> {
  await connectDB();
  const [template, settings, branches] = await Promise.all([
    getOnboardingTemplate("rider"),
    getSettings(),
    listDeliveryBranches(),
  ]);

  const zones = (settings.delivery?.zones ?? []).map((zone) => ({ id: zone.id, name: zone.name }));

  return {
    steps: formStepsFrom(template),
    branches,
    zones,
    options: {
      vehicleTypes: Object.values(RIDER_VEHICLE_TYPE),
      branches: branches.map((branch) => branch.id),
      zones: zones.map((zone) => zone.id),
    },
  };
}
