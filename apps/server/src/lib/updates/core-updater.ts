import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { getJfRoot } from "../runtime/jf-root.js";
import { resolveNpmBin } from "../runtime/node-bin.js";
import { requestAppRestart, SERVER_RELAUNCH_ENV, serverRelaunchEnv } from "../runtime/app-restart.js";
import { assertCoreUpdateIsTrusted } from "../extensions/package-trust.js";
import { assertInPlaceCoreUpdatesAllowed, coreUpdateMode, CORE_UPDATES_IMAGE_MESSAGE } from "./core-update-mode.js";
import { extractZipSafely, readZipPackageVersion, resolvePathUnderRoot } from "../security/safe-zip.js";
import {
  acquireLock,
  appendUpdateLog,
  clearLock,
  clearUpdateJob,
  initUpdateStatus,
  patchUpdateStatus,
  readUpdateStatus,
  stagingDir as updatesStagingDir,
  writeUpdateJob,
  type UpdateJob,
  type UpdatePhase,
  type UpdateStatus,
  type UpdateStep,
} from "./core-update-status.js";

export type { UpdateStep } from "./core-update-status.js";

const MAX_ZIP_BYTES = 200 * 1024 * 1024; // 200 MB

/**
 * Top-level entries a core update never touches — runtime state, secrets,
 * and directories where an operator can drop content of their own directly
 * next to what the core ships. `themes/`, `plugins/` and `css-providers/`
 * are the ones without a separate "-installed" split (unlike
 * `packages-installed/` and `css-providers-installed/`, which keep
 * npm-managed dependencies out of the way of anything hand-authored): a
 * bundled theme/plugin/provider and a site's own custom one live in the
 * same directory, so syncing it against the new package the way core code
 * is synced could delete a site's installed theme or plugin. Files the new
 * package ships inside an existing bundled CSS provider are still copied:
 * see {@link isBundledCssProviderFile}.
 */
const PRESERVE_TOP_LEVEL = new Set([
  ".env",
  ".env.local",
  ".env.production",
  "uploads",
  "packages-installed",
  ".updates",
  "node_modules",
  "node_modules.pnpm-hidden",
  "themes",
  "plugins",
  "css-providers",
  "css-providers-installed",
  "install-token",
  "tmp",
  "data",
  "static-export",
  "static-export-sites",
  "storage",
  ".hosting-backup",
  ".git",
]);

/** Loose root-level files a release never ships and must never delete. */
const PRESERVE_ROOT_FILE_PATTERNS = [
  /^\.env\..+$/,
  /\.(pem|key|crt|p12|pfx)$/,
  /\.(db|db-journal|sqlite|sqlite-journal|sqlite3|sqlite3-journal)$/,
];

/** Raised when a second update is requested while one is already running. */
export class UpdateInProgressError extends Error {
  code = "UPDATE_IN_PROGRESS" as const;
  constructor() {
    super("A core update is already running");
    this.name = "UpdateInProgressError";
  }
}

function runCommand(
  cmd: string,
  args: string[],
  cwd: string,
  timeoutMs = 15 * 60 * 1000,
): { ok: boolean; output: string } {
  const result = spawnSync(/* turbopackIgnore: true */ cmd, args, {
    cwd,
    encoding: "utf-8",
    timeout: timeoutMs,
    maxBuffer: 20 * 1024 * 1024,
    env: { ...process.env, NODE_ENV: process.env.NODE_ENV ?? "production" },
  });

  const output = [result.stdout, result.stderr, result.error?.message]
    .filter(Boolean)
    .join("\n")
    .trim();
  return { ok: result.status === 0 && !result.error, output };
}

/**
 * Install dependencies with the package manager the release was built with.
 * This repo is a pnpm workspace; running `npm install` at the root resolves the
 * whole monorepo against `package-lock.json` and, on a memory-limited Plesk
 * host, is a prime candidate for an OOM kill mid-update. Prefer pnpm, fall back
 * to npm only when pnpm is genuinely not on PATH.
 */
function runDependencyInstall(root: string): { ok: boolean; output: string; tool: string } {
  let installed: { ok: boolean; output: string; tool: string } | undefined;
  if (fs.existsSync(path.join(root, "pnpm-lock.yaml"))) {
    const pnpm = runCommand(
      "pnpm",
      ["install", "--frozen-lockfile", "--prod=false", "--ignore-scripts"],
      root,
    );
    if (pnpm.ok) installed = { ok: true, output: "Dependencies installed with pnpm", tool: "pnpm" };
    else if (!/ENOENT|not found|not recognized/i.test(pnpm.output)) {
      return { ok: false, output: pnpm.output, tool: "pnpm" };
    }
    // pnpm not available — fall through to npm.
  }
  if (!installed) {
    const npm = runCommand(
      resolveNpmBin(),
      ["install", "--ignore-scripts", "--no-audit", "--no-fund"],
      root,
    );
    installed = {
      ok: npm.ok,
      output: npm.ok ? "Dependencies installed with npm" : npm.output,
      tool: "npm",
    };
  }
  if (!installed.ok) return installed;

  // The lockfile often names sharp's platform packages without resolving them.
  // Install the binary for this machine before restart, or the new process
  // boots into the temporary error page.
  const script = path.join(root, "scripts", "ensure-sharp-runtime.js");
  if (!fs.existsSync(script)) return installed;
  const sharp = runCommand(process.execPath, [script], root, 5 * 60 * 1000);
  if (!sharp.ok) {
    return {
      ok: false,
      output: sharp.output || "Could not install the sharp binary for this system",
      tool: installed.tool,
    };
  }
  const note = sharp.output.trim();
  return note ? { ...installed, output: `${installed.output}. ${note}` } : installed;
}

