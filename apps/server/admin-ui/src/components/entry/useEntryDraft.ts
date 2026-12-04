// SPDX-License-Identifier: MIT
import { useCallback, useEffect, useRef, useState } from "react";
import type { BlockDocument } from "../builder/PageBuilder";
import type { BlockNode } from "../builder/types";
import type { BuilderSaveState } from "../builder/shell/BuilderShell";
import type { RevisionListItem } from "../builder/shell/RevisionsDialog";
import { useOptionalSessionUserId } from "../SessionProvider";
import { useT } from "../../i18n/I18nProvider";
import { fetchTypePattern, isEmptyBlockDocument, shouldSeedTypePattern } from "../../lib/content-layout";
import { clearRecovery, readRecovery, recoveryDiffers, recoveryKey, writeRecovery, type RecoveryEntry } from "../../lib/builder-recovery";

/** One content entry as the editor holds it. */
export interface EntryItem {
  id: string;
  type: string;
  title: string;
  slug: string;
  status: string;
  version?: number;
  hasWorkingRevision?: boolean;
  liveChangedSinceWorking?: boolean;
  workingRevision?: { version?: number; updatedByName?: string | null } | null;
  translationGroupId?: string | null;
  /** The entry's language, so the canvas writes in its direction (justflows-ce#307). */
  locale?: string;
  excerpt?: string | null;
  publishedAt?: string | null;
  publishOn?: string | null;
  unpublishOn?: string | null;
  blocks?: BlockDocument;
  fields?: Record<string, unknown>;
  /**
   * When set, the editor disables delete and shows this sentence.
   * A save response that omits it keeps the reason from the load.
   */
  deleteReason?: string;
}

/** A 409 from the server: someone else changed the entry or its draft. */
export interface SaveConflict {
  code?: string;
  updatedByName?: string;
}

/**
 * Something that saves alongside the entry: its categories and tags, or a
 * plugin's own screen embedded in the editor. Runs after the entry itself
 * saved; `ok: false` stops the save (and a publish) with its message.
 */
export type EntrySideSave = () => Promise<{ ok: boolean; error?: string }>;

/** Quiet time after the last edit before the draft saves itself. */
export const AUTOSAVE_MS = 4000;
/** Wait before an autosave that failed (offline, server error) tries again. */
const RETRY_MS = 15000;
/** Debounce for the browser-local recovery copy. */
const RECOVERY_MS = 400;

/**
 * The versions the server must still have for this save to apply. A published
 * entry's edits live in its draft revision, so that draft's version is checked
 * too; `0` means "there was no draft when I loaded".
 */
export function expectedVersions(item: EntryItem): { expectedVersion?: number; expectedWorkingVersion?: number } {
  return {
    expectedVersion: item.version,
    ...(item.status === "published" ? { expectedWorkingVersion: item.workingRevision?.version ?? 0 } : {}),
  };
}

/**
 * Load, edit, autosave, publish and recover one content entry. Shared by the
 * block editor and the form for field-only types, so both save, publish and
 * resolve conflicts the same way.
 */
