// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { middleware } from '@/middleware';
import { verifyAccessToken } from '@/lib/cf-access';

vi.mock('@/lib/cf-access', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/cf-access')>()),
  verifyAccessToken: vi.fn(),
}));

const verify = vi.mocked(verifyAccessToken);

function request(path: string, token?: string) {
  return new NextRequest(`https://playlistd.xemc.dev${path}`, {
    headers: token ? { 'Cf-Access-Jwt-Assertion': token } : {},
  });
}

const passed = (res: Response) => res.headers.get('x-middleware-next') === '1';

describe('middleware', () => {
  beforeEach(() => {
    verify.mockReset();
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('VERCEL_ENV', 'production');
    return () => vi.unstubAllEnvs();
  });

  it.each(['/', '/upload', '/api/analyze', '/api/health'])(
    'refuses %s without a token',
    async (path) => {
      const res = await middleware(request(path));
      expect(res.status).toBe(403);
      expect(res.headers.get('cache-control')).toBe('no-store');
      expect(verify).not.toHaveBeenCalled();
    }
  );

  it('refuses a token that fails verification', async () => {
    verify.mockRejectedValue(new Error('bad signature'));
    expect((await middleware(request('/api/analyze', 'bad'))).status).toBe(403);
  });

  it('passes a request with a valid token', async () => {
    verify.mockResolvedValue();
    expect(passed(await middleware(request('/api/analyze', 'good')))).toBe(true);
    expect(verify).toHaveBeenCalledWith('good');
  });

  it('does not require a token in local development', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('VERCEL_ENV', undefined);
    expect(passed(await middleware(request('/')))).toBe(true);
  });
});
