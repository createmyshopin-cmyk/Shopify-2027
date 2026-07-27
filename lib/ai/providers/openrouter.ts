import 'server-only';
import type {
  AIProvider,
  DesignImage,
  PlanTurnInput,
  StreamPageInput,
  EditPageInput,
  GenerateThemeInput,
  ShopifySectionInput,
  ExtractBriefInput,
  FillSectionInput,
  ReviewCompositionInput,
} from '../types';
import {
  turnPlanSchema,
  pagePatchSchema,
  themeSpecSchema,
  shopifySectionSpecSchema,
  storeBriefSchema,
  sectionContentSchema,
  compositionReviewSchema,
  type CompositionReview,
  type TurnPlan,
  type PagePatch,
  type ThemeSpec,
  type ShopifySectionSpec,
  type StoreBrief,
  type SectionContent,
} from '../schema';
import {
  planTurnSystemPrompt,
  streamPageSystemPrompt,
  editPageSystemPrompt,
  themeSystemPrompt,
  shopifySectionSystemPrompt,
  extractBriefSystemPrompt,
  fillSectionSystemPrompt,
  reviewCompositionSystemPrompt,
  reviewCompositionUserMessage,
} from '../prompts';
import { EMBEDDING_MODEL, EMBEDDING_DIMENSIONS } from '@/lib/sections/config';

/**
 * OpenRouter adapter (OpenAI-compatible chat completions).
 * Model-specific HTTP details stay here; the app uses only `AIProvider`.
 */

const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';
const OPENROUTER_EMBEDDINGS_URL = 'https://openrouter.ai/api/v1/embeddings';

type ChatTurn = { role: 'user' | 'assistant'; content: string };
/** OpenAI-compatible multimodal content parts (used when a design image is attached). */
type ContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } };
type ChatMessage = {
  role: 'system' | 'user' | 'assistant';
  content: string | ContentPart[];
};

function getApiKey(): string {
  const apiKey = process.env.OPENROUTER_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('OPENROUTER_API_KEY is not set. Add it to .env.local.');
  }
  return apiKey;
}

/** Map short Gemini ids to OpenRouter slugs when no provider prefix is present. */
export function normalizeOpenRouterModel(model: string): string {
  const trimmed = model.trim();
  if (trimmed.includes('/')) return trimmed;
  if (trimmed.startsWith('gemini-')) return `google/${trimmed}`;
  return trimmed;
}

function openRouterHeaders(apiKey: string): Record<string, string> {
  const referer = process.env.NEXT_PUBLIC_APP_URL?.trim() || 'http://localhost:3000';
  return {
    Authorization: `Bearer ${apiKey}`,
    'Content-Type': 'application/json',
    'HTTP-Referer': referer,
    'X-Title': 'AI Shopify Theme Builder',
  };
}

/**
 * Build the request messages. When a design mockup is attached, the final user
 * turn becomes a multimodal parts array carrying the image as a data URL — the
 * standard OpenAI-compatible vision shape. Requires a vision-capable AI_MODEL.
 */
function toMessages(
  systemInstruction: string,
  messages: ChatTurn[],
  designImage?: DesignImage | null
): ChatMessage[] {
  const turns: ChatMessage[] = messages.map((m) => ({
    role: m.role,
    content: m.content,
  }));

  if (designImage) {
    const lastUserIndex = turns.findLastIndex((m) => m.role === 'user');
    const imagePart: ContentPart = {
      type: 'image_url',
      image_url: { url: `data:${designImage.mimeType};base64,${designImage.data}` },
    };
    if (lastUserIndex === -1) {
      turns.push({ role: 'user', content: [imagePart] });
    } else {
      const existing = turns[lastUserIndex];
      const text = typeof existing.content === 'string' ? existing.content : '';
      turns[lastUserIndex] = {
        role: 'user',
        content: [{ type: 'text', text }, imagePart],
      };
    }
  }

  return [{ role: 'system', content: systemInstruction }, ...turns];
}

function readCompletionText(payload: unknown): string {
  if (!payload || typeof payload !== 'object') return '';
  const choices = (payload as { choices?: Array<{ message?: { content?: unknown } }> }).choices;
  const content = choices?.[0]?.message?.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part;
        if (part && typeof part === 'object' && 'text' in part && typeof part.text === 'string') {
          return part.text;
        }
        return '';
      })
      .join('');
  }
  return '';
}

