# Design reference uploads — backend setup

A user can attach a UI design mockup (PNG/JPG/WebP) on the new-project screen or
in the editor chat. The AI analyzes the image and generates a page that matches
it, which streams into the existing live preview.

The image is downscaled in the browser, uploaded to InsForge Storage with the
signed-in user's JWT under RLS, and recorded in `design_references`. The AI route
then fetches the bytes server-side and sends them to the model as an image part.

Two one-time resources must be provisioned (they cannot be created with the
browser anon key — use the `insforge` CLI or the dashboard SQL editor).

## 1. Storage bucket

Create a **public** bucket named `design-references` (public so the saved `url`
resolves both in the browser preview chip and in the server-side fetch). If you
use a different name, set `NEXT_PUBLIC_INSFORGE_DESIGN_REFS_BUCKET` in
`.env.local` to match — the code falls back to `design-references`.

```bash
insforge storage create-bucket design-references --public
```

## 2. `design_references` table

Apply `migrations/20260726120000_design-references.sql`. It creates the table
with the same owner-only RLS policies as `project_pages` (`user_id = auth.uid()`
on select/insert/update/delete) and an index on `project_id`.

## 3. Vision-capable model

The active `AI_MODEL` must accept image input. Text-only models will ignore the
attachment and generate from the prompt alone.

| `AI_PROVIDER` | Example vision-capable `AI_MODEL` |
| --- | --- |
| `gemini` | `gemini-2.5-flash`, `gemini-2.5-pro` |
| `openrouter` | `google/gemini-2.5-flash`, `openai/gpt-4o` |

## Notes

- The browser sends the storage **URL**, not the bytes, so the request stays
  small and the reference survives a reload. `lib/ai/design-image.ts` resolves it
  to base64 server-side.
- That fetch is driven by client-supplied input, so it is origin-allowlisted
  against `INSFORGE_URL` / `NEXT_PUBLIC_INSFORGE_URL` and capped at 8MB — without
  it the route would be an SSRF primitive (AGENTS.md §15).
- A rejected or unreachable image is non-fatal: the turn continues text-only
  rather than failing.
- Uploads are downscaled to 1600px on the longest edge before leaving the
  browser, which keeps the eventual base64 payload to a couple of megabytes.
- When a design is attached, the turn always generates a page (the open one, or a
  new `home`) instead of replying conversationally.
