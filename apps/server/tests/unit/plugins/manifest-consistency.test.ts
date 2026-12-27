import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { codeManifestMismatch, readFileManifest } from "../../../src/lib/plugins/manifest-consistency.js";

const file = { id: "acme.shop", apiNamespace: "shop", permissions: ["content:read", "email:send"] };

describe("codeManifestMismatch", () => {
  it("accepts a code manifest equal to justflows.json, in any permission order", () => {
    expect(codeManifestMismatch(file, { ...file, permissions: ["email:send", "content:read"] })).toBeNull();
  });

  it("refuses code that declares more permissions than were approved", () => {
    expect(codeManifestMismatch(file, { ...file, permissions: [...file.permissions, "users:write"] })).toBe("permissions");
  });

  it("refuses code that claims another id or API namespace", () => {
    expect(codeManifestMismatch(file, { ...file, id: "acme.other" })).toBe("id");
    expect(codeManifestMismatch(file, { ...file, apiNamespace: "admin" })).toBe("apiNamespace");
  });

  it("has nothing to compare without both manifests", () => {
    expect(codeManifestMismatch(null, file)).toBeNull();
    expect(codeManifestMismatch(file, undefined)).toBeNull();
  });
});

describe("readFileManifest", () => {
  it("reads justflows.json, and gives null when it is missing or not an object", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jf-manifest-"));
    expect(readFileManifest(dir)).toBeNull();
    fs.writeFileSync(path.join(dir, "justflows.json"), "[1]");
    expect(readFileManifest(dir)).toBeNull();
    fs.writeFileSync(path.join(dir, "justflows.json"), JSON.stringify(file));
    expect(readFileManifest(dir)).toEqual(file);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
