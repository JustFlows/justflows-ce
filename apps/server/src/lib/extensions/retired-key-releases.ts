// SPDX-License-Identifier: MIT

/**
 * The releases the retiring Ed25519 key signed (`id@version@digest`), the only
 * ones it may still vouch for. Written by `scripts/freeze-retired-key.ts` from
 * each registry's `npm run export:signatures`; do not edit by hand.
 *
 * `null` means not generated yet: the key is then not limited to a list.
 */
export const RETIRED_KEY_RELEASES: readonly string[] | null = null;
