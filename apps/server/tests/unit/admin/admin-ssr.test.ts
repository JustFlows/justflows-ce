// SPDX-License-Identifier: MIT

import { describe, expect, it } from "vitest";
import { adminPrefetchPaths, applyAdminCollapseAttributes, applyAdminNavAttribute, applyAdminThemeAttribute, serializeAdminSsrData, ssrPrefetchHost } from "../../../src/lib/admin/admin-ssr.js";

describe("admin SSR", () => {
  it("prefetches shared and route data for the content screen", () => {
    const paths = adminPrefetchPaths("/admin/content");
    expect(paths).toContain("/api/site/identity");
    expect(paths).toContain("/api/updates");
    expect(paths).toContain("/api/plugins/admin-menu");
    expect(paths).toContain("/api/preferences");
    expect(paths).toContain("/api/i18n/en");
    expect(paths).toContain("/api/i18n/nl");
    for (const locale of ["pl", "uk", "ru"]) {
      expect(paths).toContain(`/api/i18n/${locale}`);
    }
    expect(paths).toContain("/api/languages");
    expect(paths).toContain("/api/settings");
    expect(paths).toContain("/api/content-types");
    expect(paths).not.toContain("/api/content");
  });

  it("prefetches dynamic editor and plugin settings paths", () => {
    expect(adminPrefetchPaths("/admin/content/abc")).toContain("/api/content/abc");
    expect(adminPrefetchPaths("/admin/plugins/demo/settings")).toContain("/api/plugins/demo/settings");
    expect(adminPrefetchPaths("/admin/platform/sites/site-a")).toContain("/api/platform/sites/site-a");
    expect(adminPrefetchPaths("/admin/platform/sites/site-a/users")).toContain("/api/platform/sites/site-a/users");
    expect(adminPrefetchPaths("/admin/themes/customize?preview=1")).toContain("/api/site/identity?preview=1");
  });

  it("prefetches languages for the menus screen so content can be scoped later", () => {
    const paths = adminPrefetchPaths("/admin/menus");
    expect(paths).toContain("/api/menus");
    expect(paths).toContain("/api/languages");
    expect(paths).toContain("/api/content-types");
    expect(paths).not.toContain("/api/content?type=page&status=published&limit=100");
  });

  it("prefetches as the browser host, not the loopback address", () => {
    expect(ssrPrefetchHost("demo.localhost", "demo.localhost:3000")).toBe("demo.localhost:3000");
    expect(ssrPrefetchHost("example.com", "example.com")).toBe("example.com");
    expect(ssrPrefetchHost("", undefined)).toBe("127.0.0.1");
  });

  it("cannot break out of the embedded JSON script", () => {
    const serialized = serializeAdminSsrData({ value: "</script><script>alert(1)</script>\u2028" });
    expect(serialized).not.toContain("<");
    expect(serialized).not.toContain("\u2028");
    expect(JSON.parse(serialized)).toEqual({ value: "</script><script>alert(1)</script>\u2028" });
  });

  it("puts only a known admin theme on <html>", () => {
    const template = '<!DOCTYPE html>\n<html lang="en">\n<head></head></html>';
    expect(applyAdminThemeAttribute(template, "dark")).toContain('<html data-jf-theme="dark" lang="en">');
    expect(applyAdminThemeAttribute(template, "light")).toContain('<html data-jf-theme="light" lang="en">');
    expect(applyAdminThemeAttribute(template, "system")).toBe(template);
    expect(applyAdminThemeAttribute(template, '"><script>')).toBe(template);
    expect(applyAdminThemeAttribute(template, undefined)).toBe(template);
  });

  it("marks <html> only when the sidebar is collapsed", () => {
    const template = '<!DOCTYPE html>\n<html lang="en">\n<head></head></html>';
    expect(applyAdminNavAttribute(template, "collapsed")).toContain('<html data-jf-nav="collapsed" lang="en">');
    expect(applyAdminNavAttribute(applyAdminThemeAttribute(template, "dark"), "collapsed")).toContain('<html data-jf-nav="collapsed" data-jf-theme="dark" lang="en">');
    expect(applyAdminNavAttribute(template, '"><script>')).toBe(template);
    expect(applyAdminNavAttribute(template, undefined)).toBe(template);
  });

  it("marks each collapsed menu on <html> independently", () => {
    const template = '<!DOCTYPE html>\n<html lang="en">\n<head></head></html>';
    expect(applyAdminCollapseAttributes(template, { jf_admin_settings_nav: "collapsed" })).toContain('<html data-jf-settings-nav="collapsed" lang="en">');
    const both = applyAdminCollapseAttributes(template, { jf_admin_nav: "collapsed", jf_admin_settings_nav: "collapsed" });
    expect(both).toContain('data-jf-nav="collapsed"');
    expect(both).toContain('data-jf-settings-nav="collapsed"');
    expect(applyAdminCollapseAttributes(template, { jf_admin_settings_nav: "x" })).toBe(template);
    expect(applyAdminCollapseAttributes(template, undefined)).toBe(template);
  });
});
