// SPDX-License-Identifier: MIT

/**
 * Security Center checks.
 *
 * Each row is one question this process can answer. A pass is that question
 * only. A certificate this process did not open stays unknown. So does backup
 * readiness: creating a backup does not prove a restore works, so that check can
 * warn but never passes.
 * File integrity is a pass only when a signed core manifest matches and every
 * baselined extension matches. Nothing here is folded into a site-wide grade.
 */

export const SECURITY_CHECK_IDS = [
  "runtime.node",
  "runtime.update",
  "runtime.advisories",
  "runtime.debug",
  "runtime.installer",
  "accounts.mfa",
  "accounts.sessions",
  "accounts.apiKeys",
  "transport.cookies",
  "transport.tls",
  "transport.proxy",
  "headers.policy",
  "extensions.integrity",
  "extensions.trust",
  "recovery.backup",
] as const;

export type SecurityCheckId = (typeof SECURITY_CHECK_IDS)[number];
export type CheckStatus = "pass" | "warn" | "fail" | "unknown" | "not_applicable";
export type CheckSeverity = "critical" | "high" | "medium" | "low" | "info";
export type CheckKind = "configuration" | "deployment";
export type CheckScope = "site" | "installation";

export interface SecurityCheck {
  id: SecurityCheckId;
  status: CheckStatus;
  severity: CheckSeverity;
  kind: CheckKind;
  scope: CheckScope;
  summary: string;
  checkedAt: string;
  href: string | null;
  evidence: Record<string, string | number>;
}

export interface SecurityCenterFacts {
  checkedAt: string;
  installationRoot: boolean;
  nodeVersion: string | null;
  minimumNodeMajor: number | null;
  coreVersion: string | null;
  update:
    | { state: "unknown" }
    | { state: "current"; latest: string; checkedAt: string }
    | { state: "available"; latest: string; checkedAt: string };
  /** `image`: the core is updated by replacing the container image, not from Updates. Absent means `app`. */
  coreUpdates?: "app" | "image";
  advisories:
    | { state: "unavailable" }
    | { state: "expired"; expiresAt: string }
    | {
        state: "current";
        issuedAt: string;
        affected: number;
        revoked: number;
        highest: "critical" | "high" | "medium" | "low" | null;
        ids: string;
      };
  debugEnabled: boolean;
  production: boolean;
  installerClosed: boolean;
  mfa: { state: "unknown" } | { state: "known"; admins: number; enrolled: number };
  sessions: { state: "unknown" } | { state: "known"; active: number };
  apiKeys:
    | { state: "unavailable" }
    | { state: "unknown" }
    | { state: "known"; active: number; withoutExpiry: number };
  appUrl: "https" | "http" | "missing";
  /** Same rule as the session cookie: production, or an https APP_URL. */
  cookieSecure: boolean;
  /** Null hides the installation proxy value from a site that is not the platform site. */
  proxy: null | { mode: "bounded" | "wide" | "disabled"; value: string };
  headers:
    | { state: "unavailable" }
    | { state: "unknown" }
    | { state: "killSwitch" }
    | { state: "known"; critical: number; warning: number };
  auditAvailable: boolean;
  integrity:
    | { state: "unknown" }
    | {
        state: "known";
        verified: number;
        unverifiable: number;
        failed: number;
        core: "verified" | "local" | "absent" | "failed";
      };
  /** Plugin trust states on this site (justflows-ce#270). */
  pluginTrust:
    | { state: "unknown" }
    | {
        state: "known";
        verified: number;
        operator: number;
        legacy: number;
        unverified: number;
        legacyUntil: string | null;
        /**
         * False while no attestation list was ever received and the sandbox is
         * off: nothing can be verified yet, so the check is left out.
         */
        live: boolean;
      };
  backup:
    | { state: "unknown" }
    | {
        state: "known";
        enabled: boolean;
        lastStatus: string | null;
        lastFinishedAt: string | null;
        nextRunAt: string | null;
        destination: string;
      };
}

