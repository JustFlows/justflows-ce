// SPDX-License-Identifier: MIT
import { describe, expect, it, vi } from "vitest";

const stored = new Map<string, unknown>();
let tenant: { rootSite: boolean } | null = null;
vi.mock("../../../src/lib/database/db.js", () => ({ getDb: async () => ({ query: async () => [], run: async () => undefined }) }));
vi.mock("../../../src/lib/settings/site-settings.js", () => ({
  getSiteId: async () => "root",
  setSiteSetting: async (_site: string, key: string, value: unknown) => void stored.set(key, value),
  settingsKeyColumn: () => "setting_key",
}));
vi.mock("../../../src/lib/email/mail.js", () => ({
  getMailConfig: async () => ({}),
  PLATFORM_MAIL_TRANSPORT: "platform",
  saveMailConfig: async () => undefined,
  siteMailScope: async () => ({ root: true, ownAllowed: true }),
  toPublicMailSettings: () => ({}),
}));
vi.mock("../../../src/lib/tenancy/context.js", () => ({ getTenantContext: () => tenant }));
vi.mock("../../../src/lib/security/audit-log.js", () => ({ auditLog: async () => undefined }));
vi.mock("../../../src/lib/cache/cache-revalidate.js", () => ({ revalidateOnUpdate: async () => undefined }));

const { applySettingsChange, SettingsSchema } = await import("../../../src/lib/settings/settings-admin.js");

describe("News from Justflows setting", () => {
  it("accepts on and off, and nothing else", () => {
    expect(SettingsSchema.safeParse({ justflows_news: false }).success).toBe(true);
    expect(SettingsSchema.safeParse({ justflows_news: "no" }).success).toBe(false);
  });

  it("stores the owner's choice as a site setting", async () => {
    const result = await applySettingsChange({ justflows_news: false }, { siteId: "root", userId: "u1", role: "administrator" });
    expect(result.status).toBe(200);
    expect(stored.get("justflows_news")).toBe(false);
  });

  it("stores both news switches and the beta Marketplace switch on the installation root only", async () => {
    stored.clear();
    tenant = { rootSite: false };
    await applySettingsChange({ justflows_news: false, justflows_news_subsites: false }, { siteId: "shop", userId: "u1", role: "administrator" });
    expect(stored.has("justflows_news")).toBe(false);
    expect(stored.has("justflows_news_subsites")).toBe(false);
    await applySettingsChange({ marketplace_allow_beta: true }, { siteId: "shop", userId: "u1", role: "administrator" });
    expect(stored.has("marketplace_allow_beta")).toBe(false);
    tenant = { rootSite: true };
    await applySettingsChange({ marketplace_allow_beta: true }, { siteId: "root", userId: "u1", role: "administrator" });
    expect(stored.get("marketplace_allow_beta")).toBe(true);
    await applySettingsChange({ justflows_news_subsites: false }, { siteId: "root", userId: "u1", role: "administrator" });
    expect(stored.get("justflows_news_subsites")).toBe(false);
    tenant = null;
  });
});
