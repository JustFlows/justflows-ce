// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import {
  evaluateSecurityCenter,
  securityCenterReport,
  type SecurityCenterFacts,
} from "../../../src/lib/security/security-center.js";

const HREFS = new Set([
  null,
  "/admin/settings/updates",
  "/admin/settings/account",
  "/admin/settings/api",
  "/admin/settings/security/headers",
  "/admin/settings/security/integrity",
  "/admin/settings/backups",
  "/admin/plugins",
]);

function facts(overrides: Partial<SecurityCenterFacts> = {}): SecurityCenterFacts {
  return {
    checkedAt: "2026-10-29T09:00:00.000Z",
    installationRoot: true,
    nodeVersion: "v22.14.0",
    minimumNodeMajor: 22,
    coreVersion: "0.3.9",
    update: { state: "current", latest: "0.3.9", checkedAt: "2026-10-29T08:00:00.000Z" },
    debugEnabled: false,
    production: true,
    installerClosed: true,
    mfa: { state: "known", admins: 2, enrolled: 2 },
    sessions: { state: "known", active: 1 },
    apiKeys: { state: "known", active: 1, withoutExpiry: 0 },
    appUrl: "https",
    cookieSecure: true,
    proxy: { mode: "bounded", value: "loopback" },
    headers: { state: "known", critical: 0, warning: 0 },
    advisories: { state: "unavailable" },
    auditAvailable: true,
    integrity: { state: "unknown" },
    pluginTrust: { state: "unknown" },
    backup: { state: "unknown" },
    ...overrides,
  };
}

function byId(rows: ReturnType<typeof evaluateSecurityCenter>, id: string) {
  const check = rows.find((row) => row.id === id);
  if (!check) throw new Error(`missing ${id}`);
  return check;
}

