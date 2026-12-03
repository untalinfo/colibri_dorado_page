// @vitest-environment node
import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createUnsubscribeToken, verifyUnsubscribeToken } from './unsubscribeToken.js';

const SECRET = 'test-secret-0123456789abcdefghijk'; // 32 chars, the minimum
const ID = '0b8e4c1a-3f2d-4e5b-9a6c-7d8e9f0a1b2c';
const ID2 = '1c9f5d2b-4a3e-4f6c-8b7d-8e9f0a1b2c3d';

describe('unsubscribe token', () => {
  it('is base64url(HMAC-SHA256(secret, "unsub:v1:" + id)), 43 chars, deterministic', async () => {
    const token = await createUnsubscribeToken(SECRET, ID);
    expect(token).toBe(createHmac('sha256', SECRET).update(`unsub:v1:${ID}`).digest('base64url'));
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await createUnsubscribeToken(SECRET, ID)).toBe(token);
    expect(await createUnsubscribeToken(SECRET, ID2)).not.toBe(token);
    expect(await createUnsubscribeToken(`${SECRET}x`, ID)).not.toBe(token);
  });

  it('verifies a valid token and treats an uppercase id as the same subscriber', async () => {
    const token = await createUnsubscribeToken(SECRET, ID);
    expect(await verifyUnsubscribeToken(SECRET, ID, token)).toBe(true);
    expect(await verifyUnsubscribeToken(SECRET, ID.toUpperCase(), token)).toBe(true);
  });

  it('rejects tampered tokens, other ids, malformed ids and a missing secret', async () => {
    const token = await createUnsubscribeToken(SECRET, ID);
    const tampered = `${token.slice(0, -1)}${token.endsWith('A') ? 'B' : 'A'}`;
    expect(await verifyUnsubscribeToken(SECRET, ID, tampered)).toBe(false);
    expect(await verifyUnsubscribeToken(SECRET, ID2, token)).toBe(false);
    expect(await verifyUnsubscribeToken(SECRET, 'not-a-uuid', token)).toBe(false);
    expect(await verifyUnsubscribeToken(SECRET, ID, undefined)).toBe(false);
    expect(await verifyUnsubscribeToken('', ID, token)).toBe(false);
    await expect(createUnsubscribeToken('', ID)).rejects.toThrow();
  });

  it('fails closed with a secret shorter than 32 chars', async () => {
    const short = SECRET.slice(0, 31);
    await expect(createUnsubscribeToken(short, ID)).rejects.toThrow();
    const token = await createUnsubscribeToken(SECRET, ID);
    expect(await verifyUnsubscribeToken(short, ID, token)).toBe(false);
  });
});
