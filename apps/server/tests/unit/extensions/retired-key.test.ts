import { generateKeyPairSync, sign } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { marketplaceSignPayload, verifyMarketplaceSignature } from "../../../src/lib/extensions/package-trust.js";
import { releasesSignedByRetiringKey, renderRetiredKeyReleases } from "../../../src/lib/extensions/retired-key-freeze.js";
import { releaseKey, RETIRING_KEY_PEM } from "../../../src/lib/extensions/retiring-key.js";

const retiring = generateKeyPairSync("ed25519");
const other = generateKeyPairSync("ed25519");
const retiringPem = retiring.publicKey.export({ type: "spki", format: "pem" }).toString();

const old = { id: "justflows.forms", version: "0.4.0", publisher: "Justflows", digest: "a".repeat(64) };
const fresh = { id: "justflows.forms", version: "0.9.0", publisher: "Justflows", digest: "b".repeat(64) };

function signed(release: typeof old, pair = retiring): string {
  return sign(null, marketplaceSignPayload(release.id, release.version, release.publisher, release.digest), pair.privateKey).toString("base64");
}

describe("a retired key limited to the releases it signed", () => {
  const frozen = [{ pem: retiringPem, releases: new Set([releaseKey(old.id, old.version, old.digest)]) }];

  it("still vouches for a listed release", () => {
    expect(verifyMarketplaceSignature(old.digest, signed(old), old, frozen, "plugin")).toBe(true);
    /** Digests are compared in lower case, as sites compute them. */
    expect(verifyMarketplaceSignature(old.digest.toUpperCase(), signed(old), old, frozen, "plugin")).toBe(true);
  });

  it("does not vouch for a new release, even with a valid signature", () => {
    expect(verifyMarketplaceSignature(fresh.digest, signed(fresh), fresh, [{ pem: retiringPem }], "plugin")).toBe(true);
    expect(verifyMarketplaceSignature(fresh.digest, signed(fresh), fresh, frozen, "plugin")).toBe(false);
  });

  it("does not vouch for other bytes or another version under a listed name", () => {
    const otherBytes = { ...old, digest: "c".repeat(64) };
    expect(verifyMarketplaceSignature(otherBytes.digest, signed(otherBytes), otherBytes, frozen, "plugin")).toBe(false);
    const otherVersion = { ...old, version: "0.4.1" };
    expect(verifyMarketplaceSignature(old.digest, signed(otherVersion), otherVersion, frozen, "plugin")).toBe(false);
  });

  it("never vouches for a bare digest signature", () => {
    const bare = sign(null, Buffer.from(old.digest, "hex"), retiring.privateKey).toString("base64");
    expect(verifyMarketplaceSignature(old.digest, bare, undefined, [{ pem: retiringPem }])).toBe(true);
    expect(verifyMarketplaceSignature(old.digest, bare, undefined, frozen)).toBe(false);
  });
});

describe("freezing the retiring key", () => {
  it("keeps only exported releases the retiring key really signed", () => {
    const exported = [
      { type: "plugin", ...old, signature: signed(old) },
      { type: "theme", ...fresh, id: "justflows.zine", signature: signed({ ...fresh, id: "justflows.zine" }) },
      /** Signed by another key, or a signature that does not match its fields: left out. */
      { type: "plugin", ...fresh, signature: signed(fresh, other) },
      { type: "plugin", ...old, version: "0.4.9", signature: signed(old) },
      { type: "plugin", ...old, digest: "not-hex", signature: signed(old) },
    ];
    expect(releasesSignedByRetiringKey(exported, retiringPem)).toEqual([
      releaseKey(old.id, old.version, old.digest),
      releaseKey("justflows.zine", fresh.version, fresh.digest),
    ]);
  });

  it("writes a module that lists them", () => {
    const source = renderRetiredKeyReleases(["justflows.forms@0.4.0@" + "a".repeat(64)], "2026-12-26");
    expect(source).toContain("export const RETIRED_KEY_RELEASES: readonly string[] | null = [");
    expect(source).toContain(`  "justflows.forms@0.4.0@${"a".repeat(64)}",`);
    expect(source).toContain("2026-12-26, 1 release(s)");
  });
});

describe("the trusted key list", () => {
  it("limits the retiring key once the list is generated, and never a KMS key", async () => {
    vi.resetModules();
    vi.doMock("../../../src/lib/extensions/retired-key-releases.js", () => ({ RETIRED_KEY_RELEASES: [releaseKey(old.id, old.version, old.digest)] }));
    const { MARKETPLACE_KEYS } = await import("../../../src/lib/extensions/package-trust.js");
    const retiringEntry = MARKETPLACE_KEYS.find((key) => key.pem === RETIRING_KEY_PEM);
    expect(retiringEntry?.releases).toEqual(new Set([releaseKey(old.id, old.version, old.digest)]));
    expect(MARKETPLACE_KEYS.filter((key) => key.releases)).toHaveLength(1);
    vi.doUnmock("../../../src/lib/extensions/retired-key-releases.js");
    vi.resetModules();
  });
});
