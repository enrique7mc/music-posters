import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createMocks } from 'node-mocks-http';
import handler from '@/pages/api/analyze';

const mocks = vi.hoisted(() => ({
  analyzeImage: vi.fn(),
  analyzeWithLlm: vi.fn(),
  readFileSync: vi.fn(() => Buffer.from('image')),
  unlinkSync: vi.fn(),
  validateImageFile: vi.fn(async () => ({
    isValid: true,
    detectedType: 'image/jpeg',
  })),
}));

vi.mock('formidable', () => ({
  default: vi.fn(() => ({
    parse: (_req: unknown, callback: (error: null, fields: object, files: object) => void) =>
      callback(
        null,
        {},
        {
          image: [{ filepath: '/tmp/poster-upload.jpg', mimetype: 'image/jpeg' }],
        }
      ),
  })),
}));

vi.mock('fs', () => ({
  default: {
    readFileSync: mocks.readFileSync,
    unlinkSync: mocks.unlinkSync,
  },
}));

vi.mock('@/lib/ocr', () => ({ analyzeImage: mocks.analyzeImage }));
vi.mock('@/lib/llm-image-analyzer', () => ({ analyzeImageWithLlmRetry: mocks.analyzeWithLlm }));
vi.mock('@/lib/hybrid-analyzer', () => ({ analyzeImageHybrid: vi.fn() }));
vi.mock('@/lib/auth', () => ({ isAuthenticatedOrDev: vi.fn(() => true) }));
vi.mock('@/lib/dev-mode', () => ({
  isDevModeAvailable: vi.fn(() => false),
  getDevConfig: vi.fn(),
}));
vi.mock('@/lib/rate-limit', () => ({
  applyRateLimit: vi.fn(() => false),
  RateLimitPresets: { strict: vi.fn(() => ({})) },
}));
vi.mock('@/lib/validation', () => ({
  validateImageFile: mocks.validateImageFile,
  ALLOWED_IMAGE_MIME_TYPES: ['image/jpeg'],
}));

describe('/api/analyze', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.IMAGE_ANALYSIS_PROVIDER = 'vision';
  });

  it.each(['gemini', 'claude'])('sends the poster to %s when it is selected', async (provider) => {
    process.env.IMAGE_ANALYSIS_PROVIDER = provider;
    mocks.analyzeWithLlm.mockResolvedValueOnce({
      artists: [{ name: 'Artist One', weight: 9 }],
      rawText: '{}',
    });
    const { req, res } = createMocks({ method: 'POST' });

    await handler(req as any, res as any);

    expect(mocks.analyzeWithLlm).toHaveBeenCalledWith(expect.any(Buffer), 'image/jpeg', provider);
    expect(res._getJSONData()).toMatchObject({
      provider,
      artists: [{ name: 'Artist One', weight: 9 }],
    });
  });

  it('reports vision when the configured provider is unknown', async () => {
    process.env.IMAGE_ANALYSIS_PROVIDER = 'claude ';
    mocks.analyzeImage.mockResolvedValueOnce({ artists: [{ name: 'Artist One' }], rawText: '' });
    const { req, res } = createMocks({ method: 'POST' });

    await handler(req as any, res as any);

    expect(mocks.analyzeWithLlm).not.toHaveBeenCalled();
    expect(res._getJSONData().provider).toBe('vision');
  });

  it('deletes the temporary upload when image analysis fails', async () => {
    mocks.analyzeImage.mockRejectedValueOnce(new Error('provider unavailable'));
    const { req, res } = createMocks({ method: 'POST' });

    await handler(req as any, res as any);

    expect(res._getStatusCode()).toBe(500);
    expect(mocks.unlinkSync).toHaveBeenCalledOnce();
    expect(mocks.unlinkSync).toHaveBeenCalledWith('/tmp/poster-upload.jpg');
  });
});
