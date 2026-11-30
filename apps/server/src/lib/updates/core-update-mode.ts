// SPDX-License-Identifier: MIT

/**
 * How this installation replaces its core.
 *
 * - `app` (default): the admin's Update button, an uploaded `justflows.zip`
 *   and automatic updates replace the files in place.
 * - `image`: the core ships in a container image (`docker/Dockerfile.all`
 *   sets `JUSTFLOWS_CORE_UPDATES=image`). Files changed inside a container are
 *   lost when it is recreated, and the overlay filesystem cannot move the
 *   image's own directories (EXDEV), so an in-place update can never stick.
 *   The core is updated by rebuilding or pulling the image instead; content,
 *   uploads, settings and installed extensions live on volumes and stay.
 */
export type CoreUpdateMode = "app" | "image";

export function coreUpdateMode(env: NodeJS.ProcessEnv = process.env): CoreUpdateMode {
  return env.JUSTFLOWS_CORE_UPDATES?.trim().toLowerCase() === "image" ? "image" : "app";
}

/** Machine-readable code for a refused in-place update, for the admin UI and API clients. */
export const CORE_UPDATES_IMAGE_CODE = "core_updates_managed_by_image";

export const CORE_UPDATES_IMAGE_MESSAGE =
  "This installation runs from a container image, so its core is updated by rebuilding or pulling the image and recreating the container, not from the admin.";

/** Thrown when an in-place core update is attempted on an image-managed installation. */
export class CoreUpdatesManagedByImageError extends Error {
  readonly code = CORE_UPDATES_IMAGE_CODE;

  constructor() {
    super(CORE_UPDATES_IMAGE_MESSAGE);
    this.name = "CoreUpdatesManagedByImageError";
  }
}

/** Refuse an in-place core update when the image owns the core. */
export function assertInPlaceCoreUpdatesAllowed(env: NodeJS.ProcessEnv = process.env): void {
  if (coreUpdateMode(env) === "image") throw new CoreUpdatesManagedByImageError();
}
