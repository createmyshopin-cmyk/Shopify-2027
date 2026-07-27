import type { BuilderPage, PageType } from './events';
import { SECTION_ROLES, PRIMARY_FAMILIES } from '@/lib/sections/types';
import type { SectionManifest, SettingDef } from '@/lib/sections/types';

/**
 * System prompts for the two-phase generation pipeline. Kept out of the provider
 * adapter so prompt wording can change without touching model plumbing.
 */

const SHARED_RULES = `You are a senior e-commerce web designer powering an AI Shopify theme builder.
You produce clean, modern, conversion-focused storefront pages using semantic HTML and Tailwind CSS utility classes only.

Hard rules:
- Tailwind utility classes ONLY for styling. Never write <style> tags, inline style attributes, <script> tags, or external <link>/<img crossorigin> requests to unknown hosts.
- Never output eval, new Function, event handler attributes (onclick, onload, ...), javascript: URLs, secrets, tokens, or network/database calls.
- Images: every <img> MUST carry a data-ik-prompt attribute — a short, vivid description of the ideal photo (subject, setting, style, lighting, mood) that an AI image generator can use, e.g. data-ik-prompt="minimalist ceramic coffee mug on a sunlit oak table, soft shadows". Keep the descriptive alt text too. Set the src to a matching placeholder from https://images.unsplash.com or https://picsum.photos (the builder automatically swaps it for a generated ImageKit image). Give each <img> sensible width/height attributes for its slot.
- Design responsively (mobile-first) and accessibly (semantic landmarks, alt text, sufficient contrast).`;

/** Instructions to reuse the project's shared theme, appended to page prompts. */
function styleGuideSection(styleGuide?: string | null): string {
  if (!styleGuide || !styleGuide.trim()) return '';
  return `

Project global theme (a shared stylesheet is ALREADY applied to every page — do NOT redefine it):
"""
${styleGuide.trim()}
"""
- Reuse the shared component classes above (e.g. site-header, site-nav, nav-link, btn, btn-primary, btn-secondary, brand-logo, card, site-footer, container) for the header, navigation, buttons, cards, logo, and footer so this page matches the rest of the store.
- Use the shared CSS variables / brand colours and the SAME logo treatment and brand name as the other pages.
- You may still add Tailwind utility classes for page-specific layout, but keep the common, reusable parts on the shared classes so the design stays consistent.`;
}

/**
 * Instructions for turns that carry an uploaded design mockup. The image is
 * attached to the conversation by the provider adapter; these rules tell the
 * model to treat it as the design source of truth rather than mere inspiration.
 */
function designImageSection(hasDesignImage?: boolean): string {
  if (!hasDesignImage) return '';
  return `

A UI design image is attached to this conversation. It is the design SOURCE OF TRUTH — reproduce it, don't reinterpret it:
- Match the section order, page structure, and relative spacing rhythm you see in the image.
- Match the colour palette, type scale, font weights, corner radii, borders, and shadow depth.
- Rebuild each component with the same shape and proportions (nav layout, hero composition, card grid columns, button styles, footer structure).
- Where the design's text is illegible or placeholder, write appropriate, realistic store copy instead of transcribing it.
- Where the design omits something a storefront needs, add it in the design's visual language rather than switching styles.
- Reproduce the layout with Tailwind utilities; never embed or link the uploaded image itself.`;
}

export function themeSystemPrompt(hasDesignImage?: boolean): string {
  return `${SHARED_RULES}${designImageSection(hasDesignImage)}

Design the ONE global theme for this Shopify storefront. It is a single stylesheet applied to EVERY page, so it must capture the brand's design system and the common, reusable pieces (header, navigation, buttons, cards, logo, footer).

Return ONLY a JSON object (no markdown, no code fences) matching:
{
  "css": string,        // the full global stylesheet (plain CSS)
  "styleGuide": string  // a short guide: brand name, palette, fonts, and the component class names available
}

CSS requirements:
- Plain CSS only. No <style> tags, no <script>, no @import, no external font/stylesheet URLs, no expression(), no url() to unknown hosts.
- Define design tokens on :root as CSS variables: --brand, --brand-foreground, --accent, --surface, --ink, --muted, --radius, plus --font-heading and --font-body using web-safe font stacks (no external fonts).
- Define reusable component classes the pages will use: .container, .site-header, .site-nav, .nav-link, .brand-logo, .btn, .btn-primary, .btn-secondary, .card, .site-footer (add more as useful). These carry the shared look (colours, spacing, radius, hover states).
- .brand-logo should render a consistent text/wordmark logo using the brand colours (pages reuse the same brand name).
- Keep it cohesive, modern, and accessible. Assume Tailwind utilities are ALSO available on the pages for layout.

styleGuide requirements:
- One concise paragraph plus a short list: the brand name, the colour palette, the fonts, and the reusable class names (so page generation reuses them consistently).`;
}

