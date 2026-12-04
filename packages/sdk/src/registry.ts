import { z } from "zod";

export const RegistryPriceSchema = z.object({
  /** Major units, e.g. 49 for €49. */
  amount: z.number().positive().max(1_000_000),
  /** ISO 4217, e.g. EUR. */
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/, "Price currency must be an ISO 4217 code, e.g. EUR"),
  interval: z.enum(["once", "month", "year"]).default("once"),
});

/**
 * Every key a plugin `justflows.json` must write under `registry`.
 * `price` is not in this list: it is required only when `free` is false, and
 * forbidden when the listing is free.
 *
 * The install schema still accepts a package that omits a key, so listings
 * published before the key existed keep installing. `justflows check` (JF-M012)
 * refuses a plugin that leaves one out.
 */
export const REQUIRED_REGISTRY_FIELDS = [
  "commercialMarketplace",
  "listed",
  "free",
  "comingSoon",
  "beta",
  "category",
  "tags",
  "screenshots",
] as const;

export type RequiredRegistryField = (typeof REQUIRED_REGISTRY_FIELDS)[number];

const RegistryTagSchema = z.string().trim().min(1).max(40);
const RegistryScreenshotSchema = z
  .string()
  .max(200)
  .regex(
    /^(?!\/)(?!.*(?:^|\/)\.\.(?:\/|$))[A-Za-z0-9][A-Za-z0-9._ /-]*\.(?:png|jpe?g|webp|gif)$/i,
    "Screenshot must be a package-relative png, jpg, webp, or gif path",
  );

/**
 * Listing controls the plugin registry / Marketplace reads from `justflows.json`.
 *
 * Two gates decide whether a site admin sees the plugin:
 * 1. `commercialMarketplace` — internal: live on the commercial Justflows marketplace.
 * 2. `listed` — publisher visibility. Internal approval does not show it unless this is true.
 *
 * `comingSoon` keeps a listed plugin visible but not installable.
 * `beta` marks a pre-release listing: installable only on sites that opted in
 * to beta installs, and always behind a warning.
 * `category`, `tags`, and `screenshots` are the Marketplace listing copy.
 * `screenshots` may be an empty array; the key itself still has to be written.
 */
export const RegistryListingSchema = z
  .object({
    commercialMarketplace: z.boolean().default(false),
    listed: z.boolean().default(true),
    free: z.boolean().default(true),
    comingSoon: z.boolean().default(false),
    /**
     * Optional rather than defaulted: a default makes it required on the
     * inferred manifest type and breaks plugins that omit it. JF-M012 still
     * requires the key in a plugin `justflows.json`.
     */
    beta: z.boolean().optional(),
    category: z.string().trim().min(1).max(80).optional(),
    tags: z.array(RegistryTagSchema).max(20).optional(),
    screenshots: z.array(RegistryScreenshotSchema).max(12).optional(),
    price: RegistryPriceSchema.optional(),
  })
  .superRefine((value, ctx) => {
    if (value.free) {
      if (value.price !== undefined) {
        ctx.addIssue({
          code: "custom",
          path: ["price"],
          message: "Omit price when the listing is free",
        });
      }
      return;
    }
    if (!value.price) {
      ctx.addIssue({
        code: "custom",
        path: ["price"],
        message: "Paid listings must declare price.amount and price.currency",
      });
    }
  });

export type RegistryPrice = z.infer<typeof RegistryPriceSchema>;
export type RegistryListing = z.infer<typeof RegistryListingSchema>;

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

/** Publisher hide flag. Missing `listed` stays visible so older listings keep working. */
export function isRegistryListingVisible(listing: unknown): boolean {
  const row = asRecord(listing);
  if (!row) return false;
  const registry = asRecord(row["registry"]);
  if (registry && typeof registry["listed"] === "boolean") return registry["listed"];
  return row["listed"] !== false;
}

/** Paid catalogue item — registry.free is authoritative; legacy fields are fallbacks. */
export function isRegistryListingPaid(listing: unknown): boolean {
  const row = asRecord(listing);
  if (!row) return false;
  const registry = asRecord(row["registry"]);
  if (registry && typeof registry["free"] === "boolean") return !registry["free"];
  const pricing = asRecord(row["pricing"]);
  if (pricing?.["type"] === "paid") return true;
  return row["channel"] === "commercial";
}

/** Announced but not installable. Missing `comingSoon` stays installable. */
export function isRegistryListingComingSoon(listing: unknown): boolean {
  const row = asRecord(listing);
  if (!row) return false;
  const registry = asRecord(row["registry"]);
  if (registry && typeof registry["comingSoon"] === "boolean") return registry["comingSoon"];
  return row["comingSoon"] === true;
}

/** Pre-release listing. Missing `beta` is treated as stable. */
export function isRegistryListingBeta(listing: unknown): boolean {
  const row = asRecord(listing);
  if (!row) return false;
  const registry = asRecord(row["registry"]);
  if (registry && typeof registry["beta"] === "boolean") return registry["beta"];
  return row["beta"] === true;
}
