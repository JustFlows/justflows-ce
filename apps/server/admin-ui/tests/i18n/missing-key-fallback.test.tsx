// SPDX-License-Identifier: MIT
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => vi.unstubAllGlobals());

describe("a key the server's catalog lacks", () => {
  it("loads the English the admin ships with and shows it instead of the raw key", async () => {
    /** A fresh module, so the bundled English is not preloaded as the test setup does. */
    vi.resetModules();
    const { I18nProvider, useT } = await import("../../src/i18n/I18nProvider");
    function Label() {
      const { t } = useT();
      return <span>{t("entry.settings")}</span>;
    }
    /** A server still running older catalogs than this admin build. */
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ messages: { common: { save: "Save" } } }) }) as Response));
    render(
      <I18nProvider>
        <Label />
      </I18nProvider>,
    );
    expect(await screen.findByText("Settings")).toBeInTheDocument();
    expect(screen.queryByText("entry.settings")).toBeNull();
  });
});
