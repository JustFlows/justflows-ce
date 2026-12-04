// SPDX-License-Identifier: MIT

import { createRequire } from "node:module";
import { randomBytes } from "node:crypto";
import { inflateRawSync } from "node:zlib";
import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A full SAML 2.0 staff sign-in (justflows-ce#338) through the real routes and
 * node-saml. The identity provider is this test: it signs assertions with its
 * own key. A forged, replayed, expired, wrapped, or mistargeted assertion is
 * refused, and only an existing account is signed in.
 */
process.env.APP_SECRET ||= "saml-test-secret-of-at-least-thirty-two-chars";

const require = createRequire(import.meta.url);
const { signXml } = require("@node-saml/node-saml/lib/xml.js") as {
  signXml: (xml: string, xpath: string, location: { reference: string; action: "after" }, options: { privateKey: string; publicCert: string; signatureAlgorithm: string; digestAlgorithm: string }) => string;
};

interface ReplayRow {
  site_id: string;
  kind: string;
  token: string;
  value: string;
  expires_at: string;
}

const state = vi.hoisted(() => ({
  identities: [] as Array<{ site_id: string; user_id: string; provider_id: string; subject: string; email: string | null }>,
  replay: [] as ReplayRow[],
  signIns: [] as Array<{ userId: string; method: string }>,
  audits: [] as string[],
  factors: { totp: false, passkeys: 0 },
  base: "",
  providers: [] as unknown[],
}));

const accounts: Record<string, { id: string; siteId: string; homeSiteId: string; email: string; role: string; token_version: number }> = {
  "ada@corp.example": { id: "user-ada", siteId: "site-1", homeSiteId: "site-1", email: "ada@corp.example", role: "administrator", token_version: 0 },
};

vi.mock("../../../../src/lib/settings/site-settings.js", () => ({
  getSiteId: async () => "site-1",
  getSiteSetting: async () => ({ providers: state.providers }),
  setSiteSetting: async () => undefined,
}));
vi.mock("../../../../src/lib/admin/admin-path.js", () => ({ getAdminPathConfig: async () => ({ path: "/admin" }) }));
vi.mock("../../../../src/lib/auth/auth-surface.js", () => ({
  knowsAdminPath: (supplied: unknown, configured: string) => supplied === configured,
  postAuthRedirect: async () => "/admin",
}));
vi.mock("../../../../src/lib/ai/ai-settings.js", () => ({ publicOrigin: () => state.base }));
vi.mock("../../../../src/lib/auth/sign-in.js", () => ({
  finishSignIn: async (_req: unknown, res: express.Response, account: { id: string }, method: string) => {
    state.signIns.push({ userId: account.id, method });
    res.cookie("jf_session", "signed-in");
    return true;
  },
}));
vi.mock("../../../../src/lib/security/audit-log.js", () => ({
  auditContext: () => ({}),
  auditLog: (entry: { action: string; detail?: string }) => state.audits.push(`${entry.action}:${entry.detail ?? ""}`),
  auditFromRequest: (_req: unknown, action: string) => state.audits.push(action),
}));
vi.mock("../../../../src/lib/tenancy/access.js", () => ({
  findLoginAccount: async (_siteId: string, email: string) => accounts[email] ?? null,
}));
vi.mock("../../../../src/lib/auth/mfa-policy.js", () => ({ secondFactorsOf: async () => state.factors }));
vi.mock("../../../../src/lib/database/db.js", () => ({
  getDb: async () => ({
    query: async (sql: string, params: unknown[]) => {
      if (sql.includes("FROM saml_replay")) {
        return state.replay
          .filter((row) => row.site_id === params[0] && row.kind === params[1] && row.token === params[2])
          .map((row) => ({ value: row.value, expires_at: row.expires_at }));
      }
      if (sql.includes("FROM user_identities ui JOIN users")) {
        return state.identities
          .filter((row) => row.provider_id === params[0] && row.subject === params[1])
          .map((row) => ({ user_id: row.user_id, site_id: row.site_id, email: accounts["ada@corp.example"]!.email }));
      }
      if (sql.startsWith("SELECT id FROM user_identities WHERE site_id = ? AND user_id = ? AND provider_id = ?")) {
        return state.identities.filter((row) => row.site_id === params[0] && row.user_id === params[1] && row.provider_id === params[2]).map((row) => ({ id: row.subject }));
      }
      if (sql.startsWith("SELECT user_id FROM user_identities")) {
        return state.identities.filter((row) => row.site_id === params[0] && row.provider_id === params[1] && row.subject === params[2]).map((row) => ({ user_id: row.user_id }));
      }
      return [];
    },
    run: async (sql: string, params: unknown[]) => {
      if (sql.startsWith("INSERT INTO user_identities")) {
        state.identities.push({ site_id: String(params[1]), user_id: String(params[2]), provider_id: String(params[3]), subject: String(params[4]), email: params[5] as string | null });
      }
    },
    execute: async (sql: string, params: unknown[]) => {
      if (sql.startsWith("INSERT INTO saml_replay")) {
        const row = { site_id: String(params[0]), kind: String(params[1]), token: String(params[2]), value: String(params[3]), expires_at: String(params[4]) };
        if (state.replay.some((item) => item.site_id === row.site_id && item.kind === row.kind && item.token === row.token)) {
          const error = new Error("duplicate") as Error & { code: string };
          error.code = "23505";
          throw error;
        }
        state.replay.push(row);
        return 1;
      }
      if (sql.startsWith("DELETE FROM saml_replay WHERE site_id = ? AND kind")) {
        state.replay = state.replay.filter((row) => !(row.site_id === params[0] && row.kind === params[1] && row.token === params[2]));
      }
      return 0;
    },
  }),
}));

const { encryptSecret } = await import("../../../../src/lib/security/secret-box.js");
const { generate } = await import("selfsigned");
const { default: samlRoutes } = await import("../../../../src/routes/auth/saml.js");
const { csrfProtection } = await import("../../../../src/middleware/csrf.js");

const CSRF = "saml-test-csrf-token";
const csrfHeaders = { "content-type": "application/json", "x-csrf-token": CSRF, cookie: `jf_csrf=${CSRF}` };
const IDP_ENTITY = "https://idp.test/metadata";
const MFA = "https://refeds.org/profile/mfa";

const idp = await generate([{ name: "commonName", value: "Test IdP" }], { algorithm: "sha256", keySize: 2048 });
const other = await generate([{ name: "commonName", value: "Other" }], { algorithm: "sha256", keySize: 2048 });
const sp = await generate([{ name: "commonName", value: "Justflows" }], { algorithm: "sha256", keySize: 2048 });

let app: Server;

beforeAll(async () => {
  const site = express();
  site.use(express.json());
  site.use(express.urlencoded({ extended: false }));
  const COOKIE_NAMES = ["jf_csrf", "jf_session", "jf_saml_pending"] as const;
  site.use((req, _res, next) => {
    const sent = new Map<string, string>();
    for (const part of String(req.headers.cookie ?? "").split(";")) {
      const at = part.indexOf("=");
      if (at > 0) sent.set(part.slice(0, at).trim(), decodeURIComponent(part.slice(at + 1).trim()));
    }
    const cookies: Record<string, string> = {};
    for (const name of COOKIE_NAMES) {
      const value = sent.get(name);
      if (value !== undefined) cookies[name] = value;
    }
    (req as unknown as { cookies: Record<string, string> }).cookies = cookies;
    next();
  });
  site.use("/api", csrfProtection);
  site.use("/api/auth/saml", samlRoutes);
  app = site.listen(0);
  await new Promise((resolve) => app.once("listening", resolve));
  state.base = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise((resolve) => app.close(() => resolve(null)));
});

beforeEach(() => {
  state.identities = [];
  state.replay = [];
  state.signIns = [];
  state.audits = [];
  state.factors = { totp: false, passkeys: 0 };
  state.providers = [{
    id: "corp",
    name: "Corp SSO",
    enabled: true,
    idpEntityId: IDP_ENTITY,
    ssoUrl: "https://idp.test/sso",
    certificates: [idp.cert],
    allowedDomains: ["corp.example"],
    mfaContexts: [MFA],
    spKeyCipher: encryptSecret(sp.private),
    spCert: sp.cert,
  }];
});

function acsUrl(): string {
  return `${state.base}/api/auth/saml/corp/acs`;
}

function entityId(): string {
  return `${state.base}/api/auth/saml/corp/metadata`;
}

async function begin(): Promise<{ requestId: string; relay: string }> {
  const start = await fetch(`${state.base}/api/auth/saml/corp/start`, {
    method: "POST",
    headers: csrfHeaders,
    body: JSON.stringify({ adminPath: "/admin" }),
  });
  expect(start.status).toBe(200);
  const { url } = (await start.json()) as { url: string };
  const parsed = new URL(url);
  const xml = inflateRawSync(Buffer.from(parsed.searchParams.get("SAMLRequest") ?? "", "base64")).toString("utf8");
  const requestId = /<(?:[\w.-]+:)?AuthnRequest\b[^>]*\bID="([^"]+)"/.exec(xml)?.[1];
  expect(requestId).toBeTruthy();
  return { requestId: requestId!, relay: parsed.searchParams.get("RelayState") ?? "" };
}

