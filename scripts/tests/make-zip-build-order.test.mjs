// SPDX-License-Identifier: MIT
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

/**
 * make-zip.sh builds workspace packages one by one before the server. Every
 * package the server reaches through `workspace:` dependencies (and that has
 * a build script) must be built there, after its own workspace dependencies.
 * Release 1.1.0 needed a manual build because @justflows/admin-bridge was
 * missing from the list.
 */
const root = path.resolve(import.meta.dirname, "../..");
const read = (file) => JSON.parse(fs.readFileSync(path.join(root, file), "utf8"));

const manifests = new Map();
for (const base of ["packages", "apps"]) {
  for (const dir of fs.readdirSync(path.join(root, base))) {
    const file = path.join(base, dir, "package.json");
    if (fs.existsSync(path.join(root, file))) {
      const manifest = read(file);
      manifests.set(manifest.name, manifest);
    }
  }
}

const workspaceDeps = (name) => {
  const manifest = manifests.get(name) ?? {};
  return Object.entries({ ...manifest.dependencies, ...manifest.devDependencies })
    .filter(([dep, version]) => String(version).startsWith("workspace:") && manifests.has(dep))
    .map(([dep]) => dep);
};

/** Every workspace package the server needs, through any depth. */
function reachable(from) {
  const seen = new Set();
  const visit = (name) => {
    for (const dep of workspaceDeps(name)) {
      if (seen.has(dep)) continue;
      seen.add(dep);
      visit(dep);
    }
  };
  visit(from);
  return seen;
}

const script = fs.readFileSync(path.join(root, "scripts/make-zip.sh"), "utf8");
const buildOrder = [...script.matchAll(/^pnpm --filter (\S+) build\s*$/gm)].map((match) => match[1]);

test("builds every workspace package the server needs, before the server", () => {
  const server = buildOrder.indexOf("@justflows/server");
  assert.notEqual(server, -1, "make-zip.sh builds @justflows/server");
  const missing = [...reachable("@justflows/server")]
    .filter((name) => manifests.get(name)?.scripts?.build)
    .filter((name) => {
      const at = buildOrder.indexOf(name);
      return at === -1 || at > server;
    });
  assert.deepEqual(missing, []);
});

test("builds each package after the workspace packages it imports", () => {
  const late = [];
  for (const [at, name] of buildOrder.entries()) {
    for (const dep of workspaceDeps(name)) {
      const depAt = buildOrder.indexOf(dep);
      if (manifests.get(dep)?.scripts?.build && (depAt === -1 || depAt > at)) late.push(`${name} before ${dep}`);
    }
  }
  assert.deepEqual(late, []);
});
