// @vitest-environment node
import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { hmacSha256Base64Url, safeEqual } from './crypto.js';
import { safeEqual as reexported } from './handlers/telegramWebhook.js';

describe('safeEqual', () => {
  it('true only for identical strings', () => {
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
    expect(safeEqual('abc', 'abcd')).toBe(false);
    expect(safeEqual(null, 'x')).toBe(false);
  });

  it('is still exported from telegramWebhook', () => {
    expect(reexported).toBe(safeEqual);
  });
});

describe('hmacSha256Base64Url', () => {
  it('matches node HMAC-SHA256 as unpadded base64url', async () => {
    const expected = createHmac('sha256', 'k3y').update('msg').digest('base64url');
    expect(await hmacSha256Base64Url('k3y', 'msg')).toBe(expected);
    expect(await hmacSha256Base64Url('k3y', 'other')).not.toBe(expected);
  });
});