export interface SecurityCenterReport {
  checkedAt: string;
  installationRoot: boolean;
  auditAvailable: boolean;
  checks: SecurityCheck[];
}

const UPDATES_HREF = "/admin/settings/updates";
const ACCOUNT_HREF = "/admin/settings/account";
const API_KEYS_HREF = "/admin/settings/api";
const HEADERS_HREF = "/admin/settings/security/headers";
const BACKUP_HREF = "/admin/settings/backups";

/** A schedule this far past its run time has stopped running. */
const BACKUP_OVERDUE_MS = 24 * 60 * 60 * 1000;

function row(
  facts: SecurityCenterFacts,
  partial: Omit<SecurityCheck, "checkedAt" | "evidence"> & { evidence?: Record<string, string | number> },
): SecurityCheck {
  return {
    checkedAt: facts.checkedAt,
    evidence: partial.evidence ?? {},
    id: partial.id,
    status: partial.status,
    severity: partial.severity,
    kind: partial.kind,
    scope: partial.scope,
    summary: partial.summary,
    href: partial.href,
  };
}

/** Major version from `v22.14.0` or `22.14.0`. */
export function nodeMajor(version: string | null): number | null {
  if (!version) return null;
  const match = /^v?(\d+)\./.exec(version.trim());
  if (!match?.[1]) return null;
  return Number(match[1]);
}

function displayVersion(version: string | null): string {
  const value = version?.trim().replace(/^v/, "") ?? "";
  return value || "unknown";
}

function nodeCheck(facts: SecurityCenterFacts): SecurityCheck {
  const major = nodeMajor(facts.nodeVersion);
  const minimum = facts.minimumNodeMajor;
  const evidence = {
    version: displayVersion(facts.nodeVersion),
    minimum: minimum ?? "unknown",
  };
  if (major === null || minimum === null) {
    return row(facts, {
      id: "runtime.node",
      status: "unknown",
      severity: "info",
      kind: "configuration",
      scope: "installation",
      summary: "unknown",
      href: null,
      evidence,
    });
  }
  const supported = major >= minimum;
  return row(facts, {
    id: "runtime.node",
    status: supported ? "pass" : "fail",
    severity: supported ? "info" : "high",
    kind: "configuration",
    scope: "installation",
    summary: supported ? "supported" : "unsupported",
    href: null,
    evidence,
  });
}

function updateCheck(facts: SecurityCenterFacts): SecurityCheck {
  const current = displayVersion(facts.coreVersion);
  if (!facts.installationRoot) {
    return row(facts, {
      id: "runtime.update",
      status: "not_applicable",
      severity: "info",
      kind: "configuration",
      scope: "installation",
      summary: "otherSite",
      href: null,
      evidence: { current },
    });
  }
  if (facts.update.state === "unknown") {
    return row(facts, {
      id: "runtime.update",
      status: "unknown",
      severity: "info",
      kind: "configuration",
      scope: "installation",
      summary: "unknown",
      href: UPDATES_HREF,
      evidence: { current },
    });
  }
  const available = facts.update.state === "available";
  return row(facts, {
    id: "runtime.update",
    status: available ? "warn" : "pass",
    severity: available ? "high" : "info",
    kind: "configuration",
    scope: "installation",
    /** On an image-managed installation the fix is a new image, so it gets its own remediation. */
    summary: available && facts.coreUpdates === "image" ? "availableImage" : facts.update.state,
    href: UPDATES_HREF,
    evidence: { current, latest: facts.update.latest, checked: facts.update.checkedAt },
  });
}

