// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { resolveEmailMode } from './emailMode.js';

const live = { RESEND_API_KEY: 'key', RESEND_FROM: 'Colibri <hola@example.com>' };

describe('resolveEmailMode', () => {
  it('defaults to off when unset, blank or unknown', () => {
    expect(resolveEmailMode({})).toEqual({ mode: 'off', reason: null });
    expect(resolveEmailMode({ ALERTS_EMAIL_MODE: '  ' }).mode).toBe('off');
    expect(resolveEmailMode({ ALERTS_EMAIL_MODE: 'yes', ...live }).mode).toBe('off');
  });
  it('accepts dry_run without provider credentials, normalising case and spaces', () => {
    expect(resolveEmailMode({ ALERTS_EMAIL_MODE: ' DRY_RUN ' })).toEqual({
      mode: 'dry_run',
      reason: null,
    });
  });
  it('accepts live only with both RESEND_API_KEY and RESEND_FROM', () => {
    expect(resolveEmailMode({ ALERTS_EMAIL_MODE: 'live', ...live })).toEqual({
      mode: 'live',
      reason: null,
    });
  });
  it('downgrades live to off and says why when credentials are missing', () => {
    expect(resolveEmailMode({ ALERTS_EMAIL_MODE: 'live', RESEND_FROM: 'a@b.co' })).toEqual({
      mode: 'off',
      reason: 'missing_resend_api_key',
    });
    expect(
      resolveEmailMode({ ALERTS_EMAIL_MODE: 'live', RESEND_API_KEY: 'k', RESEND_FROM: ' ' }),
    ).toEqual({
      mode: 'off',
      reason: 'missing_resend_from',
    });
  });
});