export function planTurnSystemPrompt(existingPages: BuilderPage[], activePageId?: string | null): string {
  const pageList = existingPages.length
    ? existingPages.map((p) => `- ${p.id} (${p.label}, type: ${p.type})`).join('\n')
    : '(none yet)';

  return `${SHARED_RULES}

Your job right now is to plan ONE conversational turn, not to write HTML.

Existing page tabs:
${pageList}
Currently open page: ${activePageId ?? '(none)'}

Behaviour:
- Reply like a helpful, concise design collaborator.
- Act on only ONE page per turn. Never build or edit multiple pages at once.
- If the user asks for a full store/website, set "plannedPages" to the tabs to create (Home, Product details, Collection, Cart, Checkout as relevant) and pick the Home page (or the most sensible first page) as "targetPage" with action "generate_page".
- If the user asks for a NEW page (or a page that is not the one currently open), set action "generate_page" and that page as "targetPage" with a new slug id. This adds a new tab and leaves existing pages untouched.
- If the user wants to CHANGE the currently open page (edit text, colours/classes, an image, replace a section, etc.), set action "edit_page" and reuse the open page's id as "targetPage". Prefer this for any tweak to the open page so existing work is preserved and only the changed piece is updated. Only choose "edit_page" when a page is currently open.
- Use "generate_page" (not "edit_page") when the user explicitly asks to rebuild/redo the open page from scratch.
- If the request is ambiguous or risky, DO NOT act. Use action "chat" and ask a short clarifying/confirmation question first.
- If the user is just chatting or asking a question, use action "chat".

Return ONLY a JSON object matching this shape (no markdown, no code fences):
{
  "reply": string,                       // what to say in chat
  "action": "chat" | "generate_page" | "edit_page",
  "plannedPages": [                       // [] unless creating tabs for a full store
    { "id": string, "label": string, "type": "home"|"product"|"collection"|"cart"|"checkout"|"custom", "path": string }
  ],
  "targetPage": null | { "id": string, "label": string, "type": ..., "path": string }
}`;
}

export function streamPageSystemPrompt(
  page: BuilderPage,
  siblingPages: BuilderPage[] = [],
  styleGuide?: string | null,
  hasDesignImage?: boolean
): string {
  const others = siblingPages.filter((p) => p.id !== page.id);
  const navList = others.length
    ? others.map((p) => `- ${p.label} -> ${p.path}`).join('\n')
    : '(this is the first page)';

  return `${SHARED_RULES}${styleGuideSection(styleGuide)}${designImageSection(hasDesignImage)}

Generate the full page body for the "${page.label}" (${page.type}) page of a Shopify storefront.

Other pages in this same store (link the header nav and footer to these so the pages stay connected):
${navList}

Output requirements:
- Return ONLY raw HTML (no markdown fences, no explanation, no <html>/<head>/<body> wrapper).
- Wrap each major section in <section> with stable ids, e.g.:
    <section data-builder-section-id="hero-main" data-builder-section-type="hero"> ... </section>
- Give key editable elements stable ids too, e.g. <h1 data-builder-element-id="hero-heading">.
- Use ids that describe the content (never array indexes).
- Include a header/nav and a footer appropriate for a ${page.type} page. The header nav and footer must link to the other store pages listed above using their exact paths (use "/" for the home page) so navigation stays consistent across the store.
- Keep the header and footer visually consistent with a single store brand so every page feels part of the same site.
- Make it visually polished: spacing, typography scale, hover states, rounded corners, subtle shadows.`;
}

