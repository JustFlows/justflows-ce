// SPDX-License-Identifier: MIT

import { AsyncLocalStorage } from "node:async_hooks";

interface RequestMemoStore {
  entries: Map<string, Promise<unknown>>;
  /**
   * False once the response closed. A timer or job started while handling a
   * request inherits its context; it must read fresh data, not this request's.
   */
  open: boolean;
  startedAt: number;
}

/** A streamed response (MCP, server-sent events) can stay open for hours; past this it reads fresh. */
const MAX_MEMO_AGE_MS = 10_000;

const storage = new AsyncLocalStorage<RequestMemoStore>();

/** Run `fn` with a memo that lives until `onClose` fires (the response closed). */
export function runWithRequestMemo<T>(onClose: (listener: () => void) => void, fn: () => T): T {
  const store: RequestMemoStore = { entries: new Map(), open: true, startedAt: Date.now() };
  onClose(() => {
    store.open = false;
    store.entries.clear();
  });
  return storage.run(store, fn);
}

/**
 * Share one read between every caller in the same request. Site-scoped data
 * must put the site id in `key`. Outside a request, or after it ended, `fn`
 * runs every time. A rejected read is forgotten so a retry reads again.
 *
 * Callers receive the same resolved value; hand out copies when callers may
 * change what they get.
 */
export function requestMemo<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const store = storage.getStore();
  if (!store?.open) return fn();
  if (Date.now() - store.startedAt > MAX_MEMO_AGE_MS) {
    store.open = false;
    store.entries.clear();
    return fn();
  }
  const hit = store.entries.get(key);
  if (hit) return hit as Promise<T>;
  const value = fn();
  store.entries.set(key, value);
  value.catch(() => {
    if (store.entries.get(key) === value) store.entries.delete(key);
  });
  return value;
}

/** Drop this request's memoized reads whose key starts with `prefix`, after a write. */
export function forgetRequestMemo(prefix: string): void {
  const store = storage.getStore();
  if (!store) return;
  for (const key of store.entries.keys()) {
    if (key.startsWith(prefix)) store.entries.delete(key);
  }
}
