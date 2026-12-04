import { describe, expect, it } from "vitest";
import {
  REQUIRED_REGISTRY_FIELDS,
  RegistryListingSchema,
  isRegistryListingBeta,
  isRegistryListingComingSoon,
  isRegistryListingPaid,
  isRegistryListingVisible,
} from "../../src/registry.js";

const declared = {
  commercialMarketplace: false,
  listed: true,
  free: true,
  comingSoon: false,
  beta: false,
  category: "E-commerce",
  tags: ["shop", "ecommerce"],
  screenshots: [] as string[],
};

describe("RegistryListingSchema", () => {
  it("defaults to a free, listed, non-commercial listing", () => {
    expect(RegistryListingSchema.parse({})).toEqual({
      commercialMarketplace: false,
      listed: true,
      free: true,
      comingSoon: false,
    });
  });

  it("requires a price when the listing is paid", () => {
    const result = RegistryListingSchema.safeParse({ free: false });
    expect(result.success).toBe(false);
  });

  it("rejects a price on a free listing", () => {
    const result = RegistryListingSchema.safeParse({
      free: true,
      price: { amount: 9, currency: "EUR" },
    });
    expect(result.success).toBe(false);
  });

  it("keeps a fully declared listing, including an empty screenshot list", () => {
    expect(RegistryListingSchema.parse(declared)).toEqual(declared);
    expect(REQUIRED_REGISTRY_FIELDS.every((key) => key in declared)).toBe(true);
  });

  it("rejects an empty category, a tag, or a screenshot path outside the package", () => {
    expect(RegistryListingSchema.safeParse({ ...declared, category: " " }).success).toBe(false);
    expect(RegistryListingSchema.safeParse({ ...declared, tags: [""] }).success).toBe(false);
    expect(RegistryListingSchema.safeParse({ ...declared, screenshots: ["../shot.png"] }).success).toBe(false);
    expect(
      RegistryListingSchema.safeParse({ ...declared, screenshots: ["https://cdn.example/shot.png"] }).success,
    ).toBe(false);
  });

  it("accepts a paid listing with ISO currency", () => {
    expect(
      RegistryListingSchema.parse({
        commercialMarketplace: true,
        listed: false,
        comingSoon: true,
        free: false,
        price: { amount: 49, currency: "EUR", interval: "year" },
      }),
    ).toMatchObject({
      commercialMarketplace: true,
      listed: false,
      comingSoon: true,
      free: false,
      price: { amount: 49, currency: "EUR", interval: "year" },
    });
  });
});

describe("registry listing visibility", () => {
  it("hides a listing the publisher set listed false", () => {
    expect(isRegistryListingVisible({ registry: { listed: false } })).toBe(false);
    expect(isRegistryListingVisible({ listed: false })).toBe(false);
    expect(isRegistryListingVisible({ registry: { listed: true } })).toBe(true);
    expect(isRegistryListingVisible({})).toBe(true);
  });

  it("prefers explicit registry visibility over legacy catalogue fields", () => {
    expect(isRegistryListingVisible({ listed: false, registry: { listed: true } })).toBe(true);
    expect(isRegistryListingVisible({ listed: true, registry: { listed: false } })).toBe(false);
  });

  it("treats free false, pricing.paid, and commercial channel as paid", () => {
    expect(isRegistryListingPaid({ registry: { free: false } })).toBe(true);
    expect(isRegistryListingPaid({ pricing: { type: "paid" } })).toBe(true);
    expect(isRegistryListingPaid({ channel: "commercial" })).toBe(true);
    expect(isRegistryListingPaid({ registry: { free: true } })).toBe(false);
  });

  it("does not let legacy paid metadata override registry.free", () => {
    expect(
      isRegistryListingPaid({
        channel: "commercial",
        pricing: { type: "paid", amount: 99, currency: "EUR" },
        registry: { free: true },
      }),
    ).toBe(false);
  });

  it("treats comingSoon as announced but not installable", () => {
    expect(isRegistryListingComingSoon({ registry: { comingSoon: true, listed: true } })).toBe(true);
    expect(isRegistryListingComingSoon({ comingSoon: true })).toBe(true);
    expect(isRegistryListingComingSoon({ registry: { comingSoon: false } })).toBe(false);
    expect(isRegistryListingComingSoon({})).toBe(false);
  });

  it("treats beta as an opt-in pre-release listing", () => {
    expect(isRegistryListingBeta({ registry: { beta: true, listed: true } })).toBe(true);
    expect(isRegistryListingBeta({ beta: true })).toBe(true);
    expect(isRegistryListingBeta({ beta: true, registry: { beta: false } })).toBe(false);
    expect(isRegistryListingBeta({ registry: { listed: true } })).toBe(false);
    expect(isRegistryListingBeta({})).toBe(false);
  });

  it("prefers explicit registry availability over legacy catalogue fields", () => {
    expect(isRegistryListingComingSoon({ comingSoon: true, registry: { comingSoon: false } })).toBe(
      false,
    );
  });
});
