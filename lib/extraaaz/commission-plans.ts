import "server-only";

import { randomUUID } from "node:crypto";
import { Types } from "mongoose";
import { AuthorizationError, NotFoundError, ValidationError } from "@/lib/api/errors";
import type { AuditContext } from "@/lib/audit";
import { NetworkCommissionPlan, type CommissionPlanRecord } from "@/models/network/commission-plan.model";
import { NetworkOrganisation, type OrganisationRecord } from "@/models/network/organisation.model";
import { DEMO_COMMISSION_PLAN } from "@/lib/extraaaz/policy";
import { assertWithinBand, CommissionRuleError, validatePlan, type CommissionPlanRules } from "@/lib/extraaaz/commission";
import { networkAudit } from "@/lib/extraaaz/audit";
import type { NetworkViewer } from "@/lib/extraaaz/access";
import { loadVisibleOrganisation } from "@/lib/extraaaz/organisations";
import { canManageOrganisation } from "@/lib/extraaaz/tree";

export function planRules(plan: CommissionPlanRecord): CommissionPlanRules {
  return {
    type: plan.type as CommissionPlanRules["type"],
    base: plan.base as CommissionPlanRules["base"],
    slabs: (plan.slabs ?? []) as CommissionPlanRules["slabs"],
    categories: (plan.categories ?? []) as CommissionPlanRules["categories"],
    suppliers: (plan.suppliers ?? []) as CommissionPlanRules["suppliers"],
    bands: plan.bands as CommissionPlanRules["bands"],
  };
}

/** The demo plan, seeded once so splits work before Leebykart's rates arrive. */
export async function ensureDemoPlan(): Promise<CommissionPlanRecord> {
  const existing = await NetworkCommissionPlan.findOne({ planKey: "demo", status: "active" }).lean<CommissionPlanRecord>();
  if (existing) return existing;
  try {
    const created = await NetworkCommissionPlan.create({
      planKey: "demo",
      name: DEMO_COMMISSION_PLAN.name,
      version: 1,
      status: "active",
      type: "percent",
      base: {
        platformBp: DEMO_COMMISSION_PLAN.platformBp,
        franchiseBp: DEMO_COMMISSION_PLAN.franchiseBp,
        distributorBp: DEMO_COMMISSION_PLAN.distributorBp,
      },
      bands: DEMO_COMMISSION_PLAN.bands,
      activatedAt: new Date(),
    });
    return created.toObject() as CommissionPlanRecord;
  } catch (error) {
    if ((error as { code?: number }).code === 11000) {
      return (await NetworkCommissionPlan.findOne({ planKey: "demo" }).sort({ version: -1 }).lean<CommissionPlanRecord>())!;
    }
    throw error;
  }
}

export async function listPlans() {
  await ensureDemoPlan();
  return NetworkCommissionPlan.find({}).sort({ planKey: 1, version: -1 }).lean<CommissionPlanRecord[]>();
}

function requirePlatform(viewer: NetworkViewer) {
  if (viewer.scope.level !== "platform") throw new AuthorizationError("Only the platform owner edits commission plans");
}

export interface PlanInput extends CommissionPlanRules {
  name: string;
  notes?: string;
}

/** A new plan, or a new draft version of an existing one (`planKey`). */
export async function saveDraft(viewer: NetworkViewer, input: PlanInput & { planKey?: string }, context: AuditContext) {
  requirePlatform(viewer);
  const problems = validatePlan(input);
  if (problems.length) throw new ValidationError({ plan: problems });
  const planKey = input.planKey || randomUUID().slice(0, 8);
  const latest = await NetworkCommissionPlan.findOne({ planKey }).sort({ version: -1 }).lean<CommissionPlanRecord>();
  if (input.planKey && !latest) throw new NotFoundError("Commission plan");
  const draft = await NetworkCommissionPlan.create({
    planKey,
    name: input.name,
    version: (latest?.version ?? 0) + 1,
    status: "draft",
    type: input.type,
    base: input.base,
    slabs: input.slabs ?? [],
    categories: input.categories ?? [],
    suppliers: input.suppliers ?? [],
    bands: input.bands,
    notes: input.notes,
    createdBy: Types.ObjectId.isValid(viewer.userId) ? viewer.userId : undefined,
  });
  await networkAudit(context, {
    action: "CREATE",
    resource: "networkCommissionPlan",
    resourceId: String(draft._id),
    resourceName: `${draft.name} v${draft.version}`,
    summary: `Drafted commission plan ${draft.name} v${draft.version}`,
    after: { base: input.base, type: input.type, bands: input.bands },
  });
  return draft.toObject();
}

