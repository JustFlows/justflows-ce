// SPDX-License-Identifier: MIT

import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { requireRole } from "../../middleware/auth.js";
import { sendServerError } from "../../lib/http/send-error.js";
import { clientIp } from "../../lib/security/rate-limit.js";
import { loadSetupSteps } from "../../lib/admin/dashboard-setup.js";
import { loadThemeSetupSteps, setThemeStepDone } from "../../lib/admin/theme-setup-steps.js";
import { getActiveTheme } from "../../lib/themes/themes-db.js";

const router = Router();

/**
 * At most this many plugin setup steps on Home. The admin asks each one's
 * status route, so this keeps Home's requests bounded however many plugins
 * are active.
 */
export const MAX_PLUGIN_SETUP_STEPS = 6;

/**
 * Home is opened often; the checklist reads several stores, so keep repeats
 * cheap to refuse. Counted per administrator, after the role check: the admin
 * server render asks these routes over loopback, so an address would put
 * every administrator of the installation in one budget.
 */
const setupLimit = rateLimit({
  windowMs: 60_000,
  limit: 60,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  keyGenerator: (req) => `dashboard:${req.session?.userId ?? clientIp(req)}`,
});

/** The Home setup checklist for the signed-in administrator. */
router.get("/setup", requireRole("administrator"), setupLimit, async (req, res) => {
  try {
    const { listFromActiveManifests } = await import("../../lib/admin/app-panels.js");
    const { setupStepsFromManifest } = await import("../../lib/admin/admin-menu.js");
    const siteId = req.session!.siteId;
    const [steps, pluginSteps, themeSteps] = await Promise.all([
      loadSetupSteps(siteId, req.session!.userId),
      /** Steps active plugins add; their done state comes from each plugin's own status route. */
      listFromActiveManifests(siteId, setupStepsFromManifest).catch(() => []),
      /** Steps the active theme adds; an administrator marks them done. */
      getActiveTheme(siteId)
        .then((theme) => loadThemeSetupSteps(siteId, theme))
        .catch(() => []),
    ]);
    res.json({ steps, pluginSteps: pluginSteps.slice(0, MAX_PLUGIN_SETUP_STEPS), themeSteps });
  } catch (err) {
    sendServerError(res, "dashboard", err);
  }
});

const ThemeStepBody = z.object({ done: z.boolean() }).strict();

/** Mark one of the active theme's setup steps done, or open it again. */
router.put("/setup/theme-steps/:id", requireRole("administrator"), setupLimit, async (req, res) => {
  const body = ThemeStepBody.safeParse(req.body);
  const stepId = String(req.params.id ?? "");
  if (!body.success || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(stepId) || stepId.length > 40) {
    res.status(400).json({ error: "Invalid step" });
    return;
  }
  try {
    const siteId = req.session!.siteId;
    const theme = await getActiveTheme(siteId);
    if (!(await setThemeStepDone(siteId, theme, stepId, body.data.done))) {
      res.status(404).json({ error: "The active theme has no such step" });
      return;
    }
    res.json({ themeSteps: await loadThemeSetupSteps(siteId, theme) });
  } catch (err) {
    sendServerError(res, "dashboard", err);
  }
});

/** Per user: the news items this administrator dismissed (ids, newest last). */
const NEWS_DISMISSED_PREF = "justflows_news_dismissed";
const MAX_DISMISSED = 100;

/** The news item ids this administrator dismissed. */
async function dismissedNews(userId: string): Promise<string[]> {
  const { getUserPreference } = await import("../../lib/auth/user-preferences.js");
  const stored = await getUserPreference<unknown>(userId, NEWS_DISMISSED_PREF).catch(() => null);
  return Array.isArray(stored) ? stored.filter((id): id is string => typeof id === "string") : [];
}

/**
 * The stored feed this site reads, and what decides which of it shows here
 * now; null when news is off here. Root: its own feed. Other sites: the root's
 * items meant for every site (lib/admin/justflows-news.ts).
 */
async function storedNews(siteId: string) {
  const { newsForSite } = await import("../../lib/admin/justflows-news.js");
  const { isInstallationRootRequest } = await import("../../lib/tenancy/access.js");
  const { getJustflowsVersion } = await import("../../lib/runtime/version.js");
  const items = await newsForSite(siteId, isInstallationRootRequest());
  return items ? { items, context: { now: new Date(), coreVersion: getJustflowsVersion() } } : null;
}

const NEWS_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * News from Justflows for Home, for this site's administrators, from the
 * stored feed (the root's, on other sites). `total` counts every item that may show here, dismissed ones
 * too, so Home can offer "All news".
 */
router.get("/news", requireRole("administrator"), setupLimit, async (req, res) => {
  try {
    const stored = await storedNews(req.session!.siteId);
    if (!stored) {
      res.json({ enabled: false, items: [], total: 0 });
      return;
    }
    const { eligibleNews, visibleNews } = await import("../../lib/admin/justflows-news.js");
    const { items, context } = stored;
    res.json({
      enabled: true,
      items: visibleNews(items, { ...context, dismissed: await dismissedNews(req.session!.userId) }),
      total: eligibleNews(items, context).length,
    });
  } catch (err) {
    sendServerError(res, "dashboard", err);
  }
});

/** All news: every item that may show here, in feed order, each marked when this administrator dismissed it. */
router.get("/news/all", requireRole("administrator"), setupLimit, async (req, res) => {
  try {
    const stored = await storedNews(req.session!.siteId);
    if (!stored) {
      res.json({ enabled: false, items: [] });
      return;
    }
    const { eligibleNews } = await import("../../lib/admin/justflows-news.js");
    const { items, context } = stored;
    const dismissed = new Set(await dismissedNews(req.session!.userId));
    res.json({ enabled: true, items: eligibleNews(items, context).map((item) => ({ ...item, dismissed: dismissed.has(item.id) })) });
  } catch (err) {
    sendServerError(res, "dashboard", err);
  }
});

/** Hide one news item for this administrator. */
router.post("/news/:id/dismiss", requireRole("administrator"), setupLimit, async (req, res) => {
  const id = String(req.params.id ?? "");
  if (!NEWS_ID.test(id) || id.length > 60) {
    res.status(400).json({ error: "Invalid news item" });
    return;
  }
  try {
    const { setUserPreference } = await import("../../lib/auth/user-preferences.js");
    const ids = (await dismissedNews(req.session!.userId)).filter((entry) => entry !== id);
    await setUserPreference(req.session!.userId, NEWS_DISMISSED_PREF, [...ids, id].slice(-MAX_DISMISSED));
    res.json({ ok: true });
  } catch (err) {
    sendServerError(res, "dashboard", err);
  }
});

/** Show a dismissed news item again for this administrator. */
router.post("/news/:id/restore", requireRole("administrator"), setupLimit, async (req, res) => {
  const id = String(req.params.id ?? "");
  if (!NEWS_ID.test(id) || id.length > 60) {
    res.status(400).json({ error: "Invalid news item" });
    return;
  }
  try {
    const { setUserPreference } = await import("../../lib/auth/user-preferences.js");
    await setUserPreference(req.session!.userId, NEWS_DISMISSED_PREF, (await dismissedNews(req.session!.userId)).filter((entry) => entry !== id));
    res.json({ ok: true });
  } catch (err) {
    sendServerError(res, "dashboard", err);
  }
});

export default router;