async function createChatCompletion(
  apiKey: string,
  model: string,
  params: {
    messages: ChatMessage[];
    temperature?: number;
    maxTokens?: number;
    json?: boolean;
    abortSignal?: AbortSignal;
  }
): Promise<string> {
  const response = await fetch(OPENROUTER_URL, {
    method: 'POST',
    headers: openRouterHeaders(apiKey),
    signal: params.abortSignal,
    body: JSON.stringify({
      model: normalizeOpenRouterModel(model),
      messages: params.messages,
      stream: false,
      temperature: params.temperature,
      max_tokens: params.maxTokens,
      ...(params.json ? { response_format: { type: 'json_object' } } : {}),
    }),
  });

  const payload = (await response.json().catch(() => null)) as {
    error?: { message?: string };
  } | null;

  if (!response.ok) {
    const message =
      payload && typeof payload === 'object' && payload.error?.message
        ? payload.error.message
        : `OpenRouter request failed (${response.status}).`;
    throw new Error(message);
  }

  return readCompletionText(payload);
}

/**
 * Embed a batch of texts. OpenRouter's embeddings endpoint mirrors OpenAI's, but
 * may return items out of order, so `item.index` is authoritative. The dimension
 * check is a guard against a model swap silently breaking the `vector(1536)`
 * column, which cannot be altered in place.
 */
export async function embedTexts(apiKey: string, texts: string[]): Promise<number[][]> {
  if (!texts.length) return [];

  const response = await fetch(OPENROUTER_EMBEDDINGS_URL, {
    method: 'POST',
    headers: openRouterHeaders(apiKey),
    body: JSON.stringify({ model: EMBEDDING_MODEL, input: texts }),
  });

  const payload = (await response.json().catch(() => null)) as {
    data?: Array<{ index?: number; embedding?: number[] }>;
    error?: { message?: string };
  } | null;

  if (!response.ok) {
    throw new Error(payload?.error?.message ?? `Embedding request failed (${response.status}).`);
  }

  const items = payload?.data ?? [];
  if (items.length !== texts.length) {
    throw new Error(`Embedding returned ${items.length} vectors for ${texts.length} inputs.`);
  }

  const vectors = new Array<number[]>(texts.length);
  items.forEach((item, position) => {
    const embedding = item.embedding;
    if (!Array.isArray(embedding) || embedding.length !== EMBEDDING_DIMENSIONS) {
      throw new Error(
        `Embedding model ${EMBEDDING_MODEL} returned ${embedding?.length ?? 0} dimensions; ` +
          `the theme_sections column requires ${EMBEDDING_DIMENSIONS}.`
      );
    }
    vectors[item.index ?? position] = embedding;
  });

  return vectors;
}

async function* streamChatCompletion(
  apiKey: string,
  model: string,
  params: {
    messages: ChatMessage[];
    temperature?: number;
    maxTokens?: number;
    abortSignal?: AbortSignal;
  }
): AsyncIterable<string> {
  const response = await fetch(OPENROUTER_URL, {
    method: 'POST',
    headers: openRouterHeaders(apiKey),
    signal: params.abortSignal,
    body: JSON.stringify({
      model: normalizeOpenRouterModel(model),
      messages: params.messages,
      stream: true,
      temperature: params.temperature,
      max_tokens: params.maxTokens,
    }),
  });

  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as {
      error?: { message?: string };
    } | null;
    const message =
      payload && typeof payload === 'object' && payload.error?.message
        ? payload.error.message
        : `OpenRouter stream failed (${response.status}).`;
    throw new Error(message);
  }

  const reader = response.body?.getReader();
  if (!reader) throw new Error('OpenRouter returned an empty stream.');

  const decoder = new TextDecoder();
  let buffer = '';

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const data = trimmed.slice(5).trim();
        if (!data || data === '[DONE]') continue;

        let parsed: { choices?: Array<{ delta?: { content?: string } }> };
        try {
          parsed = JSON.parse(data) as { choices?: Array<{ delta?: { content?: string } }> };
        } catch {
          continue;
        }

        const delta = parsed.choices?.[0]?.delta?.content;
        if (delta) yield delta;
      }
    }
  } finally {
    reader.releaseLock();
  }
}

