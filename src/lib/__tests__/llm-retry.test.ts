import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import Anthropic from '@anthropic-ai/sdk';
import sharp from 'sharp';
import { getLlmProvider, isNonRetryableLlmError, LlmConfigError, LlmProvider } from '../llm';
import { analyzeImageWithLlmRetry } from '../llm-image-analyzer';
import { analyzeImageHybrid } from '../hybrid-analyzer';

// Mock both SDKs so each attempt's outcome can be driven deterministically.
// vi.hoisted makes the mocks available to the hoisted vi.mock factories.
const { generateContent, finalMessage, stream } = vi.hoisted(() => {
  const finalMessage = vi.fn();
  return {
    generateContent: vi.fn(),
    finalMessage,
    stream: vi.fn((_request: any) => ({ finalMessage })),
  };
});
vi.mock('@google/generative-ai', () => ({
  GoogleGenerativeAI: class {
    getGenerativeModel() {
      return { generateContent };
    }
  },
}));
vi.mock('@anthropic-ai/sdk', async (importOriginal) => {
  const { default: Real } = await importOriginal<typeof import('@anthropic-ai/sdk')>();
  return {
    default: class {
      static APIError = Real.APIError;
      beta = { messages: { stream } };
    },
  };
});

// Stub only the Vision call; the OCR fallback path uses the real parser.
vi.mock('../ocr', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../ocr')>()),
  extractTextFromImage: vi.fn().mockResolvedValue('ARTIST ONE\nARTIST TWO'),
}));

const lineupJson = '{"artists":[{"name":"Artist One","weight":9}],"eventName":"Fest"}';

function claudeMessage(stopReason: string, text = lineupJson) {
  return {
    model: 'claude-opus-5-6',
    stop_reason: stopReason,
    usage: { input_tokens: 1, output_tokens: 1 },
    content: [
      { type: 'thinking', thinking: '' },
      { type: 'text', text },
    ],
  };
}

// Each provider's SDK error shape, its request mock, and a good reply.
const providers = {
  gemini: {
    call: generateContent,
    ok: { response: { text: () => lineupJson } },
    error: (status: number) => Object.assign(new Error(`[${status}] fetch failed`), { status }),
  },
  claude: {
    call: finalMessage,
    ok: claudeMessage('end_turn'),
    error: (status: number) =>
      Anthropic.APIError.generate(status, undefined, 'request failed', new Headers()),
  },
};

let image: Buffer;
beforeAll(async () => {
  image = await sharp({ create: { width: 3000, height: 1500, channels: 3, background: 'red' } })
    .png()
    .toBuffer();
});

beforeEach(() => {
  vi.stubEnv('GEMINI_API_KEY', 'test-key');
  vi.stubEnv('ANTHROPIC_API_KEY', 'test-key');
  generateContent.mockReset();
  finalMessage.mockReset();
  stream.mockReset().mockImplementation(() => ({ finalMessage }));
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('getLlmProvider', () => {
  it('defaults to gemini and reads LLM_PROVIDER', () => {
    vi.stubEnv('LLM_PROVIDER', '');
    expect(getLlmProvider()).toBe('gemini');
    vi.stubEnv('LLM_PROVIDER', 'claude');
    expect(getLlmProvider()).toBe('claude');
  });

  it('rejects an unknown provider', () => {
    vi.stubEnv('LLM_PROVIDER', 'gpt');
    expect(() => getLlmProvider()).toThrow(LlmConfigError);
  });
});

describe.each(['gemini', 'claude'] as LlmProvider[])('%s', (provider) => {
  const { call, ok, error } = providers[provider];

  // Run each backoff at once. Fake timers would also stall the image encoding.
  const skipBackoff = () =>
    vi
      .spyOn(globalThis, 'setTimeout')
      .mockImplementation(((fn: () => void) => setImmediate(fn)) as unknown as typeof setTimeout);

  it.each([400, 401, 402, 403, 404])('treats status %i as non-retryable', (status) => {
    expect(isNonRetryableLlmError(error(status))).toBe(true);
    expect(isNonRetryableLlmError(new Error('wrapped', { cause: error(status) }))).toBe(true);
  });

  it.each([429, 500, 503, 529])('treats status %i as retryable', (status) => {
    expect(isNonRetryableLlmError(error(status))).toBe(false);
  });

  it('image-only analysis stops after one attempt on 402', async () => {
    call.mockRejectedValue(error(402));

    await expect(analyzeImageWithLlmRetry(image, 'image/png', provider)).rejects.toThrow(
      /analysis failed/
    );
    expect(call).toHaveBeenCalledTimes(1);
  });

  it('image-only analysis retries on 503', async () => {
    skipBackoff();
    call.mockRejectedValueOnce(error(503)).mockResolvedValueOnce(ok);

    const result = await analyzeImageWithLlmRetry(image, 'image/png', provider);

    expect(call).toHaveBeenCalledTimes(2);
    expect(result.artists[0]).toMatchObject({ name: 'Artist One', weight: 9 });
    expect(result.eventName).toBe('Fest');
  });

  it('hybrid uses LLM_PROVIDER and retries on 503', async () => {
    vi.stubEnv('LLM_PROVIDER', provider);
    skipBackoff();
    call.mockRejectedValueOnce(error(503)).mockResolvedValueOnce(ok);

    const result = await analyzeImageHybrid(image, 'image/png');

    expect(call).toHaveBeenCalledTimes(2);
    expect(result.artists[0].weight).toBe(9);
  });

  it('hybrid falls back to OCR after one attempt on 402', async () => {
    vi.stubEnv('LLM_PROVIDER', provider);
    call.mockRejectedValue(error(402));

    const result = await analyzeImageHybrid(image, 'image/png');

    expect(call).toHaveBeenCalledTimes(1);
    expect(result.rawText).toContain('ARTIST ONE');
  });

  it('does not call the API or retry when the key is missing', async () => {
    vi.stubEnv(provider === 'claude' ? 'ANTHROPIC_API_KEY' : 'GEMINI_API_KEY', '');

    await expect(analyzeImageWithLlmRetry(image, 'image/png', provider)).rejects.toThrow(
      /API_KEY environment variable is not set/
    );
    expect(call).not.toHaveBeenCalled();
  });
});

describe('Claude request', () => {
  it('sends a downscaled JPEG whatever the upload type claims', async () => {
    finalMessage.mockResolvedValueOnce(claudeMessage('end_turn'));

    await analyzeImageWithLlmRetry(image, 'image/webp', 'claude');

    const { source } = stream.mock.calls[0][0].messages[0].content[0];
    expect(source.media_type).toBe('image/jpeg');
    const meta = await sharp(Buffer.from(source.data, 'base64')).metadata();
    expect(meta).toMatchObject({ format: 'jpeg', width: 2576, height: 1288 });
  });

  it.each(['max_tokens', 'refusal'])('does not parse a reply that ended with %s', async (stop) => {
    finalMessage.mockResolvedValueOnce(claudeMessage(stop));

    await expect(analyzeImageWithLlmRetry(image, 'image/png', 'claude', 1)).rejects.toThrow(
      `Claude stopped early: ${stop}`
    );
  });
});