async function walkFiles(dir: string, base = dir): Promise<string[]> {
  const entries = await fsp.readdir(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await walkFiles(full, base)));
    } else {
      files.push(path.relative(base, full));
    }
  }
  return files;
}

/** Run migrations from the just-copied dist, not this process's bundled modules. */
function runCopiedMigrations(root: string): { ok: boolean; output: string } {
  const entry = path.join(root, "apps/server/dist/lib/database/apply-pending-migrations-cli.js");
  if (!fs.existsSync(entry)) {
    return { ok: false, output: "Missing apps/server/dist/lib/database/apply-pending-migrations-cli.js" };
  }
  return runCommand(process.execPath, [entry], root, 5 * 60 * 1000);
}

/**
 * Top-level names an update must not replace or prune.
 *
 * `storage/` holds private files. A relative `PRIVATE_STORAGE_PATH` or
 * `STATIC_EXPORT_DIR` is added as well, so a custom folder inside the install
 * survives consecutive updates. Absolute paths live outside the tree already.
 */
function preservedTopLevelNames(): Set<string> {
  const names = new Set<string>(PRESERVE_TOP_LEVEL);
  for (const envName of ["PRIVATE_STORAGE_PATH", "STATIC_EXPORT_DIR"]) {
    const configured = process.env[envName]?.trim();
    if (!configured || path.isAbsolute(configured)) continue;
    const top = configured.split(/[\\/]/).filter(Boolean)[0];
    if (top && top !== "." && top !== "..") names.add(top);
  }
  return names;
}

/**
 * A file inside a bundled CSS provider the release itself ships.
 *
 * `css-providers/` stays preserved as a directory: a site's own provider
 * lives next to the bundled ones, and pruning the directory would delete it.
 * Skipping every file under it also left the lockfiles from 1.0 off existing
 * installs, so activating Tailwind, Pico, Bootstrap and the rest threw and
 * the public site answered 500. Copying only the files this package contains
 * refreshes those bundled providers and leaves any other folder alone.
 */
function isBundledCssProviderFile(relativePath: string): boolean {
  const segments = relativePath.split(path.sep);
  const name = segments[1] ?? "";
  return segments[0] === "css-providers" && segments.length > 2 && name !== "" && name !== "." && name !== "..";
}

function shouldPreserve(relativePath: string): boolean {
  const segments = relativePath.split(path.sep);
  const top = segments[0] ?? relativePath;
  if (top === "css-providers" && isBundledCssProviderFile(relativePath)) return false;
  if (preservedTopLevelNames().has(top)) return true;
  if (relativePath.startsWith(".updates" + path.sep)) return true;
  if (segments.length === 1 && PRESERVE_ROOT_FILE_PATTERNS.some((re) => re.test(top))) return true;
  return false;
}

/** Top-level names listed in the installed release's `core-integrity.json`, or null without one. */
function installedReleaseTopLevel(root: string): Set<string> | null {
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(root, "core-integrity.json"), "utf8")) as {
      files?: Array<{ path?: unknown }>;
    };
    if (!Array.isArray(manifest.files)) return null;
    const names = new Set<string>(["core-integrity.json"]);
    for (const file of manifest.files) {
      const top = typeof file.path === "string" ? file.path.split(/[\\/]/)[0] : "";
      if (top) names.add(top);
    }
    return names;
  } catch {
    return null;
  }
}

/**
 * The top-level entries a core update may back up, replace, prune and restore:
 * whatever the new package ships plus whatever the installed release shipped
 * (from its `core-integrity.json`). Anything else in the install root, such as
 * an operator's own backups or tooling, is not part of Justflows and is never
 * touched, so a file the app user cannot delete there can't break an update.
 * An install without a manifest (pre-manifest releases) keeps the old
 * behaviour of treating every unpreserved entry as core.
 */
async function ownedTopLevel(sourceRoot: string, root: string): Promise<Set<string> | null> {
  const installed = installedReleaseTopLevel(root);
  if (!installed) return null;
  const owned = new Set<string>(installed);
  for (const entry of await fsp.readdir(sourceRoot)) owned.add(entry);
  for (const name of [...owned]) {
    if (shouldPreserve(name)) owned.delete(name);
  }
  return owned;
}

function isOwned(owned: Set<string> | null, entry: string): boolean {
  return owned ? owned.has(entry) : !shouldPreserve(entry);
}

/** Snapshot replaceable core entries and dependencies before any live mutation. */
async function backupUpdateFiles(root: string, backup: string, owned: Set<string> | null): Promise<void> {
  await fsp.mkdir(backup, { recursive: true });
  for (const entry of await fsp.readdir(root)) {
    if (entry !== "node_modules" && !isOwned(owned, entry)) continue;
    await fsp.cp(path.join(root, entry), path.join(backup, entry), {
      recursive: true, verbatimSymlinks: true,
    });
  }
}

/** Restore the snapshot, including files pruned or dependencies changed by an update. */
async function restoreUpdateFiles(root: string, backup: string, owned: Set<string> | null): Promise<void> {
  for (const entry of await fsp.readdir(root)) {
    if (entry !== "node_modules" && !isOwned(owned, entry)) continue;
    await fsp.rm(path.join(root, entry), { recursive: true, force: true });
  }
  for (const entry of await fsp.readdir(backup)) {
    await fsp.cp(path.join(backup, entry), path.join(root, entry), {
      recursive: true, verbatimSymlinks: true,
    });
  }
}

