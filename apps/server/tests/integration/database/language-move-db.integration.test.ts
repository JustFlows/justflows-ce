// SPDX-License-Identifier: MIT
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getDb } from "../../../src/lib/database/db.js";
import { parseJsonColumn } from "../../../src/lib/database/json-column.js";
import { sqlTimestamp } from "../../../src/lib/database/sql-time.js";
import { runAllMigrations, type DbDriver } from "../../../src/lib/database/run-migrations.js";
import { listLanguages } from "../../../src/lib/i18n/languages-db.js";
import { moveLanguageContent } from "../../../src/lib/i18n/language-move.js";
import { publishTemplatePartDoc, saveTemplatePartDraft } from "../../../src/lib/rendering/template-parts-db.js";

/**
 * Settings → Languages → Move content on a real database: `en` → `en-US`
 * moves content, revisions, email templates, header and widget overrides,
 * menu visibility and access scopes; twins already in the target stay put.
 *
 *   BUILDER_TEST_DATABASE=1 DB_NAME=builder_test DB_DRIVER=postgres|mysql|mariadb \
 *   pnpm vitest run tests/integration/database/language-move-db.integration.test.ts
 */
const enabled = process.env.BUILDER_TEST_DATABASE === "1" && process.env.DB_NAME === "builder_test";

