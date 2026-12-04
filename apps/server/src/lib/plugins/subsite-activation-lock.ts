// SPDX-License-Identifier: MIT

/**
 * Held while a core update or a plugin update is swapping code. Writes that
 * would turn a plugin off on a site other than the installation root are
 * refused until the hold ends.
 */
let depth = 0;

export function lockSubsiteActivations(): void {
  depth += 1;
}

export function unlockSubsiteActivations(): void {
  depth = Math.max(0, depth - 1);
}

export function subsiteActivationsLocked(): boolean {
  return depth > 0;
}
