// SPDX-License-Identifier: MIT

/** What the content list is narrowed to. Every field is kept in the URL so a view can be linked and saved. */
export interface ContentFilters {
  /** Content type slug, or `all`. */
  type: string;
  status: ContentStatusFilter;
  /** Language code, or `all`. */
  locale: string;
  author: "all" | "me";
  updated: "any" | "7d" | "30d";
  /** A category or tag (term id) entries must carry, or "" for any. */
  term: string;
}

export const CONTENT_STATUS_FILTERS = ["all", "published", "draft", "scheduled"] as const;
export type ContentStatusFilter = (typeof CONTENT_STATUS_FILTERS)[number];

export const DEFAULT_CONTENT_FILTERS: ContentFilters = { type: "all", status: "all", locale: "all", author: "all", updated: "any", term: "" };

/** A term id as the address bar may carry it; matches what `GET /api/content?term=` accepts. */
const TERM_ID = /^[A-Za-z0-9-]{1,64}$/;

/** The fields filters read from one content row. */
export interface FilterableRow {
  type: string;
  status: string;
  locale: string;
  authorId?: string | null;
  publishOn?: string | null;
  unpublishOn?: string | null;
  updatedAt: string;
}

const SLUG = /^[A-Za-z0-9_.:-]{1,60}$/;

function pick<T extends string>(value: string | null, allowed: readonly T[], fallback: T): T {
  return value !== null && (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
}

/** Filters from the address bar; anything unknown falls back to "no filter". */
export function readContentFilters(params: URLSearchParams): ContentFilters {
  const type = params.get("type");
  const locale = params.get("locale");
  const term = params.get("term");
  return {
    type: type && SLUG.test(type) ? type : "all",
    status: pick(params.get("status"), CONTENT_STATUS_FILTERS, "all"),
    locale: locale && SLUG.test(locale) ? locale : "all",
    author: pick(params.get("author"), ["all", "me"] as const, "all"),
    updated: pick(params.get("updated"), ["any", "7d", "30d"] as const, "any"),
    term: term && TERM_ID.test(term) ? term : "",
  };
}

/** Address-bar form of the filters, leaving out every field that is at its default. */
export function contentFiltersToParams(filters: Partial<ContentFilters>): URLSearchParams {
  const params = new URLSearchParams();
  for (const key of Object.keys(DEFAULT_CONTENT_FILTERS) as Array<keyof ContentFilters>) {
    const value = filters[key];
    if (value !== undefined && value !== DEFAULT_CONTENT_FILTERS[key]) params.set(key, value);
  }
  return params;
}

const DAY_MS = 24 * 60 * 60 * 1000;

function isScheduled(row: FilterableRow): boolean {
  return Boolean(row.publishOn || row.unpublishOn);
}

/** Whether a row passes every filter except, when asked, the status tab (for counting tabs). */
export function matchesContentFilters(
  row: FilterableRow,
  filters: ContentFilters,
  context: { userId: string | null; now: number },
  options: { ignoreStatus?: boolean } = {},
): boolean {
  if (filters.type !== "all" && row.type !== filters.type) return false;
  if (filters.locale !== "all" && row.locale !== filters.locale) return false;
  if (filters.author === "me" && (!context.userId || row.authorId !== context.userId)) return false;
  if (filters.updated !== "any") {
    const updated = new Date(row.updatedAt).getTime();
    const days = filters.updated === "7d" ? 7 : 30;
    if (Number.isNaN(updated) || context.now - updated > days * DAY_MS) return false;
  }
  if (options.ignoreStatus || filters.status === "all") return true;
  if (filters.status === "scheduled") return isScheduled(row);
  return row.status === filters.status;
}

/** How many rows each status tab would show with the other filters applied. */
export function contentStatusCounts(
  rows: readonly FilterableRow[],
  filters: ContentFilters,
  context: { userId: string | null; now: number },
): Record<ContentStatusFilter, number> {
  const counts: Record<ContentStatusFilter, number> = { all: 0, published: 0, draft: 0, scheduled: 0 };
  for (const row of rows) {
    if (!matchesContentFilters(row, filters, context, { ignoreStatus: true })) continue;
    counts.all += 1;
    if (row.status === "published") counts.published += 1;
    if (row.status === "draft") counts.draft += 1;
    if (isScheduled(row)) counts.scheduled += 1;
  }
  return counts;
}
