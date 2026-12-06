// SPDX-License-Identifier: MIT

import { AsyncLocalStorage } from "node:async_hooks";

export type TenantStatus = "active" | "suspended" | "provisioning" | "deleted";
export type UserMode = "isolated" | "shared";
export type DatabaseMode = "current" | "separate";
export type DatabaseChoice = "inherit" | "current" | "separate";

export interface TenantRequestContext {
  tenantId: string;
  siteId: string;
  hostname: string;
  /**
   * The site's primary address as stored (a custom domain or its subdomain),
   * when it has an active one. Absolute URLs meant to last, such as search
   * engine pings, use it over `hostname`, the host this request arrived on.
   */
  primaryHostname?: string;
  /**
   * The request's port on a loopback host (`localhost:3000` in development),
   * so absolute URLs keep it. Never set for public hosts, where a port from
   * the request could poison shared caches.
   */
  devPort?: string;
  userMode: UserMode;
  databaseMode: DatabaseMode;
  /** The site created with the installation. Updates, health, and process settings live here. */
  rootSite?: boolean;
  /** Plugin ids active for this site. Null means the allowlist could not be loaded. */
  activePluginIds: ReadonlySet<string> | null;
  /**
   * Plugins whose `<plugin id>.enabled` site switch is stored off.
   * Their site hooks and per-site jobs do not run. Absent means the switch was not loaded.
   */
  disabledPluginIds?: ReadonlySet<string>;
  /**
   * Plugin ids active on the installation's main site. Their `{ network: true }`
   * hook handlers run on this site too. Absent outside a site request.
   */
  networkPluginIds?: ReadonlySet<string>;
}

const storage = new AsyncLocalStorage<TenantRequestContext>();

export function getTenantContext(): TenantRequestContext | undefined {
  return storage.getStore();
}

const LOOPBACK_HOST = /^(?:localhost|127\.0\.0\.1|[a-z0-9-]+(?:\.[a-z0-9-]+)*\.localhost)$/i;

/** The port of a loopback `Host` header (`localhost:3000` → `3000`), else undefined. */
export function loopbackPort(hostname: string, hostHeader: string | undefined): string | undefined {
  if (!LOOPBACK_HOST.test(hostname) || !hostHeader) return undefined;
  const match = /:(\d{1,5})$/.exec(hostHeader.trim());
  const port = match?.[1];
  return port && Number(port) > 0 && Number(port) <= 65535 && port !== "80" ? port : undefined;
}

export function runWithTenant<T>(context: TenantRequestContext, fn: () => T): T {
  return storage.run(context, fn);
}