function assertionXml(options: {
  requestId: string;
  subject?: string;
  email?: string;
  audience?: string;
  recipient?: string;
  destination?: string;
  notOnOrAfter?: string;
  context?: string;
  assertionId?: string;
  extra?: boolean;
}): string {
  const now = new Date();
  const instant = now.toISOString();
  const notAfter = options.notOnOrAfter ?? new Date(now.getTime() + 5 * 60 * 1000).toISOString();
  const notBefore = new Date(now.getTime() - 1000).toISOString();
  const assertionId = options.assertionId ?? `_${randomBytes(12).toString("hex")}`;
  const audience = options.audience ?? entityId();
  const recipient = options.recipient ?? acsUrl();
  const destination = options.destination ?? acsUrl();
  const subject = options.subject ?? "subject-1";
  const email = options.email ?? "ada@corp.example";
  const context = options.context ?? "urn:oasis:names:tc:SAML:2.0:ac:classes:PasswordProtectedTransport";
  const assertion = `<saml:Assertion xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="${assertionId}" Version="2.0" IssueInstant="${instant}"><saml:Issuer>${IDP_ENTITY}</saml:Issuer><saml:Subject><saml:NameID Format="urn:oasis:names:tc:SAML:2.0:nameid-format:persistent">${subject}</saml:NameID><saml:SubjectConfirmation Method="urn:oasis:names:tc:SAML:2.0:cm:bearer"><saml:SubjectConfirmationData NotOnOrAfter="${notAfter}" Recipient="${recipient}" InResponseTo="${options.requestId}"/></saml:SubjectConfirmation></saml:Subject><saml:Conditions NotBefore="${notBefore}" NotOnOrAfter="${notAfter}"><saml:AudienceRestriction><saml:Audience>${audience}</saml:Audience></saml:AudienceRestriction></saml:Conditions><saml:AuthnStatement AuthnInstant="${instant}"><saml:AuthnContext><saml:AuthnContextClassRef>${context}</saml:AuthnContextClassRef></saml:AuthnContext></saml:AuthnStatement><saml:AttributeStatement><saml:Attribute Name="email"><saml:AttributeValue>${email}</saml:AttributeValue></saml:Attribute></saml:AttributeStatement></saml:Assertion>`;
  const extra = options.extra ? `<saml:Assertion xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="_wrapped" Version="2.0" IssueInstant="${instant}"><saml:Issuer>${IDP_ENTITY}</saml:Issuer><saml:Subject><saml:NameID>admin</saml:NameID></saml:Subject></saml:Assertion>` : "";
  return `<samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="_${randomBytes(8).toString("hex")}" Version="2.0" IssueInstant="${instant}" Destination="${destination}" InResponseTo="${options.requestId}"><saml:Issuer>${IDP_ENTITY}</saml:Issuer><samlp:Status><samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"/></samlp:Status>${extra}${assertion}</samlp:Response>`;
}

