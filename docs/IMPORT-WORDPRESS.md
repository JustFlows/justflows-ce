# Importing from WordPress

**Settings → Tools → Import from WordPress** reads the export file WordPress
makes and brings its content into Justflows. Administrators only.

## What moves and what does not

| From WordPress                          | In Justflows                                                                                  |
| --------------------------------------- | --------------------------------------------------------------------------------------------- |
| Posts and pages                         | Posts and pages, as blocks you can edit                                                       |
| Block-editor blocks                     | The matching Justflows block (see [Block mapping](#block-mapping))                            |
| Classic-editor content                  | Paragraphs, headings, lists, images, quotes, code, tables, embeds                             |
| Images and files (media library)        | Media library items, with alt text and caption; content links point at the new copies       |
| Featured image                          | The entry's featured image                                                                    |
| Categories (with parents) and tags      | Categories and tags, assigned to the posts                                                    |
| Author                                  | The user with the same email address, or you                                                  |
| Publish date, excerpt, slug             | Kept                                                                                          |
| Old URLs (`/2024/01/my-post/`, `/?p=12`) | 301 redirects to the new entry, when you turn this on                                         |

Not imported:

- **Themes, page-builder layouts and plugin features.** Elementor, Divi,
  WPBakery and similar builders store layouts as shortcodes or their own
  blocks. Their content is kept as an HTML block and listed in the report, so
  you can rebuild those parts with Justflows blocks, a theme or a plugin.
- **Comments, menus and custom post types.** Menus and other post types are
  counted as skipped in the report.
- **Page hierarchy.** Justflows pages have no parent page. Pages that had one
  are listed as a warning, so you can check their addresses.

Forms, shop products and SEO data from WordPress plugins are not moved either.

## Steps

1. In WordPress, go to **Tools → Export**, choose **All content** and download
   the file. With **All content**, the media library comes along. An export of
   only posts or pages still works: the importer downloads the images that the
   content links to.
2. In Justflows, open **Settings → Tools → Import from WordPress** and choose the
   `.xml` file. The file can be up to 50 MB.
3. Choose the options (below) and click **Preview**. The preview writes nothing
   and downloads nothing. It shows what would be created, how many files would
   be downloaded, which blocks and shortcodes would be kept as HTML, and the
   warnings.
4. Click **Import**.

Keep the WordPress site online until the import is done: images are downloaded
from it.

### Options

| Option                                    | Default | What it does                                                                                                                                                |
| ----------------------------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Import images and files**               | On      | Downloads uploads into the media library and points content at them. Off: images keep loading from the old WordPress site.                                  |
| **Publish what is published in WordPress** | Off     | Off: every entry arrives as a draft, like a new entry. On: entries published in WordPress are published here, with their WordPress publish date.            |
| **Redirect old WordPress addresses**      | Off     | Adds a 301 redirect from each published entry's old path and from `/?p=<id>` to the new entry, in the [Redirect manager](REDIRECTS.md).                     |

Password-protected and scheduled entries always arrive as drafts. Set their
visibility or schedule in the editor.

## Importing again

The importer remembers each entry it created by its WordPress GUID. Importing
the same export again skips those entries, reuses files that are already in the
media library and existing categories and tags, and imports only what is new.
An entry you moved to the trash counts as gone and is imported again.

Redirects are only made for published entries, because a draft has no public
address. To add them later, publish the entries, then import the same file again
with **Redirect old WordPress addresses** on. Redirects that already exist,
and old paths that are now real pages on this site, are left alone.

## Media

Each upload is stored once, however many sizes WordPress made of it:
`photo.jpg`, `photo-300x200.jpg` and `photo-scaled.jpg` all point at the same
media item. The file is named after its WordPress folder, such as
`2024-01-photo.jpg`, which is how a second import finds it again.

The importer first tries the original file and then the resized copy the content
uses. Downloads follow the same rules as other server-side fetches: HTTP or HTTPS
on ports 80 and 443, no private, loopback or link-local addresses (also after a
redirect), a 60-second timeout per file and the upload size limit
(`JF_MAX_UPLOAD_MB`). Files go through the normal media checks: allowed types,
contents that match the type, and the media library quota. A file that cannot be
downloaded or is refused is listed in the report; the entries that use it keep
the old URL.

## Block mapping

| WordPress block                                         | Justflows block                       |
| ------------------------------------------------------- | ------------------------------------- |
| Paragraph, Verse                                        | Paragraph                             |
| Heading                                                 | Heading                               |
| List (nested lists too)                                 | List                                  |
| Quote, Pullquote                                        | Quote                                 |
| Code, Preformatted                                      | Code                                  |
| Image                                                   | Image                                 |
| Gallery, `[gallery]`                                    | Columns, one image per column         |
| Columns (2 to 4) / Column                               | Columns / Column                      |
| Group, Row, Stack                                       | Group                                 |
| Buttons / Button                                        | Buttons / Button                      |
| Cover                                                   | Cover                                 |
| Media & Text                                            | Media & Text                          |
| Details                                                 | Details                               |
| Table                                                   | Table                                 |
| Separator / Spacer                                      | Divider / Spacer                      |
| Embed, a bare YouTube/Vimeo/… URL, `[embed]`            | Embed                                 |
| Video / Audio / File                                    | Video / Audio / File                  |
| Custom HTML                                             | HTML                                  |
| `[caption]`                                             | Image with caption                    |
| More, Page break                                        | Left out                              |
| Anything else (other blocks, shortcodes, iframes)       | HTML block, listed in the report      |

A third-party block that only wraps other blocks is unwrapped, so the blocks
inside stay editable. HTML blocks are cleaned the same way as any HTML block:
scripts, event handlers and iframes are removed. An iframe from YouTube or Vimeo
becomes an Embed block; other iframes are listed in the report.

## Static export

An imported site can be [exported to static files](STATIC-EXPORT.md) like any
other. Forms and comments still need a running Justflows site to post to; set
`STATIC_EXPORT_ORIGIN_URL` (see
[Dynamic features](STATIC-EXPORT.md#dynamic-features)).

## API

`POST /api/import/wordpress`, administrator session, `multipart/form-data`:

| Field             | Value                                                  |
| ----------------- | ------------------------------------------------------ |
| `file`            | The `.xml` export (required, up to 50 MB)              |
| `dryRun`          | `true` to preview; default `false`                     |
| `importMedia`     | default `true`                                         |
| `keepStatus`      | default `false`                                        |
| `createRedirects` | default `false`                                        |

Flags accept `true`/`false`, `1`/`0` or `on`/`off`. The answer is a report:

```json
{
  "ok": true,
  "dryRun": false,
  "statusMode": "draft",
  "found": { "posts": 12, "pages": 4, "attachments": 30, "categories": 5, "tags": 9, "skipped": 7 },
  "created": { "posts": 12, "pages": 4, "media": 28, "categories": 5, "tags": 9, "redirects": 0 },
  "published": 0,
  "alreadyImported": 0,
  "media": { "toImport": 30, "reused": 0, "failed": [{ "url": "https://old.example.com/wp-content/uploads/2023/05/menu.pdf", "error": "HTTP 404" }] },
  "unmapped": [{ "name": "elementor/widget", "count": 6 }],
  "skippedTypes": [{ "type": "nav_menu_item", "count": 7 }],
  "warnings": [{ "code": "pageParents", "count": 2 }],
  "errors": []
}
```

`warnings[].code` is one of `passwordProtected`, `scheduled`, `pageParents`,
`mediaOff`, `redirectsDraftsOnly`, `redirectsFailed` or `termsFailed`. `stopped`
is set when a quota ended the import early. `imported` (`posts`, `pages`,
`skipped`) is still returned for older callers.

A file that is not `.xml` answers `400`; a file that is not a WordPress export,
or that has more than 50,000 items, answers `422`. The import runs during the
request; very large sites with many images can take several minutes.
