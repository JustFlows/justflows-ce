# Cache (jf-cache)

Justflows ships with a built-in object cache — **jf-cache** — so hot paths can
avoid hitting the database on every request. The idea is similar to Next.js data
caching: store the result of an expensive read, reuse it for a while, and throw
it away when the underlying data changes.

No external service is required for a basic install. Memory or filesystem is
enough for single-node hosting (Plesk, cPanel, one VPS). Running several
application processes or machines? Let a plugin back the cache with a shared
store provided by a plugin (see [Plugin cache stores](#plugin-cache-stores)).

---

## Turn it on or off

**Admin UI:** **Settings → Tools → Performance suite** — configure object cache, GZIP, browser cache, and (behind LiteSpeed) LiteSpeed Cache;
save once and the app restarts automatically (Passenger, systemd, Docker, and the other ways Justflows is hosted).

Or add these to `.env` manually (see also `.env.example`):

| Variable            | Default                                     | Purpose                                                         |
| ------------------- | ------------------------------------------- | --------------------------------------------------------------- |
| `CACHE_ENABLED`     | Fresh install: `0`. Fallback if unset: off. | Global kill switch. Use `0`, `false`, or `off` to disable.      |
| `CACHE_DRIVER`      | `filesystem`                                | `memory`, `filesystem`, or a plugin store (`plugin:<pluginId>.<storeId>`). Anything else falls back to `filesystem`. |
| `CACHE_TTL_SECONDS` | `300`                                       | Default TTL for cached entries (seconds).                       |
| `CACHE_DIR`         | `./.cache` under JF_ROOT                    | Directory for the filesystem driver.                            |
| `CACHE_MEMORY_MAX_MB` | `128`                                     | Most memory the `memory` driver uses (8–4096). The least recently used entries go first. |

When caching is **disabled**, every read goes straight to the source — same
behaviour as a cold cache, but without storing anything. Useful while debugging
or when you suspect stale data.

```env
# Disable caching entirely
CACHE_ENABLED=0
```

```env
# Single-node production — survives process restarts without Redis
CACHE_DRIVER=filesystem
CACHE_TTL_SECONDS=600
CACHE_DIR=./.cache
```

Restart the Node.js app after changing cache env vars. The cache singleton is
created once per process.

---

## What is cached today

jf-cache uses several layers on the public site:

| Key prefix                | What                                                                          | TTL                 | Invalidated when                                     |
| ------------------------- | ----------------------------------------------------------------------------- | ------------------- | ---------------------------------------------------- |
| `page:html:`              | **Full rendered HTML** for public pages                                       | `CACHE_TTL_SECONDS` | Content, theme, menu, settings, CSS provider changes |
| `content:`                | Published pages/posts by slug, translation alternates, paginated blog queries | `CACHE_TTL_SECONDS` | Content updated or deleted                           |
| `theme:mods:`             | Active theme customization                                                    | `CACHE_TTL_SECONDS` | Theme/design save                                    |
| `menus:`                  | Navigation menus                                                              | `CACHE_TTL_SECONDS` | Menu edits                                           |
| `css:provider:`           | Active CSS framework assets list                                              | `CACHE_TTL_SECONDS` | CSS provider activate/delete                         |
| `security-headers:config` | Security header policy                                                        | 30s (5s on error)   | Security settings saved                              |

Preview mode (`?preview` / logged-in editor) **bypasses** page and layout cache.

---

## Observability

### Response headers (public pages)

Every public HTML response can include:

```http
X-Jf-Cache: hits=3; misses=1; sets=1
X-Jf-Page-Cache: HIT
```

- **`X-Jf-Cache`** — summary of all cache operations during that request
- **`X-Jf-Page-Cache`** — `HIT`, `MISS`, or `BYPASS` for the full-page HTML layer

Check in browser DevTools → Network → select a page request → Response headers.

### Object cache stats (Settings → Tools)

**Settings → Tools → Object cache** shows process-lifetime hits/misses, hit rate, key count, and sample filenames.

`GET /api/cache/stats` returns the same data for administrators.

### Debug logging

With `LOG_LEVEL=debug`, each cache operation logs to the server console:

```
[jf-cache] HIT page:html:<siteId>:/about:
[jf-cache] MISS content:published:<siteId>:about:
```

### Site Health

**Settings → Developer → Diagnostics** lists the **Object cache** (enabled state, hit rate) and,
when the app runs behind LiteSpeed, **LiteSpeed** (how it was detected and whether LiteSpeed
Cache is on). The `/api/health` JSON carries the same as an `Object cache` and a `LiteSpeed`
check.

---

## Clear the cache

**Tools page:** **Clear cache now** (does not require a restart).

**Admin API** (requires administrator role):

```http
POST /api/cache/clear
```

**CLI** (authenticated against your running site):

```bash
justflows cache clear
```

Both call the same handler: wipe all cached entries and return `{ ok: true, enabled, clearedAt }`.

If you only changed content, you usually do not need to clear manually — content
routes already invalidate the `content:` prefix on save and delete.

---

## The API

Server code uses the shared singleton in
`apps/server/src/lib/cache/jf-cache.ts`. For example, from a route under
`apps/server/src/routes/content/`:

```ts
import { getJfCache } from "../../lib/cache/jf-cache.js";

const cache = getJfCache();
```

The `@justflows/cache` package provides the underlying types and factory. Plugins
or standalone scripts can use `createJfCache()` from that package directly if
they need their own instance.

### `remember(key, ttlSeconds, fn)` — preferred

Read-through cache with **in-flight deduplication**. If ten requests miss the
cache at the same time, the fetch function runs once. This is the main pattern
— closest to Next.js `unstable_cache`.

```ts
const menu = await getJfCache().remember(`menus:primary:${siteId}`, 300, () =>
  loadMenuFromDatabase(siteId),
);
```

- **Hit:** returns the stored value, `fn` is not called.
- **Miss:** runs `fn`, stores the result for `ttlSeconds`, returns it.
- **Disabled (`CACHE_ENABLED=0`):** always runs `fn`, never stores.

### Low-level methods

| Method                         | Purpose                                                       |
| ------------------------------ | ------------------------------------------------------------- |
| `get(key)`                     | Read one entry. Returns `undefined` on miss or when disabled. |
| `set(key, value, ttlSeconds?)` | Write one entry. No-op when disabled.                         |
| `delete(key)`                  | Remove one key (and any in-flight promise for it).            |
| `invalidate(prefix)`           | Remove all keys starting with `prefix`.                       |
| `clear()`                      | Remove everything.                                            |

Use **`invalidate(prefix)`** when a whole category of data changes:

```ts
await getJfCache().invalidate("content:");
await getJfCache().invalidate("menus:");
```

Use **`delete(key)`** when you know the exact key:

```ts
await getJfCache().delete("security-headers:config");
```

---

## Key naming

Use a consistent prefix so invalidation stays simple:

```
{domain}:{variant}:{id...}
```

Examples:

```
content:published:<siteId>:about:
content:published:<siteId>:about:nl
content:published-posts:<siteId>:nl:10:0
content:alternates:<siteId>:550e8400-e29b-41d4-a716-446655440000
menus:<siteId>:primary
theme:mods:<siteId>:live
security-headers:config:<siteId>
```

On a request, Justflows also prefixes the key with `s:<siteId>:` and, for the filesystem driver, writes the file under `.cache/<siteId>/`. A publish clears that site's directory only. Keys written with no site stay in `.cache` itself.

Rules of thumb:

- Start with a **namespace** you can wipe (`content:`, `menus:`).
- Include the **site id** on every key. Locale goes in the key when the value differs per language.
- Keep keys **stable** — changing the key scheme orphan old entries until TTL
  expires or you call `clear()`.

---

## Adding cache to server code

Typical pattern:

1. Split **fetch** (database/API) from **public function** (cached wrapper).
2. Wrap with `remember()` and a TTL.
3. Call **`invalidate(prefix)`** from the write path (route handler, hook, job).

```ts
import { getJfCache } from "./jf-cache.js";

const PREFIX = "widgets:";

async function fetchFeaturedWidgets(siteId: string) {
  const db = await getDb();
  return db.query("SELECT * FROM widgets WHERE site_id = ? AND featured = 1", [siteId]);
}

export async function getFeaturedWidgets(siteId: string) {
  return getJfCache().remember(`${PREFIX}featured:${siteId}`, 300, () =>
    fetchFeaturedWidgets(siteId),
  );
}

export async function invalidateWidgetCache(): Promise<void> {
  await getJfCache().invalidate(PREFIX);
}
```

Then, in the route that saves widgets:

```ts
await saveWidget(data);
await invalidateWidgetCache();
```

Choose TTL based on how stale the data can be:

- **Security / auth-related:** short (seconds to minutes), or do not cache.
- **Published content:** `CACHE_TTL_SECONDS` is usually fine; invalidation on
  write is what keeps it correct.
- **Expensive aggregates** (menus, theme mods): minutes; invalidate on save.

---

## Drivers

### Memory

- Fastest.
- Lost on process restart.
- Good for **local development** or when you prefer simplicity over persistence.
- Bounded: at most 10,000 entries and `CACHE_MEMORY_MAX_MB` (default 128 MB,
  estimated from each value's size). Past either limit the least recently used
  entries are dropped, and expired entries are swept while writing.

### Filesystem (default)

- JSON files under `CACHE_DIR` (default `.cache/` in the app root).
- **Recommended for single-node production** — survives restarts without Redis.
- Not shared across multiple Node processes or machines — use only when you run
  a single instance.
- Keys read or written in the last 2 seconds are answered from memory (up to
  2,000 keys and 32 MB), so hot keys such as the security headers do not cost a
  file read on every request. Values are parsed fresh on every read, exactly as
  from disk, and a delete or invalidation in the same process clears them at once.
- Expired files are deleted when their key is read, and by an hourly job
  (`cache.purge-expired`) for keys nobody reads again.

### Plugin cache stores

For multi-instance deployments where every process must see the same cache
entries and invalidations, a plugin can provide the backend, for example one
backed by Redis. Core ships no external driver and holds no store settings; the
plugin reads its own configuration (see that plugin's README).

1. Activate the plugin **on the main site**. Its store then appears in
   **Settings → Tools → Performance suite → Driver**.
2. Pick it and save, or set `CACHE_DRIVER=plugin:<pluginId>.<storeId>` in
   every process's `.env`.
3. Every process must use the same driver and the same store settings.

How the host treats the store:

| Situation                                               | Behaviour                                                                                         |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Before the plugin registers the store (startup)         | Bypass: reads miss, writes are skipped. Nothing is served from a local copy.                      |
| Plugin inactive, or active only on another site         | Bypass, shown as **Unavailable** in Tools and as a warning in Site Health.                        |
| Store cannot be configured (`create()` throws)          | Bypass, with the plugin's message in Tools and Diagnostics.                                       |
| A read fails or takes longer than 2 s                   | That read is a miss.                                                                              |
| A write fails                                           | That write is skipped.                                                                            |
| A `delete`, `invalidate`, or `clear` fails (or a bulk call exceeds 30 s) | Bypass until a full `clear()` of the store succeeds (retried at most every 5 s), so no process keeps serving an entry whose invalidation was lost. |

Failures are reported in **Settings → Developer → Diagnostics** at most once a minute per
operation. Pages keep rendering throughout; they are just not cached.

A process that cannot reach the store while others can (a network partition)
cannot stop the others from reading an entry it failed to invalidate. Its
recovery `clear()` fixes that as soon as it reconnects; until then the entry's
TTL is the upper bound.

Switching away from a plugin store and back can leave entries the other driver
never invalidated. Use **Clear cache now** after switching back.

#### Writing a store

Declare `cache:store` in the manifest and register during `activate`. The host
builds the store only when it is selected, and closes it on deactivate.

```ts
import type { CacheStore, PluginContext } from "@justflows/sdk";
import { cacheKeyMatchesPrefix } from "@justflows/sdk";

export function activate(ctx: PluginContext) {
  ctx.cache.registerStore?.({
    id: "shared",
    label: "My shared store",
    create: ({ defaultTtlSeconds }): CacheStore => connectToMyService(defaultTtlSeconds),
  });
}
```

`CacheStore` methods take host keys (already prefixed `s:<siteId>:` for site
data) and JSON-serializable values. `set` always receives a TTL; 0 means no
expiry. `invalidate(prefix)` must remove exactly the keys
`cacheKeyMatchesPrefix(key, prefix)` accepts: a logical prefix (`page:html:`)
also covers that tail inside every site. `clear()` removes only this
installation's keys. `status()` is shown in Tools; never include credentials in
its `detail`. Optional `stats()` feeds the key count, and `close()` releases
connections. Reject on failure; the host applies the behaviour above.

---

## Plugins and hooks

### `ctx.cache` — shared jf-cache for plugins

Every plugin gets a namespaced cache on `PluginContext`. Keys are stored under
`plugin:{pluginId}:…` and cannot touch core or other plugins.

```ts
export async function activate(ctx: PluginContext) {
  const products = await ctx.cache.remember("products:list", 120, async () => {
    return fetchProductsFromApi();
  });

  ctx.hooks.action("content.published", async () => {
    await ctx.cache.invalidate("products:");
  });

  ctx.hooks.action("cache.revalidated", (event) => {
    ctx.logger.info("Core cache revalidated", {
      trigger: event.trigger,
      objects: event.objects,
    });
  });
}
```

| Method                   | Purpose                              |
| ------------------------ | ------------------------------------ |
| `remember(key, ttl, fn)` | Read-through with in-flight dedupe   |
| `get` / `set` / `delete` | Direct access                        |
| `invalidate(prefix?)`    | Wipe plugin keys (omit prefix = all) |
| `registerStore(def)`     | Offer a backend for the whole cache (`cache:store`, main site only; see [Plugin cache stores](#plugin-cache-stores)) |

When global caching is disabled, `remember` still runs `fn` and writes are no-ops.

### Response headers

Use the existing `http.responseHeaders` filter to adjust `Cache-Control` (or other
headers) for public responses — GZIP itself is core middleware, not plugin-controlled.

### Own instance (optional)

Plugins may still create a private cache with `createJfCache()` from `@justflows/cache`
if they need an isolated driver. Prefer `ctx.cache` for the shared store.

On an action hook (`content.published`, `app.started`), precompute and store.
On a filter (`content.render`), read from cache — see
[Hooks — Synchronous hooks](./HOOKS.md#synchronous-hooks) for render-path constraints.

---

## Debugging stale data

1. Set `CACHE_ENABLED=0` and reproduce. If the bug disappears, it is cache-related.
2. Run `justflows cache clear` or `POST /api/cache/clear`.
3. Confirm the **write path** calls `invalidate()` / revalidation for the right objects.
4. Check TTL — a long TTL without revalidation will show old data until expiry.
5. Check **Settings → Tools → Revalidate on update** — if off, updates will not clear cache layers.

---

## Performance suite (GZIP + browser cache)

Beyond object cache, Justflows can compress responses and send browser cache headers.
Configure everything from **Admin → Settings → Tools → Performance suite**, or set these in `.env`:

| Variable                          | Default                                     | Purpose                                                       |
| --------------------------------- | ------------------------------------------- | ------------------------------------------------------------- |
| `JF_GZIP_ENABLED`                 | Fresh install: `0`. Fallback if unset: off. | GZIP-compress HTML, JSON, CSS, JS when the client accepts it. |
| `JF_GZIP_LEVEL`                   | `6`                                         | Compression level (1 = fast, 9 = smallest).                   |
| `JF_GZIP_MIN_BYTES`               | `1024`                                      | Skip compression below this response size.                    |
| `JF_BROWSER_CACHE_ENABLED`        | Fresh install: `0`. Fallback if unset: off. | Send `Cache-Control` on public HTML and static assets.        |
| `JF_BROWSER_CACHE_HTML_MAX_AGE`   | `60`                                        | `max-age` for public HTML pages (seconds).                    |
| `JF_BROWSER_CACHE_STATIC_MAX_AGE` | `86400`                                     | `max-age` for `/uploads`, `/public`, `/assets` (seconds).     |
| `JF_BROWSER_CACHE_SWR`            | `300`                                       | `stale-while-revalidate` for HTML pages.                      |

### Revalidate on update

| Variable                   | Default                                     | Purpose                                                         |
| -------------------------- | ------------------------------------------- | --------------------------------------------------------------- |
| `CACHE_REVALIDATE_ENABLED` | Fresh install: `0`. Fallback if unset: off. | Clear selected layers when content/menus/theme/settings change. |
| `CACHE_REVALIDATE_OBJECTS` | all                                         | Comma list: `pages,content,menus,theme,cssProviders,site`.      |

When a page/post is saved, only **selected** layers that the trigger affects are cleared
(e.g. content updates clear `content` + `pages` if both are selected). Disable to rely
on TTL alone. Emits `cache.revalidated` for plugins.

### CDN purge

That same save also tells the site's CDN to drop its cached pages
(`https://<hostname>/*` for every hostname of the site). Connect a CDN under
**Admin → Settings → CDN** (`/admin/settings/cdn`, `settings:manage`):

| Provider  | Fields                                                                    |
| --------- | ------------------------------------------------------------------------- |
| Bunny.net | Account API key (required), pull zone ID (optional, for a full-zone purge) |

The connection is saved on the platform site only, in `site_settings`
(`cdn_provider`). A customer site does not get that form. Its page only purges
that site's hostnames (`https://<hostname>/*`) through the platform connection.
Secret fields are encrypted with `APP_SECRET` and never returned; the page shows
their last four characters. **Test connection** checks the credentials; **Purge
this site** clears the site at the CDN by hand. Turning a connection off keeps it
without purging.

When the platform site has no connection turned on, every site falls back to the
installation's environment:

| Variable             | Purpose                                                  |
| -------------------- | -------------------------------------------------------- |
| `BUNNY_API_KEY`      | Bunny.net account API key used for every site.          |
| `BUNNY_PULL_ZONE_ID` | Pull zone cleared when the whole zone has to be purged. |

Without either, only the server cache is cleared. A CDN failure is logged and never
fails the save.

Providers live in `apps/server/src/lib/cdn/providers/`. To add one, implement
`CdnProviderAdapter` (`verify`, `purgeUrls`, `purgeAll`, and its `fields`), add its id
to `CDN_PROVIDER_IDS`, register it in `providers/index.ts`, and add
`cdn.fields.<provider>.<field>` labels to the admin catalogs.

The static-site exporter's optional auto-rebuild (`STATIC_EXPORT_AUTO=1`) listens
on this same `cache.revalidated` action, so it needs `CACHE_REVALIDATE_ENABLED=1`
to fire. See [Static / edge export](STATIC-EXPORT.md).

### LiteSpeed / OpenLiteSpeed (LSCache)

On LiteSpeed Web Server or OpenLiteSpeed, LiteSpeed's own page cache can serve public pages
without reaching Node. Justflows steers it with response headers only, so nothing is
installed on the server beyond the vhost config.

**Set up the vhost.**

- **OpenLiteSpeed:** [`docker/openlitespeed.conf`](../docker/openlitespeed.conf) is a complete
  virtual host next to `docker/nginx.conf`: a proxy to the Node process on `127.0.0.1:3000`
  (WebSocket context for plugins that need one), `/uploads/` through the app (never a
  static context: the app adds `Content-Disposition`, `X-Content-Type-Options: nosniff` and
  the sandbox CSP to user files and keeps `.trash`, `.private` and other sites' files
  private), security headers, the cache module in "look up, store only when told" mode,
  rewrite rules that stop LiteSpeed from storing anything for `jf_session`, the admin, the API
  and account pages, a TLS listener, and `maxReqBodySize 110M`. LiteSpeed appends to
  `X-Forwarded-For` and sends `X-Forwarded-Proto`, so the default `TRUST_PROXY=loopback`
  keeps per-IP rate limits working.
- **LiteSpeed Web Server (Enterprise) with Apache configuration:** define an external app of
  type *Web Server* named `justflows` at `127.0.0.1:3000`, then proxy to it and turn on cache
  lookup in the vhost or `.htaccess`:

  ```apache
  <IfModule LiteSpeed>
    CacheLookup public on
  </IfModule>
  RewriteEngine On
  RewriteCond %{HTTP_COOKIE} jf_session= [OR]
  RewriteCond %{REQUEST_URI} ^/(admin|api|ext|install|login|logout|register|account|platform-account|uploads)(/|$) [NC]
  RewriteRule .* - [E=Cache-Control:no-cache]
  RewriteRule ^(.*)$ http://justflows/$1 [P,L]
  ```

  Keep server-level *Enable Public Cache* off and *Check Public Cache* on; Justflows marks
  each response.

Then set `JF_LITESPEED=1` in `.env`. A proxied process cannot see what is in front of it. You
can set it before running the setup wizard: the wizard keeps settings it does not write
itself.

**LiteSpeed's Node runtime.** LiteSpeed can also start Justflows itself (`lsnode.js`, as used
by cPanel's *Setup Node.js App* on LiteSpeed hosts and OpenLiteSpeed's App Server context):
set the startup file to `server.js` and the app root to the Justflows folder. `server.js`
listens on the socket LiteSpeed hands it, and the app detects the runtime on its own (process
title `lsnode:…`, `LSNODE_*` variables), so `JF_LITESPEED` is not needed. Saving settings
that need a restart writes `tmp/restart.txt`, which LiteSpeed watches like Passenger does,
and the app reloads on the next request. If that file cannot be written, the admin asks you
to restart the app in the hosting panel (or change `tmp/restart.txt` yourself).

**Turn it on** in **Settings → Tools → Performance suite → LiteSpeed Cache**. The card only
appears when LiteSpeed is detected; off by default.

| Variable             | Default | Purpose                                                                                  |
| -------------------- | ------- | ---------------------------------------------------------------------------------------- |
| `JF_LSCACHE_ENABLED` | `0`     | Send LiteSpeed Cache headers. Inert unless LiteSpeed is detected.                        |
| `JF_LSCACHE_TTL`     | `600`   | Seconds LiteSpeed keeps a page (1 to 604800). A content type's own shorter time wins.   |
| `JF_LITESPEED`       | unset   | `1`: LiteSpeed proxies this app. `0`: hide the feature even when LiteSpeed is detected. |

**What the app sends** (only while LSCache is on and LiteSpeed is detected):

- An anonymous `200` HTML page that the app itself marks shareable gets
  `X-LiteSpeed-Cache-Control: public, max-age=<ttl>`, `X-LiteSpeed-Vary: cookie=jf_session,
  cookie=jf_locale`, and `X-LiteSpeed-Tag` with the site, every object layer, the content
  type and the entry. A page drawn from a menu, the theme or settings is dropped when any of
  them changes.
- The `_lscache_vary` cookie keeps signed-in visitors and visitors with a chosen language
  apart from the shared anonymous copy. LiteSpeed always adds this cookie to its cache key;
  `X-LiteSpeed-Vary` and the rewrite rules above do not change the lookup on OpenLiteSpeed,
  and a rewrite `no-cache` only stops storing. The app sets `_lscache_vary=session` (plus
  `.locale-<code>` when `jf_locale` is set, or `locale-<code>` alone) on the response that
  signs a visitor in or switches the language, and clears it on sign-out. It holds no
  identity, only that state. A response that sets or clears it is never cached. A visitor
  who was signed in before LiteSpeed Cache was turned on gets the cookie on their next
  uncached request, for example any admin page. The cookie is declared as *necessary* in the
  cookie registry while LiteSpeed Cache is on.
- Everything else gets `X-LiteSpeed-Cache-Control: no-cache`: the admin and the API (next to
  their `Cache-Control: no-store`), `/ext/`, `/uploads/`, account pages, sign-in, previews,
  signed-in visitors (`jf_session`), API keys, private content (`private`/`no-store`),
  responses that set a cookie, redirects and errors.

Tags follow the object cache key prefixes, starting with the site so several sites can share
one vhost (`<site>` is the site id without dashes):

| Tag                          | Purged when                                          |
| ---------------------------- | ---------------------------------------------------- |
| `jf_<site>`                  | any CDN purge of the site (every content save, trash, visibility, site cache flush) |
| `jf_<site>_page_html`        | anything that clears `pages`, comments, discussion    |
| `jf_<site>_content`          | content changes                                       |
| `jf_<site>_menus`            | menu changes                                          |
| `jf_<site>_theme_mods`       | theme changes                                         |
| `jf_<site>_css_provider`     | CSS provider changes                                  |
| `jf_<site>_site_ctx`         | settings and theme changes                            |
| `jf_<site>_type_<type>`      | (label only, for manual purges)                       |
| `jf_<site>_entry_<id>`       | (label only, for manual purges)                       |

**Purges.** Every change that runs revalidation (`revalidateOnUpdate`) purges the tags of the
layers its trigger touches, limited to `CACHE_REVALIDATE_OBJECTS`, and does so even while
`CACHE_REVALIDATE_ENABLED` is off (LiteSpeed keeps whole pages, so it must hear about every
change). Each CDN purge of a site purges `jf_<site>`. **Clear cache** in the Performance
suite and an installation-wide clear send `X-LiteSpeed-Purge: *`.

LiteSpeed only reads `X-LiteSpeed-Purge` on a response, so purges are queued per site and
sent on that site's next response from the same process, normally the admin save that caused
them. A change made in the background (a scheduled publish, a job) is purged on the next
uncached request to that site; until then the page lives at most `JF_LSCACHE_TTL`.

**With the static export.** The object cache, the static export and LiteSpeed Cache work
together: LiteSpeed sits in front, and on a miss the app answers from the export file when
there is one (`X-Justflows-Render: static-export`), otherwise from the object cache or a fresh
render. Every public page that may be shared gets the same LiteSpeed headers, whichever layer
produced it. In on-demand mode a save only marks export files stale, and the next visitor gets
the old file once while the new one renders; that response carries
`X-Justflows-Export: stale` and `X-LiteSpeed-Cache-Control: no-cache`, because the save has
already purged LiteSpeed and nothing purges again when the new file lands. The request after
that gets the fresh file, which LiteSpeed keeps. With an export in object storage (full
mode), the deploy purges the site's tag, which LiteSpeed hears on the site's next uncached
response, as with other background changes.

**Check it.** Request a public page twice while signed out and look at the response header
`X-LiteSpeed-Cache`: `miss` the first time, `hit` the second. Save the page in the admin and
look at that save's response: it carries `X-LiteSpeed-Purge: tag=…`. The next public request
is a `miss` again. Then sign in and open a public page: the browser now sends
`_lscache_vary=session`, and the page is a `miss` every time. With `curl`, send both cookies
(`Cookie: jf_session=…; _lscache_vary=session`); `jf_session` alone still gets the anonymous
copy, because LiteSpeed answers before the app sees the request.

Admin and API routes always receive `Cache-Control: no-store`. GZIP adds
`Content-Encoding: gzip` and `Vary: Accept-Encoding` on compressed responses.

Verify in browser DevTools → Network: look for `Content-Encoding: gzip` and
`Cache-Control` on public pages.

---

## Package layout

| Path                                    | Role                                                        |
| --------------------------------------- | ----------------------------------------------------------- |
| `packages/cache/`                       | `@justflows/cache` — adapters, `JfCache`, `createJfCache()`, `DelegatingCache`, `GuardedCache` |
| `apps/server/src/lib/cache/cache-stores.ts` | Plugin cache store registry and selection               |
| `apps/server/src/lib/cache/jf-cache.ts` | Server singleton wired from `.env`                          |
| `packages/core/src/config/`             | `CacheConfigSchema`, env loading                            |

For a mental model: **`@justflows/cache`** is the library; **`getJfCache()`**
is the one shared instance the running server uses.

## Scheduled transitions

Due publishing and expiry clear content, page and menu caches through the
committed scheduling event. This is mandatory even when optional save-time
revalidation is disabled, so cached pages cannot retain an expired entry until
TTL. Feed plugins invalidate on the actual `content.published` /
`content.unpublished` action. Shared preview responses are always private and
`no-store`. See [Scheduled publishing](SCHEDULING.md).
