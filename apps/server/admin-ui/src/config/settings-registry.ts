// SPDX-License-Identifier: MIT
import { navLabel, type NavDomain, type NavItem } from "./admin-nav";

/**
 * The Settings page's groups and the settings people search for. The admin
 * menu keeps its four settings sections (system, users, security, tools),
 * which plugins file pages into and access rules use; this file only decides
 * how the Settings page shows and finds them.
 */

export type SettingsGroupId = "general" | "domains" | "languages" | "emails" | "people" | "security" | "backups" | "tools" | "developer";

/** Groups in the order the Settings page lists them. */
export const SETTINGS_GROUPS: ReadonlyArray<{ id: SettingsGroupId; labelKey: string; icon: string }> = [
  { id: "general", labelKey: "settings.groups.general", icon: "settings" },
  { id: "domains", labelKey: "settings.groups.domains", icon: "link" },
  { id: "languages", labelKey: "settings.groups.languages", icon: "globe" },
  { id: "emails", labelKey: "settings.groups.emails", icon: "mail" },
  { id: "people", labelKey: "settings.groups.people", icon: "users" },
  { id: "security", labelKey: "settings.groups.security", icon: "shield" },
  { id: "backups", labelKey: "settings.groups.backups", icon: "refresh" },
  { id: "tools", labelKey: "settings.groups.tools", icon: "wrench" },
  { id: "developer", labelKey: "settings.groups.developer", icon: "code" },
];

/** The group of each core settings page. */
const PAGE_GROUP: Record<string, SettingsGroupId> = {
  "/admin/settings": "general",
  "/admin/settings/ai": "general",
  "/admin/settings/placeholders": "general",
  "/admin/settings/pwa": "general",
  "/admin/settings/domains": "domains",
  "/admin/redirects": "domains",
  "/admin/settings/permalinks": "domains",
  "/admin/languages": "languages",
  "/admin/emails": "emails",
  "/admin/users": "people",
  "/admin/users/me": "people",
  "/admin/data-requests": "people",
  "/admin/security": "security",
  "/admin/security/sign-in": "security",
  "/admin/security/passkeys": "security",
  "/admin/security/admin-path": "security",
  "/admin/security/audit": "security",
  "/admin/security/header-grade": "security",
  "/admin/security/integrity": "security",
  "/admin/security/web-server": "security",
  "/admin/security/advanced": "security",
  "/admin/tools": "tools",
  "/admin/backups": "backups",
  "/admin/updates": "backups",
  "/admin/settings/api": "developer",
  "/admin/webhooks": "developer",
  "/admin/security/headers": "developer",
  "/admin/security/custom-code": "developer",
  "/admin/settings/cdn": "developer",
  "/admin/settings/storage": "developer",
  "/admin/health": "developer",
};

/** Inside Settings, pages whose menu name would read "Settings" use the page's own title. */
const PAGE_LABEL: Record<string, string> = { "/admin/settings": "settings.pageTitle" };

/** A settings page's name on the Settings page and in search. */
export function settingsPageLabel(t: (key: string) => string, item: NavItem, locale?: string): string {
  const key = PAGE_LABEL[item.to];
  return key ? t(key) : navLabel(t, item, locale);
}

/** Where a page a plugin files under a settings section lands. */
const SECTION_GROUP: Record<string, SettingsGroupId> = { system: "general", users: "people", security: "security", tools: "tools" };

/** The group a settings page shows in. */
export function settingsGroupOf(item: NavItem, section: NavDomain): SettingsGroupId {
  return PAGE_GROUP[item.to] ?? SECTION_GROUP[section.slug] ?? "general";
}

/** One group with its pages, for the pages this user may open. Empty groups are left out. */
export interface SettingsGroup {
  id: SettingsGroupId;
  labelKey: string;
  icon: string;
  items: NavItem[];
}

/** Sort the given settings sections' pages into the Settings page's groups, in menu order within each. */
export function groupSettingsPages(sections: readonly NavDomain[]): SettingsGroup[] {
  const byGroup = new Map<SettingsGroupId, NavItem[]>();
  for (const section of sections) {
    for (const item of section.items) {
      const id = settingsGroupOf(item, section);
      byGroup.set(id, [...(byGroup.get(id) ?? []), item]);
    }
  }
  return SETTINGS_GROUPS.filter((group) => byGroup.has(group.id)).map((group) => ({ ...group, items: byGroup.get(group.id)! }));
}

