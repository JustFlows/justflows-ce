import { Router } from "express";
import { getJfCache, wipeCacheStorage } from "../../lib/cache/jf-cache.js";
import {
  CacheSettingsBodySchema,
  readCacheSettings,
} from "../../lib/cache/cache-settings.js";
import {
  applyPerformanceSettings,
  getPerformanceConfig,
  PerformanceSettingsBodySchema,
} from "../../lib/cache/performance-settings.js";
import { inspectCacheStorage } from "../../lib/cache/public-cache.js";
import { queueLiteSpeedSitePurge } from "../../lib/cache/litespeed.js";
import { requireInstallationRoot, requireRole } from "../../middleware/auth.js";
import { sendServerError } from "../../lib/http/send-error.js";

const router = Router();
router.use(requireRole("administrator"), requireInstallationRoot);

router.get("/settings", requireRole("administrator"), async (_req, res) => {
  try {
    const cache = await readCacheSettings();
    const perf = getPerformanceConfig();
    res.json({
      ...cache,
      settings: {
        cache: cache.settings,
        gzip: perf.gzip,
        browserCache: perf.browserCache,
        revalidate: perf.revalidate,
      },
      runtime: {
        ...cache.runtime,
        gzip: perf.gzip.enabled,
        browserCache: perf.browserCache.enabled,
        revalidate: perf.revalidate.enabled,
      },
    });
  } catch (err) {
    sendServerError(res, "cache", err);
  }
});

router.get("/stats", requireRole("administrator"), async (_req, res) => {
  try {
    const cache = getJfCache();
    if (!cache.enabled) await wipeCacheStorage();
    const settings = await readCacheSettings();
    const perf = getPerformanceConfig();
    const storage = await inspectCacheStorage();
    const stats = cache.getStats();
    const total = stats.hits + stats.misses;
    const hitRate = total > 0 ? Math.round((stats.hits / total) * 100) : null;

    res.json({
      enabled: cache.enabled,
      gzip: perf.gzip,
      browserCache: perf.browserCache,
      revalidate: perf.revalidate,
      settings: settings.settings,
      runtime: settings.runtime,
      stats: { ...stats, hitRate },
      storage,
    });
  } catch (err) {
    sendServerError(res, "cache", err);
  }
});

router.post("/settings", requireRole("administrator"), async (req, res) => {
  const perfBody = PerformanceSettingsBodySchema.safeParse(req.body);
  if (perfBody.success) {
    try {
      const result = await applyPerformanceSettings(perfBody.data);
      res.json(result);
    } catch (err) {
      sendServerError(res, "cache", err);
    }
    return;
  }

  const body = CacheSettingsBodySchema.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: body.error.issues[0]?.message ?? "Invalid settings" });
    return;
  }

  try {
    const perf = getPerformanceConfig();
    const result = await applyPerformanceSettings({
      cache: body.data,
      gzip: perf.gzip,
      browserCache: perf.browserCache,
      revalidate: perf.revalidate,
    });
    res.json({
      ok: result.ok,
      restarting: result.restarting,
      restartRequired: result.restartRequired,
      restartMethod: result.restartMethod,
      restartTarget: result.restartTarget,
      settings: result.settings.cache,
    });
  } catch (err) {
    sendServerError(res, "cache", err);
  }
});

router.post("/clear", requireRole("administrator"), async (_req, res) => {
  const cache = getJfCache();
  await cache.clear();
  await wipeCacheStorage();
  queueLiteSpeedSitePurge(undefined, { all: true });
  res.json({
    ok: true,
    enabled: cache.enabled,
    clearedAt: new Date().toISOString(),
    stats: cache.getStats(),
  });
});

router.post("/stats/reset", requireRole("administrator"), async (_req, res) => {
  getJfCache().resetStats();
  res.json({ ok: true, stats: getJfCache().getStats() });
});

export default router;
