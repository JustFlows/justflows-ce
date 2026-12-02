// SPDX-License-Identifier: MIT
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildSnapshot, graphDisabledWarning, npmPurl, submitSnapshot } from "../dependency-snapshot.mjs";

/** A two-importer workspace as `pnpm ls -r --json` reports it. */
const importers = [
  {
    name: "root",
    devDependencies: {
      vitest: { version: "5.0.5", dependencies: { "@vitest/mocker": { version: "5.0.5" } } },
      "@justflows/server": { version: "link:apps/server" },
    },
  },
  {
    name: "@justflows/server",
    dependencies: {
      express: { version: "5.1.0", dependencies: { "proxy-addr": { version: "2.0.8", dependencies: { "ipaddr.js": { version: "1.9.1" } } } } },
      "@justflows/sdk": { version: "link:../../packages/sdk", dependencies: { zod: { version: "4.6.7" } } },
    },
    devDependencies: {
      "proxy-addr": { version: "2.0.8" },
    },
  },
];

const meta = { sha: "abc123", ref: "refs/heads/develop", runId: 42, detectorUrl: "https://github.com/JustFlows/x", scanned: "2026-12-02T12:00:00.000Z" };

test("builds a purl, encoding the scope's @", () => {
  assert.equal(npmPurl("@vitest/mocker", "5.0.5"), "pkg:npm/%40vitest/mocker@5.0.5");
  assert.equal(npmPurl("express", "5.1.0"), "pkg:npm/express@5.1.0");
});

test("lists installed packages under pnpm-lock.yaml with scope, relationship and dependencies", () => {
  const snapshot = buildSnapshot(importers, meta);
  assert.equal(snapshot.sha, "abc123");
  assert.equal(snapshot.ref, "refs/heads/develop");
  assert.equal(snapshot.job.id, "42");
  const resolved = snapshot.manifests["pnpm-lock.yaml"].resolved;
  assert.deepEqual(Object.keys(resolved).sort(), [
    "pkg:npm/%40vitest/mocker@5.0.5",
    "pkg:npm/express@5.1.0",
    "pkg:npm/ipaddr.js@1.9.1",
    "pkg:npm/proxy-addr@2.0.8",
    "pkg:npm/vitest@5.0.5",
    "pkg:npm/zod@4.6.7",
  ]);
  /** Reached through dependencies anywhere: runtime, even when a dev tree has it too. */
  assert.equal(resolved["pkg:npm/proxy-addr@2.0.8"].scope, "runtime");
  /** Named directly by an importer (the server's devDependencies) counts as direct. */
  assert.equal(resolved["pkg:npm/proxy-addr@2.0.8"].relationship, "direct");
  assert.deepEqual(resolved["pkg:npm/proxy-addr@2.0.8"].dependencies, ["pkg:npm/ipaddr.js@1.9.1"]);
  assert.equal(resolved["pkg:npm/vitest@5.0.5"].scope, "development");
  assert.equal(resolved["pkg:npm/%40vitest/mocker@5.0.5"].relationship, "indirect");
  /** A workspace package's own registry dependencies are still installed. */
  assert.equal(resolved["pkg:npm/zod@4.6.7"].scope, "runtime");
});

test("leaves out workspace links", () => {
  const resolved = buildSnapshot(importers, meta).manifests["pnpm-lock.yaml"].resolved;
  assert.equal(Object.keys(resolved).some((purl) => purl.includes("justflows")), false);
});

/** A fetch that answers once with `status` and `body`, and records the request. */
function answer(status, body) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return { ok: status >= 200 && status < 300, status, statusText: "", json: async () => body };
  };
  return { fetchImpl, calls };
}

test("sends the snapshot to the repository's dependency graph", async () => {
  const { fetchImpl, calls } = answer(201, { result: "SUCCESS" });
  const snapshot = buildSnapshot(importers, meta);
  const outcome = await submitSnapshot(snapshot, { token: "t0ken", repository: "JustFlows/x", fetchImpl });
  assert.equal(outcome.status, "submitted");
  assert.equal(calls[0].url, "https://api.github.com/repos/JustFlows/x/dependency-graph/snapshots");
  assert.equal(calls[0].init.method, "POST");
  assert.equal(calls[0].init.headers.Authorization, "Bearer t0ken");
  assert.deepEqual(JSON.parse(calls[0].init.body), snapshot);
});

test("reports a disabled dependency graph instead of failing", async () => {
  const { fetchImpl } = answer(404, { message: "The Dependency graph is disabled for this repository. Please enable it before submitting snapshots." });
  const outcome = await submitSnapshot(buildSnapshot(importers, meta), { token: "t", repository: "JustFlows/x", fetchImpl });
  assert.equal(outcome.status, "graph-disabled");
  assert.match(graphDisabledWarning("JustFlows/x"), /dependency graph is off for JustFlows\/x/);
});

test("fails on any other refusal", async () => {
  await assert.rejects(
    submitSnapshot(buildSnapshot(importers, meta), { token: "t", repository: "JustFlows/x", fetchImpl: answer(404, { message: "Not Found" }).fetchImpl }),
    /refused \(404\): Not Found/,
  );
  await assert.rejects(
    submitSnapshot(buildSnapshot(importers, meta), { token: "t", repository: "JustFlows/x", fetchImpl: answer(401, { message: "Bad credentials" }).fetchImpl }),
    /refused \(401\)/,
  );
});
