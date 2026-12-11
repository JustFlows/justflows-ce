import { describe, expect, it } from "vitest";
import {
  cleanCustomHostname,
  dnsInstructions,
  dueForCheck,
  validateRecordInput,
} from "../../../src/lib/domains/custom-domains.js";
import { defaultDomainSettings } from "../../../src/lib/domains/domain-settings.js";
import { primaryRedirectHost, type HostRecord } from "../../../src/lib/tenancy/host.js";

describe("custom hostname input", () => {
  it("accepts a domain or a pasted URL", () => {
    expect(cleanCustomHostname("https://Shop.Example.com/path", "justflows.com")).toEqual({
      ok: true,
      hostname: "shop.example.com",
    });
    expect(cleanCustomHostname("example.com.", "justflows.com")).toEqual({
      ok: true,
      hostname: "example.com",
    });
  });

  it("refuses platform addresses, IPs, and local names", () => {
    expect(cleanCustomHostname("my-site.justflows.com", "justflows.com").ok).toBe(false);
    expect(cleanCustomHostname("justflows.com", "justflows.com").ok).toBe(false);
    expect(cleanCustomHostname("203.0.113.10", "justflows.com").ok).toBe(false);
    expect(cleanCustomHostname("site.localhost", "justflows.com").ok).toBe(false);
    expect(cleanCustomHostname("nodot", "justflows.com").ok).toBe(false);
  });
});

describe("DNS instructions", () => {
  /** Bunny.net only: DNS-records domains CNAME to the pull zone. */
  const bunny = {
    ...defaultDomainSettings(),
    provider: "bunny" as const,
    cnameTarget: "justflows.b-cdn.net",
  };
  /** Bunny.net plus the operator's proxy: DNS-records domains go through the proxy. */
  const proxied = { ...bunny, apexAddresses: ["203.0.113.10", "2001:db8::10"], proxyHostname: "connect.justflows.com" };
  const record = (hostname: string, parent_id: string | null = null) => ({
    hostname,
    connect_mode: "records",
    verification_token: parent_id ? null : "t1",
    parent_id,
  });
  const brief = (list: Array<{ type: string; name: string; value: string }>) =>
    list.map((item) => `${item.type} ${item.name} ${item.value}`);

  it("asks for a TXT challenge and a CNAME to the pull zone on a subdomain", () => {
    expect(dnsInstructions(record("shop.example.com"), bunny)).toEqual([
      { type: "TXT", name: "_justflows.shop.example.com", value: "justflows-verify=t1", purpose: "verify" },
      { type: "CNAME", name: "shop.example.com", value: "justflows.b-cdn.net", purpose: "route" },
    ]);
  });

  it("offers ALIAS on a bare domain, and a CNAME on its www., without a proxy", () => {
    expect(brief(dnsInstructions(record("example.com"), bunny))).toEqual([
      "TXT _justflows.example.com justflows-verify=t1",
      "ALIAS example.com justflows.b-cdn.net",
    ]);
    expect(brief(dnsInstructions(record("www.example.com", "p"), bunny))).toEqual([
      "CNAME www.example.com justflows.b-cdn.net",
    ]);
  });

  it("points DNS-records domains at the proxy: A/AAAA on the bare domain, CNAME elsewhere", () => {
    expect(brief(dnsInstructions(record("example.com"), proxied))).toEqual([
      "TXT _justflows.example.com justflows-verify=t1",
      "A example.com 203.0.113.10",
      "AAAA example.com 2001:db8::10",
    ]);
    expect(dnsInstructions(record("example.com"), proxied)[1]?.option).toBe("address");
    expect(brief(dnsInstructions(record("www.example.com", "p"), proxied))).toEqual([
      "CNAME www.example.com connect.justflows.com",
    ]);
    expect(brief(dnsInstructions(record("shop.example.com"), proxied)).slice(1)).toEqual([
      "CNAME shop.example.com connect.justflows.com",
    ]);
  });

  it("uses the proxy's addresses on www. when it has no hostname", () => {
    expect(brief(dnsInstructions(record("www.example.com", "p"), { ...proxied, proxyHostname: "" }))).toEqual([
      "A www.example.com 203.0.113.10",
      "AAAA www.example.com 2001:db8::10",
    ]);
  });

  it("gives a nameservers-mode www. no records of its own", () => {
    expect(dnsInstructions({ ...record("www.example.com", "p"), connect_mode: "nameservers" }, proxied)).toEqual([]);
  });

  it("lists Bunny's nameservers unless the platform has its own", () => {
    const row = { hostname: "example.com", connect_mode: "nameservers", verification_token: null, parent_id: null };
    expect(dnsInstructions(row, proxied).map((item) => item.value)).toEqual(["kiki.bunny.net", "coco.bunny.net"]);
    expect(
      dnsInstructions(row, { ...proxied, nameservers: ["ns1.justflows.com", "ns2.justflows.com"] }).map(
        (item) => item.value,
      ),
    ).toEqual(["ns1.justflows.com", "ns2.justflows.com"]);
  });
});

