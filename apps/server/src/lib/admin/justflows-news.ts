// SPDX-License-Identifier: MIT

import { z } from "zod";
import { LocalizedTextSchema, type LocalizedText } from "@justflows/sdk";
import { readBoundedJson } from "../http/read-bounded.js";
import { compareCoreVersions, parseCoreVersion } from "../updates/core-release-check.js";

/**
 * News from Justflows on the installation root's Home: announcements,
 * releases, events and offers that Justflows publishes once for every
 * installation, the way WordPress shows its own news on the dashboard.
 *
 * The root site's server fetches the feed on a timer; the admin page only
 * reads the stored copy. The request carries no site, user or version data:
 * targeting (dates, core version) happens here, on the stored copy. Items are
 * plain text with links to justflows.com or into the admin, never HTML, so a
 * bad feed cannot put markup or foreign links in front of an owner. An item
 * may carry a cover image and a full post (`body`): a small fixed set of
 * blocks with inline text runs, rendered by the admin as React, and images
 * only from {@link NEWS_MEDIA_PREFIX}. The browser loads those images from
 * Justflows; nothing is copied onto this server.
 *
 * Administrators turn it off in Settings → General (`justflows_news`).
 *
 * Each item has an audience: left out, the installation root only (such as
 * core updates, for whoever runs the installation); `subsites`, only the
 * installation's other sites; `all`, every site. Other sites read the root
 * site's stored copy (no fetch of their own). The root's `justflows_news_subsites` turns that off for
 * every other site at once.
 */

/**
 * Hard-coded like the advisory feed: the address is part of what core trusts.
 * The gateway behind it reads the items from where Justflows writes them
 * (the operator platform today), so the source can change without a release.
 */
export const NEWS_URL = "https://api.justflows.com/v1/admin/news";
/**
 * Subdomains of justflows.com an item may never link to: the operator
 * platform stays out of customers' sight. Named by label only, so its
 * address is not written into core.
 */
export const BLOCKED_LINK_LABELS: ReadonlySet<string> = new Set(["platform"]);
const FETCH_TIMEOUT_MS = 10_000;
/** Larger than any plausible feed (full posts included); bounds what a bad gateway can make us store. */
export const MAX_NEWS_BYTES = 512 * 1024;
/**
 * The only place news images load from: the gateway serves the images of
 * published news there. The admin CSP allows this origin for images only.
 */
export const NEWS_MEDIA_ORIGIN = "https://api.justflows.com";
export const NEWS_MEDIA_PREFIX = `${NEWS_MEDIA_ORIGIN}/v1/admin/news/media/`;
const NEWS_MEDIA_RE = /^https:\/\/api\.justflows\.com\/v1\/admin\/news\/media\/[a-f0-9]{32}\.(?:png|jpe?g|webp|gif|avif)$/;
/** Blocks in one language's post, and runs in one paragraph, list item or quote. */
const MAX_BODY_BLOCKS = 60;
const MAX_RUNS = 100;
/** How many items the feed may carry, and how many Home shows. */
const MAX_FEED_ITEMS = 20;
export const MAX_SHOWN_ITEMS = 3;

/** Site setting (on the root site) holding the last good feed. */
export const NEWS_STORE_KEY = "justflows.news_feed";
/** Root site setting: whether the root's Home shows news from Justflows and the root fetches it. On unless turned off. */
export const NEWS_ENABLED_KEY = "justflows_news";
/** Root site setting: whether the installation's other sites show news meant for every site. On unless turned off. */
export const NEWS_SUBSITES_KEY = "justflows_news_subsites";

export const NEWS_KINDS = ["news", "release", "event", "offer"] as const;
export type NewsKind = (typeof NEWS_KINDS)[number];

/** A piece of inline text; `href` follows the same rule as an item's link. */
export interface NewsRun {
  text: string;
  bold?: boolean;
  italic?: boolean;
  code?: boolean;
  href?: string;
}

/** One block of a full post. */
export type NewsBlock =
  | { type: "heading"; level: 2 | 3; text: string }
  | { type: "paragraph"; content: NewsRun[] }
  | { type: "list"; ordered: boolean; items: NewsRun[][] }
  | { type: "quote"; content: NewsRun[]; attribution?: string }
  | { type: "image"; src: string; alt: string; caption?: string }
  | { type: "buttons"; buttons: Array<{ label: string; href: string; primary: boolean }> }
  | { type: "divider" };

export interface NewsImage {
  src: string;
  /** Left out for a decorative image. */
  alt?: LocalizedText;
}

export interface NewsItem {
  id: string;
  kind: NewsKind;
  title: LocalizedText;
  text: LocalizedText;
  /** Shown on the card above the title. */
  image?: NewsImage;
  /** The full post per language (`en`, `nl`, …), opened from the card. */
  body?: Record<string, NewsBlock[]>;
  /** `https://justflows.com/…` (or a subdomain) or an admin page such as `/admin/marketplace`. */
  link?: string;
  linkLabel?: LocalizedText;
  startsAt?: string;
  endsAt?: string;
  /** Core versions the item is for, inclusive. */
  minVersion?: string;
  maxVersion?: string;
  /** Left out: the installation root only; `subsites`: only its other sites; `all`: every site. */
  audience?: NewsAudience;
}

