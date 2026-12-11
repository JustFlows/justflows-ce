// SPDX-License-Identifier: MIT

import { Router } from "express";
import accessRoutes from "./access.js";
import commentsRoutes from "./comments.js";
import contentRoutes from "./content.js";
import eventsRoutes from "./events.js";
import mediaRoutes from "./media.js";
import openapiRoutes from "./openapi.js";
import designRoutes from "./design.js";
import settingsRoutes from "./settings.js";
import siteAdminRoutes from "./site-admin.js";
import systemRoutes from "./system.js";
import tenantsRoutes, { siteQuotaRoutes } from "./tenants.js";
import taxonomyRoutes from "./taxonomy.js";
import webhooksRoutes from "./webhooks.js";
import { requireMultisite } from "../../lib/tenancy/multisite.js";
import { ensureSiteFeature } from "./envelope.js";

/**
 * Plan features that guard whole groups of operations, the same switches the
 * admin API checks for its own routes (see `register-routes.ts`). A website
 * with the feature off gets `403` (`feature_disabled`) here too, whether the
 * call comes from a key, an OAuth client or an MCP tool.
 */
export const MANAGE_API_FEATURES: ReadonlyArray<{ prefix: string; feature: string; methods?: readonly string[] }> = [
  { prefix: "/comments", feature: "feature.comments" },
  { prefix: "/comment-rules", feature: "feature.comments" },
  { prefix: "/comment-spam-terms", feature: "feature.comments" },
  { prefix: "/comment-spam-policy", feature: "feature.comments" },
  { prefix: "/trash", feature: "feature.trash" },
  { prefix: "/email-templates", feature: "feature.emails" },
  { prefix: "/languages", feature: "feature.languages" },
  { prefix: "/redirects", feature: "feature.redirects" },
  { prefix: "/webhooks", feature: "feature.webhooks" },
  { prefix: "/plugins", feature: "feature.plugins" },
  { prefix: "/permalinks", feature: "feature.permalinks" },
  { prefix: "/static-export", feature: "feature.tools" },
  /** Reading menus stays open: the page builder's navigation block lists them. */
  { prefix: "/menus", feature: "feature.design", methods: ["POST", "PUT", "PATCH", "DELETE"] },
  /** Like the admin, the plan switch covers creating roles; existing roles stay editable. */
  { prefix: "/roles", feature: "feature.roles", methods: ["POST"] },
];

/** The plan feature a management request needs, if any. */
export function manageApiFeature(method: string, path: string): string | null {
  const rule = MANAGE_API_FEATURES.find(
    (candidate) =>
      (path === candidate.prefix || path.startsWith(`${candidate.prefix}/`)) &&
      (!candidate.methods || candidate.methods.includes(method.toUpperCase())),
  );
  return rule?.feature ?? null;
}

/**
 * `/api/manage/v1` — the federated management API (#135).
 *
 * Mounted in `register-routes.ts` behind `apiKeyAuth` (Bearer key → synthetic
 * session), `manageApiRateLimit` (per key + per IP, express-rate-limit) and
 * `manageApiCors` (explicit-origin echo only, never `*`). Every handler runs
 * `ensureKeyCan` for the same capability its cookie-authenticated counterpart
 * requires and calls the shared service layer — no parallel business logic.
 */
const router = Router();

router.get("/", (_req, res) => {
  res.json({
    name: "Justflows Federated Management API",
    version: "manage/v1",
    documentation: "/api/manage/v1/openapi.json",
  });
});

router.use((req, res, next) => {
  const feature = manageApiFeature(req.method, req.path);
  if (!feature) {
    next();
    return;
  }
  void ensureSiteFeature(req, res, feature).then((allowed) => allowed && next(), next);
});

router.use("/openapi.json", openapiRoutes);
router.use("/events", eventsRoutes);
router.use("/content", contentRoutes);
router.use("/media", mediaRoutes);
router.use("/comments", commentsRoutes);
router.use("/settings", settingsRoutes);
router.use("/", designRoutes);
router.use("/", siteAdminRoutes);
router.use("/tenants", requireMultisite, tenantsRoutes);
router.use("/sites/:id/quotas", requireMultisite);
router.use("/sites", siteQuotaRoutes);
router.use("/webhooks", webhooksRoutes);
// Flat sub-paths (menus, content-types, languages, redirects / users, roles /
// plugins, themes, cache, static-export, diagnostics, health).
router.use("/", taxonomyRoutes);
router.use("/", accessRoutes);
router.use("/", systemRoutes);

export default router;
