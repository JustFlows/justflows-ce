// SPDX-License-Identifier: MIT

import { beforeEach, describe, expect, it, vi } from "vitest";

const calls: string[] = [];
const enqueueWebhookEvent = vi.fn(async (..._args: unknown[]) => {
  calls.push("webhook");
  return 1;
});
const dispatchAction = vi.fn(async (..._args: unknown[]) => {
  calls.push("plugins");
});

vi.mock("../../../src/lib/http/webhooks.js", () => ({ enqueueWebhookEvent }));
vi.mock("../../../src/lib/plugins/plugin-runtime.js", () => ({ getRuntimeHooks: () => ({ dispatchAction }) }));

const { emitAuthEvent } = await import("../../../src/lib/auth/sign-in.js");

describe("auth events", () => {
  beforeEach(() => {
    calls.length = 0;
    enqueueWebhookEvent.mockClear();
    dispatchAction.mockClear();
  });

  it("queues the documented webhook payload, then tells plugins with the SDK's AuthEvent", async () => {
    await emitAuthEvent("auth.login", { userId: "u1", email: "dev@acme.example", siteId: "s1" });
    expect(calls).toEqual(["webhook", "plugins"]);
    /** Webhooks get only what event-schemas.ts documents: no email. */
    expect(enqueueWebhookEvent).toHaveBeenCalledWith("auth.login", { userId: "u1", siteId: "s1" }, { siteId: "s1", source: "http" });
    /** Marked as queued so the core webhook listener does not send the email on. */
    expect(dispatchAction).toHaveBeenCalledWith(
      "auth.login",
      { userId: "u1", email: "dev@acme.example" },
      { siteId: "s1", source: "http", webhookQueued: true },
    );
  });

  it("still tells plugins when queueing the webhook fails, and never throws", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    enqueueWebhookEvent.mockRejectedValueOnce(new Error("no table"));
    dispatchAction.mockRejectedValueOnce(new Error("plugin broke"));
    await expect(emitAuthEvent("auth.logout", { userId: "u1", email: "dev@acme.example", siteId: "s1" })).resolves.toBeUndefined();
    expect(dispatchAction).toHaveBeenCalledWith("auth.logout", { userId: "u1", email: "dev@acme.example" }, expect.objectContaining({ webhookQueued: true }));
    expect(quiet).toHaveBeenCalledTimes(2);
    quiet.mockRestore();
  });
});