async function copyUpdateFiles(sourceRoot: string, destRoot: string): Promise<number> {
  const files = await walkFiles(sourceRoot);
  let copied = 0;

  for (const rel of files) {
    if (shouldPreserve(rel)) continue;

    const dest = resolvePathUnderRoot(destRoot, rel);
    if (!dest) continue;

    const src = path.join(sourceRoot, rel);
    await fsp.mkdir(path.dirname(dest), { recursive: true });
    await fsp.copyFile(src, dest);
    copied++;
  }

  return copied;
}

/** Delete `dir` if walking it (post-prune) finds nothing left, recursing into now-empty children first. */
async function removeIfEmpty(dir: string): Promise<void> {
  let entries: string[];
  try {
    entries = await fsp.readdir(dir);
  } catch {
    return;
  }
  for (const name of entries) {
    const full = path.join(dir, name);
    const stat = await fsp.lstat(full).catch(() => null);
    if (stat?.isDirectory()) await removeIfEmpty(full);
  }
  try {
    if ((await fsp.readdir(dir)).length === 0) await fsp.rmdir(dir);
  } catch {
    // Not empty, or already gone — either way there's nothing to do.
  }
}

/**
 * Remove anything under `destRoot` the new package no longer ships — a file
 * a later release renamed or removed otherwise sits there forever, since
 * copyUpdateFiles only ever adds or overwrites (the domain-based module
 * reorg in v0.2.5 left the pre-reorg apps/server/dist/lib/** tree in place
 * this way).
 *
 * Walks `destRoot` top-level-entry by top-level-entry rather than as one
 * flat tree, so a {@link PRESERVE_TOP_LEVEL} entry — themes/, plugins/,
 * node_modules/, and the rest — is skipped without ever being descended
 * into: correctness for the ones holding custom content that must never be
 * touched, and performance for the potentially huge ones (node_modules/,
 * uploads/) that would otherwise be walked in full just to be filtered back
 * out file by file.
 */
async function pruneStaleFiles(
  sourceRoot: string,
  destRoot: string,
  owned: Set<string> | null,
): Promise<{ removed: number; skipped: number }> {
  let removed = 0;
  let skipped = 0;
  const sourceFiles = new Set(await walkFiles(sourceRoot));

  /**
   * A stale file is a leftover, not part of the new release, so one that
   * cannot be deleted (wrong owner, read-only mount) is skipped and reported
   * instead of failing an update whose new files are already in place.
   */
  const removeStale = async (abs: string): Promise<void> => {
    try {
      await fsp.rm(abs, { force: true });
      removed++;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== "EACCES" && code !== "EPERM" && code !== "EBUSY" && code !== "EROFS") throw err;
      skipped++;
    }
  };

  for (const entry of await fsp.readdir(destRoot, { withFileTypes: true })) {
    if (preservedTopLevelNames().has(entry.name)) continue;
    if (!isOwned(owned, entry.name)) continue;

    if (entry.isDirectory()) {
      const destTop = path.join(destRoot, entry.name);
      for (const rel of await walkFiles(destTop, destRoot)) {
        if (sourceFiles.has(rel)) continue;
        const abs = resolvePathUnderRoot(destRoot, rel);
        if (!abs) continue;
        await removeStale(abs);
      }
      await removeIfEmpty(destTop);
    } else {
      if (PRESERVE_ROOT_FILE_PATTERNS.some((re) => re.test(entry.name))) continue;
      if (sourceFiles.has(entry.name)) continue;
      const abs = resolvePathUnderRoot(destRoot, entry.name);
      if (!abs) continue;
      await removeStale(abs);
    }
  }

  return { removed, skipped };
}

function findExtractedRoot(extractDir: string): string {
  // Flat layout: files at archive root (current justflows.zip format).
  if (fs.existsSync(path.join(extractDir, "server.js"))) {
    return extractDir;
  }

  // Legacy layout: top-level folder (e.g. justflows/server.js).
  const entries = fs.readdirSync(extractDir, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name === "__MACOSX") continue;
    const candidate = path.join(extractDir, entry.name);
    if (fs.existsSync(path.join(candidate, "server.js"))) {
      return candidate;
    }
  }

  throw new Error("Invalid Justflows zip — expected server.js at archive root");
}

function validateUpdatePackage(
  sourceRoot: string,
): { ok: true; version: string } | { ok: false; detail: string } {
  const serverJs = path.join(sourceRoot, "server.js");
  const pkgPath = path.join(sourceRoot, "package.json");

  if (!fs.existsSync(serverJs)) {
    return { ok: false, detail: "Invalid update package — missing server.js" };
  }
  if (!fs.existsSync(pkgPath)) {
    return { ok: false, detail: "Invalid update package — missing package.json" };
  }

  try {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf-8")) as {
      name?: string;
      version?: string;
    };
    if (pkg.name && pkg.name !== "justflows") {
      return { ok: false, detail: `Invalid update package — unexpected name "${pkg.name}"` };
    }
    return { ok: true, version: pkg.version ?? "unknown" };
  } catch {
    return { ok: false, detail: "Invalid update package — unreadable package.json" };
  }
}

function readVersion(root: string): string {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf-8")) as {
      version?: string;
    };
    return pkg.version ?? "unknown";
  } catch {
    return "unknown";
  }
}