describe("zone record input", () => {
  it("accepts an MX record and defaults its priority", () => {
    expect(validateRecordInput({ type: "MX", name: "@", value: "mx.mail.example" })).toEqual({
      ok: true,
      record: { type: "MX", name: "", value: "mx.mail.example", ttl: 3600, priority: 10 },
    });
  });

  it("refuses a CNAME on the apex, the reserved challenge name, and unknown types", () => {
    expect(validateRecordInput({ type: "CNAME", name: "", value: "other.example" }).ok).toBe(false);
    expect(validateRecordInput({ type: "TXT", name: "_justflows", value: "x" }).ok).toBe(false);
    expect(validateRecordInput({ type: "NS", name: "sub", value: "ns.example" }).ok).toBe(false);
    expect(validateRecordInput({ type: "A", name: "www", value: "not-an-ip" }).ok).toBe(false);
  });
});

describe("check schedule", () => {
  const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
  it("checks pending domains often and active ones rarely", () => {
    expect(dueForCheck({ status: "pending", checked_at: null })).toBe(true);
    expect(dueForCheck({ status: "pending", checked_at: ago(60_000) })).toBe(false);
    expect(dueForCheck({ status: "pending", checked_at: ago(5 * 60_000) })).toBe(true);
    expect(dueForCheck({ status: "active", checked_at: ago(60 * 60_000) })).toBe(false);
    expect(dueForCheck({ status: "active", checked_at: ago(7 * 60 * 60_000) })).toBe(true);
  });
});

describe("primary domain redirect", () => {
  const record: HostRecord = {
    hostname: "my-site.justflows.com",
    siteId: "s",
    tenantId: "t",
    siteStatus: "active",
    tenantStatus: "active",
    userMode: "isolated",
    databaseMode: "current",
    databaseChoice: "inherit",
    primaryHostname: "example.com",
    primaryCustom: true,
  };
  const ask = (overrides: Partial<Parameters<typeof primaryRedirectHost>[0]> = {}) =>
    primaryRedirectHost({
      record,
      viaLoopback: false,
      method: "GET",
      path: "/blog/hello",
      adminBase: "/admin",
      ...overrides,
    });

  it("sends a public page to the custom primary domain", () => {
    expect(ask()).toBe("example.com");
  });

  it("keeps admin, API, uploads, and a custom admin path on the address used", () => {
    expect(ask({ path: "/admin/settings" })).toBeNull();
    expect(ask({ path: "/api/content" })).toBeNull();
    expect(ask({ path: "/uploads/s/a.png" })).toBeNull();
    expect(ask({ path: "/backstage", adminBase: "/backstage" })).toBeNull();
  });

  it("does nothing for a POST, on the primary itself, or when the primary is the platform's", () => {
    expect(ask({ method: "POST" })).toBeNull();
    expect(ask({ record: { ...record, hostname: "example.com" } })).toBeNull();
    expect(ask({ record: { ...record, primaryCustom: false } })).toBeNull();
  });

  it("leaves a static-export crawl on the host it fetched", () => {
    expect(ask({ staticExport: true, path: "/" })).toBeNull();
  });

  it("leaves an editor preview on the address the admin framed", () => {
    expect(ask({ preview: true, path: "/" })).toBeNull();
    expect(ask({ preview: true, path: "/theme.css" })).toBeNull();
  });
});