export function useEntryDraft(id: string) {
  const { t } = useT();
  const storageKey = recoveryKey(useOptionalSessionUserId(), id);

  const [item, setItem] = useState<EntryItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState<"idle" | "manual" | "autosave">("idle");
  const [saved, setSaved] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState<SaveConflict | null>(null);
  const [recovery, setRecovery] = useState<RecoveryEntry | null>(null);
  /** Side parts (terms, plugin screens) with unsaved changes, by key. */
  const [sideDirty, setSideDirtyState] = useState<Record<string, boolean>>({});

  /** The latest item, for saves that start from a timer. */
  const itemRef = useRef<EntryItem | null>(null);
  /** Bumped on every local edit, so a save can tell whether edits arrived while it was in flight. */
  const editSeq = useRef(0);
  const conflictRef = useRef<SaveConflict | null>(null);
  const savingRef = useRef(false);
  const sideSaves = useRef(new Map<string, EntrySideSave>());
  const sideDirtyRef = useRef<Record<string, boolean>>({});
  const autosaveTimer = useRef<number | undefined>(undefined);
  const recoveryTimer = useRef<number | undefined>(undefined);
  const savedTimer = useRef<number | undefined>(undefined);
  const persistRef = useRef<(source: "manual" | "autosave", publish?: boolean) => Promise<void>>(async () => {});

  const setCurrent = useCallback((next: EntryItem | null) => {
    itemRef.current = next;
    setItem(next);
  }, []);

  const raiseConflict = useCallback((next: SaveConflict | null) => {
    conflictRef.current = next;
    setConflict(next);
  }, []);

  useEffect(() => {
    setLoading(true);
    setError("");
    fetch(`/api/content/${id}`)
      .then(async (r) => {
        const data = (await r.json()) as EntryItem & { error?: string };
        if (!r.ok) throw new Error(data.error ?? t("pageBuilderPage.loadError"));
        if (shouldSeedTypePattern(data) && isEmptyBlockDocument(data.blocks)) {
          const pattern = await fetchTypePattern(data.type);
          if (pattern) data.blocks = pattern as EntryItem["blocks"];
        }
        setCurrent(data);
        setDirty(false);
        editSeq.current = 0;
        /** Offer back edits this browser kept but the server never received. */
        const kept = readRecovery(storageKey);
        if (kept && recoveryDiffers(kept, { title: data.title, blocks: data.blocks, fields: data.fields })) {
          setRecovery(kept);
        } else {
          clearRecovery(storageKey);
          setRecovery(null);
        }
      })
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoading(false));
  }, [id, attempt, storageKey, setCurrent]);

  useEffect(
    () => () => {
      window.clearTimeout(savedTimer.current);
      window.clearTimeout(autosaveTimer.current);
      window.clearTimeout(recoveryTimer.current);
    },
    [],
  );

  const anyDirty = dirty || Object.values(sideDirty).some(Boolean);

  /** Warn before a reload or tab close would lose unsaved changes. */
  useEffect(() => {
    if (!anyDirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [anyDirty]);

  const scheduleAutosave = useCallback((delay: number) => {
    window.clearTimeout(autosaveTimer.current);
    autosaveTimer.current = window.setTimeout(() => void persistRef.current("autosave"), delay);
  }, []);

  const keepRecoveryCopy = useCallback(() => {
    const current = itemRef.current;
    if (!current) return;
    writeRecovery(storageKey, { title: current.title, blocks: current.blocks, fields: current.fields }, current.version);
  }, [storageKey]);

  const update = useCallback(
    (patch: Partial<EntryItem>) => {
      const current = itemRef.current;
      if (!current) return;
      setCurrent({ ...current, ...patch });
      editSeq.current += 1;
      setDirty(true);
      setSaved(false);
      window.clearTimeout(recoveryTimer.current);
      recoveryTimer.current = window.setTimeout(keepRecoveryCopy, RECOVERY_MS);
      if (!conflictRef.current) scheduleAutosave(AUTOSAVE_MS);
    },
    [setCurrent, keepRecoveryCopy, scheduleAutosave],
  );

  /** A side part (terms, a plugin screen) has unsaved changes, or no longer has. */
  const setSideDirty = useCallback(
    (key: string, value: boolean) => {
      if (Boolean(sideDirtyRef.current[key]) === value) return;
      sideDirtyRef.current = { ...sideDirtyRef.current, [key]: value };
      setSideDirtyState(sideDirtyRef.current);
      if (value) {
        setSaved(false);
        if (!conflictRef.current) scheduleAutosave(AUTOSAVE_MS);
      }
    },
    [scheduleAutosave],
  );

  /** Register what a side part does on save; returns the unregister. */
  const registerSideSave = useCallback((key: string, save: EntrySideSave) => {
    sideSaves.current.set(key, save);
    return () => {
      sideSaves.current.delete(key);
    };
  }, []);

  /** Read a failed response: a conflict stops saving until the author decides; anything else is an error. */
  const failure = useCallback(
    async (res: Response, fallback: string): Promise<"conflict" | Error> => {
      const body = (await res.json().catch(() => ({}))) as SaveConflict & { error?: string };
      if (res.status === 409) {
        window.clearTimeout(autosaveTimer.current);
        keepRecoveryCopy();
        raiseConflict({ code: body.code, updatedByName: body.updatedByName });
        return "conflict";
      }
      if (res.status === 401) return new Error(t("builder.shell.sessionExpired"));
      return new Error(body.error ?? fallback);
    },
    [keepRecoveryCopy, raiseConflict, t],
  );

  /** Run every side save in turn; the first refusal stops the rest. */
  const runSideSaves = useCallback(async (): Promise<void> => {
    for (const save of sideSaves.current.values()) {
      const result = await save();
      if (!result.ok) throw new Error(result.error || t("content.pluginDataSaveFailed"));
    }
  }, [t]);

  const persist = useCallback(
    async (source: "manual" | "autosave", publish = false) => {
      const current = itemRef.current;
      if (!current || conflictRef.current || savingRef.current) return;
      const sidePending = Object.values(sideDirtyRef.current).some(Boolean);
      if (source === "autosave" && editSeq.current === 0 && !sidePending) return;
      window.clearTimeout(autosaveTimer.current);
      const seq = editSeq.current;
      savingRef.current = true;
      setSaving(source);
      setError("");
      try {
        let data: EntryItem = current;
        if (seq > 0 || source === "manual") {
          const res = await fetch(`/api/content/${id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              title: current.title,
              slug: current.slug,
              excerpt: current.excerpt ?? undefined,
              blocks: current.blocks,
              fields: current.fields,
              ...expectedVersions(current),
              source,
            }),
          });
          if (!res.ok) {
            const failed = await failure(res, t("pageBuilderPage.saveFailed"));
            if (failed === "conflict") return;
            throw failed;
          }
          data = (await res.json()) as EntryItem;
        }
        await runSideSaves();
        if (publish) {
          const published = await fetch(`/api/content/${id}/publish`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(expectedVersions(data)),
          });
          if (!published.ok) {
            const failed = await failure(published, t("pageBuilderPage.publishFailed"));
            if (failed === "conflict") return;
            throw failed;
          }
          data = (await published.json()) as EntryItem;
        }
        if (editSeq.current === seq) {
          setCurrent(data.deleteReason ? data : { ...data, deleteReason: current.deleteReason });
          editSeq.current = 0;
          setDirty(false);
          clearRecovery(storageKey);
          setSaved(true);
          window.clearTimeout(savedTimer.current);
          savedTimer.current = window.setTimeout(() => setSaved(false), 2000);
        } else {
          /** Edits arrived mid-save: keep them, adopt the new versions, and save again soon. */
          const latest = itemRef.current ?? current;
          setCurrent({
            ...latest,
            version: data.version,
            status: data.status,
            hasWorkingRevision: data.hasWorkingRevision,
            workingRevision: data.workingRevision,
          });
          scheduleAutosave(AUTOSAVE_MS);
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
        if (editSeq.current > 0 || Object.values(sideDirtyRef.current).some(Boolean)) scheduleAutosave(RETRY_MS);
      } finally {
        savingRef.current = false;
        setSaving("idle");
      }
    },
    [id, failure, runSideSaves, setCurrent, storageKey, scheduleAutosave, t],
  );
  persistRef.current = persist;

  /** ⌘S / Ctrl+S saves the draft. */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void persistRef.current("manual");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  /**
   * Take an entry the server returned from a separate action (unpublish,
   * discard draft, schedule) as the new saved state. Unsaved local edits are
   * kept on top so nothing typed is lost.
   */
  const adopt = useCallback(
    (next: EntryItem) => {
      const current = itemRef.current;
      if (current && editSeq.current > 0) {
        setCurrent({ ...current, version: next.version, status: next.status, hasWorkingRevision: next.hasWorkingRevision, workingRevision: next.workingRevision, publishOn: next.publishOn, unpublishOn: next.unpublishOn });
        return;
      }
      setCurrent(next.deleteReason ? next : { ...next, deleteReason: current?.deleteReason });
      setDirty(false);
    },
    [setCurrent],
  );

  /** Drop local edits for the server's current version; they stay in the recovery copy and are offered back. */
  const loadLatest = useCallback(() => {
    keepRecoveryCopy();
    raiseConflict(null);
    setAttempt((n) => n + 1);
  }, [keepRecoveryCopy, raiseConflict]);

  const reload = useCallback(() => setAttempt((n) => n + 1), []);

  /** Explicitly save this editor's version over the newer one. */
  const overwrite = useCallback(async () => {
    if (!window.confirm(t("builder.shell.overwriteConfirm"))) return;
    try {
      const res = await fetch(`/api/content/${id}`);
      if (!res.ok) throw new Error(t("pageBuilderPage.loadError"));
      const latest = (await res.json()) as EntryItem;
      const current = itemRef.current;
      if (!current) return;
      setCurrent({
        ...current,
        version: latest.version,
        status: latest.status,
        hasWorkingRevision: latest.hasWorkingRevision,
        workingRevision: latest.workingRevision,
      });
      raiseConflict(null);
      editSeq.current = Math.max(editSeq.current, 1);
      await persistRef.current("manual");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [id, raiseConflict, setCurrent, t]);

  const restoreRecovery = useCallback(() => {
    if (!recovery) return;
    update({ title: recovery.title, blocks: recovery.blocks as BlockDocument, fields: recovery.fields });
    setRecovery(null);
  }, [recovery, update]);

  const discardRecovery = useCallback(() => {
    clearRecovery(storageKey);
    setRecovery(null);
  }, [storageKey]);

  const loadRevisionItems = useCallback(async (): Promise<RevisionListItem[]> => {
    const res = await fetch(`/api/content/${id}/revisions`);
    const body = (await res.json().catch(() => ({}))) as {
      items?: Array<{ id: string; kind?: string; createdAt: string; authorName?: string | null }>;
      error?: string;
    };
    if (!res.ok) throw new Error(body.error ?? t("pageBuilderPage.loadError"));
    return (body.items ?? [])
      .filter((rev) => rev.kind !== "working")
      .map((rev) => ({ id: rev.id, createdAt: rev.createdAt, authorName: rev.authorName }));
  }, [id, t]);

  const loadRevisionBlocks = useCallback(
    async (revisionId: string): Promise<BlockNode[] | null> => {
      const res = await fetch(`/api/content/${id}/revisions/${encodeURIComponent(revisionId)}`);
      if (!res.ok) throw new Error(t("pageBuilderPage.loadError"));
      const body = (await res.json()) as { blocks?: { blocks?: BlockNode[] } | BlockNode[] };
      return Array.isArray(body.blocks) ? body.blocks : (body.blocks?.blocks ?? []);
    },
    [id, t],
  );

  /**
   * Restore through the server, which writes the entry's draft with the same
   * version checks as a save. Unsaved local edits are kept as the recovery
   * copy and offered straight back.
   */
  const restoreRevision = useCallback(
    async (revisionId: string) => {
      const current = itemRef.current;
      if (!current) return;
      if (editSeq.current > 0) {
        if (!window.confirm(t("builder.shell.restoreUnsavedConfirm"))) return;
        keepRecoveryCopy();
      }
      window.clearTimeout(autosaveTimer.current);
      const res = await fetch(`/api/content/${id}/revisions/${encodeURIComponent(revisionId)}/restore`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(expectedVersions(current)),
      });
      if (!res.ok) {
        const failed = await failure(res, t("pageBuilderPage.saveFailed"));
        if (failed === "conflict") return;
        throw failed;
      }
      const data = (await res.json()) as EntryItem;
      setCurrent(data.deleteReason ? data : { ...data, deleteReason: current.deleteReason });
      editSeq.current = 0;
      setDirty(false);
      const kept = readRecovery(storageKey);
      setRecovery(kept && recoveryDiffers(kept, { title: data.title, blocks: data.blocks, fields: data.fields }) ? kept : null);
    },
    [id, failure, keepRecoveryCopy, setCurrent, storageKey, t],
  );

  const saveState: BuilderSaveState = conflict
    ? "conflict"
    : saving === "manual"
      ? "saving"
      : saving === "autosave"
        ? "autosaving"
        : error
          ? "error"
          : saved
            ? "saved"
            : anyDirty
              ? "dirty"
              : "idle";

  return {
    item,
    loading,
    error,
    setError,
    saving,
    saveState,
    dirty: anyDirty,
    conflict,
    recovery,
    update,
    adopt,
    persist,
    reload,
    retry: () => setAttempt((n) => n + 1),
    loadLatest,
    overwrite,
    restoreRecovery,
    discardRecovery,
    loadRevisionItems,
    loadRevisionBlocks,
    restoreRevision,
    setSideDirty,
    registerSideSave,
  };
}

export type EntryDraft = ReturnType<typeof useEntryDraft>;
