import { readFileSync } from 'node:fs';
import { GoogleGenAI } from '@google/genai';

function loadEnvLocal() {
  const raw = readFileSync('.env.local', 'utf8');
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq);
    const value = trimmed.slice(eq + 1);
    if (!process.env[key]) process.env[key] = value;
  }
}

loadEnvLocal();

const apiKey = process.env.GEMINI_API_KEY;
if (!apiKey) {
  console.error('GEMINI_API_KEY is missing from .env.local');
  process.exit(1);
}

const ai = new GoogleGenAI({ apiKey });

const interaction = await ai.interactions.create({
  model: process.env.AI_MODEL ?? 'gemini-3-flash-preview',
  input: 'Reply with exactly: Gemini Interactions API is working.',
  tools: [{ type: 'google_search' }],
  generation_config: {
    temperature: 1,
    max_output_tokens: 65536,
    top_p: Number(process.env.GEMINI_TOP_P ?? 0.95),
    thinking_level: process.env.GEMINI_THINKING_LEVEL ?? 'high',
  },
});

console.log('status:', interaction.status);
console.log('output_text:', interaction.output_text);
console.log('last step:', interaction.steps?.at(-1));