describe("security center checks", () => {
  it("does not grade the site, and never treats an unread update as current", () => {
    const report = securityCenterReport(facts({ update: { state: "unknown" } }));
    expect(JSON.stringify(report)).not.toContain("grade");
    expect(JSON.stringify(report)).not.toContain("score");
    expect(byId(report.checks, "runtime.update").status).toBe("unknown");
    expect(byId(report.checks, "extensions.integrity").status).toBe("unknown");
    expect(byId(report.checks, "recovery.backup").status).toBe("unknown");
    expect(byId(report.checks, "transport.tls")).toMatchObject({
      status: "unknown",
      kind: "deployment",
      summary: "notProbed",
    });
    for (const check of report.checks) expect(HREFS.has(check.href)).toBe(true);
  });

  it("fails closed on an old runtime, production debug, and critical headers", () => {
    const rows = evaluateSecurityCenter(facts({
      nodeVersion: "v18.20.0",
      debugEnabled: true,
      headers: { state: "known", critical: 2, warning: 1 },
    }));
    expect(byId(rows, "runtime.node")).toMatchObject({ status: "fail", severity: "high" });
    expect(byId(rows, "runtime.debug")).toMatchObject({ status: "fail", severity: "critical" });
    expect(byId(rows, "headers.policy")).toMatchObject({ status: "fail", summary: "critical" });
  });

  it("asks nothing of an operator whose ignored proxy setting is already safe", () => {
    const rows = evaluateSecurityCenter(facts({ proxy: { mode: "wide", value: "true" } }));
    expect(byId(rows, "transport.proxy")).toMatchObject({ status: "pass", severity: "info", summary: "wide" });
    expect(byId(rows, "transport.proxy").evidence.value).toBe("true");
  });

  it("warns when an administrator has no authenticator or an API key never expires", () => {
    const rows = evaluateSecurityCenter(facts({
      mfa: { state: "known", admins: 2, enrolled: 1 },
      apiKeys: { state: "known", active: 3, withoutExpiry: 2 },
      update: { state: "available", latest: "0.3.10", checkedAt: "2026-10-29T08:00:00.000Z" },
    }));
    expect(byId(rows, "accounts.mfa")).toMatchObject({ status: "warn", evidence: { enrolled: 1, admins: 2 } });
    expect(byId(rows, "accounts.apiKeys")).toMatchObject({ status: "warn", summary: "openEnded" });
    expect(byId(rows, "runtime.update").status).toBe("warn");
  });

  it("tells an image-managed installation to rebuild the image instead of using Updates", () => {
    const update = { state: "available", latest: "0.3.10", checkedAt: "2026-10-29T08:00:00.000Z" } as const;
    expect(byId(evaluateSecurityCenter(facts({ update, coreUpdates: "image" })), "runtime.update")).toMatchObject({
      status: "warn",
      summary: "availableImage",
    });
    expect(byId(evaluateSecurityCenter(facts({ update })), "runtime.update").summary).toBe("available");
  });

  describe("security advisories", () => {
    const current = {
      state: "current",
      issuedAt: "2026-11-01T00:00:00.000Z",
      affected: 0,
      revoked: 0,
      highest: null,
      ids: "",
    } as const;
    const check = (advisories: SecurityCenterFacts["advisories"]) =>
      byId(evaluateSecurityCenter(facts({ advisories })), "runtime.advisories");

    it("never reads a missing feed as clear", () => {
      expect(check({ state: "unavailable" })).toMatchObject({ status: "unknown", summary: "unavailable" });
    });

    it("never reads an expired feed as clear", () => {
      expect(check({ state: "expired", expiresAt: "2026-10-01T00:00:00.000Z" })).toMatchObject({
        status: "unknown",
        summary: "stale",
      });
    });

    it("passes only on a current feed with no match", () => {
      expect(check(current)).toMatchObject({ status: "pass", summary: "clear" });
    });

    it("fails on a high severity match and names it", () => {
      expect(check({ ...current, affected: 2, highest: "high", ids: "JF-1, JF-2" })).toMatchObject({
        status: "fail",
        severity: "high",
        summary: "affected",
        evidence: { count: 2, ids: "JF-1, JF-2" },
      });
    });

    it("warns on a lower severity match", () => {
      expect(check({ ...current, affected: 1, highest: "low", ids: "JF-1" })).toMatchObject({
        status: "warn",
        summary: "affected",
      });
    });

    it("treats a revoked version as critical", () => {
      expect(check({ ...current, affected: 1, revoked: 1, highest: "low", ids: "JF-1" })).toMatchObject({
        status: "fail",
        severity: "critical",
        summary: "revoked",
      });
    });

    it("does not show advisories to another site", () => {
      const report = securityCenterReport(facts({ installationRoot: false, proxy: null, advisories: current }));
      expect(report.checks.map((item) => item.id)).not.toContain("runtime.advisories");
    });
  });

  it("omits every installation-scoped check from another site's report", () => {
    const report = securityCenterReport(facts({
      installationRoot: false,
      proxy: null,
      update: { state: "available", latest: "9.9.9", checkedAt: "2026-10-29T08:00:00.000Z" },
    }));
    expect(report.checks.map((check) => check.id)).toEqual([
      "accounts.mfa",
      "accounts.sessions",
      "accounts.apiKeys",
      "headers.policy",
      "extensions.trust",
      "recovery.backup",
    ]);
    expect(report.checks.every((check) => check.scope === "site")).toBe(true);
    expect(JSON.stringify(report)).not.toContain("9.9.9");
  });

  it("treats production HTTP as a failed configuration and does not call an unread certificate a pass", () => {
    const http = evaluateSecurityCenter(facts({ appUrl: "http", cookieSecure: true }));
    expect(byId(http, "transport.tls")).toMatchObject({ status: "fail", summary: "productionHttp", kind: "configuration" });
    expect(byId(http, "transport.cookies").status).toBe("pass");

    const dev = evaluateSecurityCenter(facts({
      production: false,
      appUrl: "http",
      cookieSecure: false,
      debugEnabled: true,
      proxy: { mode: "disabled", value: "false" },
    }));
    expect(byId(dev, "transport.tls").status).toBe("not_applicable");
    expect(byId(dev, "transport.cookies").status).toBe("not_applicable");
    expect(byId(dev, "runtime.debug").status).toBe("not_applicable");
    expect(byId(dev, "transport.proxy").status).toBe("not_applicable");
  });

  it("strips control characters from a proxy value before it is shown", () => {
    const rows = evaluateSecurityCenter(facts({
      proxy: { mode: "bounded", value: "loopback\nadmin" },
    }));
    expect(byId(rows, "transport.proxy").evidence.value).toBe("loopbackadmin");
  });

  it("passes file integrity only when the signed core and every baseline match", () => {
    const pass = evaluateSecurityCenter(facts({
      integrity: { state: "known", verified: 2, unverifiable: 0, failed: 0, core: "verified" },
    }));
    expect(byId(pass, "extensions.integrity")).toMatchObject({
      status: "pass",
      summary: "clear",
      href: "/admin/settings/security/integrity",
    });

    const local = evaluateSecurityCenter(facts({
      integrity: { state: "known", verified: 0, unverifiable: 1, failed: 0, core: "absent" },
    }));
    expect(byId(local, "extensions.integrity")).toMatchObject({ status: "warn", summary: "baselineMissing" });

    const failed = evaluateSecurityCenter(facts({
      integrity: { state: "known", verified: 1, unverifiable: 0, failed: 1, core: "verified" },
    }));
    expect(byId(failed, "extensions.integrity")).toMatchObject({ status: "fail", summary: "failed", severity: "high" });

    const other = evaluateSecurityCenter(facts({ installationRoot: false }));
    expect(byId(other, "extensions.integrity")).toMatchObject({ status: "not_applicable", summary: "otherSite", href: null });
  });

  describe("backup readiness", () => {
    const schedule = {
      state: "known",
      enabled: true,
      lastStatus: "done",
      lastFinishedAt: "2026-11-04T02:01:00.000Z",
      nextRunAt: "2026-11-05T02:00:00.000Z",
      destination: "s3",
    } as const;
    const check = (backup: SecurityCenterFacts["backup"], checkedAt = "2026-11-05T01:00:00.000Z") =>
      byId(evaluateSecurityCenter(facts({ backup, checkedAt })), "recovery.backup");

    it("stays unknown without evidence", () => {
      expect(check({ state: "unknown" })).toMatchObject({ status: "unknown", summary: "notVerified" });
    });

    it("stays unknown when nothing is scheduled", () => {
      expect(check({ ...schedule, enabled: false })).toMatchObject({
        status: "unknown",
        summary: "notScheduled",
      });
    });

    it("never passes on a created backup alone", () => {
      expect(check(schedule)).toMatchObject({
        status: "unknown",
        summary: "createdNotRestored",
        evidence: { destination: "s3", lastFinishedAt: schedule.lastFinishedAt },
      });
    });

    it("reports a schedule that has not run yet", () => {
      expect(check({ ...schedule, lastStatus: null, lastFinishedAt: null })).toMatchObject({
        status: "unknown",
        summary: "neverRun",
      });
    });

    it("warns when the last backup failed", () => {
      expect(check({ ...schedule, lastStatus: "failed" })).toMatchObject({
        status: "warn",
        severity: "medium",
        summary: "lastFailed",
      });
    });

    it("warns when a schedule has stopped running", () => {
      expect(check(schedule, "2026-11-06T03:00:00.000Z")).toMatchObject({
        status: "warn",
        summary: "overdue",
      });
    });
  });

describe("plugin trust check", () => {
  const known = (counts: Partial<{ verified: number; operator: number; legacy: number; unverified: number }>) =>
    facts({ pluginTrust: { state: "known", verified: 0, operator: 0, legacy: 0, unverified: 0, legacyUntil: "2027-02-16T00:00:00.000Z", live: true, ...counts } });

  it("warns about unverified plugins before legacy ones, and passes when all are verified or trusted", () => {
    expect(byId(evaluateSecurityCenter(known({ unverified: 1, legacy: 2 })), "extensions.trust")).toMatchObject({ status: "warn", severity: "medium", summary: "unverified", scope: "site" });
    expect(byId(evaluateSecurityCenter(known({ legacy: 2 })), "extensions.trust")).toMatchObject({ status: "warn", severity: "low", summary: "legacy", evidence: { legacyUntil: "2027-02-16T00:00:00.000Z" } });
    expect(byId(evaluateSecurityCenter(known({ verified: 1, operator: 1 })), "extensions.trust")).toMatchObject({ status: "pass", summary: "clear" });
    expect(byId(evaluateSecurityCenter(facts()), "extensions.trust")).toMatchObject({ status: "unknown", summary: "unavailable" });
  });

  it("is left out until Justflows publishes an attestation list", () => {
    const quiet = evaluateSecurityCenter(facts({ pluginTrust: { state: "known", verified: 0, operator: 0, legacy: 0, unverified: 3, legacyUntil: null, live: false } }));
    expect(quiet.some((check) => check.id === "extensions.trust")).toBe(false);
  });

  it("is shown on every site, not only the platform site", () => {
    const report = securityCenterReport(facts({ installationRoot: false, pluginTrust: { state: "known", verified: 0, operator: 0, legacy: 0, unverified: 1, legacyUntil: null, live: true } }));
    expect(report.checks.some((check) => check.id === "extensions.trust")).toBe(true);
  });
});
});
