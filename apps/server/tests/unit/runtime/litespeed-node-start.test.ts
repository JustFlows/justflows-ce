// SPDX-License-Identifier: MIT
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { startedByLsnode } from "../../../src/lib/runtime/litespeed-runtime.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../..");

/**
 * Stands in for LiteSpeed's `lsnode.js`: titles the process, replaces
 * listen() the way lsnode points it at its socket, then require()s the
 * startup file. The stub reports the call and exits before anything binds.
 */
/**
 * Which marker the child printed. server.js may log first (on an install that
 * is not set up yet it prints the installation token), so only the marker counts.
 */
function loadUnder(title: string, env: Record<string, string> = {}): "listen" | "no-listen" | string {
  const script = `
    process.title = ${JSON.stringify(title)};
    const http = require("http");
    http.Server.prototype.listen = function () { process.stdout.write("\\n<<jf:listen>>\\n"); process.exit(0); };
    require(${JSON.stringify(path.join(ROOT, "server.js"))});
    process.stdout.write("\\n<<jf:no-listen>>\\n");
    process.exit(0);
  `;
  const result = spawnSync(process.execPath, ["-e", script], {
    cwd: ROOT,
    encoding: "utf8",
    env: { PATH: process.env.PATH ?? "", JF_EAGER_BOOT: "0", ...env },
    timeout: 20_000,
  });
  return /<<jf:(listen|no-listen)>>/.exec(result.stdout)?.[1] ?? `no marker: ${result.stdout}${result.stderr}`;
}

describe("server.js under LiteSpeed's Node runtime", () => {
  it("listens when lsnode.js loads it with require()", () => {
    expect(loadUnder("lsnode:/home/site/justflows/")).toBe("listen");
  });

  it("listens when only LSNODE_ variables show the runtime", () => {
    expect(loadUnder("node", { LSNODE_ROOT: "/home/site/justflows" })).toBe("listen");
  });

  it("does not listen when another program require()s it", () => {
    expect(loadUnder("node")).toBe("no-listen");
  });
});

describe("startedByLsnode", () => {
  it("reads the process title and LSNODE_ variables", () => {
    expect(startedByLsnode({}, "lsnode:/app")).toBe(true);
    expect(startedByLsnode({ LSNODE_STARTUP_FILE: "server.js" }, "node")).toBe(true);
    expect(startedByLsnode({ LSNODE_ROOT: "" }, "node")).toBe(false);
    expect(startedByLsnode({}, "node")).toBe(false);
  });
});