function sign(xml: string, key = idp): string {
  return signXml(xml, "//*[local-name(.)='Assertion']", {
    reference: "//*[local-name(.)='Assertion']/*[local-name(.)='Issuer']",
    action: "after",
  }, { privateKey: key.private, publicCert: key.cert, signatureAlgorithm: "sha256", digestAlgorithm: "sha256" });
}

async function post(xml: string, relay: string) {
  return fetch(acsUrl(), {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ SAMLResponse: Buffer.from(xml).toString("base64"), RelayState: relay }),
  });
}

describe("SAML 2.0 sign-in", () => {
  it("lists providers, publishes metadata, and starts only from the staff sign-in page", async () => {
    expect(await (await fetch(`${state.base}/api/auth/saml/providers`)).json()).toEqual({ providers: [{ id: "corp", name: "Corp SSO" }] });
    const metadata = await fetch(`${state.base}/api/auth/saml/corp/metadata`);
    const xml = await metadata.text();
    expect(metadata.headers.get("content-type")).toContain("application/samlmetadata+xml");
    expect(xml).toContain(`entityID="${entityId()}"`);
    expect(xml).toContain(`Location="${acsUrl()}"`);
    const blind = await fetch(`${state.base}/api/auth/saml/corp/start`, { method: "POST", headers: csrfHeaders, body: "{}" });
    expect(blind.status).toBe(404);
    const forged = await fetch(`${state.base}/api/auth/saml/corp/start`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ adminPath: "/admin" }) });
    expect(forged.status).toBe(403);
  });

  it("signs in an existing account, links the NameID, and uses that link next time", async () => {
    const first = await begin();
    const res = await post(sign(assertionXml({ requestId: first.requestId })), first.relay);
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/admin");
    expect(state.signIns).toEqual([{ userId: "user-ada", method: "saml:corp" }]);
    expect(state.identities).toEqual([expect.objectContaining({ user_id: "user-ada", provider_id: "saml:corp", subject: "subject-1" })]);
    expect(state.audits.some((entry) => entry.startsWith("auth.identity_linked"))).toBe(true);

    const again = await begin();
    const second = await post(sign(assertionXml({ requestId: again.requestId, email: "someone-else@corp.example" })), again.relay);
    expect(second.headers.get("location")).toBe("/admin");
    expect(state.signIns).toHaveLength(2);
    expect(state.identities).toHaveLength(1);
  });

  it("refuses a forged, expired, wrapped, mistargeted, replayed, or undeclared assertion", async () => {
    const refused = async (xmlFor: (requestId: string) => string) => {
      state.signIns = [];
      const started = await begin();
      const res = await post(xmlFor(started.requestId), started.relay);
      expect(res.headers.get("location")).toBe("/admin/login?federated=error");
      expect(state.signIns).toEqual([]);
    };
    await refused((requestId) => sign(assertionXml({ requestId }), other));
    await refused((requestId) => sign(assertionXml({ requestId, notOnOrAfter: new Date(Date.now() - 60_000).toISOString() })));
    await refused((requestId) => sign(assertionXml({ requestId, extra: true })));
    await refused((requestId) => `<!DOCTYPE Response [<!ENTITY x "no">]>${sign(assertionXml({ requestId }))}`);
    await refused((requestId) => sign(assertionXml({ requestId, audience: "https://evil.example" })));
    await refused((requestId) => sign(assertionXml({ requestId, recipient: "https://evil.example/acs" })));
    await refused((requestId) => sign(assertionXml({ requestId, destination: "https://evil.example/acs" })));

    const started = await begin();
    const xml = sign(assertionXml({ requestId: started.requestId }));
    expect((await post(xml, started.relay)).headers.get("location")).toBe("/admin");
    state.signIns = [];
    expect((await post(xml, started.relay)).headers.get("location")).toBe("/admin/login?federated=error");
    const otherStart = await begin();
    const assertionId = "_reused";
    expect((await post(sign(assertionXml({ requestId: otherStart.requestId, assertionId })), otherStart.relay)).headers.get("location")).toBe("/admin");
    const third = await begin();
    state.signIns = [];
    expect((await post(sign(assertionXml({ requestId: third.requestId, assertionId })), third.relay)).headers.get("location")).toBe("/admin/login?federated=error");
    expect(state.signIns).toEqual([]);
  });

  it("refuses another domain, an unknown person, and a second subject on a linked account", async () => {
    const refused = async (email: string, subject = "subject-9") => {
      state.signIns = [];
      const started = await begin();
      const res = await post(sign(assertionXml({ requestId: started.requestId, email, subject })), started.relay);
      expect(res.headers.get("location")).toBe("/admin/login?federated=error");
      expect(state.signIns).toEqual([]);
    };
    await refused("ada@other.example");
    await refused("nobody@corp.example");
    const started = await begin();
    expect((await post(sign(assertionXml({ requestId: started.requestId })), started.relay)).headers.get("location")).toBe("/admin");
    await refused("ada@corp.example", "subject-2");
    expect(state.identities).toHaveLength(1);
  });

  it("asks for the account's own second factor unless the assertion proves MFA", async () => {
    state.factors = { totp: true, passkeys: 0 };
    const step = await begin();
    const stepUp = await post(sign(assertionXml({ requestId: step.requestId })), step.relay);
    expect(stepUp.headers.get("location")).toBe("/admin/login?federated=saml");
    expect(stepUp.headers.get("set-cookie")).toContain("jf_saml_pending=");
    expect(state.signIns).toEqual([]);

    const proven = await begin();
    const done = await post(sign(assertionXml({ requestId: proven.requestId, context: MFA })), proven.relay);
    expect(done.headers.get("location")).toBe("/admin");
    expect(state.signIns).toEqual([{ userId: "user-ada", method: "saml:corp" }]);

    const pending = await fetch(`${state.base}/api/auth/saml/complete`, {
      method: "POST",
      headers: { ...csrfHeaders, cookie: `jf_csrf=${CSRF}; jf_saml_pending=forged.value` },
      body: JSON.stringify({ totp: "123456" }),
    });
    expect(pending.status).toBe(401);
  });
});