/**
 * One setting people may search for: its title (a label the page already
 * shows), the page and field it lives on, and other words for it. Keywords
 * are `settings.find.<id>` in each admin language, comma separated.
 */
export interface SettingEntry {
  id: string;
  path: string;
  /** The field's element id on that page, focused after opening it. */
  field?: string;
  titleKey: string;
}

export const SETTING_ENTRIES: readonly SettingEntry[] = [
  { id: "siteTitle", path: "/admin/settings", field: "jf-site-name", titleKey: "settings.general.siteTitleLabel" },
  { id: "tagline", path: "/admin/settings", field: "jf-tagline", titleKey: "settings.general.taglineLabel" },
  { id: "siteIcon", path: "/admin/settings", field: "jf-site-icon", titleKey: "settings.general.siteIconLabel" },
  { id: "adminEmail", path: "/admin/settings", field: "jf-admin-email", titleKey: "settings.general.adminEmailLabel" },
  { id: "outgoingMail", path: "/admin/settings", field: "jf-mail-transport", titleKey: "settings.mail.title" },
  { id: "incomingMail", path: "/admin/settings", titleKey: "settings.mail.incomingTitle" },
  { id: "defaultRole", path: "/admin/settings", field: "jf-default-role", titleKey: "settings.membership.defaultRoleLabel" },
  { id: "siteLanguage", path: "/admin/settings", field: "jf-site-language", titleKey: "settings.locale.siteLanguageLabel" },
  { id: "timezone", path: "/admin/settings", field: "jf-tz", titleKey: "settings.locale.timezoneLabel" },
  { id: "weekStart", path: "/admin/settings", field: "jf-week-start", titleKey: "settings.datetime.weekStartLabel" },
  { id: "siteLive", path: "/admin/settings", titleKey: "settings.visibility.siteLiveLabel" },
  { id: "maintenance", path: "/admin/settings", field: "jf-maintenance-heading", titleKey: "settings.visibility.maintenanceModeLabel" },
  { id: "errorPage", path: "/admin/settings", field: "jf-error500-heading", titleKey: "settings.errorPages.serverErrorTitle" },
  { id: "searchEngines", path: "/admin/settings", titleKey: "settings.searchEngines.discourageLabel" },
  { id: "justflowsNews", path: "/admin/settings", field: "jf-justflows-news", titleKey: "settings.justflowsNews.label" },
  { id: "postsPerPage", path: "/admin/settings", field: "jf-ppp", titleKey: "settings.reading.postsPerPageLabel" },
  { id: "trash", path: "/admin/settings", field: "jf-trash-retention", titleKey: "settings.trash.retentionLabel" },
  { id: "comments", path: "/admin/settings", field: "jf-c-close", titleKey: "settings.discussion.closeAfterLabel" },
  { id: "captcha", path: "/admin/settings", field: "jf-c-captcha", titleKey: "settings.discussion.captchaLabel" },
  { id: "ai", path: "/admin/settings/ai", titleKey: "nav.ai" },
  { id: "twoStep", path: "/admin/security/sign-in", titleKey: "security.signIn.mfa.title" },
  { id: "sso", path: "/admin/security/sign-in", titleKey: "security.signIn.providers.title" },
  { id: "saml", path: "/admin/security/sign-in", titleKey: "security.signIn.saml.title" },
  { id: "passkeys", path: "/admin/security/passkeys", field: "passkey-default-mode", titleKey: "security.passkeys.title" },
  { id: "adminAddress", path: "/admin/security/admin-path", field: "admin-path", titleKey: "security.adminPath.address.title" },
  { id: "auditLog", path: "/admin/security/audit", titleKey: "nav.securityAudit" },
  { id: "domains", path: "/admin/settings/domains", titleKey: "nav.siteDomains" },
  { id: "redirects", path: "/admin/redirects", titleKey: "nav.redirects" },
  { id: "permalinks", path: "/admin/settings/permalinks", titleKey: "nav.permalinks" },
  { id: "languages", path: "/admin/languages", titleKey: "nav.languages" },
  { id: "emailTemplates", path: "/admin/emails", titleKey: "nav.emails" },
  { id: "users", path: "/admin/users", titleKey: "nav.users" },
  { id: "account", path: "/admin/users/me", titleKey: "nav.usersAccount" },
  { id: "dataRequests", path: "/admin/data-requests", titleKey: "nav.dataRequests" },
  { id: "backups", path: "/admin/backups", titleKey: "tools.backup.title" },
  { id: "performance", path: "/admin/tools", titleKey: "tools.performance.title" },
  { id: "responsiveImages", path: "/admin/tools", titleKey: "tools.responsiveImages.title" },
  { id: "staticExport", path: "/admin/tools", titleKey: "tools.staticExport.title" },
  { id: "updates", path: "/admin/updates", titleKey: "nav.updates" },
  { id: "apiKeys", path: "/admin/settings/api", titleKey: "nav.apiKeys" },
  { id: "webhooks", path: "/admin/webhooks", titleKey: "nav.webhooks" },
  { id: "customCode", path: "/admin/security/custom-code", titleKey: "nav.securityCustomCode" },
  { id: "headers", path: "/admin/security/headers", titleKey: "nav.securityHeaders" },
  { id: "storage", path: "/admin/settings/storage", titleKey: "nav.storage" },
  { id: "cdn", path: "/admin/settings/cdn", titleKey: "nav.cdn" },
  { id: "siteUrl", path: "/admin/settings", field: "jf-site-url", titleKey: "settings.general.siteUrlLabel" },
  { id: "commentDepth", path: "/admin/settings", field: "jf-c-depth", titleKey: "settings.discussion.maxDepthLabel" },
  { id: "commentLength", path: "/admin/settings", field: "jf-c-max", titleKey: "settings.discussion.maxLengthLabel" },
  { id: "commentsPerPage", path: "/admin/settings", field: "jf-c-page", titleKey: "settings.discussion.pageSizeLabel" },
  { id: "captchaScore", path: "/admin/settings", field: "jf-c-score", titleKey: "settings.discussion.minScoreLabel" },
  { id: "spamHold", path: "/admin/settings", field: "jf-c-hold", titleKey: "settings.spam.holdThresholdLabel" },
  { id: "spamReject", path: "/admin/settings", field: "jf-c-reject", titleKey: "settings.spam.rejectThresholdLabel" },
  { id: "spamTiming", path: "/admin/settings", field: "jf-c-render-age", titleKey: "settings.spam.minRenderAgeLabel" },
  { id: "spamLinks", path: "/admin/settings", field: "jf-c-links", titleKey: "settings.spam.linkThresholdLabel" },
  { id: "spamRetention", path: "/admin/settings", field: "jf-c-retention", titleKey: "settings.spam.retentionLabel" },
  { id: "mailFromName", path: "/admin/settings", field: "jf-mail-from-name", titleKey: "settings.mail.fromNameLabel" },
  { id: "replyTo", path: "/admin/settings", field: "jf-mail-reply-to", titleKey: "settings.mail.replyToLabel" },
  { id: "envelopeSender", path: "/admin/settings", field: "jf-mail-envelope", titleKey: "settings.mail.envelopeSenderLabel" },
  { id: "mailRate", path: "/admin/settings", field: "jf-mail-rate", titleKey: "settings.mail.rateLabel" },
  { id: "deleteWebsite", path: "/admin/settings", field: "jf-delete-hostname", titleKey: "settings.deleteWebsite.title" },
  { id: "aiLimit", path: "/admin/settings/ai", field: "jf-ai-limit", titleKey: "ai.settings.dailyLimit" },
  { id: "pwa", path: "/admin/settings/pwa", titleKey: "nav.pwa" },
  { id: "placeholders", path: "/admin/settings/placeholders", titleKey: "placeholders.title" },
  { id: "health", path: "/admin/health", titleKey: "nav.health" },
  { id: "headerGrade", path: "/admin/security/header-grade", titleKey: "nav.securityOverview" },
  { id: "integrity", path: "/admin/security/integrity", titleKey: "nav.securityIntegrity" },
  { id: "webServer", path: "/admin/security/web-server", titleKey: "nav.securityWebServer" },
];

/** The element id of a field on a plugin's Settings page, so search can open it at that field. */
export function pluginSettingFieldId(key: string): string {
  return `jf-ps-${key.replace(/[^A-Za-z0-9-]/g, "-")}`;
}

/** A plugin's setting as search shows it: "Plugins › Shop", opening its Settings page at the field. */
export function pluginSettingHit(
  entry: { pluginId: string; pluginName: string; key: string; label: string },
  pluginsLabel: string,
): { key: string; title: string; where: string; to: string } {
  return {
    key: `plugin-setting:${entry.pluginId}:${entry.key}`,
    title: entry.label,
    where: `${pluginsLabel} › ${entry.pluginName}`,
    to: `/admin/plugins/${entry.pluginId}/settings#${pluginSettingFieldId(entry.key)}`,
  };
}
