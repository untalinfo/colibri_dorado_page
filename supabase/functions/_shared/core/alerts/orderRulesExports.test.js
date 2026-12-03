// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { EMAIL_RE, isHoneypotHit } from '../orderRules.js';

describe('orderRules shared exports', () => {
  it('exports EMAIL_RE', () => {
    expect(EMAIL_RE.test('a@b.co')).toBe(true);
    expect(EMAIL_RE.test('a@b')).toBe(false);
  });
  it('exports isHoneypotHit', () => {
    expect(isHoneypotHit(undefined)).toBe(false);
    expect(isHoneypotHit('  ')).toBe(false);
    expect(isHoneypotHit('x')).toBe(true);
    expect(isHoneypotHit(1)).toBe(true);
  });
});
