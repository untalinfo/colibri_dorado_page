// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { CONSENT_VERSION, MAX_ALERT_BODY_BYTES, validateSubscribeInput } from './rules.js';

describe('alerts rules', () => {
  it('exposes the server-side consent version and a 2 KB body cap', () => {
    expect(CONSENT_VERSION).toBe('2026-12-02');
    expect(MAX_ALERT_BODY_BYTES).toBe(2048);
  });

  it('trims and lowercases a valid email', () => {
    expect(validateSubscribeInput({ email: '  Ana@Example.COM ', consent: true })).toEqual({
      ok: true,
      honeypot: false,
      value: { email: 'ana@example.com' },
    });
  });

  it('flags the honeypot before any other validation', () => {
    expect(validateSubscribeInput({ email: '', consent: false, website: 'x' })).toEqual({
      ok: true,
      honeypot: true,
    });
    expect(
      validateSubscribeInput({ email: 'a@b.co', consent: true, website: '   ' }).honeypot,
    ).toBe(false);
  });

  it.each([
    ['missing', undefined],
    ['false', false],
    ['string true', 'true'],
    ['1', 1],
  ])('rejects consent %s', (_n, consent) => {
    expect(validateSubscribeInput({ email: 'a@b.co', consent }).ok).toBe(false);
  });

  it.each([
    ['empty', ''],
    ['no at', 'abc'],
    ['no dot', 'a@b'],
    ['space', 'a b@c.co'],
    ['non string', 42],
    ['too long', `${'a'.repeat(250)}@b.co`],
  ])('rejects email %s', (_n, email) => {
    expect(validateSubscribeInput({ email, consent: true }).ok).toBe(false);
  });

  it.each([null, undefined, 'x', 5, [], [1]])('rejects non-object body %j', (body) => {
    expect(validateSubscribeInput(body).ok).toBe(false);
  });
});
