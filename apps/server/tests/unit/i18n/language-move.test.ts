// SPDX-License-Identifier: MIT

import { beforeEach, describe, expect, it, vi } from "vitest";

const transaction = vi.fn();
vi.mock("../../../src/lib/database/db.js", () => ({
  getDb: async () => ({ transaction }),
}));

const languages = [
  { id: "l-en", code: "en", name: "English", nativeName: "English", isDefault: true, isActive: true, sortOrder: 0 },
  { id: "l-us", code: "en-US", name: "English (US)", nativeName: "English (US)", isDefault: false, isActive: true, sortOrder: 1 },
];
vi.mock("../../../src/lib/i18n/languages-db.js", () => ({
  listLanguages: async () => languages,
  deleteLanguage: vi.fn(),
  setDefaultLanguage: vi.fn(),
  updateLanguage: vi.fn(),
}));

const { moveLocaleKey, replaceLocaleInList, moveMenuItemLocales, moveLanguageContent, LanguageMoveError } = await import(
  "../../../src/lib/i18n/language-move.js"
);

describe("moveLocaleKey", () => {
  it("renames the source key when the target is free", () => {
    const map: Record<string, unknown> = { en: { title: "Hi" }, nl: { title: "Hoi" } };
    expect(moveLocaleKey(map, "en", "en-US")).toBe("moved");
    expect(map).toEqual({ "en-US": { title: "Hi" }, nl: { title: "Hoi" } });
  });

  it("keeps both keys and reports a conflict when the target is already set", () => {
    const map: Record<string, unknown> = { en: 1, "en-US": 2 };
    expect(moveLocaleKey(map, "en", "en-US")).toBe("conflict");
    expect(map).toEqual({ en: 1, "en-US": 2 });
  });

  it("ignores maps without the source key and non-objects", () => {
    expect(moveLocaleKey({ nl: 1 }, "en", "en-US")).toBeNull();
    expect(moveLocaleKey(null, "en", "en-US")).toBeNull();
    expect(moveLocaleKey(["en"], "en", "en-US")).toBeNull();
  });
});

describe("replaceLocaleInList", () => {
  it("replaces in place and drops a duplicate target", () => {
    expect(replaceLocaleInList(["nl", "en", "de"], "en", "en-US")).toEqual(["nl", "en-US", "de"]);
    expect(replaceLocaleInList(["en-US", "en"], "en", "en-US")).toEqual(["en-US"]);
  });

  it("returns null when there is nothing to change", () => {
    expect(replaceLocaleInList(["nl"], "en", "en-US")).toBeNull();
    expect(replaceLocaleInList(undefined, "en", "en-US")).toBeNull();
  });
});

describe("moveMenuItemLocales", () => {
  it("rewrites visibility.locales at every depth", () => {
    const items = [
      { id: "1", visibility: { locales: ["en"] }, children: [{ id: "2", visibility: { locales: ["nl", "en"] } }] },
      { id: "3", visibility: { auth: "guest" } },
    ];
    expect(moveMenuItemLocales(items, "en", "en-US")).toBe(true);
    expect(items[0]!.visibility.locales).toEqual(["en-US"]);
    expect(items[0]!.children![0]!.visibility.locales).toEqual(["nl", "en-US"]);
    expect(items[1]!.visibility).toEqual({ auth: "guest" });
  });

  it("reports no change for menus without the source locale", () => {
    expect(moveMenuItemLocales([{ id: "1", visibility: { locales: ["nl"] } }], "en", "en-US")).toBe(false);
    expect(moveMenuItemLocales(null, "en", "en-US")).toBe(false);
  });
});

describe("moveLanguageContent input checks", () => {
  beforeEach(() => {
    transaction.mockReset();
  });

  it.each([
    [{ from: "en", to: "en" }, "Choose two different languages"],
    [{ from: "e", to: "en-US" }, "Invalid locale code"],
    [{ from: "fr", to: "en-US" }, "Language fr is not set up on this site"],
    [{ from: "en", to: "de" }, "Language de is not set up on this site"],
  ])("refuses %j before touching the database", async (input, message) => {
    await expect(moveLanguageContent("s1", input)).rejects.toThrow(LanguageMoveError);
    await expect(moveLanguageContent("s1", input)).rejects.toThrow(message);
    expect(transaction).not.toHaveBeenCalled();
  });

  it("normalizes codes, so en_us matches en-US", async () => {
    transaction.mockImplementation(async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({ query: async () => [], run: async () => {} }),
    );
    const result = await moveLanguageContent("s1", { from: "EN", to: "en_us", dryRun: true });
    expect(result).toMatchObject({ from: "en", to: "en-US", dryRun: true, conflictCount: 0, sourceRemoved: false });
  });
});
