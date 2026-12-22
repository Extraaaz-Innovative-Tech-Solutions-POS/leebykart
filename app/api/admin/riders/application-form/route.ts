import * as z from "zod";
import { withApi } from "@/lib/api/handler";
import { successResponse } from "@/lib/api/response";
import { validateBody } from "@/lib/api/validate";
import { audit, createAuditContext } from "@/lib/audit";
import { connectDB } from "@/lib/db";
import { RIDER_FLOW } from "@/lib/delivery/application-form";
import { buildEditableTemplate, toStoredSteps, type EditableTemplate } from "@/lib/vendors/onboarding-template-editor";
import { OnboardingTemplate, getOnboardingTemplate } from "@/models/onboardingTemplate.model";
import { RIDER_VEHICLE_TYPE } from "@/models/rider-profile.model";

const KEY = /^[A-Za-z0-9_-]{1,64}$/;

const Option = z.object({ label: z.string().max(120).optional(), value: z.string().max(120).optional() });

const Field = z
  .object({
    id: z.string().max(64).optional(),
    key: z.string().regex(KEY, "Use letters, numbers, - and _."),
    widget: z.string().max(24),
    label: z.string().max(160).optional(),
    placeholder: z.string().max(200).optional(),
    helpText: z.string().max(400).optional(),
    required: z.boolean().optional(),
    visible: z.boolean().optional(),
    system: z.boolean().optional(),
    options: z.array(Option).max(50).optional(),
    /** A document asks for its expiry date. */
    askExpiry: z.boolean().optional(),
    /** A document the rider is paused without once it has expired. */
    neededForWork: z.boolean().optional(),
  })
  .passthrough();

const Step = z
  .object({
    id: z.string().max(64).optional(),
    key: z.string().regex(KEY, "Use letters, numbers, - and _."),
    kind: z.string().max(24),
    label: z.string().max(160).optional(),
    enabled: z.boolean().optional(),
    system: z.boolean().optional(),
    fields: z.array(Field).max(80),
  })
  .passthrough();

const Body = z.object({ steps: z.array(Step).min(1).max(24) });

async function load() {
  await connectDB();
  return {
    template: buildEditableTemplate(await getOnboardingTemplate("rider"), [], RIDER_FLOW),
    vehicleTypes: Object.values(RIDER_VEHICLE_TYPE),
  };
}

/**
 * GET /api/admin/riders/application-form — the become-a-rider form in the
 * store's form builder (module spec §3, §14): the default form with the
 * store's changes, every field, hidden ones included, so anything can be
 * toggled. Steps can be renamed and reordered, fields made required or
 * optional, and the store's own fields and documents added.
 */
export const GET = withApi(
  { auth: "admin", rateLimit: { action: "admin:rider-application-form:get", preset: "lenient" } },
  async () => successResponse(await load()),
);

/**
 * PUT /api/admin/riders/application-form — save the form. The built-in
 * fields keep their kind and the account's own cannot be hidden or made
 * optional, whatever is sent (the same clamping as the sellers' form).
 */
export const PUT = withApi(
  { auth: "admin", rateLimit: { action: "admin:rider-application-form:save", preset: "moderate" }, demo: "block-mutations" },
  async ({ request, session }) => {
    const body = await validateBody(request, Body);
    const steps = toStoredSteps(body as unknown as EditableTemplate, RIDER_FLOW);
    await connectDB();
    await OnboardingTemplate.findOneAndUpdate(
      { key: "rider" },
      { $set: { steps, updatedBy: session.user.id } },
      { upsert: true, new: true },
    );
    await audit(createAuditContext(request, session), {
      action: "SETTINGS_CHANGE",
      resource: "settings",
      resourceName: "Rider application form",
      changes: { summary: "Changed the rider application form" },
    });
    return successResponse(await load(), "Application form saved");
  },
);