/** Which sites show an item beyond the root default: see `NewsItem.audience`. */
export type NewsAudience = "subsites" | "all";

/** Whether an item is for the root site (`true`) or for another site of the installation. */
export function newsForAudience(item: { audience?: NewsAudience }, isRoot: boolean): boolean {
  if (isRoot) return item.audience !== "subsites";
  return item.audience === "subsites" || item.audience === "all";
}

/** Only justflows.com and its public subdomains over HTTPS (never the platform), or an admin page. */
export function isAllowedNewsLink(link: string): boolean {
  if (/^\/admin(?:\/[a-z0-9][a-z0-9/_-]*)?(?:\?[a-z0-9_.=&-]*)?$/i.test(link) && !link.includes("..")) return true;
  try {
    const url = new URL(link);
    return (
      url.protocol === "https:" &&
      (url.hostname === "justflows.com" || url.hostname.endsWith(".justflows.com")) &&
      !(url.hostname.endsWith(".justflows.com") && BLOCKED_LINK_LABELS.has(url.hostname.slice(0, -".justflows.com".length))) &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}

const text = (max: number) =>
  LocalizedTextSchema.refine(
    (value) => (typeof value === "string" ? [value] : Object.values(value)).every((entry) => entry.trim().length > 0 && entry.length <= max),
    `at most ${max} characters`,
  );
/** An image address the gateway serves for news, never anywhere else. */
export function isAllowedNewsMedia(src: string): boolean {
  return NEWS_MEDIA_RE.test(src);
}

const link = z.string().max(500).refine(isAllowedNewsLink, "a justflows.com or admin link");
const media = z.string().max(200).refine(isAllowedNewsMedia, "a Justflows news image");
const plain = (max: number) => z.string().max(max);
const RunSchema = z
  .object({ text: z.string().min(1).max(2000), bold: z.boolean().optional(), italic: z.boolean().optional(), code: z.boolean().optional(), href: link.optional() })
  .strip();
const runs = z.array(RunSchema).min(1).max(MAX_RUNS);
const BlockSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("heading"), level: z.union([z.literal(2), z.literal(3)]), text: z.string().min(1).max(200) }).strip(),
  z.object({ type: z.literal("paragraph"), content: runs }).strip(),
  z.object({ type: z.literal("list"), ordered: z.boolean(), items: z.array(runs).min(1).max(50) }).strip(),
  z.object({ type: z.literal("quote"), content: runs, attribution: plain(120).optional() }).strip(),
  z.object({ type: z.literal("image"), src: media, alt: plain(300), caption: plain(300).optional() }).strip(),
  z
    .object({
      type: z.literal("buttons"),
      buttons: z.array(z.object({ label: z.string().min(1).max(40), href: link, primary: z.boolean() }).strip()).min(1).max(3),
    })
    .strip(),
  z.object({ type: z.literal("divider") }).strip(),
]);
/** A post per language; a language whose post is not well formed makes the whole item fail, like any other bad field. */
const BodySchema = z
  .record(z.string().regex(/^[a-z]{2,3}(?:-[A-Z]{2})?$/), z.array(BlockSchema).min(1).max(MAX_BODY_BLOCKS))
  .refine((value) => Object.keys(value).length > 0 && Object.keys(value).length <= 20, "1 to 20 languages");
const ImageSchema = z.object({ src: media, alt: text(300).optional() }).strip();

const version = z.string().refine((value) => parseCoreVersion(value) !== null, "a core version");
const instant = z.string().refine((value) => !Number.isNaN(Date.parse(value)), "an ISO date");

const NewsItemSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(60),
    kind: z.enum(NEWS_KINDS),
    title: text(120),
    text: text(400),
    image: ImageSchema.optional(),
    body: BodySchema.optional(),
    link: link.optional(),
    linkLabel: text(40).optional(),
    startsAt: instant.optional(),
    endsAt: instant.optional(),
    minVersion: version.optional(),
    maxVersion: version.optional(),
    audience: z.enum(["subsites", "all"]).optional(),
  })
  .strip();

/** The items of a fetched feed that are well formed; anything else is left out. Null when it is not a feed. */
export function parseNewsFeed(raw: unknown): NewsItem[] | null {
  if (!raw || typeof raw !== "object" || !Array.isArray((raw as { items?: unknown }).items)) return null;
  const items: NewsItem[] = [];
  const seen = new Set<string>();
  for (const entry of (raw as { items: unknown[] }).items.slice(0, MAX_FEED_ITEMS)) {
    const parsed = NewsItemSchema.safeParse(entry);
    if (!parsed.success || seen.has(parsed.data.id)) continue;
    seen.add(parsed.data.id);
    items.push(parsed.data as NewsItem);
  }
  return items;
}

/**
 * The items this installation may show now, dismissed or not: inside their
 * dates and meant for this core version, in feed order. "All news" lists
 * these; Home shows the first few that are not dismissed.
 */
