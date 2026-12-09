// SPDX-License-Identifier: MIT

import { z } from "zod";

/**
 * The longest sample value an email preview takes. A plugin previews real
 * content through these values (a newsletter's whole text goes in as
 * `message_body`), so it allows as much as a real send carries, well above
 * a single line of sample text.
 */
export const PREVIEW_VALUE_MAX = 20_000;

/** Sample values for the admin and manage-API email previews, keyed by variable name. */
export const previewValuesSchema = z.record(z.string(), z.string().max(PREVIEW_VALUE_MAX));