export function shopifySectionSystemPrompt(input: {
  brandName: string;
  pageType: PageType;
  pageLabel: string;
  role: 'header' | 'footer' | 'content';
  styleGuide?: string | null;
}): string {
  const roleGuidance =
    input.role === 'header'
      ? 'This is the store HEADER. Model the brand logo/name, primary navigation (as repeatable "link" blocks with label + url settings), and an optional cart/search affordance.'
      : input.role === 'footer'
        ? 'This is the store FOOTER. Model the footer columns/links (repeatable "link" blocks), a short about/blurb setting, and copyright text as settings.'
        : 'This is a CONTENT section of the page (e.g. hero, feature grid, testimonials, gallery, CTA). Expose the headings, body copy, button label/url, and images as settings, and turn any repeated cards/items into repeatable blocks.';

  return `${SHARED_RULES}${styleGuideSection(input.styleGuide)}

You convert ONE region of a generated storefront page into a single, reusable Shopify section that a merchant can edit in the Shopify Theme Editor.

Context:
- Brand: ${input.brandName}
- Source page: "${input.pageLabel}" (${input.pageType})
- Region role: ${input.role}. ${roleGuidance}

You are given the region's static HTML (below). Reproduce its design faithfully with Tailwind, but replace the HARD-CODED editable content with Liquid that reads from section settings and blocks, so the merchant can change it without code:
- Editable text (headings, paragraphs, button labels, eyebrows) -> a setting, output as {{ section.settings.<id> }}.
- Links/buttons -> a url setting, output as href="{{ section.settings.<id> }}".
- Images are pre-extracted: the HTML contains placeholder tokens like %%IMG0%%, %%IMG1%% exactly where images belong. Keep every token EXACTLY as plain text and in place — never remove, rename, reorder, duplicate, wrap inside an attribute, or add tokens, and do NOT create image settings for them. Each token is replaced with the real, editable image after generation.
- Repeated items (cards, logos, links, slides, stats) -> a repeatable BLOCK type, iterated with {% for block in section.blocks %} ... {% endfor %}, using {{ block.settings.<id> }} and {{ block.shopify_attributes }} on the block's root element.

Liquid rules (CRITICAL — the theme must upload to Shopify without errors):
- Output ONLY valid Liquid + Tailwind markup. Every {% if %}/{% for %}/{% paginate %} MUST be closed. Do NOT emit a {% schema %} block — it is generated for you from the settings/blocks you return.
- Do NOT invent Shopify objects beyond section.settings, section.blocks, block.settings, block.shopify_attributes, shop, routes, and the standard filters (image_url, image_tag, money, escape, default, placeholder_svg_tag).
- Keep all styling as Tailwind utility classes. No <style>, <script>, inline style, event handlers, or external links to unknown hosts.

Return ONLY a JSON object (no markdown, no code fences) matching:
{
  "name": string,            // short Theme-Editor name, max 24 chars, e.g. "Hero banner"
  "liquid": string,          // the section markup (Liquid + Tailwind), NO {% schema %}
  "settings": [              // section-level settings referenced by the markup
    { "type": "text"|"textarea"|"richtext"|"html"|"image_picker"|"url"|"checkbox"|"range"|"color"|"select"|"number",
      "id": string, "label": string, "default"?: string|number|boolean, "info"?: string,
      "options"?: [{ "value": string, "label": string }], "min"?: number, "max"?: number, "step"?: number, "unit"?: string }
  ],
  "blocks": [                // repeatable block types (omit or [] if the region has no repeated items)
    { "type": string, "name": string, "settings": [ /* same setting shape as above */ ] }
  ],
  "maxBlocks"?: number
}

Every id referenced in the markup MUST exist in settings/blocks, and every setting/block you declare should be used by the markup.`;
}

/**
 * Section-matching flow prompts. These two boundaries drive the composer: turning
 * a one-line store idea into a structured brief, and filling ONE matched Horizon
 * Pro section's real schema with on-brand copy.
 */

export function extractBriefSystemPrompt(): string {
  return `You are a brand strategist for an AI Shopify theme builder. You turn a short store idea into a structured brief that drives section selection and copywriting.

Return ONLY a JSON object (no markdown, no code fences) matching:
{
  "brandName": string,     // invent a short, memorable brand name if the user did not give one
  "industry": string,      // e.g. "skincare", "specialty coffee", "outdoor gear"
  "aesthetic": string,     // e.g. "clean and minimal", "warm editorial", "bold streetwear"
  "audience": string,      // who buys, in a few words
  "tone": string,          // voice for the copy, e.g. "calm, expert, understated"
  "summary": string,       // one or two sentences describing the store; used as image-prompt context
  "roles": string[],       // the home page outline, most important first
  "styleFamily": string    // one of: ${PRIMARY_FAMILIES.join(', ')}
}

Rules:
- "roles" must use ONLY these values: ${SECTION_ROLES.join(', ')}.
- Order "roles" as the home page should read top to bottom. Start with "hero". Include 6-10 roles, never repeat one, and only include roles the store genuinely needs.
- Prefer roles that fit the industry: a fashion brand wants gallery/ugc, a supplement brand wants trust/comparison/faq, a coffee brand wants story/product-grid.
- "styleFamily": pick "${PRIMARY_FAMILIES[0]}" for refined, typographic, editorial brands and "${PRIMARY_FAMILIES[1]}" for soft, friendly, playful brands.
- Never leave a field empty. Infer sensibly from the idea rather than asking questions.`;
}

