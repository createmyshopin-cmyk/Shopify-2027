import 'server-only';
import { GoogleGenAI } from '@google/genai';
import type { Interactions } from '@google/genai';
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
import { embedTexts } from './openrouter';

/**
 * Gemini adapter using the Interactions API (`ai.interactions.create`).
 * Model-specific request shaping stays here so the rest of the app depends
 * only on the `AIProvider` interface.
 */

type ChatTurn = { role: 'user' | 'assistant'; content: string };
type InteractionInput = string | Interactions.Step[];

/**
 * Map chat history to Interactions step_list input (steps-based API). When a
 * design mockup is attached it becomes an extra image part on the final user
 * step, so the model analyzes it alongside the request that references it.
 */
function toInteractionInput(messages: ChatTurn[], designImage?: DesignImage | null): InteractionInput {
  if (messages.length === 0) {
    return [{ type: 'user_input', content: [{ type: 'text', text: '' }] }];
  }
  // Single-string input is the simplest shape, but it can't carry an image part.
  if (messages.length === 1 && messages[0].role === 'user' && !designImage) {
    return messages[0].content;
  }

  const steps = messages.map((m): Interactions.Step => {
    if (m.role === 'assistant') {
      return {
        type: 'model_output',
        content: [{ type: 'text', text: m.content }],
      };
    }
    return {
      type: 'user_input',
      content: [{ type: 'text', text: m.content }],
    };
  });

  if (designImage) {
    const imagePart: Interactions.ImageContent = {
      type: 'image',
      data: designImage.data,
      mime_type: designImage.mimeType,
    };
    const lastUserIndex = steps.findLastIndex((step) => step.type === 'user_input');
    const target = lastUserIndex === -1 ? null : steps[lastUserIndex];
    if (target && target.type === 'user_input' && Array.isArray(target.content)) {
      steps[lastUserIndex] = { ...target, content: [...target.content, imagePart] };
    } else {
      steps.push({ type: 'user_input', content: [imagePart] });
    }
  }

  return steps;
}

function normalizeModel(model: string): string {
  return model.startsWith('models/') ? model.slice('models/'.length) : model;
}

function getTools(): Interactions.Tool[] | undefined {
  if (process.env.GEMINI_GOOGLE_SEARCH === 'false') return undefined;
  return [{ type: 'google_search' }];
}

function getGenerationConfig(options?: {
  temperature?: number;
  maxOutputTokens?: number;
}): Interactions.GenerationConfig {
  const thinkingLevel = (process.env.GEMINI_THINKING_LEVEL ?? 'high') as Interactions.ThinkingLevel;
  const topP = process.env.GEMINI_TOP_P ? Number(process.env.GEMINI_TOP_P) : 0.95;
  return {
    max_output_tokens: options?.maxOutputTokens ?? 65_536,
    thinking_level: thinkingLevel,
    ...(Number.isFinite(topP) ? { top_p: topP } : {}),
    ...(options?.temperature != null ? { temperature: options.temperature } : {}),
  };
}

function requestOptions(abortSignal?: AbortSignal) {
  return abortSignal ? { fetchOptions: { signal: abortSignal } } : undefined;
}

function readInteractionText(interaction: { output_text?: string; steps?: Array<{ type?: string; content?: unknown }> }): string {
  if (interaction.output_text?.trim()) return interaction.output_text;
  const last = interaction.steps?.at(-1);
  if (last && typeof last === 'object' && last !== null && 'content' in last) {
    const content = last.content;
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
  }
  return '';
}

async function createInteraction(
  ai: GoogleGenAI,
  model: string,
  params: {
    input: InteractionInput;
    systemInstruction: string;
    temperature?: number;
    maxOutputTokens?: number;
    json?: boolean;
    abortSignal?: AbortSignal;
  }
): Promise<string> {
  const interaction = await ai.interactions.create(
    {
      model: normalizeModel(model),
      input: params.input,
      system_instruction: params.systemInstruction,
      tools: getTools(),
      generation_config: getGenerationConfig({
        temperature: params.temperature,
        maxOutputTokens: params.maxOutputTokens,
      }),
      ...(params.json
        ? {
            response_format: {
              type: 'text' as const,
              mime_type: 'application/json' as const,
            },
          }
        : {}),
    },
    requestOptions(params.abortSignal)
  );

  return readInteractionText(interaction);
}

