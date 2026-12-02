// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { hashToken } from '../tokens.js';
import { createSubscribeAlertHandler } from './subscribeAlert.js';

const ORIGIN = 'https://shop.example';
const validBody = { email: 'Ana@Example.com', consent: true, website: '' };

const setup = (overrides = {}, rpc = { data: { result: 'created' }, error: null }) => {
  const db = { subscribeAlert: vi.fn().mockResolvedValue(rpc) };
  const config = {
    rateLimit: 3,
    ipSalt: 'salt',
    allowedOrigins: [ORIGIN],
    subscribeEnabled: true,
    consentVersion: '2026-12-01',
    ...overrides,
  };
  const handler = createSubscribeAlertHandler({ db, config });
  const post = (body = validBody, headers = {}, raw) =>
    handler(
      new Request('https://fn.example/subscribe-alert', {
        method: 'POST',
        headers: { origin: ORIGIN, 'x-forwarded-for': '1.2.3.4, 5.6.7.8', ...headers },
        body: raw ?? JSON.stringify(body),
      }),
    );
  return { db, handler, post };
};

describe('subscribeAlert handler', () => {
  it('201 generic body, calling the RPC with normalized email, hashed ip, config values', async () => {
    const { db, post } = setup();
    const res = await post();
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ ok: true });
    expect(res.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect(db.subscribeAlert).toHaveBeenCalledWith({
      email: 'ana@example.com',
      consentVersion: '2026-12-01',
      ipHash: await hashToken('5.6.7.8salt'),
      rateLimit: 3,
    });
  });

  it('created and noop give an identical response (status, body)', async () => {
    const a = await setup().post();
    const b = await setup({}, { data: { result: 'noop' }, error: null }).post();
    expect(b.status).toBe(a.status);
    expect(await b.text()).toBe(await a.text());
  });

  it('honeypot: generic 201 and no DB call', async () => {
    const { db, post } = setup();
    const res = await post({ email: 'x', consent: false, website: 'http://spam' });
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ ok: true });
    expect(db.subscribeAlert).not.toHaveBeenCalled();
  });

  it.each([
    ['consent false', { email: 'a@b.co', consent: false }],
    ['consent missing', { email: 'a@b.co' }],
    ['bad email', { email: 'nope', consent: true }],
  ])('400 INVALID_INPUT on %s, no DB call', async (_n, body) => {
    const { db, post } = setup();
    const res = await post(body);
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe('INVALID_INPUT');
    expect(db.subscribeAlert).not.toHaveBeenCalled();
  });

  it('400 on invalid JSON and on non-object JSON', async () => {
    const { post } = setup();
    expect((await post(undefined, {}, '{nope')).status).toBe(400);
    expect((await post(undefined, {}, '[]')).status).toBe(400);
  });

  it('413 when the body exceeds 2 KB', async () => {
    const { db, post } = setup();
    const res = await post({ ...validBody, pad: 'x'.repeat(3000) });
    expect(res.status).toBe(413);
    expect(db.subscribeAlert).not.toHaveBeenCalled();
  });

  it('405 for non-POST, with CORS', async () => {
    const { handler } = setup();
    const res = await handler(new Request('https://fn.example/x', { headers: { origin: ORIGIN } }));
    expect(res.status).toBe(405);
    expect(res.headers.get('access-control-allow-origin')).toBe(ORIGIN);
  });

  it('answers the OPTIONS preflight', async () => {
    const { handler, db } = setup();
    const res = await handler(
      new Request('https://fn.example/x', {
        method: 'OPTIONS',
        headers: {
          origin: ORIGIN,
          'access-control-request-method': 'POST',
        },
      }),
    );
    expect(res.status).toBeLessThan(300);
    expect(res.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect(db.subscribeAlert).not.toHaveBeenCalled();
  });

  it('429 with Retry-After when the RPC says RATE_LIMITED', async () => {
    const { post } = setup(
      { retryAfterSeconds: 600 },
      { data: null, error: { message: 'RATE_LIMITED' } },
    );
    const res = await post();
    expect(res.status).toBe(429);
    expect(res.headers.get('retry-after')).toBe('600');
    expect((await res.json()).error.code).toBe('RATE_LIMITED');
  });

  it('429 defaults Retry-After to 3600', async () => {
    const res = await setup({}, { data: null, error: { message: 'RATE_LIMITED' } }).post();
    expect(res.headers.get('retry-after')).toBe('3600');
  });

  it('400 when the RPC says INVALID_ARGS', async () => {
    const res = await setup({}, { data: null, error: { message: 'INVALID_ARGS' } }).post();
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe('INVALID_INPUT');
  });

  it('500 on unknown RPC error, on thrown db error, and on unexpected RPC data', async () => {
    expect((await setup({}, { data: null, error: { message: 'boom' } }).post()).status).toBe(500);
    const t = setup();
    t.db.subscribeAlert.mockRejectedValue(new Error('down'));
    expect((await t.post()).status).toBe(500);
    expect((await setup({}, { data: { result: 'weird' }, error: null }).post()).status).toBe(500);
  });

  it.each([undefined, false, 'false', 'TRUE', ''])(
    '503 SUBSCRIBE_DISABLED when kill switch is %j, before any DB call',
    async (subscribeEnabled) => {
      const { db, post } = setup({ subscribeEnabled });
      const res = await post();
      expect(res.status).toBe(503);
      expect((await res.json()).error.code).toBe('SUBSCRIBE_DISABLED');
      expect(db.subscribeAlert).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['rateLimit NaN', { rateLimit: Number.NaN }],
    ['rateLimit 0', { rateLimit: 0 }],
    ['no salt', { ipSalt: '' }],
    ['no consent version', { consentVersion: '' }],
  ])('500 fail closed on bad config (%s), no DB call', async (_n, overrides) => {
    const { db, post } = setup(overrides);
    expect((await post()).status).toBe(500);
    expect(db.subscribeAlert).not.toHaveBeenCalled();
  });

  it('uses "unknown" when no client ip can be resolved', async () => {
    const { db, post } = setup();
    const res = await post(undefined, { 'x-forwarded-for': '' });
    expect(res.status).toBe(201);
    expect(db.subscribeAlert.mock.calls[0][0].ipHash).toBe(await hashToken('unknownsalt'));
  });
});