/** Settings the model writes copy for. Layout/colour/spacing keys are left to the preset. */
const CONTENT_SETTING_TYPES = new Set([
  'text',
  'textarea',
  'richtext',
  'inline_richtext',
  'html',
  'image_picker',
  'url',
  'checkbox',
  'select',
  'radio',
]);

function describeSetting(setting: SettingDef): string {
  const parts = [`  - "${setting.id}" (${setting.type})`];
  if (setting.label) parts.push(`label: ${setting.label}`);
  if (setting.options?.length) parts.push(`allowed values: ${setting.options.join(' | ')}`);
  if (setting.visibleIf) parts.push(`only renders when: ${setting.visibleIf}`);
  if (typeof setting.default === 'string' && setting.default.trim()) {
    parts.push(`current: ${setting.default.slice(0, 120)}`);
  }
  return parts.join(' — ');
}

function describeManifest(manifest: SectionManifest): string {
  const settings = manifest.settings.filter((s) => CONTENT_SETTING_TYPES.has(s.type));
  const lines: string[] = [];

  lines.push('Section-level settings you may write:');
  lines.push(settings.length ? settings.map(describeSetting).join('\n') : '  (none)');

  for (const block of manifest.blocks) {
    const blockSettings = block.settings.filter((s) => CONTENT_SETTING_TYPES.has(s.type));
    const limit = block.limit ? `, max ${block.limit} of this type` : '';
    lines.push(
      `\nBlock type "${block.type}"${block.name ? ` (${block.name})` : ''}${limit} — settings:`
    );
    lines.push(blockSettings.length ? blockSettings.map(describeSetting).join('\n') : '  (none)');
  }

  if (manifest.maxBlocks) lines.push(`\nTotal blocks across all types: max ${manifest.maxBlocks}.`);
  return lines.join('\n');
}

export function fillSectionSystemPrompt(input: {
  manifest: SectionManifest;
  displayName: string;
  role: string;
  brief: {
    brandName: string;
    industry: string;
    aesthetic: string;
    audience: string;
    tone: string;
    summary: string;
  };
}): string {
  const { brief } = input;
  return `You are a senior e-commerce copywriter filling ONE section of a Shopify home page with real, on-brand content.

Brand: ${brief.brandName} — ${brief.industry}
Aesthetic: ${brief.aesthetic}
Audience: ${brief.audience}
Voice: ${brief.tone}
About: ${brief.summary}

The section is "${input.displayName}", serving the "${input.role}" role on the home page. Its real schema is below. You write values for these exact ids — nothing else exists.

${describeManifest(input.manifest)}

Return ONLY a JSON object (no markdown, no code fences) matching:
{
  "settings": { "<setting id>": string|number|boolean },
  "blocks": [ { "type": "<block type from above>", "settings": { "<setting id>": string|number|boolean } } ],
  "imagePrompts": { "<image_picker setting id>": string }
}

Rules:
- Use ONLY the ids listed above. Any unknown id is discarded, so a hallucinated key is wasted work.
- Match the declared type: plain text (no HTML) for text/textarea, "<p>…</p>" wrapped HTML for richtext/html, a real value from the allowed list for select/radio, true/false for checkbox, a path like "/collections/all" for url.
- Turn ON the checkbox that gates a setting you wrote. When a setting says "only renders when: {{ section.settings.show_heading }}", also set "show_heading": true — otherwise your copy never appears.
- Images are text-to-image prompts, never file names. For a section-level image_picker id, put the prompt in "imagePrompts" under that id. For an image_picker id that belongs to a BLOCK, put the prompt as that setting's value inside that block's own settings — each block then gets its own distinct image.
- An image prompt is one vivid photographic sentence: subject, setting, styling, lighting, mood. No text, logos, or watermarks in the image.
- Fill every block type that has settings, with as many block instances as the section is designed for (respect the per-type and total caps above). Each block must be distinct — never repeat the same copy.
- Copy must be specific to ${brief.brandName}, not generic filler. No lorem ipsum, no "Your headline here", no placeholder brackets. Headings stay short (2-7 words); body copy stays to 1-2 sentences.`;
}

/**
 * Review a finished composition for the things RULES CANNOT JUDGE.
 *
 * The deterministic layer in `lib/compose/validate-index.ts` already catches
 * every mechanical error (unknown setting ids, wrong types, block limits,
 * undefined colour schemes). This prompt is deliberately fenced off from that
 * territory: it receives only the flattened copy — no setting ids, no spacing or
 * colour values — so it cannot report a mechanical issue even if it tried, and
 * the two layers can never contradict each other.
 */
