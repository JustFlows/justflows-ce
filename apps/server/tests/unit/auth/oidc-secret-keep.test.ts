// SPDX-License-Identifier: MIT
import { beforeEach, describe, expect, it, vi } from "vitest";

const store = vi.hoisted(() => new Map<string, unknown>());
vi.mock("../../../src/lib/settings/site-settings.js", () => ({
  getSiteSetting: async (siteId: string, key: string) => store.get(`${siteId}:${key}`) ?? null,
  setSiteSetting: async (siteId: string, key: string, value: unknown) => {
    store.set(`${siteId}:${key}`, value);
  },
}));
vi.mock("../../../src/lib/security/secret-box.js", () => ({
  encryptSecret: (value: string) => `enc:${value}`,
  decryptSecret: (value: unknown) => String(value).replace(/^enc:/, ""),
}));

const { saveOidcProviders } = await import("../../../src/lib/auth/oidc.js");

const provider = { id: "corp", name: "Corp", issuer: "https://id.example.com", clientId: "justflows" };

beforeEach(() => store.clear());

describe("a saved OIDC client secret", () => {
  it("is kept on a save without a new secret while issuer and client id stay the same", async () => {
    await saveOidcProviders("s1", [{ ...provider, clientSecret: "client-secret" }]);
    const [saved] = await saveOidcProviders("s1", [{ ...provider, name: "Corp SSO" }]);
    expect(saved?.clientSecretCipher).toBe("enc:client-secret");
  });

  it("is dropped when the provider points at another issuer or client id", async () => {
    await saveOidcProviders("s1", [{ ...provider, clientSecret: "client-secret" }]);
    const [moved] = await saveOidcProviders("s1", [{ ...provider, issuer: "https://id.example.net" }]);
    expect(moved?.clientSecretCipher).toBe("");

    await saveOidcProviders("s1", [{ ...provider, clientSecret: "client-secret" }]);
    const [renamed] = await saveOidcProviders("s1", [{ ...provider, clientId: "other-client" }]);
    expect(renamed?.clientSecretCipher).toBe("");
  });
});
