// SPDX-License-Identifier: MIT
import { usePluginRouteAnswers } from "../../lib/use-plugin-route-answers";

/** True only when a visibility route answered `{ visible: true }`. */
export function visibleAnswer(body: unknown): true | null {
  return body && typeof body === "object" && (body as { visible?: unknown }).visible === true ? true : null;
}

/**
 * Which plugin rows with a `visibility` route may be listed, from each
 * plugin's own route (see `usePluginRouteAnswers`). A URL is in the result
 * only when its route said `{ visible: true }`; until then, and on any other
 * answer, its row stays out of the sidebar.
 */
export function usePluginVisibility(urls: readonly string[]): Record<string, true> {
  return usePluginRouteAnswers(urls, visibleAnswer);
}