export function eligibleNews(items: readonly NewsItem[], context: { now: Date; coreVersion: string }): NewsItem[] {
  const current = parseCoreVersion(context.coreVersion);
  return items
    .filter((item) => (!item.startsAt || Date.parse(item.startsAt) <= context.now.getTime()) && (!item.endsAt || Date.parse(item.endsAt) > context.now.getTime()))
    .filter((item) => {
      if (!item.minVersion && !item.maxVersion) return true;
      /** An unknown core version sees only items without a version range. */
      if (!current) return false;
      const min = item.minVersion ? parseCoreVersion(item.minVersion) : null;
      const max = item.maxVersion ? parseCoreVersion(item.maxVersion) : null;
      return (!min || compareCoreVersions(current, min) >= 0) && (!max || compareCoreVersions(current, max) <= 0);
    });
}

/**
 * The items to show on Home now: eligible ({@link eligibleNews}) and not
 * dismissed by this viewer, at most {@link MAX_SHOWN_ITEMS}, in feed order.
 */
export function visibleNews(items: readonly NewsItem[], context: { now: Date; coreVersion: string; dismissed: readonly string[] }): NewsItem[] {
  const dismissed = new Set(context.dismissed);
  return eligibleNews(items, context)
    .filter((item) => !dismissed.has(item.id))
    .slice(0, MAX_SHOWN_ITEMS);
}

/**
 * The stored items a site reads, before dates, versions and dismissals: on
 * the root, its feed minus subsite-only items; on another site, the items for
 * subsites or every site, read from the root (on its database). Null when the
 * root turned news off, or (on another site) turned it off for other sites.
 * Only the root decides: other sites have no switch of their own.
 */
export async function newsForSite(siteId: string, isRoot: boolean): Promise<NewsItem[] | null> {
  const { getSiteSetting } = await import("../settings/site-settings.js");
  if (isRoot && (await getSiteSetting<unknown>(siteId, NEWS_ENABLED_KEY)) === false) return null;
  if (isRoot) return (await loadJustflowsNews(siteId)).filter((item) => newsForAudience(item, true));
  const { installationRootSiteId } = await import("../tenancy/registry.js");
  const rootId = await installationRootSiteId().catch(() => null);
  if (!rootId || rootId === siteId) return null;
  const { runWithSiteDatabase } = await import("../tenancy/provision.js");
  const fromRoot = await runWithSiteDatabase(rootId, async () => {
    if ((await getSiteSetting<unknown>(rootId, NEWS_ENABLED_KEY)) === false) return null;
    if ((await getSiteSetting<unknown>(rootId, NEWS_SUBSITES_KEY)) === false) return null;
    return loadJustflowsNews(rootId);
  }).catch(() => null);
  return fromRoot ? fromRoot.filter((item) => newsForAudience(item, false)) : null;
}

/** Fetch the feed; no query, cookies or identifying headers. */
async function requestFeed(fetchImpl: typeof fetch): Promise<unknown> {
  const res = await fetchImpl(NEWS_URL, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`News feed responded ${res.status}`);
  return readBoundedJson(res, MAX_NEWS_BYTES);
}

/**
 * Fetch and store the feed for the root site, unless news is off. A failed or
 * malformed fetch keeps what is stored, so Home never empties on a bad answer.
 */
export async function refreshJustflowsNews(siteId: string, fetchImpl: typeof fetch = fetch): Promise<"stored" | "skipped" | "kept"> {
  const { getSiteSetting, setSiteSetting } = await import("../settings/site-settings.js");
  if ((await getSiteSetting<unknown>(siteId, NEWS_ENABLED_KEY)) === false) return "skipped";
  const items = parseNewsFeed(await requestFeed(fetchImpl));
  if (!items) return "kept";
  await setSiteSetting(siteId, NEWS_STORE_KEY, { fetchedAt: new Date().toISOString(), items });
  return "stored";
}

/** The stored items, checked again on every read. Does not touch the network. */
export async function loadJustflowsNews(siteId: string): Promise<NewsItem[]> {
  const { getSiteSetting } = await import("../settings/site-settings.js");
  const stored = await getSiteSetting<{ items?: unknown }>(siteId, NEWS_STORE_KEY).catch(() => null);
  return parseNewsFeed(stored) ?? [];
}

const REFRESH_JOB = "admin.justflows-news-refresh";
const BOOT_DELAY_MS = 90_000;

/** Runs shortly after boot, then every six hours, for the installation root only. */
export async function startJustflowsNewsJob(): Promise<void> {
  const { registerCoreJob } = await import("../jobs/core-jobs.js");
  const { installationRootSiteId } = await import("../tenancy/registry.js");
  registerCoreJob(
    {
      name: REFRESH_JOB,
      schedule: "47 */6 * * *",
      handler: async () => {
        try {
          const siteId = await installationRootSiteId();
          if (siteId) await refreshJustflowsNews(siteId);
          return { success: true };
        } catch (err) {
          console.error("[justflows] News feed refresh failed:", String(err).replace(/\n/g, " "));
          return { success: false, message: "News feed refresh failed" };
        }
      },
    },
    { runAfterMs: BOOT_DELAY_MS },
  );
}