function advisoriesCheck(facts: SecurityCenterFacts): SecurityCheck {
  const base = { id: "runtime.advisories", kind: "configuration", scope: "installation" } as const;
  const advisories = facts.advisories;
  if (!facts.installationRoot) {
    return row(facts, { ...base, status: "not_applicable", severity: "info", summary: "otherSite", href: null });
  }
  if (advisories.state === "unavailable") {
    return row(facts, { ...base, status: "unknown", severity: "info", summary: "unavailable", href: null });
  }
  if (advisories.state === "expired") {
    return row(facts, {
      ...base,
      status: "unknown",
      severity: "medium",
      summary: "stale",
      href: null,
      evidence: { expiresAt: advisories.expiresAt },
    });
  }
  if (advisories.affected === 0) {
    return row(facts, {
      ...base,
      status: "pass",
      severity: "info",
      summary: "clear",
      href: null,
      evidence: { issuedAt: advisories.issuedAt },
    });
  }
  const serious = advisories.revoked > 0 || advisories.highest === "critical" || advisories.highest === "high";
  return row(facts, {
    ...base,
    status: serious ? "fail" : "warn",
    severity: advisories.revoked > 0 ? "critical" : (advisories.highest ?? "medium"),
    summary: advisories.revoked > 0 ? "revoked" : "affected",
    href: UPDATES_HREF,
    evidence: { count: advisories.affected, ids: advisories.ids, issuedAt: advisories.issuedAt },
  });
}

function debugCheck(facts: SecurityCenterFacts): SecurityCheck {
  if (!facts.debugEnabled) {
    return row(facts, {
      id: "runtime.debug",
      status: "pass",
      severity: "info",
      kind: "configuration",
      scope: "installation",
      summary: "off",
      href: null,
    });
  }
  if (facts.production) {
    return row(facts, {
      id: "runtime.debug",
      status: "fail",
      severity: "critical",
      kind: "configuration",
      scope: "installation",
      summary: "productionOn",
      href: null,
    });
  }
  return row(facts, {
    id: "runtime.debug",
    status: "not_applicable",
    severity: "info",
    kind: "configuration",
    scope: "installation",
    summary: "developmentOn",
    href: null,
  });
}

function installerCheck(facts: SecurityCenterFacts): SecurityCheck {
  return row(facts, {
    id: "runtime.installer",
    status: facts.installerClosed ? "pass" : "fail",
    severity: facts.installerClosed ? "info" : "critical",
    kind: "configuration",
    scope: "installation",
    summary: facts.installerClosed ? "closed" : "open",
    href: null,
  });
}

function mfaCheck(facts: SecurityCenterFacts): SecurityCheck {
  if (facts.mfa.state === "unknown" || facts.mfa.admins < 1) {
    return row(facts, {
      id: "accounts.mfa",
      status: "unknown",
      severity: "info",
      kind: "configuration",
      scope: "site",
      summary: "unknown",
      href: ACCOUNT_HREF,
      evidence: facts.mfa.state === "known"
        ? { enrolled: facts.mfa.enrolled, admins: facts.mfa.admins }
        : { enrolled: 0, admins: 0 },
    });
  }
  const complete = facts.mfa.enrolled >= facts.mfa.admins;
  return row(facts, {
    id: "accounts.mfa",
    status: complete ? "pass" : "warn",
    severity: complete ? "info" : "high",
    kind: "configuration",
    scope: "site",
    summary: complete ? "all" : "partial",
    href: ACCOUNT_HREF,
    evidence: { enrolled: facts.mfa.enrolled, admins: facts.mfa.admins },
  });
}

function sessionsCheck(facts: SecurityCenterFacts): SecurityCheck {
  if (facts.sessions.state === "unknown") {
    return row(facts, {
      id: "accounts.sessions",
      status: "unknown",
      severity: "info",
      kind: "configuration",
      scope: "site",
      summary: "unknown",
      href: ACCOUNT_HREF,
    });
  }
  return row(facts, {
    id: "accounts.sessions",
    status: "pass",
    severity: "info",
    kind: "configuration",
    scope: "site",
    summary: "known",
    href: ACCOUNT_HREF,
    evidence: { active: facts.sessions.active },
  });
}