async function emitCoreUpdated(
  siteId: string | null | undefined,
  source: string,
  fromVersion: string,
  toVersion: string,
): Promise<void> {
  if (!siteId) return;
  try {
    const { getRuntimeHooks } = await import("../plugins/plugin-runtime.js");
    await getRuntimeHooks().dispatchAction(
      "core.updated",
      { fromVersion, toVersion, source },
      { siteId, source: "system" },
    );
  } catch (err) {
    console.error("[justflows] core.updated hook failed:", String(err).replace(/\n/g, " "));
  }
}

interface UpdateResult {
  ok: boolean;
  steps: UpdateStep[];
  currentVersion: string;
  newVersion: string;
  restartRequired: boolean;
  restarting: boolean;
  restartMethod?: string;
  restartTarget?: string;
}

const STEP_PHASE: Record<string, UpdatePhase> = {
  upload: "verifying",
  validate: "validating",
  signature: "verifying",
  extract: "extracting",
  copy: "copying",
  migrate: "migrating",
  "npm install": "installing",
  build: "building",
  restart: "restarting",
  complete: "done",
};

interface ApplyOptions {
  /** Operator HMAC made with JUSTFLOWS_UPDATE_SIGNING_KEY. */
  signature?: string;
  /** Official Justflows release signature (`justflows.zip.sig`, base64 Ed25519). */
  releaseSignature?: string;
  /** Remote path: the version the gateway said it was serving. */
  expectedVersion?: string;
  /** Caller already holds the update lock and initialised status (worker path). */
  assumeLocked?: boolean;
  /** Archive is already unpacked here — skip staging + extraction. */
  preExtractedDir?: string;
  siteId?: string | null;
  source?: "upload" | "remote" | "auto";
}

/**
 * Prepare a verified archive in staging, back up the running release, activate,
 * migrate, and request restart. Restore the previous files on activation failure. Every step is mirrored to
 * `.updates/status.json` so the admin UI can follow along and recover after a
 * page reload or a dropped connection.
 */
/** The refusal every in-place path returns on an image-managed installation, before touching a file. */
function imageManagedResult(currentVersion: string): UpdateResult {
  return {
    ok: false,
    steps: [{ step: "mode", ok: false, detail: CORE_UPDATES_IMAGE_MESSAGE }],
    currentVersion,
    newVersion: currentVersion,
    restartRequired: false,
    restarting: false,
  };
}

