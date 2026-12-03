// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { postEmail } from './resend.js';

const message = {
  from: 'Colibri <hola@example.com>',
  to: 'ana@example.com',
  subject: 'Hola',
  text: 't',
  html: '<p>t</p>',
  headers: { 'List-Unsubscribe': '<https://x.test/u>' },
  idempotencyKey: 'delivery-1',
};
const reply = (status, json = {}, headers = {}) =>
  vi.fn(async () => new Response(JSON.stringify(json), { status, headers }));
const send = (fetch, over = {}) =>
  postEmail({ apiKey: 'RK', fetch, timeoutMs: 50, ...over }, message);

describe('postEmail', () => {
  it('posts to Resend with bearer auth, Idempotency-Key and custom headers', async () => {
    const fetch = reply(200, { id: 'prov-1' });
    const result = await send(fetch);
    expect(result).toEqual({ ok: true, status: 200, id: 'prov-1' });
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe('https://api.resend.com/emails');
    expect(init.headers.authorization).toBe('Bearer RK');
    expect(init.headers['idempotency-key']).toBe('delivery-1');
    const body = JSON.parse(init.body);
    expect(body.to).toEqual(['ana@example.com']);
    expect(body.headers).toEqual({ 'List-Unsubscribe': '<https://x.test/u>' });
  });
  it('omits Idempotency-Key and headers when not given', async () => {
    const fetch = reply(200, { id: 'p' });
    await postEmail(
      { apiKey: 'RK', fetch },
      { from: 'a', to: 'b', subject: 's', text: 't', html: 'h' },
    );
    expect(fetch.mock.calls[0][1].headers['idempotency-key']).toBeUndefined();
    expect(JSON.parse(fetch.mock.calls[0][1].body).headers).toBeUndefined();
  });
  it('classifies 429 as rate_limited with retry-after', async () => {
    const result = await send(reply(429, {}, { 'retry-after': '30' }));
    expect(result).toMatchObject({ ok: false, kind: 'rate_limited', status: 429, retryAfter: 30 });
  });
  it('classifies 5xx as retryable', async () => {
    expect(await send(reply(503))).toMatchObject({
      ok: false,
      kind: 'retryable',
      code: 'HTTP_503',
    });
  });
  it('classifies auth/domain errors as config and 409 as conflict', async () => {
    for (const status of [401, 403])
      expect(await send(reply(status))).toMatchObject({ kind: 'config' });
    expect(await send(reply(409))).toMatchObject({ kind: 'conflict', code: 'HTTP_409' });
  });
  it('consumes the body of failed responses', async () => {
    const cancel = vi.fn();
    const res = { ok: false, status: 503, headers: new Headers(), body: { cancel } };
    await send(vi.fn(async () => res));
    expect(cancel).toHaveBeenCalled();
  });
  it('classifies other 4xx as permanent', async () => {
    expect(await send(reply(422))).toMatchObject({
      ok: false,
      kind: 'permanent',
      code: 'HTTP_422',
    });
    expect(await send(reply(400))).toMatchObject({ kind: 'permanent' });
  });
  it('classifies timeout and network errors as retryable and never throws', async () => {
    const hang = vi.fn(
      (_u, init) =>
        new Promise((_r, rej) =>
          init.signal.addEventListener('abort', () =>
            rej(Object.assign(new Error('x'), { name: 'AbortError' })),
          ),
        ),
    );
    expect(await send(hang)).toMatchObject({ ok: false, kind: 'retryable', code: 'TIMEOUT' });
    const down = vi.fn().mockRejectedValue(new TypeError('fetch failed'));
    expect(await send(down)).toMatchObject({ ok: false, kind: 'retryable', code: 'NETWORK' });
  });
  it('treats a 2xx without an id as sent with a null id', async () => {
    const fetch = vi.fn(async () => new Response('not json', { status: 200 }));
    expect(await send(fetch)).toEqual({ ok: true, status: 200, id: null });
  });
});
