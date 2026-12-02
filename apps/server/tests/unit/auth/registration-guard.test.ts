// SPDX-License-Identifier: MIT
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const captcha = vi.hoisted(() => ({
  provider: "none" as string,
  siteKey: "",
  secret: "",
  score: 0.5,
  verify: vi.fn(
    async (
      _provider: string,
      _secret: string,
      _token: string,
      _ip: string,
      _opts: { expectedAction: string; scoreThreshold: number },
    ) => true,
  ),
}));

vi.mock("../../../src/lib/comments/comments-settings.js", () => ({
  getCommentSettings: async () => ({
    captchaProvider: captcha.provider,
    captchaSiteKey: captcha.siteKey,
    captchaSecretKey: captcha.secret,
    captchaScoreThreshold: captcha.score,
  }),
}));

vi.mock("../../../src/lib/security/captcha.js", () => ({
  CAPTCHA_META: {
    turnstile: {
      scriptSrc: "https://challenges.cloudflare.com/turnstile/v0/api.js",
      field: "cf-turnstile-response",
      widgetClass: "cf-turnstile",
    },
    "recaptcha-v3": {
      scriptSrc: "https://www.google.com/recaptcha/api.js",
      field: "g-recaptcha-response",
      widgetClass: "g-recaptcha-v3",
    },
  },
  verifyCaptcha: (
    provider: string,
    secret: string,
    token: string,
    ip: string,
    opts: { expectedAction: string; scoreThreshold: number },
  ) => captcha.verify(provider, secret, token, ip, opts),
}));

const {
  REGISTRATION_CAPTCHA,
  REGISTRATION_CAPTCHA_ACTION,
  REGISTRATION_REFRESH,
  createRegistrationFormToken,
  registrationCaptchaPublic,
  registrationRejected,
  spendRegistrationFormToken,
  verifyRegistrationFormToken,
} = await import("../../../src/lib/auth/registration-guard.js");

const SECRET = "test-secret-that-is-at-least-32-characters-long";

beforeEach(() => {
  captcha.provider = "none";
  captcha.siteKey = "";
  captcha.secret = "";
  captcha.score = 0.5;
  captcha.verify.mockReset();
  captcha.verify.mockResolvedValue(true);
  vi.stubEnv("APP_SECRET", SECRET);
});

afterEach(() => vi.unstubAllEnvs());

describe("registration form token", () => {
  it("roundtrips and expires after two hours", () => {
    const token = createRegistrationFormToken(1_000);
    expect(verifyRegistrationFormToken(token, 1_001)).toBe(1_000);
    expect(verifyRegistrationFormToken(token, 1_000 + 2 * 60 * 60_000)).toBe(1_000);
    expect(verifyRegistrationFormToken(token, 1_000 + 2 * 60 * 60_000 + 1)).toBeNull();
  });

  it("rejects a missing, forged or resigned token", () => {
    const token = createRegistrationFormToken();
    expect(verifyRegistrationFormToken(undefined)).toBeNull();
    expect(verifyRegistrationFormToken(`${token}x`)).toBeNull();
    vi.stubEnv("APP_SECRET", "another-secret-with-at-least-thirty-two-characters");
    expect(verifyRegistrationFormToken(token)).toBeNull();
  });

  it("can be spent only once", () => {
    const token = createRegistrationFormToken();
    expect(spendRegistrationFormToken(token)).toBe(true);
    expect(spendRegistrationFormToken(token)).toBe(false);
    expect(spendRegistrationFormToken("not-a-token")).toBe(false);
  });
});

describe("registrationRejected", () => {
  it("refuses a direct post and a filled honeypot before creating an account", async () => {
    const token = createRegistrationFormToken();
    expect(await registrationRejected({}, "127.0.0.1")).toBe(REGISTRATION_REFRESH);
    expect(await registrationRejected({ formToken: token, websiteUrl: "https://spam.example" }, "127.0.0.1")).toBe(
      REGISTRATION_REFRESH,
    );
    expect(captcha.verify).not.toHaveBeenCalled();
  });

  it("accepts the form token when no CAPTCHA is configured", async () => {
    const token = createRegistrationFormToken();
    expect(await registrationRejected({ formToken: token, websiteUrl: "  " }, "127.0.0.1")).toBeNull();
  });

  it("does not enforce a half-configured CAPTCHA", async () => {
    captcha.provider = "turnstile";
    captcha.siteKey = "site-key";
    expect(await registrationCaptchaPublic()).toBeNull();
    expect(await registrationRejected({ formToken: createRegistrationFormToken() }, "127.0.0.1")).toBeNull();
    expect(captcha.verify).not.toHaveBeenCalled();
  });

  it("requires a provider token when Discussion CAPTCHA is fully configured", async () => {
    captcha.provider = "turnstile";
    captcha.siteKey = "site-key";
    captcha.secret = "secret-key";
    const token = createRegistrationFormToken();
    captcha.verify.mockResolvedValueOnce(false);
    expect(await registrationRejected({ formToken: token, captchaToken: "bad" }, "203.0.113.4")).toBe(
      REGISTRATION_CAPTCHA,
    );
    expect(captcha.verify).toHaveBeenCalledWith("turnstile", "secret-key", "bad", "203.0.113.4", {
      expectedAction: REGISTRATION_CAPTCHA_ACTION,
      scoreThreshold: 0.5,
    });
    captcha.verify.mockResolvedValueOnce(true);
    expect(await registrationRejected({ formToken: token, captchaToken: "good" }, "203.0.113.4")).toBeNull();
    const pub = await registrationCaptchaPublic();
    expect(pub).toMatchObject({ provider: "turnstile", siteKey: "site-key", field: "cf-turnstile-response" });
    expect(JSON.stringify(pub)).not.toContain("secret-key");
  });
});
