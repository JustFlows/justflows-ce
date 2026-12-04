// SPDX-License-Identifier: MIT
// @vitest-environment node
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { ADMIN_NAV_DOMAINS } from "../../src/config/admin-nav";
import { groupSettingsPages, SETTING_ENTRIES, SETTINGS_GROUPS } from "../../src/config/settings-registry";

const catalogRoot = fileURLToPath(new URL("../../../src/lib/i18n/admin-catalogs", import.meta.url));
const locales = ["en", "nl", "de", "fr", "es", "pl", "uk", "ru"];
const sections = ADMIN_NAV_DOMAINS.filter((domain) => domain.group === "settings");
const pages = new Set(sections.flatMap((section) => section.items.map((item) => item.to)));

function lookup(catalog: Record<string, unknown>, key: string): unknown {
  return key.split(".").reduce<unknown>((node, part) => (node && typeof node === "object" ? (node as Record<string, unknown>)[part] : undefined), catalog);
}

describe("settings registry", () => {
  it("points every setting at a settings page", () => {
    for (const entry of SETTING_ENTRIES) expect(pages.has(entry.path), entry.id).toBe(true);
  });

  it("points every field at an element on its page", () => {
    const source = (file: string) => fs.readFileSync(fileURLToPath(new URL(`../../src/pages/admin/${file}`, import.meta.url)), "utf8");
    const pageSource: Record<string, string> = {
      "/admin/settings": source("settings/SettingsPage.tsx"),
      "/admin/settings/ai": source("settings/AiSettingsPage.tsx"),
      "/admin/settings/security/passkeys": source("security/PasskeyPolicyPage.tsx"),
      "/admin/settings/security/admin-path": source("security/AdminPathPage.tsx"),
    };
    for (const entry of SETTING_ENTRIES.filter((item) => item.field)) {
      expect(pageSource[entry.path], `${entry.id}: no source for ${entry.path}`).toBeDefined();
      expect(pageSource[entry.path], entry.id).toMatch(new RegExp(`id=["{]*"?${entry.field}"`));
    }
  });

  it("can find every field on the General and AI settings pages", () => {
    /** Parts of a setting that search finds as a whole (SMTP under Outgoing mail, IMAP under Incoming mail, …). */
    const partOf = new Set([
      "jf-smtp-host", "jf-smtp-port", "jf-smtp-user", "jf-smtp-pass", "jf-smtp-secure", "jf-mail-from-address", "jf-mail-status",
      "jf-imap-host", "jf-imap-port", "jf-imap-user", "jf-imap-pass", "jf-imap-secure", "jf-imap-mailbox",
      "jf-c-site", "jf-c-secret", "jf-maintenance-message", "jf-error500-message",
    ]);
    const fields = new Set(SETTING_ENTRIES.map((entry) => entry.field));
    for (const file of ["SettingsPage.tsx", "AiSettingsPage.tsx"]) {
      const text = fs.readFileSync(fileURLToPath(new URL(`../../src/pages/admin/settings/${file}`, import.meta.url)), "utf8");
      for (const [, id] of text.matchAll(/id="(jf-[a-z0-9-]+)"/g)) {
        expect(fields.has(id) || partOf.has(id!), `${file}: ${id} has no search entry`).toBe(true);
      }
    }
  });

  it("has a title, keywords and every group name in each admin language", () => {
    for (const locale of locales) {
      const catalog = JSON.parse(fs.readFileSync(`${catalogRoot}/${locale}.json`, "utf8")) as Record<string, unknown>;
      for (const entry of SETTING_ENTRIES) {
        expect(typeof lookup(catalog, entry.titleKey), `${locale} ${entry.titleKey}`).toBe("string");
        expect(typeof lookup(catalog, `settings.find.${entry.id}`), `${locale} settings.find.${entry.id}`).toBe("string");
      }
      for (const group of SETTINGS_GROUPS) expect(typeof lookup(catalog, group.labelKey), `${locale} ${group.labelKey}`).toBe("string");
    }
  });

  it("puts every core settings page in a group, technical pages under Developer", () => {
    const grouped = groupSettingsPages(sections);
    expect(grouped.flatMap((group) => group.items).length).toBe(pages.size);
    const developer = grouped.find((group) => group.id === "developer")!.items.map((item) => item.to);
    expect(developer).toEqual(expect.arrayContaining(["/admin/settings/webhooks", "/admin/settings/api", "/admin/settings/storage"]));
    expect(developer).not.toContain("/admin/settings/security");
  });

  it("keeps Tools as its own group, with backups beside updates", () => {
    const grouped = groupSettingsPages(sections);
    const pagesOf = (id: string) => grouped.find((group) => group.id === id)?.items.map((item) => item.to) ?? [];
    expect(pagesOf("tools")).toEqual(["/admin/settings/tools"]);
    expect(pagesOf("backups")).toEqual(expect.arrayContaining(["/admin/settings/backups", "/admin/settings/updates"]));
    const tools = sections.find((section) => section.slug === "tools")!;
    const plugin = groupSettingsPages([{ ...tools, items: [{ key: "r", label: "Redis cache", to: "/admin/plugins/justflows.redis-cache", icon: "database" }] }]);
    expect(plugin.map((group) => group.id)).toEqual(["tools"]);
  });

  it("files a plugin's settings page by its section", () => {
    const security = sections.find((section) => section.slug === "security")!;
    const grouped = groupSettingsPages([{ ...security, items: [{ key: "x", label: "Firewall", to: "/admin/plugins/acme.firewall", icon: "shield" }] }]);
    expect(grouped.map((group) => group.id)).toEqual(["security"]);
  });
});
