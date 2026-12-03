// SPDX-License-Identifier: MIT
import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const granted = new Set<string>();

vi.mock("../../../../src/lib/auth/api-keys.js", () => ({
  keyCan: async (_key: unknown, _owner: unknown, capability: string) => granted.has(capability),
}));

vi.mock("../../../../src/lib/comments/comments-settings.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../../src/lib/comments/comments-settings.js")>();
  return {
    ...actual,
    getCommentSettings: async () => ({ ...actual.DEFAULT_COMMENT_SETTINGS, captchaSecretKey: "secret" }),
    saveCommentSettings: async (_siteId: string, patch: Partial<import("../../../../src/lib/comments/comments-settings.js").CommentSettings>) =>
      actual.normalizeCommentSettings({ ...actual.DEFAULT_COMMENT_SETTINGS, captchaSecretKey: "secret", ...patch }),
  };
});

vi.mock("../../../../src/lib/comments/comments-rules.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../../src/lib/comments/comments-rules.js")>();
  return {
    ...actual,
    listRules: async () => [{ id: "r1", list: "block", field: "phrase", pattern: "buy", note: null }],
    addRule: async () => ({ id: "r2", list: "block", field: "phrase", pattern: "buy now", note: null }),
    listSpamTerms: async () => [],
    addSpamTerm: async () => ({ id: "t1", kind: "phrase", value: "casino" }),
  };
});

const { default: router } = await import("../../../../src/routes/manage-api/site-admin.js");

let server: Server;
let base: string;

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.apiKey = { id: "key-1", scope: {}, capabilities: [] } as never;
    req.apiKeyOwner = { userId: "u1", siteId: "s1", role: "administrator" };
    req.session = { userId: "u1", siteId: "s1", role: "api-key", email: "", iat: 0 };
    next();
  });
  app.use("/api/manage/v1", router);
  server = app.listen(0);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/manage/v1`;
});

afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

beforeEach(() => {
  granted.clear();
});

describe("management API comment spam policy", () => {
  it("refuses rules and terms when the key can only moderate or manage settings", async () => {
    granted.add("comments:moderate");
    granted.add("settings:manage");
    const listed = await fetch(`${base}/comment-rules`);
    const created = await fetch(`${base}/comment-rules`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ list: "block", field: "phrase", pattern: "buy now" }),
    });
    const terms = await fetch(`${base}/comment-spam-terms`);
    expect(listed.status).toBe(403);
    expect(created.status).toBe(403);
    expect(terms.status).toBe(403);
  });

  it("reads and changes rules, terms and the policy without the captcha secret", async () => {
    granted.add("comments:rules:manage");
    const rules = await fetch(`${base}/comment-rules`);
    expect(rules.status).toBe(200);
    expect(await rules.json()).toMatchObject({ rules: [{ id: "r1", pattern: "buy" }] });

    const created = await fetch(`${base}/comment-rules`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ list: "block", field: "phrase", pattern: "buy now" }),
    });
    expect(created.status).toBe(201);

    const term = await fetch(`${base}/comment-spam-terms`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind: "phrase", value: "casino" }),
    });
    expect(term.status).toBe(201);

    const policy = await fetch(`${base}/comment-spam-policy`);
    const policyBody = await policy.json();
    expect(policy.status).toBe(200);
    expect(policyBody.policy).toMatchObject({ spamHoldThreshold: 40, spamRejectThreshold: 75 });
    expect(policyBody.policy).not.toHaveProperty("captchaSecretKey");
    expect(policyBody.policy).not.toHaveProperty("enabled");

    const patched = await fetch(`${base}/comment-spam-policy`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ spamHoldThreshold: 90, spamRejectThreshold: 50 }),
    });
    expect(patched.status).toBe(200);
    expect(await patched.json()).toMatchObject({ policy: { spamHoldThreshold: 50, spamRejectThreshold: 50 } });
  });

  it("refuses a policy write that includes the captcha secret", async () => {
    granted.add("comments:rules:manage");
    const res = await fetch(`${base}/comment-spam-policy`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ spamHoldThreshold: 10, captchaSecretKey: "secret" }),
    });
    expect(res.status).toBe(400);
  });
});
