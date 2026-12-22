import { describe, expect, it } from "vitest";
import {
  assertParentAllowed,
  canManageOrganisation,
  canSee,
  childPath,
  scopeFilter,
  TreeRuleError,
  type NetworkScope,
} from "@/lib/extraaaz/tree";

const platform = { _id: "p", kind: "platform" as const, path: [] };
const franchiseA = { _id: "fa", kind: "franchise" as const, path: ["p"] };
const franchiseB = { _id: "fb", kind: "franchise" as const, path: ["p"] };
const distA1 = { _id: "da1", kind: "distributor" as const, path: ["p", "fa"] };
const distB1 = { _id: "db1", kind: "distributor" as const, path: ["p", "fb"] };

const orgScope = (id: string, kind: "franchise" | "distributor"): NetworkScope => ({
  level: "organisation",
  organisationId: id,
  kind,
});

describe("tree rules", () => {
  it("allows only the parents the policy names", () => {
    expect(() => assertParentAllowed("franchise", platform)).not.toThrow();
    expect(() => assertParentAllowed("distributor", franchiseA)).not.toThrow();
    expect(() => assertParentAllowed("seller", distA1)).not.toThrow();
    expect(() => assertParentAllowed("supplier", platform)).not.toThrow();
    expect(() => assertParentAllowed("distributor", platform)).toThrow(TreeRuleError);
    expect(() => assertParentAllowed("seller", franchiseA)).toThrow(TreeRuleError);
    expect(() => assertParentAllowed("supplier", franchiseA)).toThrow(TreeRuleError);
    expect(() => assertParentAllowed("franchise", null)).toThrow(TreeRuleError);
    expect(() => assertParentAllowed("platform", franchiseA)).toThrow(TreeRuleError);
  });

  it("builds the stored path root first", () => {
    expect(childPath(platform)).toEqual(["p"]);
    expect(childPath(franchiseA)).toEqual(["p", "fa"]);
    expect(childPath(distA1)).toEqual(["p", "fa", "da1"]);
  });
});

describe("cross-tenant isolation (WL-9)", () => {
  const orderInA = { orgPath: childPath(distA1), sellerVendorId: "sellerA" };
  const orderInB = { orgPath: childPath(distB1), sellerVendorId: "sellerB", supplierVendorIds: ["sup1"] };

  it("a franchise sees its branch and never a sibling's", () => {
    const a = orgScope("fa", "franchise");
    expect(canSee(a, orderInA)).toBe(true);
    expect(canSee(a, orderInB)).toBe(false);
    expect(scopeFilter(a)).toEqual({ orgPath: "fa" });
  });

  it("a distributor sees only its own sellers' records", () => {
    expect(canSee(orgScope("da1", "distributor"), orderInA)).toBe(true);
    expect(canSee(orgScope("db1", "distributor"), orderInA)).toBe(false);
  });

  it("a vendor sees only records naming it", () => {
    const sellerA: NetworkScope = { level: "vendor", vendorId: "sellerA", vendorKind: "seller", organisationId: "da1" };
    const supplier: NetworkScope = { level: "vendor", vendorId: "sup1", vendorKind: "supplier", organisationId: "p" };
    expect(canSee(sellerA, orderInA)).toBe(true);
    expect(canSee(sellerA, orderInB)).toBe(false);
    expect(canSee(supplier, orderInB)).toBe(true);
    expect(canSee(supplier, orderInA)).toBe(false);
    expect(scopeFilter(sellerA, ["sellerVendorId"])).toEqual({ $or: [{ sellerVendorId: "sellerA" }] });
  });

  it("the platform sees everything with no filter", () => {
    expect(canSee({ level: "platform" }, orderInB)).toBe(true);
    expect(scopeFilter({ level: "platform" })).toEqual({});
  });

  it("only an ancestor manages an organisation, never itself or a sibling", () => {
    expect(canManageOrganisation({ level: "platform" }, franchiseA)).toBe(true);
    expect(canManageOrganisation(orgScope("fa", "franchise"), distA1)).toBe(true);
    expect(canManageOrganisation(orgScope("fa", "franchise"), franchiseA)).toBe(false);
    expect(canManageOrganisation(orgScope("fa", "franchise"), distB1)).toBe(false);
    expect(canManageOrganisation(orgScope("fa", "franchise"), franchiseB)).toBe(false);
    expect(canManageOrganisation(orgScope("da1", "distributor"), franchiseA)).toBe(false);
  });
});
