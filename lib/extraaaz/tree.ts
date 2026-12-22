import {
  allowedParentKinds,
  type NetworkVendorKind,
  type OrganisationKind,
} from "@/lib/extraaaz/policy";

/**
 * The organisation tree, without a database.
 *
 * Every network record that belongs to someone carries `orgPath`: the ids of
 * every organisation above the party it belongs to, root first, plus that
 * party's own organisation. A viewer sees a record exactly when their
 * organisation is on its path. Sibling franchises are on different branches,
 * so a query scoped by path returns nothing of the other's — there is no
 * filtered-out row to leak.
 */

export interface TreeNode {
  _id: { toString(): string };
  kind: OrganisationKind;
  path?: ReadonlyArray<{ toString(): string }>;
}

export class TreeRuleError extends Error {}

export function assertParentAllowed(
  child: OrganisationKind | NetworkVendorKind,
  parent: Pick<TreeNode, "kind"> | null,
) {
  const allowed = allowedParentKinds(child);
  if (allowed.length === 0) {
    if (parent) throw new TreeRuleError(`A ${child} has no parent`);
    return;
  }
  if (!parent) throw new TreeRuleError(`A ${child} needs a parent: ${allowed.join(" or ")}`);
  if (!allowed.includes(parent.kind)) {
    throw new TreeRuleError(`A ${child} cannot sit under a ${parent.kind}; allowed: ${allowed.join(", ")}`);
  }
}

/** The path a child of `parent` stores. */
export function childPath(parent: TreeNode | null): string[] {
  if (!parent) return [];
  return [...(parent.path ?? []).map(String), String(parent._id)];
}

/** The path a record owned by a party under `org` stores: its ancestors and the org itself. */
export function ownedPath(org: TreeNode): string[] {
  return childPath(org);
}

export type NetworkScope =
  | { level: "platform" }
  | { level: "organisation"; organisationId: string; kind: OrganisationKind }
  | { level: "vendor"; vendorId: string; vendorKind: NetworkVendorKind; organisationId: string | null };

export interface ScopedRecord {
  orgPath?: ReadonlyArray<{ toString(): string }> | null;
  sellerVendorId?: { toString(): string } | null;
  supplierVendorIds?: ReadonlyArray<{ toString(): string }> | null;
  vendorId?: { toString(): string } | null;
}

/** Whether `scope` may read `record`. The in-memory twin of `scopeFilter`. */
export function canSee(scope: NetworkScope, record: ScopedRecord): boolean {
  if (scope.level === "platform") return true;
  if (scope.level === "organisation") {
    return (record.orgPath ?? []).some((id) => String(id) === scope.organisationId);
  }
  const mine = scope.vendorId;
  if (record.sellerVendorId && String(record.sellerVendorId) === mine) return true;
  if (record.vendorId && String(record.vendorId) === mine) return true;
  return (record.supplierVendorIds ?? []).some((id) => String(id) === mine);
}

/**
 * The Mongo filter for a scope. `vendorFields` names where this collection
 * stores the vendor a record belongs to.
 */
export function scopeFilter(
  scope: NetworkScope,
  vendorFields: readonly string[] = ["sellerVendorId", "supplierVendorIds", "vendorId"],
): Record<string, unknown> {
  if (scope.level === "platform") return {};
  if (scope.level === "organisation") return { orgPath: scope.organisationId };
  return { $or: vendorFields.map((field) => ({ [field]: scope.vendorId })) };
}

/** Whether a viewer at `scope` may manage `target` (approve, suspend, brand). */
export function canManageOrganisation(scope: NetworkScope, target: TreeNode): boolean {
  if (scope.level === "platform") return true;
  if (scope.level !== "organisation") return false;
  if (String(target._id) === scope.organisationId) return false;
  return (target.path ?? []).some((id) => String(id) === scope.organisationId);
}
