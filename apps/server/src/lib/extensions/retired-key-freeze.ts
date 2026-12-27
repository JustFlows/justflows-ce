// SPDX-License-Identifier: MIT
import { verifyMarketplaceSignature } from "./package-trust.js";
import { releaseKey, RETIRING_KEY_PEM } from "./retiring-key.js";

/** One release as a registry's `npm run export:signatures` prints it. */
export interface ExportedRelease {
  type: string;
  id: string;
  version: string;
  publisher: string;
  digest: string;
  signature: string;
}

/**
 * The releases among `exported` that the retiring key really signed, as sorted
 * `releaseKey` strings. A release signed by another key, or whose signature
 * does not match its id, version, publisher and digest, is left out, so a list
 * built from a tampered export can only lose entries, never vouch for more.
 */
export function releasesSignedByRetiringKey(exported: readonly ExportedRelease[], pem = RETIRING_KEY_PEM): string[] {
  const keys = new Set<string>();
  for (const release of exported) {
    if (!/^[0-9a-f]{64}$/i.test(release.digest)) continue;
    const bind = { id: release.id, version: release.version, publisher: release.publisher };
    if (verifyMarketplaceSignature(release.digest, release.signature, bind, [pem], release.type)) {
      keys.add(releaseKey(release.id, release.version, release.digest));
    }
  }
  return [...keys].sort();
}

/** The source of `retired-key-releases.ts` for this list. */
export function renderRetiredKeyReleases(keys: readonly string[], generatedAt: string): string {
  const lines = keys.map((key) => `  ${JSON.stringify(key)},`).join("\n");
  return `// SPDX-License-Identifier: MIT

/**
 * The releases the retiring Ed25519 key signed (\`id@version@digest\`), the only
 * ones it may still vouch for. Written by \`scripts/freeze-retired-key.ts\` from
 * each registry's \`npm run export:signatures\`; do not edit by hand.
 *
 * Generated ${generatedAt}, ${String(keys.length)} release(s).
 */
export const RETIRED_KEY_RELEASES: readonly string[] | null = [
${lines}
];
`;
}
