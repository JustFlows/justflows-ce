// SPDX-License-Identifier: MIT

import { getDb, type DbClient } from "../database/db.js";
import { parseJsonColumn } from "../database/json-column.js";
import { sqlTimestamp as now } from "../database/sql-time.js";
import { deleteLanguage, listLanguages, setDefaultLanguage, updateLanguage } from "./languages-db.js";
import { normalizeLocale } from "./locales.js";

type Tx = Pick<DbClient, "run" | "query">;

/** How much moved (or would move, in a dry run) from one language to another. */
export interface LanguageMoveCounts {
  content: number;
  revisions: number;
  emailTemplates: number;
  headerOverrides: number;
  widgetOverrides: number;
  menus: number;
  accessScopes: number;
  /** Content types whose names for the source language moved to the target. */
  contentTypeNames: number;
}

/**
 * Something that stays in the source language because the target already
 * has its own version. Nothing is overwritten.
 */
export interface LanguageMoveConflict {
  kind: "content" | "emailTemplate" | "header" | "widgetArea" | "contentType";
  /** Content id, template key, header entry id, widget area key, or content type slug. */
  id: string;
  label: string;
  reason: "slug" | "translation" | "exists";
}

export interface LanguageMoveResult {
  from: string;
  to: string;
  dryRun: boolean;
  moved: LanguageMoveCounts;
  /** At most 200 listed; `conflictCount` is the full number. */
  conflicts: LanguageMoveConflict[];
  conflictCount: number;
  /** The source language row was deleted (only when asked and nothing was left behind). */
  sourceRemoved: boolean;
}

export class LanguageMoveError extends Error {}

const BATCH = 200;
const MAX_REPORTED_CONFLICTS = 200;

function emptyCounts(): LanguageMoveCounts {
  return { content: 0, revisions: 0, emailTemplates: 0, headerOverrides: 0, widgetOverrides: 0, menus: 0, accessScopes: 0, contentTypeNames: 0 };
}

function chunks<T>(items: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += BATCH) out.push(items.slice(i, i + BATCH));
  return out;
}

