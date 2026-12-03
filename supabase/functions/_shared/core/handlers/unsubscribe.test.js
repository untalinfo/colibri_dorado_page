// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { createUnsubscribeToken } from '../alerts/unsubscribeToken.js';
import { createUnsubscribeHandler } from './unsubscribe.js';

const SECRET = 'unsub-secret-0123456789abcdefghij';
const SITE = 'https://miel.example';
const ID = '0b8e4c1a-3f2d-4e5b-9a6c-7d8e9f0a1b2c';
const FN = 'https://fn.example/functions/v1/unsubscribe';
const OK = `${SITE}/baja.html?estado=ok`;
const ERROR = `${SITE}/baja.html?estado=error`;

const setup = (overrides = {}, rpc = { data: true, error: null }) => {
  const db = { unsubscribeAlert: vi.fn().mockResolvedValue(rpc) };
  const log = vi.fn();
  const config = { unsubscribeSecret: SECRET, siteUrl: `${SITE}/`, ...overrides };
  const handler = createUnsubscribeHandler({ db, config, log });
  const post = (body, query = '') =>
    handler(
      new Request(`${FN}${query}`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body,
      }),
    );
  return { db, log, handler, post };
};
const form = (s, t) => new URLSearchParams({ s, t }).toString();
const where = (res) => [res.status, res.headers.get('location')];

describe('unsubscribe handler', () => {
  it('POST form with a valid token unsubscribes and redirects 303 to estado=ok', async () => {
    const { db, post } = setup();
    const res = await post(form(ID, await createUnsubscribeToken(SECRET, ID)));
    expect(where(res)).toEqual([303, OK]);
    expect(res.headers.get('referrer-policy')).toBe('no-referrer');
    expect(db.unsubscribeAlert).toHaveBeenCalledWith(ID);
  });

  it('one-click POST (RFC 8058) takes s and t from the query and answers 200, never a redirect', async () => {
    const { db, post } = setup();
    const t = await createUnsubscribeToken(SECRET, ID);
    const res = await post('List-Unsubscribe=One-Click', `?${form(ID, t)}`);
    expect(where(res)).toEqual([200, null]);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.text()).toBe('Unsubscribed');
    expect(db.unsubscribeAlert).toHaveBeenCalledWith(ID);
    const bad = await post('List-Unsubscribe=One-Click', `?${form(ID, 'x'.repeat(43))}`);
    expect(where(bad)).toEqual([400, null]);
  });

  it('invalid tokens answer the same error whether or not the subscriber exists, without touching the DB', async () => {
    const { db, post } = setup();
    const t = await createUnsubscribeToken(SECRET, ID);
    const tampered = await post(form(ID, `${t.slice(0, -1)}${t.endsWith('A') ? 'B' : 'A'}`));
    const unknown = await post(form('1c9f5d2b-4a3e-4f6c-8b7d-8e9f0a1b2c3d', t));
    const malformed = await post(form('nope', t));
    expect(where(tampered)).toEqual([303, ERROR]);
    expect(where(unknown)).toEqual(where(tampered));
    expect(where(malformed)).toEqual(where(tampered));
    expect(db.unsubscribeAlert).not.toHaveBeenCalled();
  });

  it('GET never unsubscribes: well-formed params go to the confirmation page, others to error', async () => {
    const { db, handler } = setup();
    const t = await createUnsubscribeToken(SECRET, ID);
    const res = await handler(new Request(`${FN}?${form(ID, t)}`));
    expect(where(res)).toEqual([303, `${SITE}/baja.html?${form(ID, t)}`]);
    const bad = await handler(new Request(`${FN}?s=x&t=%3Cscript%3E`));
    expect(where(bad)).toEqual([303, ERROR]);
    expect(db.unsubscribeAlert).not.toHaveBeenCalled();
  });

  it('fails closed without a secret, on an oversized body and on RPC errors', async () => {
    const t = await createUnsubscribeToken(SECRET, ID);
    const noSecret = setup({ unsubscribeSecret: '' });
    expect(where(await noSecret.post(form(ID, t)))).toEqual([303, ERROR]);
    expect(noSecret.db.unsubscribeAlert).not.toHaveBeenCalled();
    expect(noSecret.log).toHaveBeenCalledWith('unsubscribe_misconfigured', {});

    const short = setup({ unsubscribeSecret: SECRET.slice(0, 31) });
    expect(where(await short.post(form(ID, t)))).toEqual([303, ERROR]);
    expect(short.db.unsubscribeAlert).not.toHaveBeenCalled();
    expect(short.log).toHaveBeenCalledWith('unsubscribe_misconfigured', {});

    const big = setup();
    expect(where(await big.post(`${form(ID, t)}&pad=${'x'.repeat(2048)}`))).toEqual([303, ERROR]);
    expect(big.db.unsubscribeAlert).not.toHaveBeenCalled();

    const broken = setup({}, { data: null, error: { message: 'boom' } });
    expect(where(await broken.post(form(ID, t)))).toEqual([303, ERROR]);
  });

  it('405 for other methods; 500 when the site URL is not configured', async () => {
    const { handler } = setup();
    expect((await handler(new Request(FN, { method: 'PUT' }))).status).toBe(405);
    const noSite = setup({ siteUrl: '' });
    expect((await noSite.post(form(ID, 'x'))).status).toBe(500);
  });
});
