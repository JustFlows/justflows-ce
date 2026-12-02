// SPDX-License-Identifier: MIT

/**
 * Security Center check data shared by the Security Center page and Home's
 * "Needs your attention" list, so both name and rank checks the same way.
 */

export type CheckStatus = "pass" | "warn" | "fail" | "unknown" | "not_applicable";
export type CheckKind = "configuration" | "deployment";
export type CheckScope = "site" | "installation";

export interface SecurityCheck {
  id: string;
  status: CheckStatus;
  severity: "critical" | "high" | "medium" | "low" | "info";
  kind: CheckKind;
  scope: CheckScope;
  summary: string;
  checkedAt: string;
  href: string | null;
  evidence: Record<string, string | number>;
}

export interface SecurityCenterReport {
  checkedAt: string;
  installationRoot: boolean;
  auditAvailable: boolean;
  checks: SecurityCheck[];
}

export const SEVERITY_ORDER = ["critical", "high", "medium", "low", "info"];

export const STATUS_TONE: Record<CheckStatus, string> = {
  pass: "jf-badge--ok",
  warn: "jf-badge--warn",
  fail: "jf-badge--error",
  unknown: "jf-badge--info",
  not_applicable: "",
};

/** Failed and warning checks, most severe first. */
export function attentionChecks(checks: readonly SecurityCheck[]): SecurityCheck[] {
  return checks
    .filter((check) => check.status === "fail" || check.status === "warn")
    .sort((a, b) => SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity));
}

/** A check's own admin link, only when it stays inside the admin. */
export function adminHref(href: string | null): string | null {
  if (!href || !href.startsWith("/admin/") || href.includes("://") || href.includes("\\")) return null;
  return href;
}

/** Catalog key of a check's title. */
export function checkTitle(id: string): string {
  switch (id) {
    case "runtime.node":
      return "security.center.checks.runtimeNode.title";
    case "runtime.update":
      return "security.center.checks.runtimeUpdate.title";
    case "runtime.advisories":
      return "security.center.checks.runtimeAdvisories.title";
    case "runtime.debug":
      return "security.center.checks.runtimeDebug.title";
    case "runtime.installer":
      return "security.center.checks.runtimeInstaller.title";
    case "accounts.mfa":
      return "security.center.checks.accountsMfa.title";
    case "accounts.sessions":
      return "security.center.checks.accountsSessions.title";
    case "accounts.apiKeys":
      return "security.center.checks.accountsApiKeys.title";
    case "transport.cookies":
      return "security.center.checks.transportCookies.title";
    case "transport.tls":
      return "security.center.checks.transportTls.title";
    case "transport.proxy":
      return "security.center.checks.transportProxy.title";
    case "headers.policy":
      return "security.center.checks.headersPolicy.title";
    case "extensions.integrity":
      return "security.center.checks.extensionsIntegrity.title";
    case "extensions.trust":
      return "security.center.checks.extensionsTrust.title";
    case "recovery.backup":
      return "security.center.checks.recoveryBackup.title";
    default:
      return "security.center.missing";
  }
}
