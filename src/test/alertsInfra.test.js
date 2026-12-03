import { describe, expect, it, vi } from 'vitest';
import { createSupabaseAlertsRepository } from '../domains/notifications/infrastructure/supabaseAlertsRepository';
import { ApiError, getAlertsConfig } from '../shared/lib/supabase';

const config = { url: 'https://x.supabase.co', anonKey: 'anon-key' };
const reply = (status, body) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
});
const input = { email: 'a@b.co', consent: true, website: '' };

describe('getAlertsConfig', () => {
  it('returns null when the flag is off or anything is missing', () => {
    expect(getAlertsConfig({})).toBeNull();
    expect(getAlertsConfig({ VITE_SUPABASE_URL: 'u', VITE_SUPABASE_ANON_KEY: 'k' })).toBeNull();
    expect(getAlertsConfig({ VITE_ALERTS_ENABLED: 'true', VITE_SUPABASE_URL: 'u' })).toBeNull();
    expect(
      getAlertsConfig({
        VITE_RESERVATIONS_ENABLED: 'true',
        VITE_SUPABASE_URL: 'u',
        VITE_SUPABASE_ANON_KEY: 'k',
      }),
    ).toBeNull();
  });

  it('returns config when enabled and complete', () => {
    expect(
      getAlertsConfig({
        VITE_ALERTS_ENABLED: 'true',
        VITE_SUPABASE_URL: 'https://x.supabase.co/',
        VITE_SUPABASE_ANON_KEY: 'k',
      }),
    ).toEqual({ url: 'https://x.supabase.co', anonKey: 'k' });
  });
});

describe('supabaseAlertsRepository', () => {
  it('POSTs subscribe-alert with anon headers and resolves on 201', async () => {
    const fetchImpl = vi.fn(async () => reply(201, { ok: true }));
    await expect(
      createSupabaseAlertsRepository(config, fetchImpl).subscribe(input),
    ).resolves.toBeUndefined();
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://x.supabase.co/functions/v1/subscribe-alert');
    expect(init.method).toBe('POST');
    expect(init.headers.apikey).toBe('anon-key');
    expect(JSON.parse(init.body)).toEqual(input);
  });

  it.each([
    [400, { error: { code: 'INVALID_INPUT' } }, 'INVALID_INPUT'],
    [429, { error: { code: 'RATE_LIMITED' } }, 'RATE_LIMITED'],
    [429, {}, 'RATE_LIMITED'],
    [503, { error: { code: 'SUBSCRIBE_DISABLED' } }, 'SUBSCRIBE_DISABLED'],
    [500, {}, 'REQUEST_FAILED'],
  ])('maps HTTP %i to ApiError %s', async (status, body, code) => {
    const repo = createSupabaseAlertsRepository(
      config,
      vi.fn(async () => reply(status, body)),
    );
    const error = await repo.subscribe(input).catch((e) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error.code).toBe(code);
    expect(error.status).toBe(status);
  });

  it('maps a network failure to ApiError NETWORK', async () => {
    const repo = createSupabaseAlertsRepository(
      config,
      vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      }),
    );
    const error = await repo.subscribe(input).catch((e) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error.code).toBe('NETWORK');
  });
});
