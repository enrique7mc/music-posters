import type { JWTVerifyGetKey } from 'jose';
// Subpath imports: src/proxy.ts runs on every request and needs only these parts.
import { createRemoteJWKSet } from 'jose/jwks/remote';
import { jwtVerify } from 'jose/jwt/verify';

/**
 * Cloudflare Access identifiers for the "Playlistd" application. These are not
 * secrets: Cloudflare shows both in the public login redirect. The audience
 * changes only if the Access application is deleted and created again.
 */
export const ACCESS_ISSUER = 'https://xemc.cloudflareaccess.com';
export const ACCESS_AUDIENCE = '80ce11cc8948b76b1bee659eb9d65cdbf62919584d519ea1859abb4f0e497c05';
export const ACCESS_TOKEN_HEADER = 'cf-access-jwt-assertion';

// Cloudflare rotates the signing keys. jose caches them and fetches again when a
// token has an unknown key ID.
const remoteKeys = createRemoteJWKSet(new URL(`${ACCESS_ISSUER}/cdn-cgi/access/certs`));

/**
 * Production builds require a token unless Vercel says otherwise, so a missing
 * VERCEL_ENV fails closed. Vercel Authentication protects preview deployments.
 */
export function isAccessRequired(nodeEnv?: string, vercelEnv?: string): boolean {
  if (nodeEnv !== 'production') return false;
  return vercelEnv !== 'preview' && vercelEnv !== 'development';
}

/** Rejects unless Cloudflare Access issued the token for this application. */
export async function verifyAccessToken(
  token: string,
  keys: JWTVerifyGetKey = remoteKeys
): Promise<void> {
  await jwtVerify(token, keys, {
    issuer: ACCESS_ISSUER,
    audience: ACCESS_AUDIENCE,
    algorithms: ['RS256'],
    requiredClaims: ['exp'],
  });
}
