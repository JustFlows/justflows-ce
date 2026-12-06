// SPDX-License-Identifier: MIT
import { afterEach, describe, expect, it } from "vitest";
import { prefetchedAnswers, withLocale } from "../../src/lib/use-plugin-route-answers";
import { setAdminSsrPayload } from "../../src/ssr-data";

afterEach(() => setAdminSsrPayload(null));

const ok = (body: unknown) => ({ status: 200, statusText: "OK", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

describe("plugin route answers from the server render", () => {
  it("reads each URL's prefetched answer under the admin language", () => {
    setAdminSsrPayload({
      url: "/admin",
      locale: "nl",
      adminBasePath: "/admin",
      responses: {
        [withLocale("/api/store/badge", "nl")]: ok({ count: 3 }),
        [withLocale("/api/desk/visibility", "nl")]: ok({ visible: false }),
        "/api/store/other": ok({ count: 9 }),
      },
    });
    const read = (body: unknown) => {
      const count = (body as { count?: unknown }).count;
      return typeof count === "number" ? String(count) : null;
    };
    expect(prefetchedAnswers(["/api/store/badge", "/api/desk/visibility", "/api/store/other"], "nl", read)).toEqual({
      "/api/store/badge": "3",
    });
  });

  it("ignores a refused prefetch and starts empty without a payload", () => {
    setAdminSsrPayload({
      url: "/admin",
      locale: "en",
      adminBasePath: "/admin",
      responses: { [withLocale("/api/store/badge", "en")]: { ...ok({ count: 3 }), status: 403 } },
    });
    expect(prefetchedAnswers(["/api/store/badge"], "en", () => "x")).toEqual({});
    setAdminSsrPayload(null);
    expect(prefetchedAnswers(["/api/store/badge"], "en", () => "x")).toEqual({});
  });
});