describe.skipIf(!enabled)("moving a language on a real database", () => {
  const siteId = randomUUID();
  const otherSite = randomUUID();
  const userId = randomUUID();
  const ids: Record<string, string> = {};
  const bool = (v: boolean) => (process.env.DB_DRIVER === "postgres" ? v : v ? 1 : 0);

  async function content(site: string, key: string, input: { type?: string; slug: string; locale: string; group?: string }) {
    const id = randomUUID();
    ids[key] = id;
    await (await getDb()).run(
      "INSERT INTO content (id, site_id, type, title, slug, locale, translation_group_id, status, blocks, fields) VALUES (?, ?, ?, ?, ?, ?, ?, 'published', '[]', '{}')",
      [id, site, input.type ?? "page", key, input.slug, input.locale, input.group ?? id],
    );
    return id;
  }

  async function localeOf(id: string): Promise<string> {
    const rows = await (await getDb()).query<{ locale: string }>("SELECT locale FROM content WHERE id = ?", [id]);
    return String(rows[0]?.locale);
  }

  beforeAll(async () => {
    const db = await getDb();
    await runAllMigrations(db, process.env.DB_DRIVER as DbDriver);
    for (const id of [siteId, otherSite]) {
      const tenantId = randomUUID();
      await db.run("INSERT INTO tenants (id, slug, name, status) VALUES (?, ?, ?, 'active')", [tenantId, `t-${tenantId}`, "Move"]);
      await db.run("INSERT INTO sites (id, tenant_id, name, url) VALUES (?, ?, ?, ?)", [id, tenantId, "Move", `https://${id}.example`]);
      for (const [index, code] of ["en", "en-US", "nl"].entries()) {
        await db.run(
          "INSERT INTO languages (id, site_id, code, name, native_name, is_default, is_active, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)",
          [randomUUID(), id, code, code, code, bool(index === 0), bool(true), index],
        );
      }
    }
    await db.run(
      "INSERT INTO users (id, site_id, email, username, display_name, password_hash, role) VALUES (?, ?, 'editor@example.com', 'editor', 'Editor', 'x', 'editor')",
      [userId, siteId],
    );
    await db.run("INSERT INTO user_access_policies (user_id, site_id, grants_json, denies_json, scopes_json) VALUES (?, ?, '[]', '[]', ?)", [
      userId,
      siteId,
      JSON.stringify({ locales: ["en", "nl"] }),
    ]);

    await content(siteId, "about", { slug: "about", locale: "en" });
    await content(siteId, "contact", { slug: "contact", locale: "en" });
    /** Slug twin: en-US already has a page at /pricing. */
    await content(siteId, "pricingEn", { slug: "pricing", locale: "en" });
    await content(siteId, "pricingUs", { slug: "pricing", locale: "en-US" });
    /** Translation twin: the group already has an en-US version under another slug. */
    const group = randomUUID();
    await content(siteId, "homeEn", { slug: "home", locale: "en", group });
    await content(siteId, "homeUs", { slug: "home-us", locale: "en-US", group });
    await content(siteId, "dutch", { slug: "over", locale: "nl" });
    await content(otherSite, "foreign", { slug: "about", locale: "en" });

    await db.run(
      "INSERT INTO revisions (id, content_id, site_id, title, blocks, fields, version, locale) VALUES (?, ?, ?, 'about', '[]', '{}', 1, 'en')",
      [randomUUID(), ids.about!, siteId],
    );
    await db.run(
      "INSERT INTO revisions (id, content_id, site_id, title, blocks, fields, version, locale) VALUES (?, ?, ?, 'pricing', '[]', '{}', 1, 'en')",
      [randomUUID(), ids.pricingEn!, siteId],
    );

    for (const [key, locale] of [["auth.welcome", "en"], ["auth.reset", "en"], ["auth.reset", "en-US"]] as const) {
      await db.run(
        "INSERT INTO email_template_versions (id, site_id, template_key, owner, locale, version, status, subject, html_content, text_content) VALUES (?, ?, ?, 'core', ?, 1, 'published', 's', 'h', 't')",
        [randomUUID(), siteId, key, locale],
      );
    }

    await publishTemplatePartDoc(siteId, "header", {
      version: 1,
      defaultId: "main",
      entries: [{ id: "main", name: "Main", base: {}, overrides: { en: { sticky: true }, nl: { sticky: false } } }],
    });
    await saveTemplatePartDraft(siteId, "header", {
      version: 1,
      defaultId: "main",
      entries: [{ id: "main", name: "Main", base: {}, overrides: { en: { sticky: true } } }],
    });
    await publishTemplatePartDoc(siteId, "widgets:sidebar", { version: 1, blocks: [], locales: { en: [], "en-US": [] } });

    for (const [slug, labels] of [
      ["artikel", { en: { label: "Article", pluralLabel: "Articles" } }],
      ["recept", { en: { label: "Recipe", pluralLabel: "" }, "en-US": { label: "Recipe card", pluralLabel: "" } }],
    ] as const) {
      await db.run(
        "INSERT INTO content_types (id, site_id, slug, label, description, is_builtin, fields, settings, created_at, updated_at) VALUES (?, ?, ?, ?, '', ?, '[]', ?, ?, ?)",
        [randomUUID(), siteId, slug, slug, false, JSON.stringify({ localeLabels: labels }), sqlTimestamp(), sqlTimestamp()],
      );
    }

    await db.run("INSERT INTO menus (id, site_id, slug, name, items) VALUES (?, ?, 'main', 'Main', ?)", [
      randomUUID(),
      siteId,
      JSON.stringify([{ id: "1", label: "Only EN", type: "custom", url: "/x", visibility: { locales: ["en"] } }]),
    ]);
  }, 60_000);

  afterAll(async () => {
    await (await getDb()).close();
  });

  it("a dry run reports counts and conflicts without writing", async () => {
    const preview = await moveLanguageContent(siteId, { from: "en", to: "en-US", dryRun: true });
    expect(preview.moved).toEqual({
      content: 2,
      revisions: 1,
      emailTemplates: 1,
      headerOverrides: 1,
      widgetOverrides: 0,
      menus: 1,
      accessScopes: 1,
      contentTypeNames: 1,
    });
    expect(preview.conflicts.map((c) => [c.kind, c.reason]).sort()).toEqual([
      ["content", "slug"],
      ["content", "translation"],
      ["contentType", "exists"],
      ["emailTemplate", "exists"],
      ["widgetArea", "exists"],
    ]);
    expect(await localeOf(ids.about!)).toBe("en");
  });

  it("moves everything without a twin and leaves conflicts, other locales and other sites alone", async () => {
    const result = await moveLanguageContent(siteId, { from: "en", to: "en-US", removeSource: true });
    expect(result.moved.content).toBe(2);
    expect(result.conflictCount).toBe(5);
    /** Conflicts were left behind, so the source language is kept. */
    expect(result.sourceRemoved).toBe(false);

    expect(await localeOf(ids.about!)).toBe("en-US");
    expect(await localeOf(ids.contact!)).toBe("en-US");
    expect(await localeOf(ids.pricingEn!)).toBe("en");
    expect(await localeOf(ids.homeEn!)).toBe("en");
    expect(await localeOf(ids.dutch!)).toBe("nl");
    expect(await localeOf(ids.foreign!)).toBe("en");

    const db = await getDb();
    const revisions = await db.query<{ content_id: string; locale: string }>(
      "SELECT content_id, locale FROM revisions WHERE site_id = ?",
      [siteId],
    );
    expect(Object.fromEntries(revisions.map((r) => [r.content_id, r.locale]))).toEqual({
      [ids.about!]: "en-US",
      [ids.pricingEn!]: "en",
    });

    const templates = await db.query<{ template_key: string; locale: string }>(
      "SELECT template_key, locale FROM email_template_versions WHERE site_id = ? ORDER BY template_key, locale",
      [siteId],
    );
    expect(templates.map((t) => `${t.template_key}:${t.locale}`)).toEqual(["auth.reset:en", "auth.reset:en-US", "auth.welcome:en-US"]);

    const parts = await db.query<{ part: string; doc: unknown; draft_doc: unknown }>(
      "SELECT part, doc, draft_doc FROM template_parts WHERE site_id = ? ORDER BY part",
      [siteId],
    );
    const header = parts.find((p) => p.part === "header")!;
    const overrides = (doc: unknown) => (parseJsonColumn<{ entries: { overrides: object }[] }>(doc)!.entries[0]!.overrides);
    expect(overrides(header.doc)).toEqual({ "en-US": { sticky: true }, nl: { sticky: false } });
    expect(overrides(header.draft_doc)).toEqual({ "en-US": { sticky: true } });
    const widgets = parts.find((p) => p.part === "widgets:sidebar")!;
    expect(Object.keys(parseJsonColumn<{ locales: object }>(widgets.doc)!.locales).sort()).toEqual(["en", "en-US"]);

    const [menu] = await db.query<{ items: unknown }>("SELECT items FROM menus WHERE site_id = ?", [siteId]);
    expect(parseJsonColumn<{ visibility: { locales: string[] } }[]>(menu!.items)![0]!.visibility.locales).toEqual(["en-US"]);

    const [policy] = await db.query<{ scopes_json: string }>("SELECT scopes_json FROM user_access_policies WHERE user_id = ?", [userId]);
    expect(JSON.parse(policy!.scopes_json)).toEqual({ locales: ["en-US", "nl"] });

    const types = await db.query<{ slug: string; settings: unknown }>("SELECT slug, settings FROM content_types WHERE site_id = ? ORDER BY slug", [siteId]);
    const names = Object.fromEntries(types.map((t) => [t.slug, parseJsonColumn<{ localeLabels: object }>(t.settings)!.localeLabels]));
    expect(names["artikel"]).toEqual({ "en-US": { label: "Article", pluralLabel: "Articles" } });
    /** The target already had its own names: both stay. */
    expect(names["recept"]).toEqual({ en: { label: "Recipe", pluralLabel: "" }, "en-US": { label: "Recipe card", pluralLabel: "" } });
  });

  it("removes the source language and hands over the default once nothing is left behind", async () => {
    const db = await getDb();
    await db.run("DELETE FROM content WHERE id IN (?, ?)", [ids.pricingUs!, ids.homeUs!]);
    await db.run("DELETE FROM email_template_versions WHERE site_id = ? AND locale = 'en-US' AND template_key = 'auth.reset'", [siteId]);
    await publishTemplatePartDoc(siteId, "widgets:sidebar", { version: 1, blocks: [], locales: { en: [] } });
    await db.run("UPDATE content_types SET settings = ? WHERE site_id = ? AND slug = 'recept'", [
      JSON.stringify({ localeLabels: { en: { label: "Recipe", pluralLabel: "" } } }),
      siteId,
    ]);

    const result = await moveLanguageContent(siteId, { from: "en", to: "en-US", removeSource: true });
    expect(result.conflictCount).toBe(0);
    expect(result.moved.content).toBe(2);
    expect(result.sourceRemoved).toBe(true);

    const languages = await listLanguages(siteId);
    expect(languages.map((l) => l.code).sort()).toEqual(["en-US", "nl"]);
    expect(languages.find((l) => l.isDefault)?.code).toBe("en-US");
    expect(await localeOf(ids.pricingEn!)).toBe("en-US");
    expect(await localeOf(ids.homeEn!)).toBe("en-US");

    /** The other site still has its own `en`. */
    expect((await listLanguages(otherSite)).map((l) => l.code)).toContain("en");
  });
});
