import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  rows: [] as Array<Record<string, unknown>>,
  events: [] as string[],
  attach: vi.fn(),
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
  apexAddresses: ["203.0.113.10"],
};

const provider = {
  ...manualDomainProvider,
  id: "bunny" as const,
  attachHostname: m.attach,
  issueCertificate: m.issue,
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
  /** Bunny issues a certificate only for a hostname whose DNS reaches it. */
  m.issue.mockReset().mockImplementation(async (hostname: string) =>
    hostname === "www.example.com" ? "issued" : "pending",
  );
  m.rows = [
    { ...base, id: parentId, hostname: "example.com", verification_token: "tok", parent_id: null },
    { ...base, id: wwwId, hostname: "www.example.com", verification_token: null, parent_id: parentId },
  ];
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
  });

  it("serves a bare domain on the operator's addresses without the CDN", async () => {
    await advanceDomain(
      parentRow(),
      settings,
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
