// SPDX-License-Identifier: MIT

import { Router, type Request, type Response } from "express";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { publicOrigin } from "../../lib/ai/ai-settings.js";
import { getAdminPathConfig } from "../../lib/admin/admin-path.js";
import { knowsAdminPath, postAuthRedirect } from "../../lib/auth/auth-surface.js";
import {
  findLinkedUser,
  hasProviderLink,
  linkIdentity,
  openFlow,
  sealFlow,
  touchIdentity,
} from "../../lib/auth/oidc.js";
import {
  acsUrlFor,
  emailDomainAllowed as samlDomainAllowed,
  entityIdFor,
  finishSamlResponse,
  getSamlProviders,
  identityProviderId,
  serviceProviderMetadata,
  startSamlFlow,
} from "../../lib/auth/saml.js";
import { finishSignIn } from "../../lib/auth/sign-in.js";
import { param } from "../../lib/http/params.js";
import { PasskeyAnswerSchema, requestOptions, usablePasskeys, verifyPasskeyForAccount, type PasskeyAnswer } from "../../lib/auth/webauthn/ceremonies.js";
import { auditContext, auditLog } from "../../lib/security/audit-log.js";
import { getSiteId } from "../../lib/settings/site-settings.js";

/**
 * Sign-in through a SAML 2.0 provider (justflows-ce#338). Offered on the staff
 * sign-in page only. When the assertion does not prove a second factor and the
 * account has one, the account's own factor is asked before the session opens.
 */
const router = Router();
/**
 * Start and the posted reply are one sign-in, so the window allows about
 * thirty attempts. The reply has no session yet; the single-use request is
 * what stops a replay.
 */
const flowLimit = rateLimit({ windowMs: 15 * 60 * 1000, limit: 60, standardHeaders: "draft-8", legacyHeaders: false });
const PENDING_COOKIE = "jf_saml_pending";

interface PendingSignIn {
  u: string;
  s: string;
  h: string;
  role: string;
  p: string;
  exp: number;
}

function cookieOptions(maxAgeMs: number) {
  const secure = process.env.NODE_ENV === "production" || (process.env.APP_URL ?? "").startsWith("https://");
  return { httpOnly: true, sameSite: "lax" as const, secure, path: "/api/auth/saml", maxAge: maxAgeMs };
}

async function loginPage(query: string): Promise<string> {
  const adminPath = (await getAdminPathConfig()).path;
  return `${adminPath}/login?${query}`;
}

function safeDetail(error: unknown): string {
  const message = error instanceof Error ? error.message : "token check failed";
  return message.replace(/\n/g, "").replace(/\r/g, "").slice(0, 160);
}

/** Enabled providers, for the sign-in page's buttons. Names only. */
router.get("/providers", async (_req, res) => {
  const siteId = await getSiteId();
  const providers = siteId ? await getSamlProviders(siteId) : [];
  res.setHeader("Cache-Control", "private, no-store");
  res.json({ providers: providers.filter((provider) => provider.enabled && provider.ssoUrl).map((provider) => ({ id: provider.id, name: provider.name })) });
});

/** Metadata the identity provider is given: entity id, ACS URL, and this site's signing certificate. */
router.get("/:id/metadata", flowLimit, async (req, res) => {
  const siteId = await getSiteId();
  const provider = siteId ? (await getSamlProviders(siteId)).find((item) => item.id === param(req.params.id)) : undefined;
  if (!siteId || !provider) {
    res.status(404).type("text/plain").send("Not found");
    return;
  }
  const origin = publicOrigin(req);
  res.setHeader("Cache-Control", "private, no-store");
  res.type("application/samlmetadata+xml").send(serviceProviderMetadata(provider, acsUrlFor(origin, provider.id), entityIdFor(origin, provider.id)));
});

/** Start a sign-in. The request must name the admin path, like the password sign-in on the staff page. */
router.post("/:id/start", flowLimit, async (req, res) => {
  try {
    const adminPath = (await getAdminPathConfig()).path;
    if (!knowsAdminPath((req.body as { adminPath?: unknown } | undefined)?.adminPath, adminPath)) {
      res.status(404).json({ error: "Not found" });
      return;
    }
    const siteId = await getSiteId();
    const provider = siteId ? (await getSamlProviders(siteId)).find((item) => item.id === param(req.params.id) && item.enabled) : undefined;
    if (!siteId || !provider) {
      res.status(404).json({ error: "This sign-in option is not available" });
      return;
    }
    const origin = publicOrigin(req);
    const url = await startSamlFlow(provider, siteId, acsUrlFor(origin, provider.id), entityIdFor(origin, provider.id));
    res.json({ url });
  } catch (error) {
    console.error("SAML start failed:", JSON.stringify(safeDetail(error)));
    res.status(502).json({ error: "The sign-in provider could not be reached" });
  }
});

