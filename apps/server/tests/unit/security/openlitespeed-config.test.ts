// SPDX-License-Identifier: MIT
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../..");
const conf = fs.readFileSync(path.join(ROOT, "docker", "openlitespeed.conf"), "utf8");
/** Lines that take effect: comments removed. */
const active = conf.split("\n").filter((line) => !line.trim().startsWith("#")).join("\n");

describe("docker/openlitespeed.conf", () => {
  it("proxies every path to the Node process on loopback", () => {
    expect(active).toMatch(/extprocessor justflows \{[^}]*type\s+proxy[^}]*address\s+127\.0\.0\.1:3000/);
    expect(active).toMatch(/context \/ \{[^}]*type\s+proxy[^}]*handler\s+justflows/);
  });

  it("never serves /uploads/ from disk", () => {
    expect(active).not.toMatch(/context \/uploads/);
    expect(active).not.toMatch(/type\s+(null|static)/);
  });

  it("keeps signed-in visitors and private surfaces out of the LiteSpeed cache", () => {
    expect(active).toContain("RewriteCond %{HTTP_COOKIE} jf_session= [OR]");
    expect(active).toMatch(/\^\/\(admin\|api\|ext\|install\|login\|logout\|register\|account\|platform-account\|uploads\)/);
    expect(active).toContain("RewriteRule .* - [E=Cache-Control:no-cache]");
  });

  it("only stores what the app marks cacheable", () => {
    expect(active).toMatch(/module cache \{[^}]*enableCache\s+0[^}]*checkPublicCache\s+1/);
    expect(active).toMatch(/enablePrivateCache\s+0/);
  });

  it("sends the security headers on every response", () => {
    for (const header of [
      "X-Frame-Options SAMEORIGIN",
      "X-Content-Type-Options nosniff",
      "X-XSS-Protection 0",
      "Referrer-Policy strict-origin-when-cross-origin",
    ]) {
      expect(active).toContain(`Header always set ${header}`);
    }
  });

  it("documents the TLS listener and the ~110 MB body limit", () => {
    expect(active).toMatch(/vhssl\s+\{/);
    expect(conf).toMatch(/address\s+\*:443/);
    expect(conf).toMatch(/maxReqBodySize\s+110M/);
  });
});