function apiKeysCheck(facts: SecurityCenterFacts): SecurityCheck {
  if (facts.apiKeys.state === "unavailable") {
    return row(facts, {
      id: "accounts.apiKeys",
      status: "not_applicable",
      severity: "info",
      kind: "configuration",
      scope: "site",
      summary: "unavailable",
      href: null,
    });
  }
  if (facts.apiKeys.state === "unknown") {
    return row(facts, {
      id: "accounts.apiKeys",
      status: "unknown",
      severity: "info",
      kind: "configuration",
      scope: "site",
      summary: "unknown",
      href: API_KEYS_HREF,
    });
  }
  const { active, withoutExpiry } = facts.apiKeys;
  if (active === 0) {
    return row(facts, {
      id: "accounts.apiKeys",
      status: "pass",
      severity: "info",
      kind: "configuration",
      scope: "site",
      summary: "none",
      href: API_KEYS_HREF,
      evidence: { active, withoutExpiry },
    });
  }
  if (withoutExpiry > 0) {
    return row(facts, {
      id: "accounts.apiKeys",
      status: "warn",
      severity: "medium",
      kind: "configuration",
      scope: "site",
      summary: "openEnded",
      href: API_KEYS_HREF,
      evidence: { active, withoutExpiry },
    });
  }
  return row(facts, {
    id: "accounts.apiKeys",
    status: "pass",
    severity: "info",
    kind: "configuration",
    scope: "site",
    summary: "expiring",
    href: API_KEYS_HREF,
    evidence: { active, withoutExpiry },
  });
}

function cookiesCheck(facts: SecurityCenterFacts): SecurityCheck {
  if (facts.cookieSecure) {
    return row(facts, {
      id: "transport.cookies",
      status: "pass",
      severity: "info",
      kind: "configuration",
      scope: "installation",
      summary: "secure",
      href: null,
    });
  }
  if (facts.production) {
    return row(facts, {
      id: "transport.cookies",
      status: "fail",
      severity: "high",
      kind: "configuration",
      scope: "installation",
      summary: "insecureProduction",
      href: null,
    });
  }
  return row(facts, {
    id: "transport.cookies",
    status: "not_applicable",
    severity: "info",
    kind: "configuration",
    scope: "installation",
    summary: "development",
    href: null,
  });
}

function tlsCheck(facts: SecurityCenterFacts): SecurityCheck {
  if (facts.appUrl === "https") {
    return row(facts, {
      id: "transport.tls",
      status: "unknown",
      severity: "info",
      kind: "deployment",
      scope: "installation",
      summary: "notProbed",
      href: null,
    });
  }
  if (facts.appUrl === "http" && facts.production) {
    return row(facts, {
      id: "transport.tls",
      status: "fail",
      severity: "high",
      kind: "configuration",
      scope: "installation",
      summary: "productionHttp",
      href: null,
    });
  }
  if (facts.appUrl === "http") {
    return row(facts, {
      id: "transport.tls",
      status: "not_applicable",
      severity: "info",
      kind: "configuration",
      scope: "installation",
      summary: "developmentHttp",
      href: null,
    });
  }
  return row(facts, {
    id: "transport.tls",
    status: facts.production ? "unknown" : "not_applicable",
    severity: "info",
    kind: "configuration",
    scope: "installation",
    summary: "missing",
    href: null,
  });
}

