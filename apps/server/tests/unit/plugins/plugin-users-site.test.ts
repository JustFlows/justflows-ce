// SPDX-License-Identifier: MIT

import { beforeEach, describe, expect, it, vi } from "vitest";
import { runWithTenant, type TenantRequestContext } from "../../../src/lib/tenancy/context.js";

/** Which site each users-admin call was made for. */
const sites: Array<{ call: string; siteId: string }> = [];
const user = { id: "u1", email: "dev@acme.example", username: "dev", displayName: "Dev", role: "subscriber", roles: ["subscriber"] };

vi.mock("../../../src/lib/auth/users-admin.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../src/lib/auth/users-admin.js")>();
  return {
    CreateUserSchema: actual.CreateUserSchema,
    createUser: async (input: { email: string; username: string; displayName?: string; role: string }, actor: { siteId: string }) => {
      sites.push({ call: "create", siteId: actor.siteId });
      return { status: 201, body: { id: "u2", email: input.email, username: input.username, displayName: input.displayName ?? input.username, role: input.role } };
    },
    getUserRoles: async (siteId: string) => {
      sites.push({ call: "get", siteId });
      return user;
    },
    findUserRoles: async (siteId: string) => {
      sites.push({ call: "find", siteId });
      return user;
    },
    searchUsers: async (siteId: string) => {
      sites.push({ call: "search", siteId });
      return [];
    },
    addAdditionalRole: async (siteId: string) => {
      sites.push({ call: "addRole", siteId });
      return { ok: true, user };
    },
    removeAdditionalRole: async (siteId: string) => {
      sites.push({ call: "removeRole", siteId });
      return { ok: true, user };
    },
  };
});
vi.mock("../../../src/lib/auth/mfa-policy.js", () => ({ secondFactorsOf: async () => ({ totp: false, passkeys: 1 }) }));

const { createPluginUsersApi } = await import("../../../src/lib/plugins/plugin-users.js");

/** The site that first loaded the shared plugin module, such as the platform root. */
const LOADER_SITE = "b8cf5f2e-5cc1-46b7-829a-d7b34fb28b0c";
const partnersSite: TenantRequestContext = {
  tenantId: "7b1f21b5-8650-4c6d-a48e-33e1f0bb5b40",
  siteId: "265dfc98-066f-4b2d-84b5-690a4cec450e",
  hostname: "partners.example",
  userMode: "isolated",
  databaseMode: "current",
  rootSite: false,
  activePluginIds: null,
};
const actor = { userId: "admin", role: "administrator" };

beforeEach(() => {
  sites.length = 0;
});

describe("plugin users site", () => {
  it("reads, creates, and changes accounts on the request's site, not the site that loaded the plugin", async () => {
    const users = createPluginUsersApi("justflows.example", LOADER_SITE);
    await runWithTenant(partnersSite, async () => {
      await users.get!("u1");
      await users.find!({ userId: "u1" });
      await users.search!({ query: "" });
      await users.secondFactors!("u1");
      await users.addRole!({ userId: "u1" }, "publisher", actor);
      await users.removeRole!({ userId: "u1" }, "publisher", actor);
      await users.create({ email: "new@acme.example", username: "newbie", displayName: "Newbie", password: "Correct-Horse-Battery-9!", role: "publisher" }, actor);
    });
    expect(sites.map((entry) => entry.call)).toEqual(["get", "find", "search", "find", "addRole", "removeRole", "create"]);
    expect(sites.every((entry) => entry.siteId === partnersSite.siteId)).toBe(true);
  });

  it("keeps the activated site for boot and background work", async () => {
    const users = createPluginUsersApi("justflows.example", LOADER_SITE);
    await users.get!("u1");
    expect(sites).toEqual([{ call: "get", siteId: LOADER_SITE }]);
  });
});
