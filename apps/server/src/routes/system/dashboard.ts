// SPDX-License-Identifier: MIT

import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { requireRole } from "../../middleware/auth.js";
import { sendServerError } from "../../lib/http/send-error.js";
import { loadSetupSteps } from "../../lib/admin/dashboard-setup.js";

const router = Router();

/** Home is opened often; the checklist reads several stores, so keep repeats cheap to refuse. */
const setupLimit = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: "draft-8", legacyHeaders: false });

/** The Home setup checklist for the signed-in administrator. */
router.get("/setup", setupLimit, requireRole("administrator"), async (req, res) => {
  try {
    res.json({ steps: await loadSetupSteps(req.session!.siteId, req.session!.userId) });
  } catch (err) {
    sendServerError(res, "dashboard", err);
  }
});

export default router;
