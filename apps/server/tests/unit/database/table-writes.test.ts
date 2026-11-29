// SPDX-License-Identifier: MIT

import { describe, expect, it, vi } from "vitest";
import { notifyTableWrite, notifyTransaction, onTableWrite } from "../../../src/lib/database/table-writes.js";

describe("table write listeners", () => {
  it("fires for inserts, updates, and deletes on the named tables only", () => {
    const fn = vi.fn();
    onTableWrite(["site_domains", "sites"], fn);

    notifyTableWrite(["INSERT INTO site_domains (id) VALUES (?)"]);
    notifyTableWrite(["  update `sites` SET status = ?"]);
    notifyTableWrite(["DELETE FROM \"sites\" WHERE id = ?"]);
    expect(fn).toHaveBeenCalledTimes(3);

    fn.mockClear();
    notifyTableWrite(["UPDATE site_settings SET value = ?"]);
    notifyTableWrite(["SELECT * FROM sites"]);
    notifyTableWrite(["INSERT INTO sites_archive (id) VALUES (?)"]);
    notifyTableWrite([undefined]);
    expect(fn).not.toHaveBeenCalled();
  });

  it("fires every listener after a transaction and survives one that throws", () => {
    const broken = vi.fn(() => {
      throw new Error("boom");
    });
    const fn = vi.fn();
    onTableWrite(["tenants"], broken);
    onTableWrite(["plugins"], fn);

    expect(() => notifyTransaction()).not.toThrow();
    expect(broken).toHaveBeenCalled();
    expect(fn).toHaveBeenCalled();
  });
});