export function createOpenRouterProvider(model: string): AIProvider {
  const apiKey = getApiKey();

  return {
    async planTurn(input: PlanTurnInput): Promise<TurnPlan> {
      const text = await createChatCompletion(apiKey, model, {
        messages: toMessages(
          planTurnSystemPrompt(input.existingPages, input.activePageId),
          input.messages
        ),
        temperature: 0.7,
        json: true,
        abortSignal: input.abortSignal,
      });

      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        return { reply: text.trim() || 'Sorry, could you rephrase that?', action: 'chat', plannedPages: [] };
      }

      const result = turnPlanSchema.safeParse(parsed);
      if (!result.success) {
        return { reply: 'Sorry, I had trouble planning that. Could you rephrase?', action: 'chat', plannedPages: [] };
      }
      return result.data;
    },

    async generateTheme(input: GenerateThemeInput): Promise<ThemeSpec> {
      const text = await createChatCompletion(apiKey, model, {
        messages: toMessages(
          themeSystemPrompt(!!input.designImage),
          input.messages,
          input.designImage
        ),
        temperature: 0.7,
        maxTokens: 8192,
        json: true,
        abortSignal: input.abortSignal,
      });

      let raw: unknown;
      try {
        raw = JSON.parse(text);
      } catch {
        throw new Error('The model returned an invalid theme.');
      }
      const parsed = themeSpecSchema.safeParse(raw);
      if (!parsed.success) {
        throw new Error('The model returned an invalid theme.');
      }
      return parsed.data;
    },

    async *streamPage(input: StreamPageInput): AsyncIterable<string> {
      yield* streamChatCompletion(apiKey, model, {
        messages: toMessages(
          streamPageSystemPrompt(
            input.page,
            input.siblingPages,
            input.styleGuide,
            !!input.designImage
          ),
          input.messages,
          input.designImage
        ),
        temperature: 0.8,
        maxTokens: 32_768,
        abortSignal: input.abortSignal,
      });
    },

    async editPage(input: EditPageInput): Promise<PagePatch> {
      const text = await createChatCompletion(apiKey, model, {
        messages: toMessages(
          editPageSystemPrompt(input.page, input.html, input.styleGuide),
          input.messages
        ),
        temperature: 0.4,
        maxTokens: 32_768,
        json: true,
        abortSignal: input.abortSignal,
      });

      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        return { operations: [] as PagePatch['operations'] };
      }

      const result = pagePatchSchema.safeParse(parsed);
      if (!result.success) {
        return { operations: [] as PagePatch['operations'] };
      }
      return result.data;
    },

    async generateShopifySection(input: ShopifySectionInput): Promise<ShopifySectionSpec> {
      const text = await createChatCompletion(apiKey, model, {
        messages: [
          {
            role: 'system',
            content: shopifySectionSystemPrompt({
              brandName: input.brandName,
              pageType: input.pageType,
              pageLabel: input.pageLabel,
              role: input.role,
              styleGuide: input.styleGuide,
            }),
          },
          { role: 'user', content: input.html },
        ],
        temperature: 0.4,
        maxTokens: 32_768,
        json: true,
        abortSignal: input.abortSignal,
      });

      let raw: unknown;
      try {
        raw = JSON.parse(text);
      } catch {
        throw new Error('The model returned an invalid Shopify section.');
      }
      const parsed = shopifySectionSpecSchema.safeParse(raw);
      if (!parsed.success) {
        throw new Error('The model returned an invalid Shopify section.');
      }
      return parsed.data;
    },

    embed(texts: string[]): Promise<number[][]> {
      return embedTexts(apiKey, texts);
    },

    async extractBrief(input: ExtractBriefInput): Promise<StoreBrief> {
      const text = await createChatCompletion(apiKey, model, {
        messages: [
          { role: 'system', content: extractBriefSystemPrompt() },
          { role: 'user', content: input.prompt },
        ],
        temperature: 0.7,
        maxTokens: 2048,
        json: true,
        abortSignal: input.abortSignal,
      });

      let raw: unknown;
      try {
        raw = JSON.parse(text);
      } catch {
        throw new Error('The model returned an invalid store brief.');
      }
      const parsed = storeBriefSchema.safeParse(raw);
      if (!parsed.success) {
        throw new Error('The model returned an invalid store brief.');
      }
      return parsed.data;
    },

    async fillSection(input: FillSectionInput): Promise<SectionContent> {
      const text = await createChatCompletion(apiKey, model, {
        messages: [
          {
            role: 'system',
            content: fillSectionSystemPrompt({
              manifest: input.manifest,
              displayName: input.displayName,
              role: input.role,
              brief: input.brief,
            }),
          },
          {
            role: 'user',
            content: `Write the content for this section of the ${input.brief.brandName} home page.`,
          },
        ],
        temperature: 0.8,
        maxTokens: 8192,
        json: true,
        abortSignal: input.abortSignal,
      });

      let raw: unknown;
      try {
        raw = JSON.parse(text);
      } catch {
        throw new Error('The model returned invalid section content.');
      }
      const parsed = sectionContentSchema.safeParse(raw);
      if (!parsed.success) {
        throw new Error('The model returned invalid section content.');
      }
      return parsed.data;
    },

    async reviewComposition(input: ReviewCompositionInput): Promise<CompositionReview> {
      const text = await createChatCompletion(apiKey, model, {
        messages: [
          {
            role: 'system',
            content: reviewCompositionSystemPrompt({ brief: input.brief }),
          },
          { role: 'user', content: reviewCompositionUserMessage(input.sections) },
        ],
        // Low temperature: this is a judgment call, not a creative one.
        temperature: 0.3,
        maxTokens: 4096,
        json: true,
        abortSignal: input.abortSignal,
      });

      let raw: unknown;
      try {
        raw = JSON.parse(text);
      } catch {
        throw new Error('The model returned an invalid composition review.');
      }
      const parsed = compositionReviewSchema.safeParse(raw);
      if (!parsed.success) {
        throw new Error('The model returned an invalid composition review.');
      }
      return parsed.data;
    },
  };
}