async function* streamInteraction(
  ai: GoogleGenAI,
  model: string,
  params: {
    input: InteractionInput;
    systemInstruction: string;
    temperature?: number;
    maxOutputTokens?: number;
    abortSignal?: AbortSignal;
  }
): AsyncIterable<string> {
  const stream = await ai.interactions.create(
    {
      model: normalizeModel(model),
      input: params.input,
      system_instruction: params.systemInstruction,
      tools: getTools(),
      stream: true,
      generation_config: getGenerationConfig({
        temperature: params.temperature,
        maxOutputTokens: params.maxOutputTokens,
      }),
    },
    requestOptions(params.abortSignal)
  );

  for await (const event of stream) {
    if (event.event_type === 'step.delta' && event.delta.type === 'text' && event.delta.text) {
      yield event.delta.text;
    }
  }
}

export function createGeminiProvider(model: string): AIProvider {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not set. Add it to .env.local.');
  }
  const ai = new GoogleGenAI({ apiKey });

  return {
    async planTurn(input: PlanTurnInput): Promise<TurnPlan> {
      const text = await createInteraction(ai, model, {
        input: toInteractionInput(input.messages),
        systemInstruction: planTurnSystemPrompt(input.existingPages, input.activePageId),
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
      const text = await createInteraction(ai, model, {
        input: toInteractionInput(input.messages, input.designImage),
        systemInstruction: themeSystemPrompt(!!input.designImage),
        temperature: 0.7,
        maxOutputTokens: 8192,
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
      yield* streamInteraction(ai, model, {
        input: toInteractionInput(input.messages, input.designImage),
        systemInstruction: streamPageSystemPrompt(
          input.page,
          input.siblingPages,
          input.styleGuide,
          !!input.designImage
        ),
        temperature: 0.8,
        maxOutputTokens: 32_768,
        abortSignal: input.abortSignal,
      });
    },

    async editPage(input: EditPageInput): Promise<PagePatch> {
      const text = await createInteraction(ai, model, {
        input: toInteractionInput(input.messages),
        systemInstruction: editPageSystemPrompt(input.page, input.html, input.styleGuide),
        temperature: 0.4,
        maxOutputTokens: 32_768,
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
      const text = await createInteraction(ai, model, {
        input: input.html,
        systemInstruction: shopifySectionSystemPrompt({
          brandName: input.brandName,
          pageType: input.pageType,
          pageLabel: input.pageLabel,
          role: input.role,
          styleGuide: input.styleGuide,
        }),
        temperature: 0.4,
        maxOutputTokens: 32_768,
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

    /**
     * The Interactions API has no embeddings surface, so embedding always goes
     * through OpenRouter regardless of the chat provider. Section matching is
     * unavailable without that key — say so plainly rather than failing deep in
     * the composer.
     */
    embed(texts: string[]): Promise<number[][]> {
      const openRouterKey = process.env.OPENROUTER_API_KEY?.trim();
      if (!openRouterKey) {
        throw new Error(
          'Section matching needs embeddings, which Gemini does not provide. ' +
            'Set OPENROUTER_API_KEY in .env.local (the chat provider can stay gemini).'
        );
      }
      return embedTexts(openRouterKey, texts);
    },

    async extractBrief(input: ExtractBriefInput): Promise<StoreBrief> {
      const text = await createInteraction(ai, model, {
        input: input.prompt,
        systemInstruction: extractBriefSystemPrompt(),
        temperature: 0.7,
        maxOutputTokens: 2048,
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
      const text = await createInteraction(ai, model, {
        input: `Write the content for this section of the ${input.brief.brandName} home page.`,
        systemInstruction: fillSectionSystemPrompt({
          manifest: input.manifest,
          displayName: input.displayName,
          role: input.role,
          brief: input.brief,
        }),
        temperature: 0.8,
        maxOutputTokens: 8192,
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
      const text = await createInteraction(ai, model, {
        input: reviewCompositionUserMessage(input.sections),
        systemInstruction: reviewCompositionSystemPrompt({ brief: input.brief }),
        // Low temperature: this is a judgment call, not a creative one.
        temperature: 0.3,
        maxOutputTokens: 4096,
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
