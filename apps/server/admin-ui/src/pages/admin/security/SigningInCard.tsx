// SPDX-License-Identifier: MIT
import { useEffect, useState, type ReactNode } from "react";
import { Link } from "../../../admin-router";
import { Badge } from "../../../components/ui/Badge";
import { Card } from "../../../components/ui/Card";
import { ConfirmDialog } from "../../../components/ui/ConfirmDialog";
import { Disclosure } from "../../../components/ui/Disclosure";
import { Switch } from "../../../components/ui/Switch";
import { useNavAccess } from "../../../components/useNavAccess";
import { useT } from "../../../i18n/I18nProvider";

/** The roles that work in the admin: "staff" in "two-step sign in for staff". */
export const STAFF_ROLES = ["administrator", "editor", "author", "contributor"];

/** Whether two-step sign in is required for every staff role this site has, some of them, or none. */
export function staffTwoStep(requiredRoles: readonly string[], siteRoles: readonly string[]): "all" | "some" | "none" {
  const staff = STAFF_ROLES.filter((role) => siteRoles.includes(role));
  const required = staff.filter((role) => requiredRoles.includes(role));
  return required.length === 0 ? "none" : required.length === staff.length ? "all" : "some";
}

/** The required roles with every staff role added, or removed; other roles stay as they are. */
export function withStaffTwoStep(requiredRoles: readonly string[], siteRoles: readonly string[], on: boolean): string[] {
  const staff = STAFF_ROLES.filter((role) => siteRoles.includes(role));
  const others = requiredRoles.filter((role) => !STAFF_ROLES.includes(role));
  return on ? [...new Set([...others, ...staff])] : others;
}

type SignIn = { mfa: { requiredRoles: string[] }; roles: Array<{ id: string; name: string }> };

/** One setting row like the admin's switches: what it is, what it does, and its control. */
function Row({ label, hint, children }: { label: string; hint: string; children: ReactNode }) {
  return (
    <div className="jf-switchfield jf-signin__row">
      <span className="jf-switchfield__text">
        <span className="jf-switchfield__label">{label}</span>
        <span className="jf-switchfield__hint">{hint}</span>
      </span>
      {children}
    </div>
  );
}

const ADVANCED: ReadonlyArray<{ to: string; labelKey: string }> = [
  { to: "/admin/settings/security/headers", labelKey: "nav.securityHeaders" },
  { to: "/admin/settings/security/header-grade", labelKey: "nav.securityOverview" },
  { to: "/admin/settings/security/integrity", labelKey: "nav.securityIntegrity" },
  { to: "/admin/settings/security/audit", labelKey: "nav.securityAudit" },
  { to: "/admin/settings/security/web-server", labelKey: "nav.securityWebServer" },
  { to: "/admin/settings/security/advanced", labelKey: "security.quick.otherSettings" },
];

/**
 * "Signing in" on the Security page, in plain words: two-step sign in for
 * staff as one switch, whether the admin address is hidden, and the
 * always-on pause after repeated wrong passwords. The technical pages sit
 * under Advanced. Shows nothing to people who may not change sign-in.
 */
export function SigningInCard() {
  const { t } = useT();
  const { canOpen } = useNavAccess();
  const [signIn, setSignIn] = useState<SignIn | null>(null);
  const [adminPath, setAdminPath] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    void fetch("/api/security/sign-in")
      .then((res) => (res.ok ? (res.json() as Promise<SignIn>) : null))
      .then((body) => {
        if (!cancelled && body?.mfa && Array.isArray(body.roles)) setSignIn(body);
      })
      .catch(() => {});
    void fetch("/api/security/admin-path")
      .then((res) => (res.ok ? (res.json() as Promise<{ config?: { path?: string } }>) : null))
      .then((body) => {
        if (!cancelled && typeof body?.config?.path === "string") setAdminPath(body.config.path);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  if (!signIn) return null;
  const siteRoles = signIn.roles.map((role) => role.id);
  const state = staffTwoStep(signIn.mfa.requiredRoles, siteRoles);
  const requiredNames = signIn.roles.filter((role) => signIn.mfa.requiredRoles.includes(role.id)).map((role) => role.name);

  async function setTwoStep(on: boolean) {
    if (!signIn) return;
    setSaving(true);
    setError("");
    try {
      /** Only the second-factor policy is sent, so single sign-on settings are left alone. */
      const res = await fetch("/api/security/sign-in", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mfa: { requiredRoles: withStaffTwoStep(signIn.mfa.requiredRoles, siteRoles, on) } }),
      });
      const body = (await res.json().catch(() => ({}))) as { mfa?: { requiredRoles: string[] }; error?: string };
      if (!res.ok || !body.mfa) throw new Error(body.error ?? t("security.signIn.errors.saveFailed"));
      setSignIn({ ...signIn, mfa: body.mfa });
    } catch (err) {
      setError(err instanceof Error ? err.message : t("security.signIn.errors.saveFailed"));
    } finally {
      setSaving(false);
    }
  }

  const hidden = adminPath !== null && adminPath !== "/admin";
  const advanced = ADVANCED.filter((page) => canOpen(page.to));

  return (
    <Card title={t("security.quick.title")}>
      <div className="jf-signin">
        <Switch
          label={t("security.quick.twoStep")}
          hint={state === "some" ? t("security.quick.twoStepSome", { roles: requiredNames.join(", ") }) : t("security.quick.twoStepHint")}
          checked={state === "all"}
          disabled={saving}
          onChange={(on) => (on ? setAsking(true) : void setTwoStep(false))}
          className="jf-signin__row"
        />
        {error ? (
          <p className="jf-alert jf-alert--error" role="alert">
            {error}
          </p>
        ) : null}
        {adminPath !== null ? (
          <Row label={t("security.quick.hideAdmin")} hint={t("security.quick.hideAdminHint")}>
            <span className="jf-signin__state">
              {hidden ? <Badge tone="ok">{adminPath}</Badge> : null}
              <Link className="jf-btn jf-btn--ghost jf-btn--sm" to="/admin/settings/security/admin-path">
                {hidden ? t("security.quick.change") : t("security.quick.setUp")}
              </Link>
            </span>
          </Row>
        ) : null}
        <Row label={t("security.quick.wrongPasswords")} hint={t("security.quick.wrongPasswordsHint")}>
          <Badge tone="ok">{t("security.quick.alwaysOn")}</Badge>
        </Row>
        <p className="jf-signin__more">
          <Link to="/admin/settings/security/sign-in">{t("security.quick.allSignIn")}</Link>
        </p>
        {advanced.length > 0 ? (
          <Disclosure title={t("security.quick.advanced")} summary={t("security.quick.advancedSummary")}>
            <ul className="jf-signin__links">
              {advanced.map((page) => (
                <li key={page.to}>
                  <Link to={page.to}>{t(page.labelKey)}</Link>
                </li>
              ))}
            </ul>
          </Disclosure>
        ) : null}
      </div>
      <ConfirmDialog
        open={asking}
        title={t("security.signIn.mfa.warnTitle")}
        confirmLabel={t("security.quick.turnOn")}
        cancelLabel={t("plugins.approval.cancel")}
        onConfirm={() => {
          setAsking(false);
          void setTwoStep(true);
        }}
        onCancel={() => setAsking(false)}
      >
        <p className="jf-dialog__lead">{t("security.signIn.mfa.warn")}</p>
        <p className="jf-dialog__note">
          <Link to="/admin/settings/account">{t("security.quick.ownAccount")}</Link>
        </p>
      </ConfirmDialog>
    </Card>
  );
}