export async function applyCoreUpdate(
  uploadBuffer: Buffer,
  filename: string,
  options?: ApplyOptions,
): Promise<UpdateResult> {
  /** Last line of defence: the routes and the auto-update job refuse earlier. */
  if (coreUpdateMode() === "image") return imageManagedResult(readVersion(getJfRoot()));
  const steps: UpdateStep[] = [];
  const log: string[] = [];
  const root = getJfRoot();
  const currentVersion = readVersion(root);
  const source = options?.source ?? "upload";
  const ownsLock = !options?.assumeLocked;

  /** Status storage failures must never prevent restoring the runnable release. */
  function persistStatus(patch: Partial<UpdateStatus>): void {
    try {
      patchUpdateStatus(patch);
    } catch {
      console.error("[justflows] Could not persist core update status");
    }
  }

  function record(step: UpdateStep): void {
    steps.push(step);
    const icon = step.ok ? "✓" : "✗";
    log.push(`${icon} ${step.step}${step.detail ? `: ${step.detail}` : ""}`);
    persistStatus({
      phase: STEP_PHASE[step.step] ?? "copying",
      steps: [...steps],
      log: [...log],
    });
  }

  function finish(result: UpdateResult, error?: string): UpdateResult {
    persistStatus({
      running: false,
      phase: result.ok ? "done" : "failed",
      ok: result.ok,
      newVersion: result.newVersion,
      restartRequired: result.restartRequired,
      restarting: result.restarting,
      restartMethod: result.restartMethod,
      restartTarget: result.restartTarget,
      finishedAt: Date.now(),
      error: error ?? null,
      steps: [...steps],
      log: [...log],
    });
    return result;
  }

  const fail = (error: string): UpdateResult =>
    finish(
      {
        ok: false,
        steps,
        currentVersion,
        newVersion: currentVersion,
        restartRequired: false,
        restarting: false,
      },
      error,
    );

  if (ownsLock) {
    if (!acquireLock(source)) throw new UpdateInProgressError();
    initUpdateStatus({ source, currentVersion, targetVersion: null });
  }
  patchUpdateStatus({ pid: process.pid, running: true, currentVersion });

  if (!filename.endsWith(".zip")) {
    const r = fail("Only .zip files are accepted");
    if (ownsLock) clearLock();
    return r;
  }
  if (uploadBuffer.byteLength > MAX_ZIP_BYTES) {
    const r = fail("File too large (max 200 MB)");
    if (ownsLock) clearLock();
    return r;
  }

  const staging = updatesStagingDir();
  const extractDir = options?.preExtractedDir ?? path.join(staging, "extract");
  const zipPath = path.join(staging, "upload.zip");
  let backup: string | null = null;
  /** Top-level entries this update may replace; null on a pre-manifest install. */
  let owned: Set<string> | null = null;
  let liveFilesChanged = false;
  /** Set once restart is requested, so the next process applies the subsite snapshot. */
  let keepForNextBoot = false;
  let retainBackup = false;
  let restoreFailed = false;

  try {
    if (!options?.preExtractedDir) {
      await fsp.rm(staging, { recursive: true, force: true });
      await fsp.mkdir(staging, { recursive: true });
      await fsp.writeFile(zipPath, uploadBuffer);
    }

    const digest = createHash("sha256").update(uploadBuffer).digest("hex");
    record({
      step: "upload",
      ok: true,
      detail: `${(uploadBuffer.byteLength / 1024 / 1024).toFixed(1)} MB (sha256: ${digest.slice(0, 12)}…)`,
    });

    /**
     * The release signature binds the version inside the zip. Read that
     * version without extracting, and refuse the archive before any file is
     * written when the signature or digest is missing. A caller that already
     * unpacked a trusted archive (rollback tests, a worker bootstrap) checks
     * the directory it was given.
     */
    const refused = (): UpdateResult => finish({
      ok: false,
      steps,
      currentVersion,
      newVersion: currentVersion,
      restartRequired: false,
      restarting: false,
    });
    const acceptTrust = (version: string): string | UpdateResult => {
      if (options?.expectedVersion && options.expectedVersion !== version) {
        record({
          step: "signature",
          ok: false,
          detail: `Downloaded archive is v${version}, expected v${options.expectedVersion}`,
        });
        return refused();
      }
      try {
        const trust = assertCoreUpdateIsTrusted({
          buffer: uploadBuffer,
          digest,
          version,
          releaseSignature: options?.releaseSignature,
          signature: options?.signature,
        });
        record({ step: "signature", ok: true, detail: trust });
        return trust;
      } catch (err) {
        record({
          step: "signature",
          ok: false,
          detail: err instanceof Error ? err.message : String(err),
        });
        return refused();
      }
    };

    let sourceRoot: string;
    let newVersion: string;
    if (options?.preExtractedDir) {
      record({ step: "extract", ok: true, detail: "Archive extracted" });
      sourceRoot = findExtractedRoot(extractDir);
      const validated = validateUpdatePackage(sourceRoot);
      if (!validated.ok) {
        record({ step: "validate", ok: false, detail: validated.detail });
        return refused();
      }
      newVersion = validated.version;
      patchUpdateStatus({ targetVersion: newVersion });
      record({ step: "validate", ok: true, detail: `Package verified (v${newVersion})` });
      const trust = acceptTrust(newVersion);
      if (typeof trust !== "string") return trust;
    } else {
      let signedVersion: string;
      try {
        signedVersion = await readZipPackageVersion(zipPath);
      } catch (err) {
        record({
          step: "validate",
          ok: false,
          detail: err instanceof Error ? err.message : String(err),
        });
        return refused();
      }
      const trust = acceptTrust(signedVersion);
      if (typeof trust !== "string") return trust;
      await extractZipSafely(zipPath, extractDir);
      record({ step: "extract", ok: true, detail: "Archive extracted" });
      sourceRoot = findExtractedRoot(extractDir);
      const validated = validateUpdatePackage(sourceRoot);
      if (!validated.ok) {
        record({ step: "validate", ok: false, detail: validated.detail });
        return refused();
      }
      if (validated.version !== signedVersion) {
        record({ step: "validate", ok: false, detail: "Archive contents do not match the signed package" });
        return refused();
      }
      newVersion = validated.version;
      patchUpdateStatus({ targetVersion: newVersion });
      record({ step: "validate", ok: true, detail: `Package verified (v${newVersion})` });
    }

    /** Hosting archives use npm manifests; prepare dependencies away from the running app. */
    await fsp.rm(path.join(sourceRoot, "pnpm-lock.yaml"), { force: true });

    const install = runDependencyInstall(sourceRoot);
    record({
      step: "npm install",
      ok: install.ok,
      detail: install.ok
        ? install.output
        : install.output.slice(-500) || "Dependency install failed",
    });
    if (!install.ok) throw new Error("Dependency installation failed; update aborted");

    const hasBuiltServer =
      fs.existsSync(path.join(sourceRoot, "apps/server/dist/server.js")) &&
      fs.existsSync(path.join(sourceRoot, "apps/server/admin-ui/dist/client/index.html")) &&
      fs.existsSync(path.join(sourceRoot, "apps/server/admin-ui/dist/server/entry-server.js"));

    if (hasBuiltServer) {
      record({ step: "build", ok: true, detail: "Using pre-built artifacts from update package" });
    } else {
      const build = runCommand(process.execPath, ["scripts/install-all.js", "--build-only"], sourceRoot);
      record({
        step: "build",
        ok: build.ok,
        detail: build.ok ? "Server rebuilt" : build.output.slice(-500) || "build:server failed",
      });
      if (!build.ok) throw new Error("Server build failed; update aborted");
    }

    owned = await ownedTopLevel(sourceRoot, root);
    backup = await fsp.mkdtemp(path.join(root, ".updates", "rollback-"));
    await backupUpdateFiles(root, backup, owned);
    const previousRelease = path.join(root, ".updates", "previous-release");
    const retiring = `${previousRelease}.retiring`;
    /**
     * Keep the last recoverable copy until the new snapshot is in place.
     * A failed rename puts the retiring copy back. It is removed only after
     * the new snapshot has the previous-release name.
     */
    if (fs.existsSync(previousRelease) && fs.existsSync(retiring)) {
      await fsp.rm(retiring, { recursive: true, force: true });
    } else if (!fs.existsSync(previousRelease) && fs.existsSync(retiring)) {
      await fsp.rename(retiring, previousRelease);
    }
    if (fs.existsSync(previousRelease)) await fsp.rename(previousRelease, retiring);
    try {
      await fsp.rename(backup, previousRelease);
    } catch (err) {
      if (!fs.existsSync(previousRelease) && fs.existsSync(retiring)) {
        await fsp.rename(retiring, previousRelease);
      }
      throw err;
    }
    await fsp.rm(retiring, { recursive: true, force: true });
    backup = previousRelease;
    retainBackup = true;
    record({ step: "backup", ok: true, detail: "Previous core and dependencies saved in .updates/previous-release" });
    liveFilesChanged = true;
    /** Install/build ran in staging, so failures there never replace live dependencies. */
    const preparedModules = path.join(sourceRoot, "node_modules");
    if (fs.existsSync(preparedModules)) {
      const liveModules = path.join(root, "node_modules");
      if (fs.existsSync(liveModules)) await fsp.rename(liveModules, path.join(staging, "previous-node_modules"));
      await fsp.rename(preparedModules, liveModules);
    }
    const copied = await copyUpdateFiles(sourceRoot, root);
    const pruned = await pruneStaleFiles(sourceRoot, root, owned);
    record({
      step: "copy",
      ok: true,
      detail:
        `Updated ${copied} files (.env and uploads preserved)` +
        (pruned.removed > 0 ? `, removed ${pruned.removed} stale file${pruned.removed === 1 ? "" : "s"}` : "") +
        (pruned.skipped > 0
          ? `; ${pruned.skipped} stale file${pruned.skipped === 1 ? "" : "s"} could not be removed and ${pruned.skipped === 1 ? "was" : "were"} left in place`
          : ""),
    });

    const { saveSubsiteActivationKeep } = await import("../plugins/subsite-activation.js");
    await saveSubsiteActivationKeep().catch((err: unknown) => {
      const message = err instanceof Error ? err.message : "failed";
      console.error("[justflows] could not record subsite plugin state:", JSON.stringify(message.replace(/[\r\n]/g, " ")));
    });
    const migrate = runCopiedMigrations(root);
    record({
      step: "migrate",
      ok: migrate.ok,
      detail: migrate.ok
        ? "Database schema updated"
        : migrate.output.slice(-500) || "Migration failed — restoring previous release",
    });

    if (!migrate.ok) throw new Error("Database migration failed; update aborted");

    const restart = await requestAppRestart(root);
    record({
      step: "restart",
      ok: restart.ok,
      detail: restart.ok ? restart.detail : (restart.error ?? "Could not trigger restart"),
    });

    if (!restart.ok) throw new Error(restart.error ?? "Could not trigger restart; update aborted");
    keepForNextBoot = true;
    record({ step: "complete", ok: true, detail: `Updated from v${currentVersion} to v${newVersion}` });

    await emitCoreUpdated(options?.siteId, source, currentVersion, newVersion);

    return finish({
      ok: true,
      steps,
      currentVersion,
      newVersion,
      restartRequired: !restart.ok,
      restarting: restart.ok,
      restartMethod: restart.method,
      restartTarget: restart.method === "systemd" ? restart.path : undefined,
    });
  } catch (err) {
    record({ step: "error", ok: false, detail: err instanceof Error ? err.message : String(err) });
    if (!keepForNextBoot) {
      const { restoreSubsiteActivationKeepFile } = await import("../plugins/subsite-activation.js");
      await restoreSubsiteActivationKeepFile().catch(() => undefined);
    }
    if (liveFilesChanged && backup) {
      try {
        await restoreUpdateFiles(root, backup, owned);
        record({ step: "rollback", ok: true, detail: "Previous core and dependencies restored; no restart requested. Applied database migrations were preserved." });
      } catch (restoreError) {
        restoreFailed = true;
        retainBackup = true;
        record({ step: "rollback", ok: false, detail: `Automatic restore failed; backup retained at ${backup}: ${restoreError instanceof Error ? restoreError.message : String(restoreError)}` });
      }
    }
    return finish(
      {
        ok: false,
        steps,
        currentVersion,
        newVersion: restoreFailed ? readVersion(root) : currentVersion,
        restartRequired: restoreFailed,
        restarting: false,
      },
      err instanceof Error ? err.message : String(err),
    );
  } finally {
    if (backup && !retainBackup) await fsp.rm(backup, { recursive: true, force: true }).catch(() => {});
    await fsp.rm(staging, { recursive: true, force: true }).catch(() => {});
    clearUpdateJob();
    clearLock();
  }
}

