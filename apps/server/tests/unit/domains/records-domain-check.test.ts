import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  rows: [] as Array<Record<string, unknown>>,
  events: [] as string[],
  attach: vi.fn(),
  detach: vi.fn(),
  issue: vi.fn(),
}));

vi.mock("../../../src/lib/database/db.js", () => {
  const client = {
    query: async (sql: string, params: unknown[] = []) => {
      if (sql.includes("FROM site_domains WHERE parent_id = ?"))
        return m.rows.filter((row) => row.parent_id === params[0]);
      if (sql.includes("FROM site_domains WHERE hostname = ?"))
        return m.rows.filter((row) => row.hostname === params[0]);
      return [];
    },
    run: async (sql: string, params: unknown[] = []) => {
      if (sql.startsWith("INSERT INTO site_domains")) {
        const [id, siteId, hostname, verified, isPrimary, createdAt, parentId, provider] = params;
        m.rows.push({
          id,
          site_id: siteId,
          hostname,
          kind: "custom",
          verified,
          is_primary: isPrimary,
          created_at: createdAt,
          status: "pending",
          connect_mode: "records",
          verification_token: null,
          parent_id: parentId,
          provider,
          tls_status: "none",
          check_failures: 0,
        });
        return;
      }
      if (sql.includes("UPDATE site_domains SET status = ?")) {
        const [status, verified, tls, error, failures] = params;
        const id = params[params.length - 1];
        const row = m.rows.find((item) => item.id === id);
        if (row) Object.assign(row, { status, verified, tls_status: tls, last_error: error, check_failures: failures });
      }
    },
  };
  return { getControlDb: async () => client };
});

vi.mock("../../../src/lib/security/site-origin-csp.js", () => ({ invalidateSiteOriginCsp: () => undefined }));

vi.mock("../../../src/lib/plugins/plugin-runtime.js", () => ({
  getRuntimeHooks: () => ({
    dispatchAction: async (name: string) => {
      m.events.push(name);
    },
    dispatchGate: async () => undefined,
  }),
}));

const { advanceDomain } = await import("../../../src/lib/domains/custom-domains.js");
const { defaultDomainSettings } = await import("../../../src/lib/domains/domain-settings.js");
const { manualDomainProvider } = await import("../../../src/lib/domains/providers/index.js");
const { challengeName, challengeValue } = await import("../../../src/lib/domains/dns-check.js");
type DnsResolver = import("../../../src/lib/domains/dns-check.js").DnsResolver;

const settings = {
  ...defaultDomainSettings(),
  enabled: true,
  provider: "bunny" as const,
  cnameTarget: "sites.b-cdn.net",
  apexAddresses: [] as string[],
};
/** DNS-records domains go through the operator's proxy instead of the pull zone. */
const proxied = { ...settings, apexAddresses: ["203.0.113.10"], proxyHostname: "connect.justflows.com" };

const provider = {
  ...manualDomainProvider,
  id: "bunny" as const,
  attachHostname: m.attach,
  detachHostname: m.detach,
  issueCertificate: m.issue,
  edgeAddresses: async () => ["198.51.100.50", "2001:db8::50"],
};

function resolver(records: { cname?: Record<string, string[]>; a?: Record<string, string[]> }): DnsResolver {
  const none = () => Promise.reject(Object.assign(new Error("ENODATA"), { code: "ENODATA" }));
  return {
    resolveTxt: (name) =>
      name === challengeName("example.com") ? Promise.resolve([[challengeValue("tok")]]) : none(),
    resolveCname: (name) => (records.cname?.[name] ? Promise.resolve(records.cname[name]!) : none()),
    resolve4: (name) => (records.a?.[name] ? Promise.resolve(records.a[name]!) : none()),
    resolve6: () => none(),
    resolveNs: () => none(),
  };
}

const parentId = "11111111-1111-4111-8111-111111111111";
const wwwId = "22222222-2222-4222-8222-222222222222";
const base = {
  site_id: "site",
  kind: "custom",
  verified: false,
  is_primary: false,
  status: "pending",
  connect_mode: "records",
  dns_zone_id: null,
  provider: "bunny",
  tls_status: "none",
  last_error: null,
  check_failures: 0,
  checked_at: null,
  verified_at: null,
  ownership_proven_at: null,
  provider_attached_at: null,
  created_at: "2026-12-11 10:00:00",
};

function parentRow() {
  return m.rows.find((row) => row.id === parentId)! as never;
}

beforeEach(() => {
  m.events = [];
  m.attach.mockReset().mockResolvedValue(undefined);
  m.detach.mockReset().mockResolvedValue(undefined);
  /** Bunny issues a certificate only for a hostname whose DNS reaches it. */
  m.issue.mockReset().mockImplementation(async (hostname: string) =>
    hostname === "www.example.com" ? "issued" : "pending",
  );
  m.rows = [
    { ...base, id: parentId, hostname: "example.com", verification_token: "tok", parent_id: null },
    { ...base, id: wwwId, hostname: "www.example.com", verification_token: null, parent_id: parentId },
  ];
});