/** Activate a draft; the version before it retires. Orders already split keep their snapshot. */
export async function activatePlan(viewer: NetworkViewer, planId: string, context: AuditContext) {
  requirePlatform(viewer);
  const plan = await NetworkCommissionPlan.findById(planId).lean<CommissionPlanRecord>();
  if (!plan) throw new NotFoundError("Commission plan");
  if (plan.status !== "draft") throw new ValidationError("Only a draft can be activated");
  const previous = await NetworkCommissionPlan.findOne({ planKey: plan.planKey, status: "active" }).lean<CommissionPlanRecord>();
  await NetworkCommissionPlan.updateMany(
    { planKey: plan.planKey, status: "active" },
    { $set: { status: "retired", retiredAt: new Date() } },
  );
  await NetworkCommissionPlan.updateOne(
    { _id: plan._id },
    { $set: { status: "active", activatedAt: new Date(), activatedBy: Types.ObjectId.isValid(viewer.userId) ? viewer.userId : undefined } },
  );
  // Organisations on the old version move to the new one.
  if (previous) {
    await NetworkOrganisation.updateMany({ commissionPlanId: previous._id }, { $set: { commissionPlanId: plan._id } });
  }
  await networkAudit(context, {
    action: "STATUS_CHANGE",
    resource: "networkCommissionPlan",
    resourceId: String(plan._id),
    resourceName: `${plan.name} v${plan.version}`,
    summary: `Activated ${plan.name} v${plan.version}${previous ? `, retiring v${previous.version}` : ""}`,
  });
}

/** Put an organisation on a plan (platform), or set a child's own rate inside the band (its parent). */
export async function assignPlan(
  viewer: NetworkViewer,
  input: { organisationId: string; planId?: string; rateBp?: number | null },
  context: AuditContext,
) {
  const org = await loadVisibleOrganisation(viewer, input.organisationId);
  if (!canManageOrganisation(viewer.scope, org)) throw new AuthorizationError("Only a parent sets this organisation's terms");
  const set: Record<string, unknown> = {};
  if (input.planId) {
    requirePlatform(viewer);
    const plan = await NetworkCommissionPlan.findOne({ _id: input.planId, status: "active" }).lean<CommissionPlanRecord>();
    if (!plan) throw new ValidationError({ planId: ["Choose an active plan"] });
    set.commissionPlanId = plan._id;
  }
  if (input.rateBp !== undefined) {
    if (input.rateBp === null) set.rateBp = null;
    else {
      const plan = await planForOrganisation(org);
      try {
        assertWithinBand(org.kind as "franchise" | "distributor", input.rateBp, planRules(plan));
      } catch (error) {
        if (error instanceof CommissionRuleError) throw new ValidationError({ rateBp: [error.message] });
        throw error;
      }
      set.rateBp = input.rateBp;
    }
  }
  await NetworkOrganisation.updateOne({ _id: org._id }, { $set: set });
  await networkAudit(context, {
    action: "UPDATE",
    resource: "networkOrganisation",
    resourceId: String(org._id),
    resourceName: org.name,
    summary: `Commission terms changed`,
    before: { commissionPlanId: org.commissionPlanId ? String(org.commissionPlanId) : null, rateBp: org.rateBp ?? null },
    after: set,
  });
}

/** The active plan for an organisation: its own, else the nearest ancestor's, else the demo plan. */
export async function planForOrganisation(org: Pick<OrganisationRecord, "commissionPlanId" | "path"> | null): Promise<CommissionPlanRecord> {
  const ids: unknown[] = [];
  if (org?.commissionPlanId) ids.push(org.commissionPlanId);
  if (org?.path?.length) {
    const ancestors = await NetworkOrganisation.find({ _id: { $in: org.path } })
      .select("commissionPlanId path")
      .lean<OrganisationRecord[]>();
    ancestors.sort((a, b) => b.path.length - a.path.length);
    for (const a of ancestors) if (a.commissionPlanId) ids.push(a.commissionPlanId);
  }
  for (const id of ids) {
    const plan = await NetworkCommissionPlan.findById(id).lean<CommissionPlanRecord>();
    if (!plan) continue;
    if (plan.status === "active") return plan;
    const active = await NetworkCommissionPlan.findOne({ planKey: plan.planKey, status: "active" }).lean<CommissionPlanRecord>();
    if (active) return active;
  }
  return ensureDemoPlan();
}