const DOWNLOAD_TIMEOUT_MS = 120_000;

/** Read a response body, aborting once it exceeds `maxBytes`. */
async function readBounded(response: Response, maxBytes: number): Promise<Buffer> {
  const declared = Number(response.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new Error(`Download exceeds ${Math.floor(maxBytes / 1024 / 1024)} MB limit`);
  }
  if (!response.body) return Buffer.alloc(0);
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
    total += chunk.byteLength;
    if (total > maxBytes) {
      throw new Error(`Download exceeds ${Math.floor(maxBytes / 1024 / 1024)} MB limit`);
    }
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

/** `<hex>  justflows.zip` — take the first 64-hex token. */
function parseSha256Sidecar(text: string): string | null {
  const match = /\b([a-fA-F0-9]{64})\b/.exec(text);
  return match ? match[1]!.toLowerCase() : null;
}

/**
 * The background worker reloads `release` from `.updates/job.json` (see
 * `core-update-worker.ts` / `readUpdateJob`), so by the time it reaches
 * `fetch` here it has round-tripped through a file on disk. Re-validate it at
 * that boundary rather than trusting the persisted shape: only `https:` is
 * ever a legitimate release/checksum URL, and rebuilding the string from the
 * parsed `URL` (instead of forwarding the original) keeps a malformed or
 * non-http(s) scheme — `file:`, `javascript:`, a bare path — from ever
 * reaching `fetch`.
 */
function assertHttpsUrl(value: string, label: string): string {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error(`${label} is not a valid URL`);
  }
  if (parsed.protocol !== "https:") {
    throw new Error(`${label} must use https`);
  }
  return parsed.toString();
}

