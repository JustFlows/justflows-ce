# News from Justflows

The installation root's **Home** can show a **From Justflows** card:
announcements, new releases, events and offers that Justflows publishes for
site owners, much like the news box on a WordPress dashboard. It shows only to
administrators of the installation root, never on other sites of a multisite
installation, and sits below the rest of Home.

## What is sent

Nothing about your site. The root site's server fetches
`https://api.justflows.com/v1/admin/news` shortly after start and then every six
hours, with no query, cookies or identifying headers. Which items show (dates,
core version, what an administrator dismissed) is worked out on your server.
The admin page reads only the stored copy and never contacts Justflows itself.

## Turning it off

- **Site owners:** Settings → General → **News from Justflows**. When it is off,
  Home shows no news and the server stops fetching.
- **Hosting operators:** set `JF_DISABLE_JUSTFLOWS_NEWS=1`. The fetch never runs
  and the card never shows.
- **One item:** **Dismiss** hides it for that administrator; the next item moves
  up.

## What an item may contain

Core accepts only well-formed items and leaves out the rest, so a bad feed
cannot put markup or foreign links in front of an owner. The feed is
`{ "items": [ … ] }` with at most 20 items; Home shows at most three.

| Field | Rule |
| --- | --- |
| `id` | Lowercase words joined by hyphens, at most 60 characters, unique |
| `kind` | `news`, `release`, `event` or `offer` |
| `title` | Plain text, at most 120 characters, one string or one per language (`{ "en": …, "nl": … }`) |
| `text` | Plain text, at most 400 characters, as above |
| `link` | Optional. `https://justflows.com/…` or another public `*.justflows.com` address (never `platform.justflows.com`), or an admin page such as `/admin/marketplace` |
| `linkLabel` | Optional. At most 40 characters; "Read more" when left out |
| `startsAt`, `endsAt` | Optional ISO dates; the item shows from `startsAt` until before `endsAt` |
| `minVersion`, `maxVersion` | Optional core versions (inclusive) the item is meant for |

Text is shown as written, never as HTML. Links to justflows.com open in a new
tab; admin links stay in the admin.

## Where the items come from

Justflows writes the items on its own site, and `api.justflows.com` turns them
into the feed. The address in core stays the same when that source changes.
