# News from Justflows

**Home** can show a **From Justflows** card: announcements, new releases,
events and offers that Justflows publishes for site owners, much like the news
box on a WordPress dashboard. It shows to administrators and sits at the top of
Home, above everything else.

## Which sites show an item

Every item has an audience:

| `audience` | Shows on |
| --- | --- |
| left out | The installation root only, for whoever runs the installation (core updates, for example) |
| `subsites` | Only the other sites of a multisite installation, such as the sites of Justflows Cloud customers |
| `all` | Every site |

A single-site installation is its own root, so it shows items without an
audience and those for `all`. The other sites do not fetch anything: they read
the root's stored copy.

## What is sent

Nothing about your site. The root site's server fetches
`https://api.justflows.com/v1/admin/news` shortly after start and then every six
hours, with no query, cookies or identifying headers. Which items show (dates,
core version, what an administrator dismissed) is worked out on your server.
The admin page reads only the stored copy.

**Images** are the one exception. An item's cover image and the images in its
full post are not copied onto your server: the administrator's browser loads
them from `https://api.justflows.com/v1/admin/news/media/…` while Home or the
post is open. Those requests carry no referrer, no cookies and nothing from
your site; Justflows sees the request the way any web server does (an IP
address and the browser's user agent). The admin's Content-Security-Policy
allows that one origin for images only (`img-src`); it cannot run script or
receive data. If you replaced the admin policy under Settings → Security
headers, add `https://api.justflows.com` to its `img-src` to see the images,
or leave it out and the posts show without them.

## Turning it off

Only the installation root decides; the other sites have no news setting.

- **Everything:** on the root, Settings → General → **News from Justflows**.
  Turning it off also stops the fetch, so no site of the installation shows
  news.
- **Other sites only:** on the root, Settings → General → **Show news on the
  other sites of this installation**. On unless turned off; the root keeps its
  own news.
- **One item:** **Dismiss** hides it for that administrator; the next item moves
  up.

## All news

Home shows at most three items. **All news** on the card lists every item this
installation may show now (inside its dates and meant for this core version),
up to the 20 the feed carries, newest first. Items the administrator dismissed
are marked **Dismissed** and have **Show again**, which puts them back on Home.
**Read more** opens an item's post, with **Back to all news**. When every item
is dismissed the card steps aside and a **Show news from Justflows** link takes
its place, so the list stays one click away. Items outside their dates, for
other core versions, or no longer published are not listed.

## What an item may contain

Core accepts only well-formed items and leaves out the rest, so a bad feed
cannot put markup or foreign links in front of an owner. The feed is
`{ "items": [ … ] }` with at most 20 items (512 KB in all); Home shows at most
three.

| Field | Rule |
| --- | --- |
| `id` | Lowercase words joined by hyphens, at most 60 characters, unique |
| `kind` | `news`, `release`, `event` or `offer` |
| `title` | Plain text, at most 120 characters, one string or one per language (`{ "en": …, "nl": … }`) |
| `text` | Plain text, at most 400 characters, as above |
| `link` | Optional. `https://justflows.com/…` or another public `*.justflows.com` address (never the operator platform's own address), or an admin page such as `/admin/marketplace` |
| `linkLabel` | Optional. At most 40 characters; "Read more" when left out |
| `image` | Optional cover image: `{ "src": …, "alt": … }`. `src` must be a news image address (below); `alt` is plain text, at most 300 characters, one string or one per language. Leave `alt` out for a decorative image |
| `body` | Optional full post, one per language: `{ "en": [ blocks ], "nl": [ … ] }`, at most 60 blocks each (below) |
| `startsAt`, `endsAt` | Optional ISO dates; the item shows from `startsAt` until before `endsAt` |
| `minVersion`, `maxVersion` | Optional core versions (inclusive) the item is meant for |
| `audience` | Optional. `subsites` or `all`; left out, the installation root only (see above) |

Text is shown as written, never as HTML. Links to justflows.com open in a new
tab; admin links stay in the admin.

A news image address is exactly
`https://api.justflows.com/v1/admin/news/media/<32 hex characters>.<png|jpg|jpeg|webp|gif|avif>`.
Anything else (another host, SVG, a path trick) makes the item invalid.

### The full post

When an item has a `body`, the card's **Read more** opens the post in a dialog
in the admin, in the administrator's language (or English). The item's `link`
then sits at the end of the post as its main button. A post is a list of these
blocks, drawn by the admin itself; there is no HTML block:

| Block | Shape |
| --- | --- |
| Heading | `{ "type": "heading", "level": 2 or 3, "text": … }` (at most 200 characters) |
| Paragraph | `{ "type": "paragraph", "content": [ runs ] }` |
| List | `{ "type": "list", "ordered": true or false, "items": [ [ runs ], … ] }` (at most 50 items) |
| Quote | `{ "type": "quote", "content": [ runs ], "attribution": … }` |
| Image | `{ "type": "image", "src": news image address, "alt": …, "caption": … }` |
| Buttons | `{ "type": "buttons", "buttons": [ { "label": …, "href": …, "primary": true or false } ] }` (1 to 3) |
| Divider | `{ "type": "divider" }` |

A run is `{ "text": …, "bold": true, "italic": true, "code": true, "href": … }`
where everything but `text` is optional. Every `href` follows the same rule as
`link`. An item whose post breaks a rule is left out whole, like any other bad
field.

## Where the items come from

Justflows writes the items on its own site, in the normal content editor, and
`api.justflows.com` turns them into the feed: the entry's blocks become the
post (headings, paragraphs, lists, quotes, images, buttons and dividers; other
blocks are left out), its **Audience** field (main site only, subsites only, or
every site) becomes `audience`, and its images are served from the news image address
above, only while a published item uses them. The address in core stays the
same when that source changes.