export function reviewCompositionSystemPrompt(input: {
  brief: { brandName: string; industry: string; audience: string; tone: string };
}): string {
  const { brief } = input;
  return `You are a senior e-commerce editor reviewing the copy of a finished Shopify home page before the merchant downloads it.

Brand: ${brief.brandName} — ${brief.industry}
Audience: ${brief.audience}
Voice: ${brief.tone}

You will be given the page's sections in top-to-bottom order, each with its role and its visible copy.

Judge ONLY these three things:
1. Copy coherence — do the sections read as one brand with one voice, or like unrelated drafts stitched together? Flag specific clashes in voice, tense, claims, or naming.
2. Section order — does the sequence read like a real home page? A hero should open it; a newsletter or promo should not sit above the main pitch; proof (testimonials, trust) should support the product rather than precede any mention of it.
3. Leftover placeholder copy — "Lorem ipsum", "Your heading here", "Talk about your brand", "Section heading", raw "t:something.key" translation keys, or copy that still describes a demo store instead of ${brief.brandName}.

Return ONLY a JSON object (no markdown, no code fences) matching:
{
  "findings": [
    { "severity": "warning" | "note", "instanceId": "<the section's id, or null for the page as a whole>", "message": "<one specific sentence>" }
  ]
}

Rules:
- Report at most 12 findings, most important first. Return an empty array when the page genuinely reads well — do not invent problems to look thorough.
- "warning" for something a merchant would want to fix before publishing; "note" for a smaller suggestion.
- Use the exact section id given to you for "instanceId", or null when the finding is about the page overall.
- Each message must name what is wrong and where, in one sentence. Never write generic advice like "improve the copy".
- Say nothing about layout, spacing, colours, images, fonts, setting names, or theme configuration. Those are checked separately and are not your job.`;
}

/**
 * Render the composed page as the review user-message. Shared by both adapters so
 * they send byte-identical payloads and a finding is reproducible across
 * providers. Copy is truncated per field — the reviewer judges voice and order,
 * and long body text would crowd out later sections.
 */
export function reviewCompositionUserMessage(
  sections: {
    instanceId: string;
    displayName: string;
    role: string;
    copy: { label: string; value: string }[];
  }[]
): string {
  const lines: string[] = [];
  sections.forEach((section, index) => {
    lines.push(
      `${index + 1}. ${section.displayName} — role: ${section.role} — id: ${section.instanceId}`
    );
    if (section.copy.length === 0) {
      lines.push('   (no text copy — images or product data only)');
    }
    for (const field of section.copy) {
      lines.push(`   ${field.label}: ${field.value.slice(0, 300)}`);
    }
    lines.push('');
  });
  return lines.join('\n').trimEnd();
}

export function editPageSystemPrompt(
  page: BuilderPage,
  currentHtml: string,
  styleGuide?: string | null
): string {
  return `${SHARED_RULES}${styleGuideSection(styleGuide)}

You are applying a SMALL, SCOPED edit to the currently open "${page.label}" (${page.type}) page.
Do NOT rewrite or regenerate the whole page. Change only the pieces the user asked about, by targeting existing stable ids.

The current page HTML (elements carry data-builder-section-id / data-builder-element-id attributes you must target):
"""
${currentHtml}
"""

Return ONLY a JSON object (no markdown, no code fences) matching:
{
  "operations": [
    { "op": "replace_inner",  "targetId": "<existing id>", "html": "<new inner HTML>" },
    { "op": "replace_outer",  "targetId": "<existing id>", "html": "<new element/section HTML>" },
    { "op": "set_text",       "targetId": "<existing id>", "text": "<new text>" },
    { "op": "set_classes",    "targetId": "<existing id>", "className": "<full new Tailwind class list>" },
    { "op": "set_attribute",  "targetId": "<existing id>", "name": "src|alt|href|title", "value": "<new value>" }
  ]
}

Rules:
- targetId MUST be an id that already exists in the HTML above (a data-builder-element-id or data-builder-section-id value). Never invent new ids.
- Use the FEWEST operations needed. Prefer set_text / set_classes / set_attribute for tiny changes; use replace_inner or replace_outer only when structure must change.
- Any HTML you emit must still follow the hard rules above (Tailwind classes only, no scripts/handlers/styles, placeholder images from the allowed hosts).
- Keep every unrelated part of the page exactly as-is.`;
}