function proxyCheck(facts: SecurityCenterFacts): SecurityCheck {
  if (!facts.proxy) {
    return row(facts, {
      id: "transport.proxy",
      status: "not_applicable",
      severity: "info",
      kind: "configuration",
      scope: "installation",
      summary: "otherSite",
      href: null,
    });
  }
  const value = facts.proxy.value.replace(/[\u0000-\u001f\u007f]/g, "").slice(0, 80);
  /** `trustedProxyValue` ignores these values and uses loopback, so nothing is exposed. */
  if (facts.proxy.mode === "wide") {
    return row(facts, {
      id: "transport.proxy",
      status: "pass",
      severity: "info",
      kind: "configuration",
      scope: "installation",
      summary: "wide",
      href: null,
      evidence: { value },
    });
  }
  if (facts.proxy.mode === "disabled") {
    return row(facts, {
      id: "transport.proxy",
      status: facts.production ? "warn" : "not_applicable",
      severity: facts.production ? "medium" : "info",
      kind: "configuration",
      scope: "installation",
      summary: facts.production ? "disabledProduction" : "disabledDevelopment",
      href: null,
    });
  }
  return row(facts, {
    id: "transport.proxy",
    status: "pass",
    severity: "info",
    kind: "configuration",
    scope: "installation",
    summary: "bounded",
    href: null,
    evidence: { value },
  });
}

function headersCheck(facts: SecurityCenterFacts): SecurityCheck {
  const headers = facts.headers;
  if (headers.state === "unavailable") {
    return row(facts, {
      id: "headers.policy",
      status: "not_applicable",
      severity: "info",
      kind: "configuration",
      scope: "site",
      summary: "unavailable",
      href: null,
    });
  }
  if (headers.state === "unknown") {
    return row(facts, {
      id: "headers.policy",
      status: "unknown",
      severity: "info",
      kind: "configuration",
      scope: "site",
      summary: "unknown",
      href: HEADERS_HREF,
    });
  }
  if (headers.state === "killSwitch") {
    return row(facts, {
      id: "headers.policy",
      status: "warn",
      severity: "medium",
      kind: "configuration",
      scope: "site",
      summary: "killSwitch",
      href: HEADERS_HREF,
    });
  }
  const evidence = { critical: headers.critical, warning: headers.warning };
  if (headers.critical > 0) {
    return row(facts, {
      id: "headers.policy",
      status: "fail",
      severity: "high",
      kind: "configuration",
      scope: "site",
      summary: "critical",
      href: HEADERS_HREF,
      evidence,
    });
  }
  if (headers.warning > 0) {
    return row(facts, {
      id: "headers.policy",
      status: "warn",
      severity: "medium",
      kind: "configuration",
      scope: "site",
      summary: "warnings",
      href: HEADERS_HREF,
      evidence,
    });
  }
  return row(facts, {
    id: "headers.policy",
    status: "pass",
    severity: "info",
    kind: "configuration",
    scope: "site",
    summary: "clear",
    href: HEADERS_HREF,
    evidence,
  });
}

const INTEGRITY_HREF = "/admin/settings/security/integrity";

function integrityCheck(facts: SecurityCenterFacts): SecurityCheck {
  if (!facts.installationRoot) {
    return row(facts, {
      id: "extensions.integrity",
      status: "not_applicable",
      severity: "info",
      kind: "configuration",
      scope: "installation",
      summary: "otherSite",
      href: null,
    });
  }
  if (facts.integrity.state === "unknown") {
    return row(facts, {
      id: "extensions.integrity",
      status: "unknown",
      severity: "info",
      kind: "configuration",
      scope: "installation",
      summary: "unavailable",
      href: INTEGRITY_HREF,
    });
  }
  const { verified, unverifiable, failed, core } = facts.integrity;
  const evidence = { verified, unverifiable, failed };
  if (failed > 0 || core === "failed") {
    return row(facts, {
      id: "extensions.integrity",
      status: "fail",
      severity: "high",
      kind: "configuration",
      scope: "installation",
      summary: "failed",
      href: INTEGRITY_HREF,
      evidence,
    });
  }
  if (unverifiable > 0 || core === "absent" || core === "local") {
    return row(facts, {
      id: "extensions.integrity",
      status: "warn",
      severity: "medium",
      kind: "configuration",
      scope: "installation",
      summary: "baselineMissing",
      href: INTEGRITY_HREF,
      evidence,
    });
  }
  return row(facts, {
    id: "extensions.integrity",
    status: "pass",
    severity: "info",
    kind: "configuration",
    scope: "installation",
    summary: "clear",
    href: INTEGRITY_HREF,
    evidence,
  });
}

