// SPDX-License-Identifier: MIT
import { describe, expect, it } from "vitest";
import config from "../vite.config";

type RenderBuiltUrl = (filename: string, context: { hostType: "js" | "css" | "html" }) => unknown;

describe("admin build URLs", () => {
  const renderBuiltUrl = (config as { experimental?: { renderBuiltUrl?: RenderBuiltUrl } }).experimental?.renderBuiltUrl;

  it("makes script and stylesheet URLs relative, so chunks load from the admin path once", () => {
    expect(renderBuiltUrl?.("assets/PlatformPage-abc12345.js", { hostType: "js" })).toEqual({ relative: true });
    expect(renderBuiltUrl?.("assets/inter-abc12345.woff2", { hostType: "css" })).toEqual({ relative: true });
  });

  it("leaves index.html on /assets/, which the server rewrites to the admin path", () => {
    expect(renderBuiltUrl?.("assets/index-abc12345.js", { hostType: "html" })).toBeUndefined();
  });
});
