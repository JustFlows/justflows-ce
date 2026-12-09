# Content type configuration

Administrators configure each type under **Content → Content types** (shown in
Developer mode). Save changes
explicitly after editing settings or fields. Existing types keep their previous
behavior until an override is saved.

| Setting | Behavior |
| --- | --- |
| Label / plural label | The main label names an individual entry; the optional plural label appears in the content type overview. |
| Names per language | Shown when the site has more than one language (`settings.localeLabels`). Pick a language by its code (`nl-NL`, `en-US`); a dot marks the languages that already have names, and the chosen language's full name is shown under the codes. For each site language, the name and plural name visitors and AI search read, such as the section titles of the SEO plugin's llms.txt. An empty language uses the label and plural label. The label stays the name staff see in the admin, whatever their admin language. Settings → Languages → Move content moves these names too. |
| Description | Describes the type in the overview. |
| Content editor | Automatic keeps the existing type/plugin default. Block builder and Custom fields select the editor used for entries. Existing blocks and fields are preserved. Plugins can still override the editor through `content.editor`. |
| First in Create | Lists the type first in the **Create** menu at the top of the admin. Pages and posts are on by default; other types opt in. |
| Revision history | Enables capture of new historical restore points. Turning it off preserves old history, working drafts, autosave, version checks, and scheduling. |
| Draft previews | Controls staff previews and shareable preview links, including previously issued links. |
| Public search | Inherit site/plugin search configuration, explicitly include, or explicitly exclude the type. Admin search still includes it. |
| SEO metadata and sitemap | Enables the entry editor's SEO settings, their public rendering, and published entries in the core sitemap. Turning this off is not a `noindex` directive or access restriction; use Search engine indexing for that. |
| Search engine indexing | **Index** (default) or **Don't index** (`settings.indexing`). Don't index prints `<meta name="robots" content="noindex, follow">` on entries of this type and leaves them out of the sitemap. Each entry can override the type under **Advanced** → **Search engine indexing** (`fields.indexing`: `index`, `noindex`, or not set to follow the type), the same way an entry overrides the type's Cache-Control. A page chosen as an error page (Theme customize → Error pages: 404, 403, 410, 429 or website not found) and its translations are always Don't index, whatever they say, so they never reach the sitemap, llms.txt or search results. Members-only entries are already left out, because the sitemap and `ctx.content.listPublished` read as an anonymous visitor. |
| Comments | Inherit the site default, enable comments by default, or disable them for the whole type. Disabled wins over an entry's Open override. Existing moderation, CAPTCHA, spam checks, and age limits still apply. |
| Cache-Control | Inherit site policy or set a type policy. Private account and sign-in types remain locked to never cache. |
| Limit blocks | Only the ticked blocks can be added to entries of this type (`settings.allowedBlocks`). See below. |
| Limit patterns | The editor suggests only patterns from the ticked categories (`settings.patternCategories`). |

Account and sign-in types cannot opt into public search, SEO, indexing, or comments.

### What "Limit blocks" covers

The editor offers only the allowed blocks, and it refuses pasted blocks,
patterns and reusable-block references that contain others, naming the blocks
it refused. The server applies the same rule to every write: the admin API, the
management API (`/api/manage/v1/content`) and the MCP tools that use it answer
`400 block_not_allowed` with the refused block types. Blocks an entry already
holds stay allowed, so entries made before the type was limited still open and
save.

The authenticated content-type endpoints accept a `settings` object on create or
update and return normalized settings on reads. `PATCH /api/manage/v1/content-types/{slug}`
(and the `content_types_update` tool) also takes `localeLabels`, such as
`{ "en": { "label": "Article", "pluralLabel": "Articles" }, "de": null }`, merged
into the stored names without sending every other setting; `null` removes a
language. The public `GET /api/v1/content-types` returns `pluralLabel` and
`labels` (the names per language) for each type. Settings are scoped to the site
and stored in the additive `0050_content_type_settings` migration, with PostgreSQL
and MySQL/MariaDB variants. Normal startup applies pending migrations.

This configuration does not introduce custom per-type URL patterns, edit leases,
relations, or a switch to remove the core draft workflow. URL configuration
continues to use Settings → Permalinks; version conflict checks remain active.
