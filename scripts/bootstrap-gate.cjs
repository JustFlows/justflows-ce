// SPDX-License-Identifier: MIT
"use strict";

const fs = require("node:fs");
const path = require("node:path");

function isInstalled(root, env = process.env) {
  if (env.STATE === "INSTALLED") return true;
  try {
    const contents = fs.readFileSync(path.join(root, ".env"), "utf8");
    const installed = contents.split("\n").some((line) => line.trim() === "STATE=INSTALLED");
    if (installed) env.STATE = "INSTALLED";
    return installed;
  } catch {
    return false;
  }
}

function isGitCheckout(root) {
  return fs.existsSync(path.join(root, ".git"));
}

function indexHtmlPath(root) {
  return path.join(root, "index.html");
}

function bootstrapPageEnabled(root, env = process.env) {
  return !isInstalled(root, env) && fs.existsSync(indexHtmlPath(root));
}

function bootstrapSpawnAllowed(root, env = process.env) {
  return bootstrapPageEnabled(root, env) && !isGitCheckout(root);
}

function depsReady(root) {
  const express = path.join(root, "node_modules", "express");
  const core = path.join(root, "node_modules", "@justflows", "core");
  const admin = path.join(root, "apps/server/admin-ui/dist/client/index.html");
  const adminSsr = path.join(root, "apps/server/admin-ui/dist/server/entry-server.js");
  const bundle = path.join(root, "apps/server/dist/server.bundle.mjs");
  const plain = path.join(root, "apps/server/dist/server.js");
  const hasServer = fs.existsSync(bundle) || fs.existsSync(plain);
  // The production bundle inlines @justflows/*; unbundled dist still needs the
  // workspace package on disk.
  const hasWorkspace = fs.existsSync(core) || fs.existsSync(bundle);
  return (
    fs.existsSync(express) &&
    fs.existsSync(admin) &&
    fs.existsSync(adminSsr) &&
    hasServer &&
    hasWorkspace
  );
}

function statusFile(root) {
  return path.join(root, "tmp", "bootstrap-status.json");
}

function logFile(root) {
  return path.join(root, "tmp", "bootstrap.log");
}

function readStatus(root) {
  try {
    return JSON.parse(fs.readFileSync(statusFile(root), "utf8"));
  } catch {
    return null;
  }
}

function pidAlive(pid) {
  if (!pid || typeof pid !== "number") return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function jobStatus(root) {
  const job = readStatus(root);
  if (!job) return { status: "idle" };
  if (job.status === "running" && !job.pid) {
    const started = Date.parse(job.startedAt || "");
    if (Number.isFinite(started) && Date.now() - started > 30_000) {
      return { ...job, status: "error", error: "Setup did not start. You can try again." };
    }
  }
  if (job.status === "running" && job.pid && !pidAlive(job.pid)) {
    return { ...job, status: "error", error: "Setup was interrupted. You can try again." };
  }
  return job;
}

function readLogTail(root, maxBytes = 64 * 1024) {
  const file = logFile(root);
  let fd;
  try {
    fd = fs.openSync(file, "r");
    const stat = fs.fstatSync(fd);
    const start = Math.max(0, stat.size - maxBytes);
    const buf = Buffer.alloc(stat.size - start);
    fs.readSync(fd, buf, 0, buf.length, start);
    return buf.toString("utf8");
  } catch {
    return "";
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {
        // already closed or never usable
      }
    }
  }
}

function writeStatus(root, patch) {
  const dir = path.join(root, "tmp");
  fs.mkdirSync(dir, { recursive: true });
  const current = readStatus(root) ?? {};
  fs.writeFileSync(statusFile(root), `${JSON.stringify({ ...current, ...patch }, null, 2)}\n`);
}

function removeBootstrapIndex(root, env = process.env) {
  if (isGitCheckout(root)) return false;
  if (!isInstalled(root, env) && env.JF_FORCE_REMOVE_BOOTSTRAP !== "1") {
    // Keep the first-run page until the site is actually installed,
    // unless an explicit force flag is set (used by tests).
    return false;
  }
  const target = indexHtmlPath(root);
  try {
    if (fs.existsSync(target)) {
      fs.unlinkSync(target);
      return true;
    }
  } catch (err) {
    console.warn("[justflows] Could not remove bootstrap index.html:", err);
  }
  return false;
}

/**
 * The body `/api/updates/status` answers with while the full app is still
 * starting: which plugin it is waiting on, read from the app module once it
 * has been imported. Only the phase, a plugin id and a whole number of
 * seconds go out, never an error text or a path.
 */
function bootStatusBody(appModule) {
  let progress = { phase: "starting" };
  if (appModule && typeof appModule.pluginBootProgress === "function") {
    try {
      const raw = appModule.pluginBootProgress() || {};
      const phase = ["starting", "plugins", "ready"].includes(raw.phase) ? raw.phase : "starting";
      progress = { phase };
      if (typeof raw.pluginId === "string" && /^[a-z0-9][a-z0-9._-]{0,127}$/i.test(raw.pluginId)) progress.pluginId = raw.pluginId;
      if (Number.isFinite(raw.seconds) && raw.seconds >= 0) progress.seconds = Math.floor(raw.seconds);
    } catch {
      progress = { phase: "starting" };
    }
  }
  return { ok: false, error: "starting", boot: progress };
}

/**
 * Whether the bootstrap wrapper sends the admin client for this path itself.
 * Only before install: once installed, `/install` goes to the full app, whose
 * install guard redirects it to the admin path, and `/login` renders in the
 * site's theme. Serving the setup page after install left it reachable on
 * every installed site.
 */
function servesSetupClient(pathname, installed) {
  return !installed && (pathname === "/install" || pathname === "/login");
}

/**
 * Cache-Control for the responses the wrapper sends while install state can
 * change: the setup page and `/api/healthz`. A CDN that caches responses
 * without the header kept serving the setup page and an old install state.
 */
const NO_STORE = "no-store";

module.exports = {
  NO_STORE,
  servesSetupClient,
  bootStatusBody,
  isInstalled,
  isGitCheckout,
  indexHtmlPath,
  bootstrapPageEnabled,
  bootstrapSpawnAllowed,
  depsReady,
  jobStatus,
  readLogTail,
  writeStatus,
  removeBootstrapIndex,
  statusFile,
  logFile,
};
