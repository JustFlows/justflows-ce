// SPDX-License-Identifier: MIT

import express from "express";
import { execFileSync } from "node:child_process";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import fs from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Uploading a plugin with its Marketplace signature: the real installer and
 * the real trust check, with a test key added to the trusted keys.
 */
const state = vi.hoisted(() => ({ packagesDir: "", inserted: [] as string[], retained: [] as Array<Record<string, unknown>> }));

vi.mock("../../../../src/middleware/auth.js", () => ({
  requireRole: () => (req: express.Request, _res: express.Response, next: express.NextFunction) => {
    (req as unknown as { session: unknown }).session = { userId: "user-1", siteId: "site-1", role: "administrator" };
    next();
  },
  requireSession: (_req: unknown, _res: unknown, next: () => void) => next(),
}));
vi.mock("../../../../src/lib/tenancy/access.js", () => ({ isInstallationRootRequest: () => true }));
vi.mock("../../../../src/lib/security/audit-log.js", () => ({ auditFromRequest: () => undefined }));
vi.mock("../../../../src/lib/extensions/packages-dir.js", () => ({ packagesInstalledDir: () => state.packagesDir }));
vi.mock("../../../../src/lib/security/extension-integrity.js", () => ({
  recordInstalledPackageBaseline: async () => undefined,
  invalidateIntegrityCache: () => undefined,
}));
vi.mock("../../../../src/lib/backup/package-archives.js", () => ({
  retainPackageArchive: async (_buffer: Buffer, meta: Record<string, unknown>) => void state.retained.push(meta),
}));
vi.mock("../../../../src/lib/plugins/plugins-db.js", () => ({
  insertPlugin: async (_siteId: string, row: { pluginId: string }) => {
    state.inserted.push(row.pluginId);
    return { id: row.pluginId };
  },
  getPlugin: async () => null,
  deletePlugin: async () => undefined,
  pluginToDto: () => ({}),
}));
vi.mock("../../../../src/lib/plugins/plugin-requirements.js", () => ({ pluginRequirementError: async () => null }));
vi.mock("../../../../src/lib/plugins/plugin-permission-approval.js", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  assertPluginPermissionsApproved: async () => [],
}));
vi.mock("../../../../src/lib/plugins/plugin-purge.js", () => ({ purgeOtherPluginVersions: () => ({ removed: [] }) }));
vi.mock("../../../../src/lib/plugins/subsite-activation.js", () => ({ retainSubsiteActivations: async () => undefined }));
vi.mock("../../../../src/lib/plugins/plugin-runtime.js", () => ({
  getRuntimeHooks: () => ({ dispatchAction: async () => undefined }),
  runtimeUnloadPlugin: async () => undefined,
}));

const trust = await import("../../../../src/lib/extensions/package-trust.js");
const { default: pluginRoutes } = await import("../../../../src/routes/extensions/plugins.js");

const keys = generateKeyPairSync("ec", { namedCurve: "P-256" });
(trust.MARKETPLACE_KEYS as Array<(typeof trust.MARKETPLACE_KEYS)[number]>).push({
  pem: keys.publicKey.export({ type: "spki", format: "pem" }).toString(),
  types: ["plugin"],
});

const root = fs.mkdtempSync(path.join(os.tmpdir(), "jf-upload-signature-"));
const app = express();
app.use("/api/plugins", pluginRoutes);
const server = app.listen(0);
await new Promise((resolve) => server.once("listening", resolve));
const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/plugins`;
afterAll(async () => {
  await new Promise((resolve) => server.close(() => resolve(null)));
  fs.rmSync(root, { recursive: true, force: true });
});

function pack(version: string, license: string): Buffer {
  const dir = fs.mkdtempSync(path.join(root, "pkg-"));
  fs.mkdirSync(path.join(dir, "dist"));
  fs.writeFileSync(path.join(dir, "dist/index.js"), "export default {};\n");
  fs.writeFileSync(
    path.join(dir, "justflows.json"),
    JSON.stringify({
      schemaVersion: 1,
      type: "plugin",
      id: "acme.tool",
      name: "Tool",
      version,
      publisher: "Acme",
      license,
      description: "Test plugin",
      engines: { justflows: ">=0.1.0" },
      permissions: [],
      entrypoints: { server: "dist/index.js" },
    }),
  );
  const out = `${dir}.jfpkg`;
  /**
   * One 512-byte record per block (`-b 1`): GNU tar pads to 10 KiB by default,
   * which gzip shrinks past the installer's 20x decompression-ratio limit.
   */
  execFileSync("tar", ["--format", "ustar", "-b", "1", "-czf", out, "-C", dir, "justflows.json", "dist"], {
    env: { ...process.env, COPYFILE_DISABLE: "1" },
  });
  return fs.readFileSync(out);
}

function signatureFor(archive: Buffer, version: string): string {
  const digest = createHash("sha256").update(archive).digest("hex");
  return sign("sha256", trust.marketplaceSignPayload("acme.tool", version, "Acme", digest), {
    key: keys.privateKey,
    dsaEncoding: "ieee-p1363",
  }).toString("base64");
}

async function send(archive: Buffer, signature?: string) {
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(archive)]), "acme.tool.jfpkg");
  if (signature !== undefined) form.append("signature", new Blob([signature]), "acme.tool.jfpkg.sig");
  const res = await fetch(url, { method: "POST", body: form });
  return { status: res.status, body: (await res.json()) as { error?: string } };
}

const CLOSED = "LicenseRef-Acme-Commercial";

beforeEach(() => {
  state.packagesDir = fs.mkdtempSync(path.join(root, "installed-"));
  state.inserted = [];
  state.retained = [];
  vi.stubEnv("JUSTFLOWS_ALLOW_UNSIGNED_PACKAGES", "");
  vi.stubEnv("JUSTFLOWS_TRUSTED_PACKAGE_DIGESTS", "");
});
afterEach(() => vi.unstubAllEnvs());

describe("plugin upload with a Marketplace signature", () => {
  it("installs a closed-license plugin and keeps the signature for a restore", async () => {
    const archive = pack("1.0.0", CLOSED);
    const signature = signatureFor(archive, "1.0.0");
    const res = await send(archive, `${signature}\n`);
    expect(res).toMatchObject({ status: 200 });
    expect(state.inserted).toEqual(["acme.tool"]);
    expect(state.retained[0]).toMatchObject({ id: "acme.tool", source: "upload", signature });
  });

  it("still refuses a closed-license plugin without its signature", async () => {
    const res = await send(pack("1.0.0", CLOSED));
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/closed license.*\.jfpkg\.sig/);
    expect(state.inserted).toEqual([]);
  });

  it("refuses the signature of another release", async () => {
    const res = await send(pack("1.1.0", CLOSED), signatureFor(pack("1.0.0", CLOSED), "1.0.0"));
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/signature file does not match/);
    expect(state.inserted).toEqual([]);
  });

  it("refuses a wrong signature even where unsigned packages are allowed", async () => {
    vi.stubEnv("JUSTFLOWS_ALLOW_UNSIGNED_PACKAGES", "1");
    const archive = pack("1.0.0", "MIT");
    expect((await send(archive, "bm90IGEgc2lnbmF0dXJl")).status).toBe(400);
    expect(state.inserted).toEqual([]);
    expect((await send(archive)).status).toBe(200);
  });

  it("refuses an empty or oversized signature file", async () => {
    const archive = pack("1.0.0", CLOSED);
    for (const signature of [" \n", "A".repeat(5000)]) {
      const res = await send(archive, signature);
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/empty or too large/);
    }
    expect(state.inserted).toEqual([]);
  });
});
