// SPDX-License-Identifier: MIT

import { beforeEach, describe, expect, it, vi } from "vitest";

const state = {
  allowedBlocks: null as string[] | null,
  working: null as { blocks: unknown } | null,
};

vi.mock("../../../src/lib/content/content-types-db.js", () => ({
  getContentTypeBySlug: async () => ({ slug: "recipe", settings: { allowedBlocks: state.allowedBlocks } }),
}));

vi.mock("../../../src/lib/content/content-revisions.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../src/lib/content/content-revisions.js")>();
  return {
    ...actual,
    getWorkingRevision: async () => (state.working ? { id: "w" } : null),
    revisionToSnapshot: () => ({ blocks: state.working?.blocks }),
    rowToSnapshot: (row: Record<string, unknown>) => ({ blocks: row.blocks }),
  };
});

const { blockTypesIn, disallowedBlocksForWrite, blockNotAllowedBody } = await import("../../../src/lib/content/content-write.js");

const doc = (...types: Array<string | [string, string[]]>) => ({
  version: 1,
  blocks: types.map((entry, i) =>
    typeof entry === "string"
      ? { id: `b${i}`, type: entry, props: {} }
      : { id: `b${i}`, type: entry[0], props: {}, children: entry[1].map((child, j) => ({ id: `c${i}${j}`, type: child, props: {} })) },
  ),
});

beforeEach(() => {
  state.allowedBlocks = null;
  state.working = null;
});

describe("allowed blocks per content type", () => {
  it("finds nested block types", () => {
    expect([...blockTypesIn(doc("heading", ["section", ["paragraph", "image"]]))].sort()).toEqual(["heading", "image", "paragraph", "section"]);
  });

  it("allows everything when the type sets no list", async () => {
    expect(await disallowedBlocksForWrite(null, "recipe", doc("video"), "site-1")).toEqual([]);
  });

  it("refuses new block types outside the list, nested ones included", async () => {
    state.allowedBlocks = ["heading", "paragraph", "section"];
    expect(await disallowedBlocksForWrite(null, "recipe", doc("heading", ["section", ["video"]]), "site-1")).toEqual(["video"]);
    expect(blockNotAllowedBody(["video"])).toMatchObject({ code: "block_not_allowed", blocks: ["video"] });
  });

  it("keeps blocks the entry already had, so older entries still save", async () => {
    state.allowedBlocks = ["paragraph"];
    const row = { id: "e1", blocks: doc("paragraph", "video") };
    expect(await disallowedBlocksForWrite(row, "recipe", doc("video", "paragraph"), "site-1")).toEqual([]);
    expect(await disallowedBlocksForWrite(row, "recipe", doc("video", "gallery"), "site-1")).toEqual(["gallery"]);
  });

  it("compares against the unpublished draft when there is one", async () => {
    state.allowedBlocks = ["paragraph"];
    state.working = { blocks: doc("paragraph", "gallery") };
    const row = { id: "e1", blocks: doc("paragraph") };
    expect(await disallowedBlocksForWrite(row, "recipe", doc("gallery"), "site-1")).toEqual([]);
  });

  it("ignores writes that do not touch blocks", async () => {
    state.allowedBlocks = ["paragraph"];
    expect(await disallowedBlocksForWrite({ id: "e1" }, "recipe", undefined, "site-1")).toEqual([]);
  });
});
