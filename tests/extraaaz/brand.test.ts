import { describe, expect, it } from "vitest";
import { DEFAULT_PRIMARY, resolveBrand, subdomainOf, type BrandSource } from "@/lib/extraaaz/brand";

const platform: BrandSource = {
  _id: "p",
  kind: "platform",
  name: "Lee by Kart",
  brand: { displayName: "Lee by Kart", logoUrl: "https://cdn/p.png", supportEmail: "help@leebykart.in" },
};
const franchise: BrandSource = {
  _id: "f",
  kind: "franchise",
  name: "North Hub",
  brand: { logoUrl: "https://cdn/f.png", primaryColor: "#112233", subdomain: "north", senderName: "North Hub" },
};
const distributor: BrandSource = {
  _id: "d",
  kind: "distributor",
  name: "Delhi Dist",
  brand: { subdomain: "delhi", senderName: "Delhi Dist", primaryColor: "#445566" },
};

describe("brand inheritance (WL-1, WL-8)", () => {
  it("inherits what a tenant did not set", () => {
    const brand = resolveBrand([franchise, platform], null, "leebykart.in");
    expect(brand.name).toBe("North Hub");
    expect(brand.logoUrl).toBe("https://cdn/f.png");
    expect(brand.supportEmail).toBe("help@leebykart.in");
    expect(brand.host).toBe("north.leebykart.in");
    expect(brand.poweredByVisible).toBe(false);
  });

  it("skips fields the owner's policy withholds from a tier", () => {
    const policy = { distributor: { domain: false, sender: false } };
    const brand = resolveBrand([distributor, franchise, platform], policy, "leebykart.in");
    expect(brand.host).toBeNull();
    expect(brand.senderName).toBe("North Hub");
    expect(brand.primaryColor).toBe("#445566");
  });

  it("falls back to defaults with nothing set", () => {
    const brand = resolveBrand([{ _id: "x", kind: "franchise", name: "Bare" }], null, "leebykart.in");
    expect(brand.primaryColor).toBe(DEFAULT_PRIMARY);
    expect(brand.logoUrl).toBeNull();
  });

  it("reads a subdomain label and rejects foreign hosts", () => {
    expect(subdomainOf("north.leebykart.in", "leebykart.in")).toBe("north");
    expect(subdomainOf("North.LeebyKart.in:443", "leebykart.in")).toBe("north");
    expect(subdomainOf("leebykart.in", "leebykart.in")).toBeNull();
    expect(subdomainOf("north.evil.in", "leebykart.in")).toBeNull();
    expect(subdomainOf("a.b.leebykart.in", "leebykart.in")).toBeNull();
  });
});
