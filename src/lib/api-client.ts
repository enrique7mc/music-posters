import axios, { AxiosError, InternalAxiosRequestConfig } from 'axios';

/**
 * Routes that are safe to retry on transient errors (idempotent GET-like or search operations).
 * Never retry non-idempotent operations like playlist creation or image analysis.
 */
const SAFE_RETRY_ROUTES = ['/api/search-tracks', '/api/auth/me'];

const MAX_RETRIES = 2;
const INITIAL_BACKOFF_MS = 2000;

interface RetryConfig extends InternalAxiosRequestConfig {
  _retryCount?: number;
}

/**
 * Statuses a route answers with that must NOT be retried, although they are
 * otherwise retryable. /api/search-tracks returns 503 after it already retried
 * every artist server-side; re-sending the whole search would only multiply the
 * load on the music platform during an outage.
 */
const NO_RETRY_STATUSES_BY_ROUTE: Record<string, number[]> = {
  '/api/search-tracks': [503],
};

function isRetryableError(error: AxiosError): boolean {
  if (error.code === 'ERR_CANCELED') return false;
  if (!error.response) return true; // Network error
  const status = error.response.status;
  const url = error.config?.url ?? '';
  const excluded = Object.entries(NO_RETRY_STATUSES_BY_ROUTE).some(
    ([route, statuses]) => url.startsWith(route) && statuses.includes(status)
  );
  if (excluded) return false;
  return status === 429 || status === 502 || status === 503 || status === 504;
}

function isSafeRoute(url: string | undefined): boolean {
  if (!url) return false;
  return SAFE_RETRY_ROUTES.some((route) => url.startsWith(route));
}

// With this header, Cloudflare Access answers an expired login with a 401. Without
// it, Access redirects to another origin and the browser reports a network error.
const apiClient = axios.create({ headers: { 'X-Requested-With': 'XMLHttpRequest' } });

// Retry interceptor
apiClient.interceptors.response.use(undefined, async (error: AxiosError) => {
  const config = error.config as RetryConfig | undefined;
  if (!config) return Promise.reject(error);

  const retryCount = config._retryCount || 0;

  if (isSafeRoute(config.url) && isRetryableError(error) && retryCount < MAX_RETRIES) {
    config._retryCount = retryCount + 1;
    const backoff = INITIAL_BACKOFF_MS * Math.pow(2, retryCount);
    await new Promise((resolve) => setTimeout(resolve, backoff));
    return apiClient(config);
  }

  return Promise.reject(error);
});

// 401 interceptor — store return URL and redirect to login
apiClient.interceptors.response.use(undefined, (error: AxiosError) => {
  if (
    error.response?.status === 401 &&
    error.config?.url &&
    !error.config.url.startsWith('/api/auth/')
  ) {
    if (typeof window !== 'undefined') {
      const returnTo = `${window.location.pathname}${window.location.search}${window.location.hash}`;

      // login bounces localhost → 127.0.0.1 (Spotify forbids `localhost`), and those
      // are separate origins with separate sessionStorage. Carry the path in the URL
      // instead; the landing page persists it on whichever origin we end up on.
      let destination = '/';
      try {
        const target = new URL('/', window.location.href);
        if (target.hostname === 'localhost') target.hostname = '127.0.0.1';
        target.searchParams.set('returnTo', returnTo);
        destination = target.toString();
      } catch {
        // Never throw here: that would replace the 401 the caller is awaiting.
      }

      try {
        // Also write it here — sufficient on its own for single-origin (production).
        sessionStorage.setItem(
          'returnAfterAuth',
          JSON.stringify({ url: returnTo, timestamp: Date.now() })
        );
      } catch {
        // sessionStorage quota exceeded — the query param still carries it
      }
      window.location.href = destination;
    }
  }
  return Promise.reject(error);
});

export { apiClient };