/** A published release as the gateway describes it. */
export interface CoreReleaseDownload {
  availableVersion: string;
  downloadUrl: string;
  sha256Url: string | null;
  /** `justflows.zip.sig`. Optional so a job written by an older build still parses. */
  signatureUrl?: string | null;
}

/**
 * Download a published release through the gateway, verify its checksum, and
 * fetch its release signature. The signature itself is checked in
 * {@link applyCoreUpdate}, against the version inside the archive.
 */
async function downloadRelease(
  release: CoreReleaseDownload,
): Promise<{ buffer: Buffer; releaseSignature: string | undefined }> {
  const res = await fetch(assertHttpsUrl(release.downloadUrl, "downloadUrl"), {
    headers: { accept: "application/zip" },
    signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`Download failed (${res.status})`);
  const buffer = await readBounded(res, MAX_ZIP_BYTES);

  if (release.sha256Url) {
    const shaRes = await fetch(assertHttpsUrl(release.sha256Url, "sha256Url"), {
      headers: { accept: "text/plain" },
      signal: AbortSignal.timeout(30_000),
    });
    if (!shaRes.ok) throw new Error(`Could not fetch checksum (${shaRes.status})`);
    const expected = parseSha256Sidecar(await shaRes.text());
    if (!expected) throw new Error("Release checksum file is unreadable");
    const actual = createHash("sha256").update(buffer).digest("hex");
    if (actual !== expected) {
      throw new Error(
        `Checksum mismatch — expected ${expected.slice(0, 12)}…, got ${actual.slice(0, 12)}…`,
      );
    }
  }

  let releaseSignature: string | undefined;
  if (release.signatureUrl) {
    const sigRes = await fetch(assertHttpsUrl(release.signatureUrl, "signatureUrl"), {
      headers: { accept: "text/plain" },
      signal: AbortSignal.timeout(30_000),
    });
    if (!sigRes.ok) throw new Error(`Could not fetch release signature (${sigRes.status})`);
    releaseSignature = (await readBounded(sigRes, 4096)).toString("utf8").trim();
  }
  return { buffer, releaseSignature };
}

/**
 * Download + verify + install the latest published release, running the same
 * pipeline as an operator upload. Used by the unattended auto-update job (the
 * admin "Update" button goes through {@link startCoreUpdate} instead).
 */
export async function applyCoreUpdateFromRelease(
  release: CoreReleaseDownload,
  options?: { siteId?: string | null; source?: "auto" | "remote" },
): Promise<UpdateResult> {
  const currentVersion = readVersion(getJfRoot());
  /** Refuse before downloading anything. */
  if (coreUpdateMode() === "image") return imageManagedResult(currentVersion);
  let downloaded: Awaited<ReturnType<typeof downloadRelease>>;
  try {
    downloaded = await downloadRelease(release);
  } catch (err) {
    return {
      ok: false,
      steps: [
        { step: "download", ok: false, detail: err instanceof Error ? err.message : String(err) },
      ],
      currentVersion,
      newVersion: currentVersion,
      restartRequired: false,
      restarting: false,
    };
  }

  return applyCoreUpdate(downloaded.buffer, "justflows.zip", {
    releaseSignature: downloaded.releaseSignature,
    expectedVersion: release.availableVersion,
    siteId: options?.siteId ?? null,
    source: options?.source ?? "auto",
  });
}

// --- background job orchestration ----------------------------------------

/** Location of the detached worker on disk, if this build shipped it. */
function installedWorkerPath(root: string): string {
  return path.join(root, "apps/server/dist/lib/updates/core-update-worker.js");
}

/**
 * Stage an update and hand it to a detached worker process, returning
 * immediately. The heavy work (copy, migrate, install, build, restart) then runs
 * outside any HTTP request; the caller and the admin UI follow it through
 * `.updates/status.json`.
 *
 * Falls back to running the pipeline in the foreground only when this build does
 * not yet ship the worker and one cannot be bootstrapped from the archive — i.e.
 * the single transitional upgrade to a build that has this code.
 */
export async function startCoreUpdate(opts: {
  source: "upload" | "remote";
  siteId: string | null;
  filename?: string;
  buffer?: Buffer;
  signature?: string;
  releaseSignature?: string;
  release?: CoreReleaseDownload;
}): Promise<{ mode: "background" | "foreground"; status: UpdateStatus; result?: UpdateResult }> {
  assertInPlaceCoreUpdatesAllowed();
  if (readUpdateStatus().running) throw new UpdateInProgressError();

  const root = getJfRoot();
  const currentVersion = readVersion(root);
  const staging = updatesStagingDir();

  if (opts.source === "upload") {
    const name = opts.filename ?? "";
    if (!name.endsWith(".zip")) throw new Error("Only .zip files are accepted");
    if (!opts.buffer) throw new Error("No file provided");
    if (opts.buffer.byteLength > MAX_ZIP_BYTES) throw new Error("File too large (max 200 MB)");
  }
  if (opts.source === "remote" && !opts.release) throw new Error("No release to install");

  // Take the slot before touching any shared state so a racing request 409s
  // instead of clobbering a run that is already in flight.
  if (!acquireLock(opts.source)) throw new UpdateInProgressError();

  try {
    await fsp.rm(staging, { recursive: true, force: true });
    await fsp.mkdir(staging, { recursive: true });

    let zipPath: string | null = null;
    if (opts.source === "upload" && opts.buffer) {
      zipPath = path.join(staging, "upload.zip");
      await fsp.writeFile(zipPath, opts.buffer);
    }

    // Prefer the worker this build installed; otherwise try to unpack one from
    // the archive we were just handed so even the first upgrade to a build that
    // ships the worker still runs in the background.
    let workerPath: string | null = fs.existsSync(installedWorkerPath(root))
      ? installedWorkerPath(root)
      : null;
    let preExtractedDir: string | null = null;

    if (!workerPath && zipPath && opts.buffer) {
      try {
        const version = await readZipPackageVersion(zipPath);
        const digest = createHash("sha256").update(opts.buffer).digest("hex");
        assertCoreUpdateIsTrusted({
          buffer: opts.buffer,
          digest,
          version,
          releaseSignature: opts.releaseSignature,
          signature: opts.signature,
        });
        const extractDir = path.join(staging, "extract");
        await extractZipSafely(zipPath, extractDir);
        const srcRoot = findExtractedRoot(extractDir);
        const shipped = path.join(srcRoot, "apps/server/dist/lib/updates/core-update-worker.js");
        if (fs.existsSync(shipped)) {
          workerPath = shipped;
          preExtractedDir = extractDir;
        }
      } catch {
        /* fall back to foreground; the archive has not been unpacked */
      }
    }

    initUpdateStatus({
      source: opts.source,
      currentVersion,
      targetVersion: opts.release?.availableVersion ?? null,
    });

    const job: UpdateJob = {
      source: opts.source,
      siteId: opts.siteId,
      createdAt: Date.now(),
      currentVersion,
      targetVersion: opts.release?.availableVersion ?? null,
      zipPath,
      signature: opts.signature ?? null,
      releaseSignature: opts.releaseSignature ?? null,
      release: opts.release ?? null,
      preExtractedDir,
    };
    writeUpdateJob(job);

    if (workerPath) {
      const child = spawn(process.execPath, [workerPath], {
        cwd: root,
        detached: true,
        stdio: "ignore",
        env: {
          ...process.env,
          NODE_ENV: process.env.NODE_ENV ?? "production",
          JF_ROOT: root,
          /** Lets the worker start this server again when no process manager runs it. */
          [SERVER_RELAUNCH_ENV]: serverRelaunchEnv(),
        },
      });
      child.unref();
      appendUpdateLog("↻ Update started in the background — you can leave this page");
      return { mode: "background", status: readUpdateStatus() };
    }

    appendUpdateLog(
      "⚠ Running in compatibility mode (foreground) — the next update will run in the background",
    );
    // `executeUpdateJob` -> `applyCoreUpdate` releases the lock in its `finally`.
    const result = await executeUpdateJob(job);
    return { mode: "foreground", status: readUpdateStatus(), result };
  } catch (err) {
    // We never handed the job to a worker — clear the slot so the operator can
    // retry immediately.
    clearLock();
    clearUpdateJob();
    patchUpdateStatus({
      running: false,
      phase: "failed",
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      finishedAt: Date.now(),
    });
    throw err;
  }
}

/**
 * Run a staged {@link UpdateJob} to completion. Shared by the detached worker
 * and the foreground compatibility path in {@link startCoreUpdate}.
 */
export async function executeUpdateJob(job: UpdateJob): Promise<UpdateResult> {
  const root = getJfRoot();
  patchUpdateStatus({ pid: process.pid, running: true });

  try {
    let buffer: Buffer;
    let releaseSignature = job.releaseSignature ?? undefined;
    if (job.source === "remote" && job.release) {
      patchUpdateStatus({ phase: "downloading" });
      appendUpdateLog(`↻ Downloading Justflows v${job.release.availableVersion}…`);
      const downloaded = await downloadRelease(job.release);
      buffer = downloaded.buffer;
      releaseSignature = downloaded.releaseSignature;
      appendUpdateLog("✓ download: checksum verified");
    } else if (job.zipPath) {
      buffer = await fsp.readFile(job.zipPath);
    } else {
      throw new Error("Update job has no archive");
    }

    return await applyCoreUpdate(buffer, "justflows.zip", {
      signature: job.signature ?? undefined,
      releaseSignature,
      expectedVersion: job.source === "remote" ? job.release?.availableVersion : undefined,
      assumeLocked: true,
      preExtractedDir: job.preExtractedDir ?? undefined,
      siteId: job.siteId,
      source: job.source,
    });
  } catch (err) {
    // A throw here is before `applyCoreUpdate` (download / staged-zip read) or
    // an unexpected fault; `applyCoreUpdate`'s own `finally` handles the rest.
    const message = err instanceof Error ? err.message : String(err);
    patchUpdateStatus({
      running: false,
      phase: "failed",
      ok: false,
      error: message,
      finishedAt: Date.now(),
    });
    appendUpdateLog(`✗ ${message}`);
    clearUpdateJob();
    clearLock();
    return {
      ok: false,
      steps: [{ step: "error", ok: false, detail: message }],
      currentVersion: readVersion(root),
      newVersion: readVersion(root),
      restartRequired: false,
      restarting: false,
    };
  }
}
