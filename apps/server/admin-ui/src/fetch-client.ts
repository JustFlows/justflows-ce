import { readCsrfCookie } from "./lib/csrf";

function requestUrl(input: RequestInfo | URL): URL | null {
  try {
    return typeof input === "string"
      ? new URL(input, window.location.href)
      : input instanceof URL
        ? input
        : new URL(input.url, window.location.href);
  } catch {
    return null;
  }
}

function isSameOrigin(input: RequestInfo | URL): boolean {
  return requestUrl(input)?.origin === window.location.origin;
}

/**
 * Reference data that most admin screens load when they open and that only
 * changes through a write in the admin. Other screens keep reading fresh.
 */
const CACHED_PATHS = new Set([
  "/api/content-types",
  "/api/languages",
  "/api/languages/active",
  "/api/roles",
  "/api/taxonomies",
  "/api/blocks",
]);

/** A change made elsewhere (another tab, an AI agent) shows up within this long. */
const CACHE_TTL_MS = 60_000;

interface CachedResponse {
  at: number;
  response: Promise<Response>;
}

const cache = new Map<string, CachedResponse>();

/** Forget every cached response, after a write or when the session changes. */
export function clearAdminRequestCache(): void {
  cache.clear();
}

function cacheKey(input: RequestInfo | URL, init: RequestInit | undefined, method: string): string | null {
  if (method !== "GET" || input instanceof Request || init?.body != null) return null;
  if (init?.cache === "no-store" || init?.cache === "reload" || init?.cache === "no-cache") return null;
  const url = requestUrl(input);
  if (!url || url.origin !== window.location.origin || !CACHED_PATHS.has(url.pathname)) return null;
  return `${url.pathname}${url.search}`;
}

/** Each caller reads its own copy, and an aborted caller stops waiting without cancelling the shared request. */
function handOut(response: Promise<Response>, signal: AbortSignal | null | undefined): Promise<Response> {
  const copy = response.then((value) => value.clone());
  if (!signal) return copy;
  if (signal.aborted) return Promise.reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
  return new Promise<Response>((resolve, reject) => {
    const abort = () => reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
    signal.addEventListener("abort", abort, { once: true });
    copy.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}

function cachedFetch(
  send: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>,
  key: string,
  input: RequestInfo | URL,
  init: RequestInit | undefined,
): Promise<Response> {
  const now = Date.now();
  const hit = cache.get(key);
  if (hit && now - hit.at < CACHE_TTL_MS) return handOut(hit.response, init?.signal);
  /** The shared request carries no caller's signal, so one caller's abort cannot fail the others. */
  const shared: RequestInit = { ...init };
  delete shared.signal;
  const response = send(input, shared);
  const entry: CachedResponse = { at: now, response };
  cache.set(key, entry);
  response.then(
    (value) => {
      if (!value.ok) {
        if (cache.get(key) === entry) cache.delete(key);
      }
    },
    () => {
      if (cache.get(key) === entry) cache.delete(key);
    },
  );
  return handOut(response, init?.signal);
}

export function installCsrfFetch(): void {
  const previousFetch = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    if (method !== "GET" && method !== "HEAD" && method !== "OPTIONS" && isSameOrigin(input)) {
      const csrf = readCsrfCookie();
      if (csrf) {
        const headers = new Headers(init?.headers);
        headers.set("X-CSRF-Token", csrf);
        init = { ...init, headers };
      }
      /**
       * A write can change any cached list. Dropping the cache before it also
       * drops a read still in flight, and dropping it after catches a read
       * that started while the write ran.
       */
      clearAdminRequestCache();
      const pending = previousFetch(input, init);
      void pending.finally(clearAdminRequestCache).catch(() => undefined);
      return pending;
    }
    const key = cacheKey(input, init, method);
    if (key) return cachedFetch(previousFetch, key, input, init);
    return previousFetch(input, init);
  };
}