async function refuse(req: Request, res: Response, siteId: string | null, reason: string, actor?: { id: string; email: string }): Promise<void> {
  if (siteId) {
    void auditLog({
      siteId,
      action: "auth.login_failed",
      outcome: "failure",
      ...(actor ? { actorId: actor.id, actorEmail: actor.email } : {}),
      ...auditContext(req),
      detail: reason.slice(0, 200),
    });
  }
  res.redirect(303, await loginPage("federated=error"));
}

/** The identity provider posts the assertion here. There is no CSRF header; the single-use request and the signature are the check. */
router.post("/:id/acs", flowLimit, async (req, res) => {
  const siteId = await getSiteId();
  const providerId = param(req.params.id);
  const body = (req.body ?? {}) as { SAMLResponse?: unknown; RelayState?: unknown };
  const samlResponse = typeof body.SAMLResponse === "string" ? body.SAMLResponse : "";
  const relayState = typeof body.RelayState === "string" ? body.RelayState : "";
  const provider = siteId ? (await getSamlProviders(siteId)).find((item) => item.id === providerId && item.enabled) : undefined;
  if (!siteId || !provider) {
    await refuse(req, res, siteId, `saml:${providerId} provider not enabled`);
    return;
  }
  const origin = publicOrigin(req);
  let identity;
  try {
    identity = await finishSamlResponse(provider, siteId, samlResponse, relayState, acsUrlFor(origin, provider.id), entityIdFor(origin, provider.id));
  } catch (error) {
    await refuse(req, res, siteId, `saml:${provider.id} ${safeDetail(error)}`);
    return;
  }
  const linkedId = identityProviderId(provider.id);
  const { findLoginAccount } = await import("../../lib/tenancy/access.js");
  const { getDb } = await import("../../lib/database/db.js");
  const db = await getDb();
  const linked = await db.query<{ user_id: string; site_id: string; email: string }>(
    `SELECT ui.user_id, ui.site_id, u.email FROM user_identities ui JOIN users u ON u.id = ui.user_id
     WHERE ui.provider_id = ? AND ui.subject = ? LIMIT 5`,
    [linkedId, identity.subject],
  );
  let account = null;
  for (const row of linked) {
    const candidate = await findLoginAccount(siteId, String(row.email).toLowerCase());
    if (candidate && candidate.id === String(row.user_id) && (await findLinkedUser(candidate.homeSiteId, linkedId, identity.subject)) === candidate.id) {
      account = candidate;
      break;
    }
  }
  if (!account) {
    if (!identity.email || !identity.emailVerified) {
      await refuse(req, res, siteId, `saml:${provider.id} no linked account and no verified email`);
      return;
    }
    if (!samlDomainAllowed(provider, identity.email)) {
      await refuse(req, res, siteId, `saml:${provider.id} email domain not allowed`);
      return;
    }
    account = await findLoginAccount(siteId, identity.email);
    if (!account) {
      await refuse(req, res, siteId, `saml:${provider.id} no account for this identity`);
      return;
    }
    if (await hasProviderLink(account.homeSiteId, account.id, linkedId)) {
      await refuse(req, res, siteId, `saml:${provider.id} account is linked to a different identity at this provider`, { id: account.id, email: account.email });
      return;
    }
    await linkIdentity({ homeSiteId: account.homeSiteId, userId: account.id, providerId: linkedId, subject: identity.subject, email: identity.email });
    void auditLog({ siteId, action: "auth.identity_linked", actorId: account.id, actorEmail: account.email, target: linkedId, ...auditContext(req), detail: "linked by verified email at first sign-in" });
  }
  await touchIdentity(account.homeSiteId, linkedId, identity.subject).catch(() => undefined);

  const signIn = { id: account.id, site_id: account.siteId, email: account.email, role: account.role, token_version: account.token_version };
  if (!identity.mfa) {
    const { secondFactorsOf } = await import("../../lib/auth/mfa-policy.js");
    const factors = await secondFactorsOf(account.id);
    if (factors.totp || factors.passkeys > 0) {
      const pending: PendingSignIn = { u: account.id, s: account.siteId, h: account.homeSiteId, role: account.role, p: provider.id, exp: Date.now() + 5 * 60 * 1000 };
      res.cookie(PENDING_COOKIE, sealFlow({ ...pending }), cookieOptions(5 * 60 * 1000));
      res.redirect(303, await loginPage("federated=saml"));
      return;
    }
  }
  if (!(await finishSignIn(req, res, signIn, `saml:${provider.id}`))) {
    await refuse(req, res, siteId, `saml:${provider.id} session could not be stored`);
    return;
  }
  res.redirect(303, await postAuthRedirect(account.role, account.id, account.siteId));
});

