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

## Known gap: images

Generated images are ImageKit URLs, which Shopify's `image_picker` settings
reject — they require store-hosted `shopify://shop_images/...` references. So
generated images appear in the preview only, and exported sections start with
Shopify's `placeholder_svg_tag` until a merchant picks real images in the Theme
Editor. The UI states this rather than shipping a broken theme.
