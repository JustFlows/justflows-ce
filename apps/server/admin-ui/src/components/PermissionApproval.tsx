// SPDX-License-Identifier: MIT
import { useCallback, useRef, useState, type ReactNode } from "react";
import { useT } from "../i18n/I18nProvider";
import { Badge } from "./ui/Badge";
import { ConfirmDialog } from "./ui/ConfirmDialog";

/**
 * Permissions the SDK marks sensitive (`SENSITIVE_PERMISSIONS`): they reach
 * beyond the plugin's own data, so the dialog flags them. Keep in step with
 * packages/sdk/src/plugin.ts.
 */
const SENSITIVE = new Set([
  "network:outbound",
  "users:manage",
  "settings:manage",
  "auth:hook",
  "mail:send",
  "mail:transport",
  "mail:templates",
  "mail:hook",
  "platform:tenancy",
  "platform:network",
  "cache:store",
]);

/** A permission in plain words, sensitive ones first; an unknown id shows as is. */
export function describePermissions(permissions: readonly string[], t: (key: string) => string): Array<{ id: string; label: string; sensitive: boolean }> {
  return [...new Set(permissions)]
    .map((id) => {
      const key = `plugins.permissions.${id}`;
      const label = t(key);
      return { id, label: label === key ? id : label, sensitive: SENSITIVE.has(id) };
    })
    .sort((a, b) => Number(b.sensitive) - Number(a.sensitive));
}

/**
 * Ask an administrator to approve what a plugin may do before it is
 * installed or updated, in plain words. `ask` resolves `true` when they
 * allow it; render `dialog` once in the page.
 */
export function usePermissionApproval(): { ask: (name: string, permissions: string[]) => Promise<boolean>; dialog: ReactNode } {
  const { t } = useT();
  const [request, setRequest] = useState<{ name: string; permissions: string[] } | null>(null);
  const resolver = useRef<((allowed: boolean) => void) | null>(null);

  const ask = useCallback((name: string, permissions: string[]) => {
    resolver.current?.(false);
    setRequest({ name, permissions });
    return new Promise<boolean>((resolve) => {
      resolver.current = resolve;
    });
  }, []);

  const answer = (allowed: boolean) => {
    resolver.current?.(allowed);
    resolver.current = null;
    setRequest(null);
  };

  const items = request ? describePermissions(request.permissions, t) : [];
  const dialog = (
    <ConfirmDialog
      open={request !== null}
      title={t("plugins.approval.title", { name: request?.name ?? "" })}
      confirmLabel={t("plugins.approval.allow")}
      cancelLabel={t("plugins.approval.cancel")}
      onConfirm={() => answer(true)}
      onCancel={() => answer(false)}
    >
      <p className="jf-dialog__lead">{t("plugins.approval.intro")}</p>
      <ul className="jf-permissions">
        {items.map((item) => (
          <li key={item.id} className="jf-permissions__item">
            <span className="jf-permissions__label">{item.label}</span>
            {item.sensitive ? <Badge tone="warn">{t("plugins.approval.sensitive")}</Badge> : null}
          </li>
        ))}
      </ul>
      <p className="jf-dialog__note">{t("plugins.approval.trust")}</p>
    </ConfirmDialog>
  );
  return { ask, dialog };
}