describe("records-mode check through the operator's proxy", () => {
  it("connects www. by its CNAME to the proxy and never adds anything to the pull zone", async () => {
    const status = await advanceDomain(
      parentRow(),
      proxied,
      provider,
      resolver({ a: { "example.com": ["203.0.113.10"] }, cname: { "www.example.com": ["connect.justflows.com."] } }),
    );
    expect(status).toBe("active");
    expect(m.rows.map((row) => [row.hostname, row.status, row.tls_status])).toEqual([
      ["example.com", "active", "external"],
      ["www.example.com", "active", "external"],
    ]);
    expect(m.attach).not.toHaveBeenCalled();
    expect(m.issue).not.toHaveBeenCalled();
  });

  it("does not take a pull zone hostname for a name that still points at the CDN", async () => {
    await advanceDomain(
      parentRow(),
      proxied,
      provider,
      resolver({ cname: { "www.example.com": ["sites.b-cdn.net"] } }),
    );
    expect(m.attach).not.toHaveBeenCalled();
    expect(m.rows[1]).toMatchObject({
      status: "pending",
      last_error: "www.example.com does not point at connect.justflows.com yet.",
    });
    expect(m.rows[0]).toMatchObject({ last_error: "example.com does not point at 203.0.113.10 yet." });
  });

  it("keeps a domain that went live on the CDN before the proxy existed", async () => {
    for (const row of m.rows)
      Object.assign(row, { status: "active", verified: true, tls_status: "issued", provider_attached_at: "2026-12-01 10:00:00" });
    await advanceDomain(
      parentRow(),
      proxied,
      provider,
      resolver({ cname: { "www.example.com": ["sites.b-cdn.net"] }, a: { "example.com": ["198.51.100.50"] } }),
    );
    expect(m.rows.map((row) => [row.status, row.check_failures])).toEqual([
      ["active", 0],
      ["active", 0],
    ]);
    expect(m.detach).not.toHaveBeenCalled();
  });
});

describe("records-mode check of a bare domain and its www.", () => {
  it("serves www. while the bare domain waits for DNS its host cannot publish", async () => {
    const status = await advanceDomain(
      parentRow(),
      settings,
      provider,
      resolver({ cname: { "www.example.com": ["sites.b-cdn.net"] } }),
    );
    expect(status).toBe("active");
    const [apex, www] = m.rows;
    expect(www).toMatchObject({ status: "active", verified: true, tls_status: "issued" });
    expect(apex).toMatchObject({ status: "pending", verified: true });
    expect(m.events).toEqual(["domain.activated"]);
    /** Each hostname uses a pull zone slot: one whose DNS does not reach the CDN is never added. */
    expect(m.attach.mock.calls.map((call) => call[0])).toEqual(["www.example.com"]);
  });

  it("connects a flattened ALIAS that lands on any published CDN edge address", async () => {
    await advanceDomain(
      parentRow(),
      settings,
      provider,
      resolver({ a: { "example.com": ["198.51.100.50"], "sites.b-cdn.net": ["198.51.100.1"] } }),
    );
    expect(m.attach).toHaveBeenCalledWith("example.com");
  });

  it("takes a hostname that never went live off the provider", async () => {
    Object.assign(m.rows[0]!, { provider_attached_at: "2026-12-11 10:05:00", tls_status: "pending" });
    await advanceDomain(parentRow(), settings, provider, resolver({}));
    expect(m.detach).toHaveBeenCalledWith("example.com");
    expect(m.rows[0]).toMatchObject({ status: "pending", tls_status: "none" });
  });

  it("keeps an active hostname at the provider while its DNS briefly fails", async () => {
    Object.assign(m.rows[0]!, { provider_attached_at: "2026-12-11 10:05:00", status: "active", verified: true, tls_status: "issued" });
    await advanceDomain(parentRow(), settings, provider, resolver({}));
    expect(m.detach).not.toHaveBeenCalled();
    expect(m.rows[0]).toMatchObject({ status: "active", check_failures: 1 });
  });

  it("serves a bare domain on the operator's addresses without the CDN", async () => {
    await advanceDomain(
      parentRow(),
      proxied,
      provider,
      resolver({ a: { "example.com": ["203.0.113.10"] } }),
    );
    expect(m.rows[0]).toMatchObject({ status: "active", verified: true, tls_status: "external" });
    expect(m.attach).not.toHaveBeenCalledWith("example.com");
  });

  it("serves nothing until the TXT record proves ownership", async () => {
    const withoutTxt = resolver({ cname: { "www.example.com": ["sites.b-cdn.net"] } });
    const status = await advanceDomain(parentRow(), settings, provider, {
      ...withoutTxt,
      resolveTxt: () => Promise.reject(Object.assign(new Error("ENODATA"), { code: "ENODATA" })),
    });
    expect(status).toBe("pending");
    expect(m.rows.every((row) => row.status === "pending" && row.verified === false)).toBe(true);
    expect(m.attach).not.toHaveBeenCalled();
    expect(m.events).toEqual([]);
  });

  it("adds www. to a bare domain connected before it got one", async () => {
    m.rows = m.rows.filter((row) => row.id === parentId);
    await advanceDomain(
      parentRow(),
      settings,
      provider,
      resolver({ cname: { "www.example.com": ["sites.b-cdn.net"] } }),
    );
    const added = m.rows.find((row) => row.hostname === "www.example.com");
    expect(added).toMatchObject({ parent_id: parentId, connect_mode: "records", status: "active" });
  });

  it("leaves www. alone when another website holds it", async () => {
    m.rows = [
      m.rows[0]!,
      { ...base, id: wwwId, site_id: "other", hostname: "www.example.com", verification_token: null, parent_id: null },
    ];
    await advanceDomain(parentRow(), settings, provider, resolver({}));
    expect(m.rows.filter((row) => row.hostname === "www.example.com")).toHaveLength(1);
  });
});
