// SPDX-License-Identifier: MIT

import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { requireRole } from "../../middleware/auth.js";
import { sendServerError } from "../../lib/http/send-error.js";
import { loadSetupSteps } from "../../lib/admin/dashboard-setup.js";

const router = Router();

/**
 * At most this many plugin setup steps on Home. The admin asks each one's
 * status route, so this keeps Home's requests bounded however many plugins
 * are active.
 */
export const MAX_PLUGIN_SETUP_STEPS = 6;

/** Home is opened often; the checklist reads several stores, so keep repeats cheap to refuse. */
const setupLimit = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: "draft-8", legacyHeaders: false });

/** The Home setup checklist for the signed-in administrator. */
router.get("/setup", setupLimit, requireRole("administrator"), async (req, res) => {
  try {
    const { listFromActiveManifests } = await import("../../lib/admin/app-panels.js");
    const { setupStepsFromManifest } = await import("../../lib/admin/admin-menu.js");
    const [steps, pluginSteps] = await Promise.all([
      loadSetupSteps(req.session!.siteId, req.session!.userId),
      /** Steps active plugins add; their done state comes from each plugin's own status route. */
      listFromActiveManifests(req.session!.siteId, setupStepsFromManifest).catch(() => []),
    ]);
    res.json({ steps, pluginSteps: pluginSteps.slice(0, MAX_PLUGIN_SETUP_STEPS) });
  } catch (err) {
    sendServerError(res, "dashboard", err);
  }
});

export default router;
