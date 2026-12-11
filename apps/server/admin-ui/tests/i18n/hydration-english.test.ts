// SPDX-License-Identifier: MIT
import { afterEach, describe, expect, it } from "vitest";
import { hydrationNeedsEmbeddedEnglish } from "../../src/i18n/I18nProvider";
import { setAdminSsrPayload, type SerializedResponse } from "../../src/ssr-data";

const ok = (body: unknown): SerializedResponse => ({ status: 200, statusText: "OK", headers: {}, body: JSON.stringify(body) });
const payload = (responses: Record<string, SerializedResponse>) => ({ url: "/admin", locale: "nl", adminBasePath: "/admin", responses });

describe("hydrationNeedsEmbeddedEnglish", () => {
  afterEach(() => setAdminSsrPayload(null));

  it("loads the bundled English first when the page arrived without the English catalog", () => {
    setAdminSsrPayload(payload({ "/api/i18n/nl": ok({ messages: {} }) }));
    expect(hydrationNeedsEmbeddedEnglish()).toBe(true);
  });

  it("treats a failed catalog prefetch as missing", () => {
    setAdminSsrPayload(payload({ "/api/i18n/en": { status: 503, statusText: "", headers: {}, body: "" } }));
    expect(hydrationNeedsEmbeddedEnglish()).toBe(true);
  });

  it("hydrates at once when the English catalog is embedded", () => {
    setAdminSsrPayload(payload({ "/api/i18n/en": ok({ messages: {} }) }));
    expect(hydrationNeedsEmbeddedEnglish()).toBe(false);
  });

  it("has nothing to wait for on a page the server did not render", () => {
    expect(hydrationNeedsEmbeddedEnglish()).toBe(false);
  });
});
