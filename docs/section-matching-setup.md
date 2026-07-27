# Section matching — backend setup

The **Compose** mode (`/compose`) matches a prompt against the vendored Horizon
Pro theme's section library and writes a `templates/index.json` that references
those real sections. It runs alongside the HTML builder in `/editor/[projectId]`;
neither affects the other.

Two things must be provisioned once: the database schema, and the section index
itself.

## 1. Apply the migration

`migrations/20260727120000_theme-sections.sql` creates the `vector` extension,
the shared `theme_sections` library, the `match_theme_sections` RPC, and the
per-project `project_compositions` table.

```bash
npx @insforge/cli db migrations up --all
```

The migration's last line is `NOTIFY pgrst, 'reload schema';` — without it
PostgREST will not expose the new tables, and the app reports an empty library.

## 2. Configure the embedding model

```
OPENROUTER_API_KEY=...
OPENROUTER_EMBEDDING_MODEL=openai/text-embedding-3-small
```

`text-embedding-3-small` is 1536-dimensional, matching the `vector(1536)` column.
Postgres cannot resize a `vector` column in place, so switching models requires a
new migration — not just an env change.

Embeddings always go through OpenRouter, including when `AI_PROVIDER=gemini`:
the `@google/genai` Interactions API used by that adapter has no embeddings
surface, so an `OPENROUTER_API_KEY` is required either way.

## 3. Build the section index

The indexer parses every homepage-eligible section in `base theme/sections/`,
embeds each one's corpus, and upserts the result. It is idempotent — rerun it
whenever the base theme or the corpus builder changes.

```bash
npx tsx scripts/index-sections.mts --dry-run   # parse + report, no network
npx tsx scripts/index-sections.mts             # parse, embed, upsert
```

Expect ~145 indexed sections. Template-bound sections (`main-*`, `header*`,
`footer*`, `password*`, search) and sections using nested theme blocks are
skipped and listed in the run report.

## How export works

Composed themes do **not** go through `lib/shopify/export.ts`. That path
synthesizes a theme from TypeScript template strings and runs in the browser; a
composition instead ships the real Horizon Pro theme with only
`templates/index.json` replaced, because the matched sections depend on the base
theme's own `snippets/`, `assets/base.css` color schemes, and `--spacing-scale`
variables.

Reading those 608 files is filesystem work, so composed export runs server-side
at `POST /api/compose/export` and returns the ZIP directly — there is no storage
round trip and no `theme_exports` row.

## Validation

A composition replaces exactly one file, so `templates/index.json` is the only
place it can be wrong. `validateTheme` confirms every referenced section *exists*;
it never checks that the section *declares the settings the template hands it*.
That gap matters because `POST /api/compose/export` accepts a client-supplied
`sections` array, which bypasses the schema enforcement `lib/compose/fill.ts`
applies while generating.

Two layers close it, with different authority.

**Deterministic rules** (`lib/compose/validate-index.ts`) check the template
against each section's real `{% schema %}`, loaded by `lib/sections/manifests.ts`
for just the sections in play. They block the export (HTTP 422):

- a setting id the section does not declare (Shopify drops it silently, so the
  copy simply never appears)
- a value of the wrong type, a `select`/`radio` value outside its options, or a
  `range` outside `min`/`max`
- an undeclared block type, a duplicate block id, or blocks past `max_blocks` or a
  per-type `limit`
- a `color_scheme` naming a scheme the theme does not define — the same class of
  bug that once shipped a completely unstyled theme
- an `image_picker`/`video` holding anything but blank or `shopify://…`, which is
  how a generated ImageKit URL would otherwise reach the template

Missing `padding-block-start`/`padding-block-end` is a **warning**, not an error:
it collapses the section's spacing without breaking the page.

These rules are calibrated against the base theme's own shipped
`templates/index.json` — a working 13-section homepage — which must produce zero
findings. Two rules were deliberately dropped because that file violates them:
HTML inside `text` settings (6 of 13 sections do it) and non-empty `color_scheme`
(6 sections ship `""`). A rule that fires on a known-good page teaches users to
ignore warnings.

**AI review** (`provider.reviewComposition`) judges only what rules cannot: copy
coherence across sections, whether the section order reads like a real homepage,
and leftover placeholder text. It receives just the flattened copy — no setting
ids, no spacing or colour values — so it cannot report a mechanical issue and the
two layers cannot contradict each other. Its findings are always non-blocking, and
if the provider is unreachable or returns unparseable JSON the response comes back
with `reviewSkipped: true` and the download stays enabled.

`POST /api/compose/validate` runs both and always answers 200 — findings are the
payload, not an HTTP failure. The compose panel calls it when a composition
finishes. `POST /api/compose/export` re-runs the rules as the actual gate, for
both the client-payload and stored-composition paths, since a composition saved
against an older base theme is otherwise never re-checked.

## Known gap: images

Generated images are ImageKit URLs, which Shopify's `image_picker` settings
reject — they require store-hosted `shopify://shop_images/...` references. So
generated images appear in the preview only, and exported sections start with
Shopify's `placeholder_svg_tag` until a merchant picks real images in the Theme
Editor. The UI states this rather than shipping a broken theme.
