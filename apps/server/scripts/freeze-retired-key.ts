/**
 * Limit the retiring Ed25519 Marketplace key to the releases it already signed.
 *
 *   cd apps/server
 *   node_modules/.bin/tsx scripts/freeze-retired-key.ts plugin-registry-signatures.json theme-registry-signatures.json
 *
 * Each file is the output of `npm run export:signatures` in one registry. Only
 * releases whose signature verifies against the retiring key are kept, and
 * `src/lib/extensions/retired-key-releases.ts` is rewritten with them. Commit
 * that file; from then on the key vouches for nothing else.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { releasesSignedByRetiringKey, renderRetiredKeyReleases, type ExportedRelease } from "../src/lib/extensions/retired-key-freeze.js";

const files = process.argv.slice(2);
if (!files.length) {
  console.error("Usage: tsx scripts/freeze-retired-key.ts <export.json> [<export.json> ...]");
  process.exit(1);
}

const exported: ExportedRelease[] = [];
for (const file of files) {
  const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as { releases?: ExportedRelease[] };
  if (!Array.isArray(parsed.releases)) throw new Error(`${file} has no "releases" array`);
  exported.push(...parsed.releases);
}

const keys = releasesSignedByRetiringKey(exported);
/**
 * An empty list would stop the key from vouching for anything, so every release
 * it signed would stop installing. That almost always means the wrong files.
 */
if (!keys.length) {
  console.error(`None of the ${exported.length} exported release(s) is signed by the retiring key; nothing written.`);
  process.exit(1);
}
const target = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../src/lib/extensions/retired-key-releases.ts");
fs.writeFileSync(target, renderRetiredKeyReleases(keys, new Date().toISOString().slice(0, 10)));
console.log(`${keys.length} of ${exported.length} exported release(s) are signed by the retiring key; wrote ${path.relative(process.cwd(), target)}`);