const PLUGINS_HREF = "/admin/plugins";

/**
 * Whether every plugin on this site is verified by Justflows or trusted by the
 * operator. Verified is a review outcome, not a safety guarantee, and every
 * plugin still runs in the server process.
 */
function pluginTrustCheck(facts: SecurityCenterFacts): SecurityCheck {
  const base = { id: "extensions.trust", kind: "configuration", scope: "site", href: PLUGINS_HREF } as const;
  const trust = facts.pluginTrust;
  if (trust.state === "unknown") return row(facts, { ...base, status: "unknown", severity: "info", summary: "unavailable" });
  const evidence: Record<string, string | number> = {
    verified: trust.verified,
    operator: trust.operator,
    legacy: trust.legacy,
    unverified: trust.unverified,
    ...(trust.legacyUntil ? { legacyUntil: trust.legacyUntil } : {}),
  };
  if (trust.unverified > 0) return row(facts, { ...base, status: "warn", severity: "medium", summary: "unverified", evidence });
  if (trust.legacy > 0) return row(facts, { ...base, status: "warn", severity: "low", summary: "legacy", evidence });
  return row(facts, { ...base, status: "pass", severity: "info", summary: "clear", evidence });
}

function backupCheck(facts: SecurityCenterFacts): SecurityCheck {
  const base = { id: "recovery.backup", kind: "configuration", scope: "site", href: BACKUP_HREF } as const;
  const backup = facts.backup;
  if (backup.state === "unknown") {
    return row(facts, { ...base, status: "unknown", severity: "info", summary: "notVerified" });
  }
  if (!backup.enabled) {
    return row(facts, { ...base, status: "unknown", severity: "info", summary: "notScheduled" });
  }

  const evidence = {
    destination: backup.destination,
    ...(backup.lastFinishedAt ? { lastFinishedAt: backup.lastFinishedAt } : {}),
  };
  if (backup.lastStatus === "failed") {
    return row(facts, { ...base, status: "warn", severity: "medium", summary: "lastFailed", evidence });
  }
  const nextRun = backup.nextRunAt ? Date.parse(backup.nextRunAt) : Number.NaN;
  if (Date.parse(facts.checkedAt) - nextRun > BACKUP_OVERDUE_MS) {
    return row(facts, { ...base, status: "warn", severity: "medium", summary: "overdue", evidence });
  }
  return row(facts, {
    ...base,
    status: "unknown",
    severity: "info",
    summary: backup.lastStatus === "done" ? "createdNotRestored" : "neverRun",
    evidence,
  });
}

/** Turn a snapshot into checks. Does not read the database or the network. */
export function evaluateSecurityCenter(facts: SecurityCenterFacts): SecurityCheck[] {
  const trustLive = facts.pluginTrust.state !== "known" || facts.pluginTrust.live;
  return [
    nodeCheck(facts),
    updateCheck(facts),
    advisoriesCheck(facts),
    debugCheck(facts),
    installerCheck(facts),
    mfaCheck(facts),
    sessionsCheck(facts),
    apiKeysCheck(facts),
    cookiesCheck(facts),
    tlsCheck(facts),
    proxyCheck(facts),
    headersCheck(facts),
    integrityCheck(facts),
    ...(trustLive ? [pluginTrustCheck(facts)] : []),
    backupCheck(facts),
  ];
}

export function securityCenterReport(facts: SecurityCenterFacts): SecurityCenterReport {
  const checks = evaluateSecurityCenter(facts);
  return {
    checkedAt: facts.checkedAt,
    installationRoot: facts.installationRoot,
    auditAvailable: facts.auditAvailable,
    checks: facts.installationRoot ? checks : checks.filter((check) => check.scope === "site"),
  };
}
