// SPDX-License-Identifier: MIT
"use strict";

/**
 * First-run install token (Node builtins only).
 *
 * Root `server.js` must mint this before the Express app boots, so shared-hosting
 * File Manager shows `install-token/TOKEN.txt` as soon as Node starts.
 * Keep the file format in sync with apps/server/src/lib/installation/install-token.ts.
 */

const fs = require("node:fs");
const path = require("node:path");
const { randomBytes, timingSafeEqual } = require("node:crypto");

const TOKEN_DIR = "install-token";
const TOKEN_FILE = "TOKEN.txt";

/** Denies the whole directory on Apache 2.2 and 2.4. */
const HTACCESS = `# Justflows install token — never serve this over HTTP.
<IfModule mod_authz_core.c>
  Require all denied
</IfModule>
<IfModule !mod_authz_core.c>
  Order allow,deny
  Deny from all
</IfModule>
`;

let cached = null;

function installTokenRequired() {
  return true;
}

function installTokenDir(root) {
  return path.join(root, TOKEN_DIR);
}

function installTokenFile(root) {
  return path.join(installTokenDir(root), TOKEN_FILE);
}

function installTokenFileExists(root) {
  return fs.existsSync(installTokenFile(root));
}

function fileBody(token) {
  return `Justflows — installation token
==============================

  ${token}

Copy the line above into the setup page in your browser to finish installing.

Why this exists: until setup finishes, anyone who can reach this site could
claim it and become its administrator. This file proves the install is being
run by whoever controls the files — you.

Justflows deletes this folder automatically once setup completes. If you
abandon the install, delete it yourself.
`;
}

function ensureInstallToken(root, env = process.env) {
  const configured = (env.JUSTFLOWS_INSTALL_TOKEN ?? "").trim();
  if (configured) return configured;
  if (cached) return cached;

  const file = installTokenFile(root);
  try {
    const existing = fs.readFileSync(file, "utf8").match(/^\s{2}([A-Za-z0-9_-]{16,})\s*$/m);
    if (existing?.[1]) {
      cached = existing[1];
      return cached;
    }
  } catch {
    // No file yet — fall through and mint one.
  }

  const token = randomBytes(24).toString("base64url");
  cached = token;

  try {
    const dir = installTokenDir(root);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, ".htaccess"), HTACCESS, "utf8");
    fs.writeFileSync(file, fileBody(token), { encoding: "utf8", mode: 0o600 });
    fs.chmodSync(file, 0o600);
    console.log(
      `\n[justflows] Installation token: ${token}\n` +
        `[justflows] Also saved to ${TOKEN_DIR}/${TOKEN_FILE} — open it over FTP or your host's File Manager.\n`,
    );
  } catch (err) {
    console.error(
      `[justflows] Could not write ${TOKEN_DIR}/${TOKEN_FILE} (${String(err)}).\n` +
        `[justflows] Installation token: ${token}`,
    );
  }

  return token;
}

function clearInstallToken(root) {
  cached = null;
  try {
    fs.rmSync(installTokenDir(root), { recursive: true, force: true });
  } catch {
    // Best effort — a leftover token is inert once STATE=INSTALLED.
  }
}

function resetInstallTokenCache() {
  cached = null;
}

/**
 * Loopback callers are exempt from the token, exactly as in POST /api/install:
 * reaching the port from the machine itself already implies local access.
 *
 * Lives here rather than only in the TypeScript wrapper because root server.js
 * handles /api/bootstrap before Express exists, and the two gates must agree on
 * what counts as local.
 */
function isLoopbackAddress(ip) {
  if (!ip) return false;
  const addr = String(ip).replace(/^::ffff:/, "");
  return addr === "127.0.0.1" || addr === "::1" || addr.startsWith("127.");
}

/**
 * The client address of a request before Express exists, as Express itself
 * finds it: walk X-Forwarded-For from the right, starting at the TCP peer,
 * and stop at the first address that is not a trusted proxy. A client cannot
 * pick its address by sending its own X-Forwarded-For, since a proxy appends
 * the real one to the right of whatever the client sent.
 *
 * `trustProxy` is TRUST_PROXY. Loopback is trusted unless it is `false`;
 * explicit addresses are trusted when they match exactly. Subnets and named
 * ranges other than `loopback` are not matched here, so such a proxy counts
 * as the client: the caller then has to quote the install token.
 */
function forwardedClientAddress(direct, forwarded, trustProxy) {
  const peer = direct || "unknown";
  const raw = String(trustProxy ?? "loopback").trim();
  if (raw === "" || raw === "false" || raw === "0") return peer;
  const listed = new Set(
    raw
      .split(",")
      .map((item) => item.trim().replace(/^::ffff:/, ""))
      .filter((item) => item && item !== "loopback" && item !== "true" && !/^\d+$/.test(item)),
  );
  const trusted = (ip) => isLoopbackAddress(ip) || listed.has(String(ip).replace(/^::ffff:/, ""));
  if (!trusted(peer)) return peer;
  const hops = typeof forwarded === "string" ? forwarded.split(",").map((item) => item.trim()).filter(Boolean) : [];
  let address = peer;
  for (let i = hops.length - 1; i >= 0; i -= 1) {
    address = hops[i];
    if (!trusted(address)) return address;
  }
  return address;
}

/** Constant-time comparison against the active token. */
function tokenMatches(supplied, root) {
  if (typeof supplied !== "string" || !supplied) return false;
  const expected = Buffer.from(ensureInstallToken(root));
  const given = Buffer.from(supplied);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

/** Read the token from the header the wizard sends, or a JSON body field. */
function tokenFromRequest(req, body) {
  const header = req.headers?.["x-justflows-install-token"];
  if (typeof header === "string" && header.trim()) return header.trim();
  if (body && typeof body.token === "string" && body.token.trim()) return body.token.trim();
  return "";
}

module.exports = {
  TOKEN_DIR,
  TOKEN_FILE,
  installTokenRequired,
  installTokenDir,
  installTokenFile,
  installTokenFileExists,
  ensureInstallToken,
  clearInstallToken,
  resetInstallTokenCache,
  isLoopbackAddress,
  forwardedClientAddress,
  tokenMatches,
  tokenFromRequest,
};
