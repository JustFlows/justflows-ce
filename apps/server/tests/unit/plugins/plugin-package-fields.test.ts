// SPDX-License-Identifier: MIT

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { clearPackageFieldsCache, withPackageFields } from "../../../src/lib/plugins/plugin-package-fields.js";

const packageJson = {
  schemaVersion: 1,
  type: "plugin",
  id: "justflows.review",
  name: "Review",
  version: "1.0.0",
  publisher: "Justflows",
  license: "GPL-2.0-or-later",
  permissions: ["admin:extend", "platform:network"],
  workspacePanels: [{ id: "policy", title: { en: "Policy" }, app: "workspace" }],
  dashboardPanels: [{ id: "verify", title: { en: "Verify" }, app: "verify", placement: "top", network: true }],
  adminActions: [{ id: "review", label: { en: "Review" }, path: "queue" }],
};

describe("withPackageFields", () => {
  let dir: string;

  beforeEach(() => {
    clearPackageFieldsCache();
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "jf-package-fields-"));
    fs.writeFileSync(path.join(dir, "justflows.json"), JSON.stringify(packageJson));
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("fills a row installed before the installer kept cards from the package's justflows.json", () => {
    const row = { id: "justflows.review", installedPath: dir, permissions: packageJson.permissions };
    const out = withPackageFields(row);
    expect(out.workspacePanels).toEqual(packageJson.workspacePanels);
    expect(out.dashboardPanels).toEqual(packageJson.dashboardPanels);
    expect(out.adminActions).toEqual([{ id: "review", label: { en: "Review" }, path: "/admin/plugins/justflows.review/queue" }]);
    expect(out.installedPath).toBe(dir);
  });

  it("leaves a row that already has any of the fields alone", () => {
    const row = { id: "justflows.review", installedPath: dir, workspacePanels: [] };
    expect(withPackageFields(row)).toBe(row);
  });

  it("leaves a developer checkout or a row without a package alone", () => {
    const row = { id: "justflows.review", bundledPath: dir };
    expect(withPackageFields(row)).toBe(row);
  });

  it("reads each install folder once", () => {
    withPackageFields({ installedPath: dir });
    fs.rmSync(path.join(dir, "justflows.json"));
    expect(withPackageFields({ installedPath: dir }).dashboardPanels).toEqual(packageJson.dashboardPanels);
  });

  it("adds nothing from a package that fails validation", () => {
    fs.writeFileSync(path.join(dir, "justflows.json"), JSON.stringify({ ...packageJson, version: "not-semver" }));
    const row = { installedPath: dir };
    expect(withPackageFields(row)).toBe(row);
  });
});