function placeholders(n: number): string {
  return Array.from({ length: n }, () => "?").join(", ");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/**
 * Move one key of a `{ locale: value }` map. Returns "moved", "conflict" when
 * the target key is already set (the source stays), or null when absent.
 */
export function moveLocaleKey(map: unknown, from: string, to: string): "moved" | "conflict" | null {
  if (!isRecord(map) || !Object.prototype.hasOwnProperty.call(map, from)) return null;
  if (Object.prototype.hasOwnProperty.call(map, to)) return "conflict";
  map[to] = map[from];
  delete map[from];
  return "moved";
}

/** Replace `from` with `to` in a locale list, keeping order and dropping duplicates. */
export function replaceLocaleInList(list: unknown, from: string, to: string): string[] | null {
  if (!Array.isArray(list) || !list.includes(from)) return null;
  const out: string[] = [];
  for (const item of list) {
    const next = item === from ? to : item;
    if (typeof next === "string" && !out.includes(next)) out.push(next);
  }
  return out;
}

/** Rewrite `visibility.locales` on every menu item, depth-first. Returns whether anything changed. */
export function moveMenuItemLocales(items: unknown, from: string, to: string, depth = 0): boolean {
  if (!Array.isArray(items) || depth > 32) return false;
  let changed = false;
  for (const item of items) {
    if (!isRecord(item)) continue;
    const visibility = item.visibility;
    if (isRecord(visibility)) {
      const next = replaceLocaleInList(visibility.locales, from, to);
      if (next) {
        visibility.locales = next;
        changed = true;
      }
    }
    if (moveMenuItemLocales(item.children, from, to, depth + 1)) changed = true;
  }
  return changed;
}

/** Content rows: move everything that has no slug or translation twin in the target. */
async function moveContent(
  tx: Tx,
  siteId: string,
  from: string,
  to: string,
  dryRun: boolean,
  counts: LanguageMoveCounts,
  conflicts: LanguageMoveConflict[],
): Promise<void> {
  const source = await tx.query<{ id: string; type: string; slug: string; title: string; translation_group_id: string | null }>(
    "SELECT id, type, slug, title, translation_group_id FROM content WHERE site_id = ? AND locale = ?",
    [siteId, from],
  );
  if (source.length === 0) return;
  const target = await tx.query<{ type: string; slug: string; translation_group_id: string | null }>(
    "SELECT type, slug, translation_group_id FROM content WHERE site_id = ? AND locale = ?",
    [siteId, to],
  );
  /** MySQL compares slugs case-insensitively, so the check does too. */
  const slugKey = (type: string, slug: string) => `${type}\u0000${String(slug).toLowerCase()}`;
  const takenSlugs = new Set(target.map((row) => slugKey(row.type, row.slug)));
  const takenGroups = new Set(target.map((row) => row.translation_group_id).filter((id): id is string => Boolean(id)));

  const movable: string[] = [];
  for (const row of source) {
    const group = row.translation_group_id ? String(row.translation_group_id) : null;
    if (group && takenGroups.has(group)) {
      conflicts.push({ kind: "content", id: String(row.id), label: `${row.type}: ${row.title}`, reason: "translation" });
    } else if (takenSlugs.has(slugKey(row.type, row.slug))) {
      conflicts.push({ kind: "content", id: String(row.id), label: `${row.type}: ${row.title}`, reason: "slug" });
    } else {
      movable.push(String(row.id));
    }
  }
  counts.content = movable.length;

  for (const batch of chunks(movable)) {
    const [revisions] = await tx.query<{ n: number | string }>(
      `SELECT COUNT(*) AS n FROM revisions WHERE site_id = ? AND locale = ? AND content_id IN (${placeholders(batch.length)})`,
      [siteId, from, ...batch],
    );
    counts.revisions += Number(revisions?.n ?? 0);
    if (dryRun) continue;
    await tx.run(
      `UPDATE content SET locale = ? WHERE site_id = ? AND locale = ? AND id IN (${placeholders(batch.length)})`,
      [to, siteId, from, ...batch],
    );
    await tx.run(
      `UPDATE revisions SET locale = ? WHERE site_id = ? AND locale = ? AND content_id IN (${placeholders(batch.length)})`,
      [to, siteId, from, ...batch],
    );
  }
}

/** Email templates move per key, with all their versions, unless the target has that key. */
async function moveEmailTemplates(
  tx: Tx,
  siteId: string,
  from: string,
  to: string,
  dryRun: boolean,
  counts: LanguageMoveCounts,
  conflicts: LanguageMoveConflict[],
): Promise<void> {
  const keysFor = async (locale: string) =>
    (await tx.query<{ template_key: string }>(
      "SELECT DISTINCT template_key FROM email_template_versions WHERE site_id = ? AND locale = ?",
      [siteId, locale],
    )).map((row) => String(row.template_key));
  const sourceKeys = await keysFor(from);
  if (sourceKeys.length === 0) return;
  const targetKeys = new Set(await keysFor(to));
  const movable = sourceKeys.filter((key) => !targetKeys.has(key));
  for (const key of sourceKeys) {
    if (targetKeys.has(key)) conflicts.push({ kind: "emailTemplate", id: key, label: key, reason: "exists" });
  }
  counts.emailTemplates = movable.length;
  if (dryRun) return;
  for (const batch of chunks(movable)) {
    await tx.run(
      `UPDATE email_template_versions SET locale = ? WHERE site_id = ? AND locale = ? AND template_key IN (${placeholders(batch.length)})`,
      [to, siteId, from, ...batch],
    );
  }
}

/**
 * Header overrides (`entries[].overrides`) and widget area overrides
 * (`locales`) live in `template_parts`, in the published doc and the draft.
 */
async function moveTemplatePartOverrides(
  tx: Tx,
  siteId: string,
  from: string,
  to: string,
  dryRun: boolean,
  counts: LanguageMoveCounts,
  conflicts: LanguageMoveConflict[],
): Promise<void> {
  const rows = await tx.query<{ part: string; doc: unknown; draft_doc: unknown }>(
    "SELECT part, doc, draft_doc FROM template_parts WHERE site_id = ? AND (part = 'header' OR part LIKE 'widgets:%')",
    [siteId],
  );
  for (const row of rows) {
    const part = String(row.part);
    const isHeader = part === "header";
    const docs = [parseJsonColumn<unknown>(row.doc), parseJsonColumn<unknown>(row.draft_doc)];
    const moved = new Set<string>();
    const conflicted = new Set<string>();
    for (const doc of docs) {
      if (!isRecord(doc)) continue;
      if (isHeader) {
        for (const entry of Array.isArray(doc.entries) ? doc.entries : []) {
          if (!isRecord(entry)) continue;
          const id = typeof entry.id === "string" ? entry.id : "";
          const outcome = moveLocaleKey(entry.overrides, from, to);
          if (outcome === "moved") moved.add(id);
          if (outcome === "conflict") conflicted.add(id);
        }
      } else {
        const outcome = moveLocaleKey(doc.locales, from, to);
        if (outcome === "moved") moved.add(part);
        if (outcome === "conflict") conflicted.add(part);
      }
    }
    for (const id of conflicted) {
      const label = isHeader ? `header ${id}` : part.slice("widgets:".length);
      conflicts.push({ kind: isHeader ? "header" : "widgetArea", id: isHeader ? id : part, label, reason: "exists" });
    }
    if (moved.size === 0) continue;
    if (isHeader) counts.headerOverrides += moved.size;
    else counts.widgetOverrides += 1;
    if (dryRun) continue;
    await tx.run(
      "UPDATE template_parts SET doc = ?, draft_doc = ?, revision = revision + 1, updated_at = ? WHERE site_id = ? AND part = ?",
      [JSON.stringify(docs[0] ?? {}), docs[1] == null ? null : JSON.stringify(docs[1]), now(), siteId, part],
    );
  }
}

/** Menu items shown only in some languages (`visibility.locales`), published and draft. */
async function moveMenuVisibility(
  tx: Tx,
  siteId: string,
  from: string,
  to: string,
  dryRun: boolean,
  counts: LanguageMoveCounts,
): Promise<void> {
  const rows = await tx.query<{ id: string; items: unknown; draft_items: unknown }>(
    "SELECT id, items, draft_items FROM menus WHERE site_id = ?",
    [siteId],
  );
  for (const row of rows) {
    const items = parseJsonColumn<unknown>(row.items);
    const draft = parseJsonColumn<unknown>(row.draft_items);
    const changedItems = moveMenuItemLocales(items, from, to);
    const changedDraft = moveMenuItemLocales(draft, from, to);
    if (!changedItems && !changedDraft) continue;
    counts.menus += 1;
    if (dryRun) continue;
    await tx.run("UPDATE menus SET items = ?, draft_items = ? WHERE site_id = ? AND id = ?", [
      JSON.stringify(items ?? []),
      draft == null ? null : JSON.stringify(draft),
      siteId,
      String(row.id),
    ]);
  }
}

/**
 * People and API keys limited to certain languages keep their access: the
 * source code in `scopes_json.locales` becomes the target code.
 */
async function moveAccessScopes(
  tx: Tx,
  siteId: string,
  from: string,
  to: string,
  dryRun: boolean,
  counts: LanguageMoveCounts,
): Promise<void> {
  const tables = [
    { table: "user_access_policies", key: "user_id" },
    { table: "api_keys", key: "id" },
  ] as const;
  for (const { table, key } of tables) {
    const rows = await tx.query<{ row_id: string; scopes_json: unknown }>(
      `SELECT ${key} AS row_id, scopes_json FROM ${table} WHERE site_id = ? AND scopes_json LIKE ?`,
      [siteId, `%${from}%`],
    );
    for (const row of rows) {
      const scopes = parseJsonColumn<unknown>(row.scopes_json);
      if (!isRecord(scopes)) continue;
      const next = replaceLocaleInList(scopes.locales, from, to);
      if (!next) continue;
      scopes.locales = next;
      counts.accessScopes += 1;
      if (dryRun) continue;
      await tx.run(`UPDATE ${table} SET scopes_json = ? WHERE site_id = ? AND ${key} = ?`, [
        JSON.stringify(scopes),
        siteId,
        String(row.row_id),
      ]);
    }
  }
}

/**
 * A content type's names for the source language (`settings.localeLabels`)
 * become its names for the target. A type that already has target names
 * keeps them and is reported as a conflict.
 */
async function moveContentTypeNames(
  tx: Tx,
  siteId: string,
  from: string,
  to: string,
  dryRun: boolean,
  counts: LanguageMoveCounts,
  conflicts: LanguageMoveConflict[],
): Promise<void> {
  const rows = await tx.query<{ slug: string; label: string; settings: unknown }>(
    "SELECT slug, label, settings FROM content_types WHERE site_id = ?",
    [siteId],
  );
  for (const row of rows) {
    const settings = parseJsonColumn<unknown>(row.settings);
    if (!isRecord(settings) || !isRecord(settings.localeLabels)) continue;
    const names = settings.localeLabels;
    const has = (code: string) => Object.prototype.hasOwnProperty.call(names, code);
    if (!has(from)) continue;
    if (has(to)) {
      conflicts.push({ kind: "contentType", id: String(row.slug), label: String(row.label || row.slug), reason: "exists" });
      continue;
    }
    names[to] = names[from];
    delete names[from];
    counts.contentTypeNames += 1;
    if (dryRun) continue;
    await tx.run("UPDATE content_types SET settings = ? WHERE site_id = ? AND slug = ?", [
      JSON.stringify(settings),
      siteId,
      String(row.slug),
    ]);
  }
}

/**
 * Move everything stored under one language to another language of the same
 * site: content entries with their revisions, email templates, header and
 * widget overrides, menu item visibility, language-limited access and
 * content type names.
 *
 * Nothing in the target is overwritten. An item whose target already has its
 * own version (same slug, same translation group, same template, same
 * override) stays in the source and is reported as a conflict. The writes run
 * in one transaction. With `removeSource`, the source language is deleted
 * afterwards, but only when no conflicts were left behind; if it was the
 * default language the target becomes the default first.
 */
export async function moveLanguageContent(
  siteId: string,
  input: { from: string; to: string; dryRun?: boolean; removeSource?: boolean },
): Promise<LanguageMoveResult> {
  const from = normalizeLocale(input.from);
  const to = normalizeLocale(input.to);
  if (!from || !to) throw new LanguageMoveError("Invalid locale code");
  if (from === to) throw new LanguageMoveError("Choose two different languages");

  const languages = await listLanguages(siteId);
  const source = languages.find((language) => language.code === from);
  const target = languages.find((language) => language.code === to);
  if (!source) throw new LanguageMoveError(`Language ${from} is not set up on this site`);
  if (!target) throw new LanguageMoveError(`Language ${to} is not set up on this site`);

  const dryRun = input.dryRun === true;
  const counts = emptyCounts();
  const conflicts: LanguageMoveConflict[] = [];
  const db = await getDb();

  await db.transaction(async (tx) => {
    await moveContent(tx, siteId, from, to, dryRun, counts, conflicts);
    await moveEmailTemplates(tx, siteId, from, to, dryRun, counts, conflicts);
    await moveTemplatePartOverrides(tx, siteId, from, to, dryRun, counts, conflicts);
    await moveMenuVisibility(tx, siteId, from, to, dryRun, counts);
    await moveAccessScopes(tx, siteId, from, to, dryRun, counts);
    await moveContentTypeNames(tx, siteId, from, to, dryRun, counts, conflicts);
  });

  let sourceRemoved = false;
  if (!dryRun && input.removeSource && conflicts.length === 0) {
    if (source.isDefault) {
      if (!target.isActive) await updateLanguage(siteId, target.id, { isActive: true });
      await setDefaultLanguage(siteId, target.id);
    }
    await deleteLanguage(siteId, source.id);
    sourceRemoved = true;
  }

  return {
    from,
    to,
    dryRun,
    moved: counts,
    conflicts: conflicts.slice(0, MAX_REPORTED_CONFLICTS),
    conflictCount: conflicts.length,
    sourceRemoved,
  };
}