/** The factors a pending provider sign-in may finish with. */
router.post("/pending", flowLimit, async (req, res) => {
  const pending = openFlow<PendingSignIn>(req.cookies?.[PENDING_COOKIE]);
  if (!pending) {
    res.status(401).json({ error: "The sign-in has expired. Start again." });
    return;
  }
  const { getTotpState } = await import("../../lib/auth/totp-db.js");
  const totp = await getTotpState(pending.u, pending.h).catch(() => null);
  const factors = await usablePasskeys(pending.s, pending.h, pending.u, pending.role);
  const passkeyAccepted = factors.passkeys.length > 0;
  const passkeyOptions = passkeyAccepted
    ? await requestOptions(req, factors.policy, { siteId: pending.s, userId: pending.u, purpose: "second", passkeys: factors.passkeys, userVerification: factors.policy.userVerification })
    : undefined;
  res.json({ totpAccepted: Boolean(totp?.enabled) && !(factors.mode === "require" && passkeyAccepted), ...(passkeyOptions ? { passkeyOptions } : {}) });
});

const CompleteSchema = z.object({ totp: z.string().max(64).optional(), passkey: PasskeyAnswerSchema.optional() });

/** Finish a provider sign-in with the account's authenticator code, recovery code, or passkey. */
router.post("/complete", flowLimit, async (req, res) => {
  const pending = openFlow<PendingSignIn>(req.cookies?.[PENDING_COOKIE]);
  const body = CompleteSchema.safeParse(req.body);
  if (!pending || !body.success) {
    res.status(401).json({ error: "The sign-in has expired. Start again." });
    return;
  }
  const { getDb } = await import("../../lib/database/db.js");
  const users = await (await getDb()).query<{ email: string; role: string; token_version: number | null }>(
    "SELECT email, role, token_version FROM users WHERE id = ? LIMIT 1",
    [pending.u],
  );
  const user = users[0];
  if (!user) {
    res.status(401).json({ error: "The sign-in has expired. Start again." });
    return;
  }
  /** Closures do not keep the narrowing from the checks above. */
  const attempt = pending;
  const account = user;
  const { claimTotpStep, consumeRecoveryCode, getTotpState } = await import("../../lib/auth/totp-db.js");
  const { acceptedTotpStep } = await import("../../lib/auth/totp.js");
  const factors = await usablePasskeys(pending.s, pending.h, pending.u, pending.role);
  const totp = await getTotpState(pending.u, pending.h);
  const totpAccepted = totp.enabled && !(factors.mode === "require" && factors.passkeys.length > 0);

  async function rejectFactor(passkey: boolean): Promise<void> {
    void auditLog({ siteId: attempt.s, action: "auth.login_failed", outcome: "failure", actorId: attempt.u, actorEmail: account.email, ...auditContext(req), detail: `saml:${attempt.p} wrong second factor` });
    await new Promise((resolve) => setTimeout(resolve, 300 + Math.random() * 200));
    res.status(401).json({ error: passkey ? "That passkey could not be verified" : "That code is not valid" });
  }

  async function openSession(): Promise<void> {
    res.clearCookie(PENDING_COOKIE, { path: "/api/auth/saml" });
    const signedIn = await finishSignIn(req, res, { id: attempt.u, site_id: attempt.s, email: account.email, role: attempt.role, token_version: account.token_version }, `saml:${attempt.p}`);
    if (!signedIn) {
      res.status(503).json({ error: "Sign-in could not be completed. Try again." });
      return;
    }
    res.json({ ok: true, role: attempt.role, redirectTo: await postAuthRedirect(attempt.role, attempt.u, attempt.s) });
  }

  /**
   * The passkey check lives in its own function and always runs when called.
   * A request must not be the condition that decides whether that call happens
   * in the same function: CodeQL treats that as skipping the check.
   */
  async function passkeyAccepted(answer: PasskeyAnswer): Promise<boolean> {
    const verified = await verifyPasskeyForAccount(req, {
      requestSiteId: attempt.s,
      homeSiteId: attempt.h,
      userId: attempt.u,
      role: attempt.role,
      answer,
      purpose: "second",
      requireUserVerification: false,
    });
    return verified.ok;
  }

  const passkey = body.data.passkey;
  if (!passkey || factors.passkeys.length === 0) {
    const code = body.data.totp?.trim() ?? "";
    const step = code && totpAccepted ? acceptedTotpStep(totp.secret ?? "", code) : null;
    const ok = !code
      ? false
      : step !== null
        ? await claimTotpStep(attempt.u, attempt.h, step)
        : await consumeRecoveryCode(attempt.u, attempt.h, code);
    if (!ok) await rejectFactor(false);
    else await openSession();
    return;
  }
  if (!(await passkeyAccepted(passkey))) {
    await rejectFactor(true);
    return;
  }
  await openSession();
});

export default router;
