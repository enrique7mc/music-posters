// @vitest-environment node
import { beforeAll, describe, expect, it } from 'vitest';
import { SignJWT, UnsecuredJWT, createLocalJWKSet, exportJWK, generateKeyPair } from 'jose';
import type { JWTVerifyGetKey } from 'jose';
import { ACCESS_AUDIENCE, ACCESS_ISSUER, isAccessRequired, verifyAccessToken } from '../cf-access';

type PrivateKey = Awaited<ReturnType<typeof generateKeyPair>>['privateKey'];

let privateKey: PrivateKey;
let otherKey: PrivateKey;
let keys: JWTVerifyGetKey;

beforeAll(async () => {
  const pair = await generateKeyPair('RS256');
  privateKey = pair.privateKey;
  otherKey = (await generateKeyPair('RS256')).privateKey;
  keys = createLocalJWKSet({
    keys: [{ ...(await exportJWK(pair.publicKey)), kid: 'k1', alg: 'RS256' }],
  });
});

function sign({
  key = privateKey,
  issuer = ACCESS_ISSUER,
  audience = ACCESS_AUDIENCE,
  expires = '1h' as string | null,
} = {}) {
  const jwt = new SignJWT({ email: 'tester@example.com' })
    .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
    .setIssuer(issuer)
    .setAudience([audience])
    .setIssuedAt();
  if (expires) jwt.setExpirationTime(expires);
  return jwt.sign(key);
}

describe('verifyAccessToken', () => {
  it('accepts a valid token', async () => {
    await expect(verifyAccessToken(await sign(), keys)).resolves.toBeUndefined();
  });

  it.each([
    ['another signing key', () => sign({ key: otherKey })],
    ['another issuer', () => sign({ issuer: 'https://evil.cloudflareaccess.com' })],
    ['another Access application', () => sign({ audience: 'another-app' })],
    ['an expired token', () => sign({ expires: '-1h' })],
    ['a token with no expiry', () => sign({ expires: null })],
    [
      'an unsigned token',
      async () =>
        new UnsecuredJWT({})
          .setIssuer(ACCESS_ISSUER)
          .setAudience(ACCESS_AUDIENCE)
          .setExpirationTime('1h')
          .encode(),
    ],
    ['text that is not a token', async () => 'not-a-token'],
  ])('refuses %s', async (_name, makeToken) => {
    await expect(verifyAccessToken(await makeToken(), keys)).rejects.toThrow();
  });
});

describe('isAccessRequired', () => {
  it.each([
    ['production', 'production', true],
    ['production', undefined, true],
    ['production', 'something-new', true],
    ['production', 'preview', false],
    ['production', 'development', false],
    ['development', undefined, false],
    ['test', undefined, false],
  ])('NODE_ENV=%s VERCEL_ENV=%s -> %s', (nodeEnv, vercelEnv, expected) => {
    expect(isAccessRequired(nodeEnv, vercelEnv)).toBe(expected);
  });
});
