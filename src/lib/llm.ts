/**
 * The one place that talks to an LLM. Callers send a prompt (and maybe a poster)
 * and get text back, so switching between Gemini and Claude is a config change.
 *
 * LLM_PROVIDER = 'gemini' (default) | 'claude'
 */

import Anthropic from '@anthropic-ai/sdk';
import { GoogleGenerativeAI } from '@google/generative-ai';

export type LlmProvider = 'gemini' | 'claude';

export const LLM_LABELS: Record<LlmProvider, string> = { gemini: 'Gemini', claude: 'Claude' };

const GEMINI_MODEL = 'gemini-3.6-flash';
const CLAUDE_MODEL = 'claude-opus-5-6';
// Includes thinking. A 150-artist poster needs about 8K tokens of JSON.
const CLAUDE_MAX_TOKENS = 32000;
// Claude downscales anything larger, so a bigger upload adds no detail.
const CLAUDE_MAX_IMAGE_EDGE = 2576;

export interface LlmImage {
  data: Buffer;
  mimeType: string;
}

export interface LlmRequest {
  prompt: string;
  image?: LlmImage;
}

/** The setup is wrong (missing key, unknown provider), so a retry cannot help. */
export class LlmConfigError extends Error {}

/** The provider that hybrid analysis and the gems pass use. */
export function getLlmProvider(): LlmProvider {
  const value = process.env.LLM_PROVIDER || 'gemini';
  if (value !== 'gemini' && value !== 'claude') {
    throw new LlmConfigError(`LLM_PROVIDER must be 'gemini' or 'claude', got '${value}'`);
  }
  return value;
}

function requireKey(name: 'GEMINI_API_KEY' | 'ANTHROPIC_API_KEY'): string {
  const key = process.env[name];
  if (!key) throw new LlmConfigError(`${name} environment variable is not set`);
  return key;
}

async function generateWithGemini({ prompt, image }: LlmRequest): Promise<string> {
  const model = new GoogleGenerativeAI(requireKey('GEMINI_API_KEY')).getGenerativeModel({
    model: GEMINI_MODEL,
  });
  const result = await model.generateContent(
    image
      ? [prompt, { inlineData: { data: image.data.toString('base64'), mimeType: image.mimeType } }]
      : prompt
  );
  return result.response.text();
}

/**
 * Re-encode a poster for Claude. The API rejects large files and a media type
 * that does not match the bytes; the 10MB upload limit and the browser-supplied
 * type allow both.
 */
async function toClaudeImage(image: LlmImage): Promise<Anthropic.Beta.BetaImageBlockParam> {
  const sharp = (await import('sharp')).default;
  const jpeg = await sharp(image.data)
    .rotate()
    .resize(CLAUDE_MAX_IMAGE_EDGE, CLAUDE_MAX_IMAGE_EDGE, {
      fit: 'inside',
      withoutEnlargement: true,
    })
    .flatten({ background: '#ffffff' })
    .jpeg({ quality: 90 })
    .toBuffer();
  return {
    type: 'image',
    source: { type: 'base64', media_type: 'image/jpeg', data: jpeg.toString('base64') },
  };
}

async function generateWithClaude({ prompt, image }: LlmRequest): Promise<string> {
  // Callers own the retry loop, so turn off the SDK's own retries.
  const client = new Anthropic({ apiKey: requireKey('ANTHROPIC_API_KEY'), maxRetries: 0 });
  const content: Anthropic.Beta.BetaContentBlockParam[] = [{ type: 'text', text: prompt }];
  if (image) content.unshift(await toClaudeImage(image));

  const message = await client.beta.messages
    .stream({
      model: CLAUDE_MODEL,
      max_tokens: CLAUDE_MAX_TOKENS,
      // Extraction and ranking are simple tasks; low effort keeps them fast.
      output_config: { effort: 'low' },
      // If a safety classifier declines, the API retries on another Claude model.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      messages: [{ role: 'user', content }],
    })
    .finalMessage();

  console.log(
    `[Claude] ${message.model}: ${message.usage.input_tokens} input, ` +
      `${message.usage.output_tokens} output tokens`
  );

  // A cut-off or refused reply can still hold partial JSON. Do not parse it.
  if (message.stop_reason !== 'end_turn') {
    throw new Error(`Claude stopped early: ${message.stop_reason}`);
  }
  return message.content.map((block) => (block.type === 'text' ? block.text : '')).join('');
}

/** Send one request to the given provider and return the reply text. */
export function generateText(provider: LlmProvider, request: LlmRequest): Promise<string> {
  return provider === 'claude' ? generateWithClaude(request) : generateWithGemini(request);
}

/**
 * HTTP statuses that will fail the same way on retry (bad request, invalid
 * key, billing/credits, permission, unknown model). 429 and 5xx stay retryable.
 */
const NON_RETRYABLE_STATUSES = new Set([400, 401, 402, 403, 404]);

/**
 * True when a retry cannot help: a config error or a non-retryable HTTP status,
 * either on the error itself or on a wrapped `cause`. Both SDKs put the status
 * on `error.status`.
 */
export function isNonRetryableLlmError(error: unknown): boolean {
  let current: unknown = error;
  while (current && typeof current === 'object') {
    if (current instanceof LlmConfigError) return true;
    const status = (current as { status?: unknown }).status;
    if (typeof status === 'number' && NON_RETRYABLE_STATUSES.has(status)) {
      return true;
    }
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}
