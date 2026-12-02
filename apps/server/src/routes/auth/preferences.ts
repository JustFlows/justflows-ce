// SPDX-License-Identifier: MIT

import { Router } from "express";
import { z } from "zod";
import { requireSession } from "../../middleware/auth.js";
import { param } from "../../lib/http/params.js";
import { sendServerError } from "../../lib/http/send-error.js";
import { getUserPreferences, setUserPreference } from "../../lib/auth/user-preferences.js";

const router = Router();

/** Dashboard welcome / discovery panel: minimized and dismissed flags. */
const DashboardWelcomeSchema = z
  .object({
    dismissed: z.boolean(),
    collapsed: z.boolean(),
  })
  .strict();

/**
 * Developer mode: shows the technical admin screens (content types, API keys,
 * webhooks, CDN, security headers…). Display only; never grants access.
 * Unset means the role default: on for administrators, off for everyone else.
 */
const DeveloperModeSchema = z
  .object({
    enabled: z.boolean(),
  })
  .strict();

/** One filter value of a saved content view: a slug, code or keyword. */
const ViewFilterValue = z.string().max(60).regex(/^[A-Za-z0-9_.:-]*$/);

/**
 * Saved content views ("My drafts", "Dutch pages"): a name and the list
 * filters it applies. At most 20 per user.
 */
const ContentViewsSchema = z
  .object({
    views: z
      .array(
        z
          .object({
            id: z.string().regex(/^[a-z0-9-]{1,40}$/),
            name: z.string().trim().min(1).max(60),
            filters: z
              .object({
                type: ViewFilterValue.optional(),
                status: ViewFilterValue.optional(),
                locale: ViewFilterValue.optional(),
                author: ViewFilterValue.optional(),
                updated: ViewFilterValue.optional(),
                /** A category or tag the view narrows to (its term id). */
                term: ViewFilterValue.optional(),
              })
              .strict(),
          })
          .strict(),
      )
      .max(20),
  })
  .strict();

/**
 * The only preference keys the admin UI may read or write for its own user.
 * Anything not listed here is rejected so the table cannot be filled with
 * arbitrary keys.
 */
const PREFERENCE_SCHEMAS = {
  dashboard_welcome: DashboardWelcomeSchema,
  developer_mode: DeveloperModeSchema,
  content_views: ContentViewsSchema,
} as const;

type PreferenceKey = keyof typeof PREFERENCE_SCHEMAS;

function isPreferenceKey(key: string): key is PreferenceKey {
  return Object.prototype.hasOwnProperty.call(PREFERENCE_SCHEMAS, key);
}

router.get("/", requireSession, async (req, res) => {
  try {
    const stored = await getUserPreferences(req.session!.userId);
    const preferences: Record<string, unknown> = {};
    for (const key of Object.keys(PREFERENCE_SCHEMAS) as PreferenceKey[]) {
      if (key in stored) preferences[key] = stored[key];
    }
    res.json({ preferences });
  } catch (err) {
    sendServerError(res, "preferences", err);
  }
});

router.put("/:key", requireSession, async (req, res) => {
  const key = param(req.params.key);
  if (!isPreferenceKey(key)) {
    res.status(400).json({ error: "Unknown preference" });
    return;
  }

  const parsed = PREFERENCE_SCHEMAS[key].safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid preference" });
    return;
  }

  try {
    await setUserPreference(req.session!.userId, key, parsed.data);
    res.json({ key, value: parsed.data });
  } catch (err) {
    sendServerError(res, "preferences", err);
  }
});

export default router;
