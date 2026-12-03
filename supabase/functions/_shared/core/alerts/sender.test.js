// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { createAlertSender } from './sender.js';

const SECRET = 's'.repeat(32);
const SUB = '11111111-1111-4111-8111-111111111111';
const row = (n) => ({
  delivery_id: `d${n}`,
  subscriber_id: n === 1 ? SUB : `22222222-2222-4222-8222-22222222222${n}`,
  email: `p${n}@example.com`,
});

const setup = ({
  mode = 'live',
  clock = Date.now,
  batches = [[row(1), row(2)], []],
  post,
  pending = 0,
  cfg = {},
} = {}) => {
  const queue = [...batches];
  const db = {
    claimAlertDeliveries: vi.fn(async () => queue.shift() ?? []),
    markAlertDelivery: vi.fn(async () => true),
    releaseAlertDelivery: vi.fn(async () => true),
    completeAlertCampaign: vi.fn(async () => ({ sent: 2, dry_run: 0, failed: 0, pending })),
  };
  const sendEmail = vi.fn(post ?? (async () => ({ ok: true, status: 200, id: 'prov' })));
  const log = vi.fn();
  const sleep = vi.fn(async () => {});
  const sender = createAlertSender({
    db,
    sendEmail,
    log,
    sleep,
    now: clock,
    config: {
      mode,
      dailyCap: 90,
      delayMs: 600,
      batchSize: 10,
      siteUrl: 'https://colibri.test',
      functionsUrl: 'https://p.supabase.co/functions/v1',
      unsubscribeSecret: SECRET,
      from: 'Colibri <hola@example.com>',
      ...cfg,
    },
  });
  return { sender, db, sendEmail, log, sleep };
};
const run = (s, mode = 'live') => s.sender.run({ campaignId: 'c1', lot: { name: 'Lote 1' }, mode });

describe('alert sender', () => {
  it('off: writes nothing, sends nothing', async () => {
    const s = setup({ mode: 'off' });
    expect(await run(s)).toMatchObject({ stopped: 'off' });
    for (const fn of Object.values(s.db)) expect(fn).not.toHaveBeenCalled();
    expect(s.sendEmail).not.toHaveBeenCalled();
  });

  it('dry_run: marks dry_run, logs a preview, never calls the provider', async () => {
    const s = setup({ mode: 'dry_run' });
    const out = await run(s);
    expect(s.sendEmail).not.toHaveBeenCalled();
    expect(s.db.markAlertDelivery.mock.calls.map((c) => c.slice(0, 2))).toEqual([
      ['d1', 'dry_run'],
      ['d2', 'dry_run'],
    ]);
    const preview = s.log.mock.calls.find((c) => c[0] === 'alert_dry_run');
    expect(preview[1].subject).toContain('Lote 1');
    expect(JSON.stringify(s.log.mock.calls)).not.toMatch(/example\.com|t=[A-Za-z0-9_-]{43}/);
    expect(s.db.completeAlertCampaign).toHaveBeenCalledWith('c1');
    expect(out.stopped).toBe('done');
  });

  it('live: sends with Idempotency-Key and both unsubscribe headers, then marks sent', async () => {
    const s = setup();
    const out = await run(s);
    expect(s.sendEmail).toHaveBeenCalledTimes(2);
    const msg = s.sendEmail.mock.calls[0][0];
    expect(msg).toMatchObject({
      to: 'p1@example.com',
      idempotencyKey: 'd1',
      from: 'Colibri <hola@example.com>',
    });
    expect(msg.headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
    // RFC 8058: exactly one https URI in the header; the page link stays in the body.
    expect(msg.headers['List-Unsubscribe']).toMatch(
      new RegExp(`^<https://p\\.supabase\\.co/functions/v1/unsubscribe\\?s=${SUB}&t=[\\w-]{43}>$`),
    );
    expect(msg.text).toContain(`https://colibri.test/baja.html?s=${SUB}&t=`);
    expect(s.db.markAlertDelivery).toHaveBeenCalledWith('d1', 'sent', 'prov', null);
    expect(s.sleep).toHaveBeenCalledWith(600);
    expect(out).toMatchObject({ stopped: 'done', sent: 2 });
  });

  it('passes the daily cap and batch size to claim; cap exhaustion with pending rows reports cap', async () => {
    const s = setup({ batches: [[]], pending: 5 });
    const out = await run(s);
    expect(s.db.claimAlertDeliveries).toHaveBeenCalledWith('c1', 10, 90);
    expect(out.stopped).toBe('cap');
  });

  it('429: releases the whole batch without spending attempts and stops', async () => {
    const s = setup({
      batches: [[row(1), row(2), row(3)], [row(4)]],
      post: async () => ({ ok: false, kind: 'rate_limited', status: 429, code: 'HTTP_429' }),
      pending: 3,
    });
    const out = await run(s);
    expect(s.sendEmail).toHaveBeenCalledTimes(1);
    expect(s.db.releaseAlertDeliveries ?? s.db.releaseAlertDelivery).toBeDefined();
    expect(s.db.releaseAlertDelivery.mock.calls.map((c) => c[0])).toEqual(['d1', 'd2', 'd3']);
    expect(s.db.markAlertDelivery).not.toHaveBeenCalled();
    expect(s.db.claimAlertDeliveries).toHaveBeenCalledTimes(1);
    expect(out.stopped).toBe('rate_limited');
    expect(s.db.completeAlertCampaign).toHaveBeenCalled();
  });

  it('5xx and timeouts go back to pending keeping the attempt', async () => {
    const s = setup({
      batches: [[row(1)], []],
      post: async () => ({ ok: false, kind: 'retryable', status: 503, code: 'HTTP_503' }),
    });
    await run(s);
    expect(s.db.markAlertDelivery).toHaveBeenCalledWith('d1', 'pending', null, 'HTTP_503');
    expect(s.db.releaseAlertDelivery).not.toHaveBeenCalled();
  });

  it('4xx fails the row permanently and keeps going', async () => {
    const s = setup({
      post: vi
        .fn()
        .mockResolvedValueOnce({ ok: false, kind: 'permanent', status: 422, code: 'HTTP_422' })
        .mockResolvedValue({ ok: true, status: 200, id: 'p2' }),
    });
    await run(s);
    expect(s.db.markAlertDelivery).toHaveBeenNthCalledWith(1, 'd1', 'failed', null, 'HTTP_422');
    expect(s.db.markAlertDelivery).toHaveBeenNthCalledWith(2, 'd2', 'sent', 'p2', null);
  });

  it('never logs recipient emails', async () => {
    const s = setup({
      post: async () => ({ ok: false, kind: 'permanent', status: 422, code: 'HTTP_422' }),
    });
    await run(s);
    expect(JSON.stringify(s.log.mock.calls)).not.toContain('@example.com');
  });

  it('a short unsubscribe secret stops before claiming anything', async () => {
    const s = setup({ cfg: { unsubscribeSecret: 'short' } });
    expect(await run(s)).toMatchObject({ stopped: 'misconfigured' });
    expect(s.db.claimAlertDeliveries).not.toHaveBeenCalled();
    expect(s.log).toHaveBeenCalledWith('alert_sender_misconfigured', expect.anything());
  });

  it('a db failure ends the run as error without throwing', async () => {
    const s = setup();
    s.db.claimAlertDeliveries.mockRejectedValue(new Error('boom'));
    expect(await run(s)).toMatchObject({ stopped: 'error' });
  });
  it('campaign dry_run wins over env live: never calls the provider', async () => {
    const s = setup({ mode: 'live' });
    await run(s, 'dry_run');
    expect(s.sendEmail).not.toHaveBeenCalled();
    expect(s.db.markAlertDelivery).toHaveBeenCalledWith('d1', 'dry_run', null, null);
  });

  it('env dry_run wins over a live campaign; a missing campaign mode is off', async () => {
    const s = setup({ mode: 'dry_run' });
    await run(s, 'live');
    expect(s.sendEmail).not.toHaveBeenCalled();
    expect(s.db.markAlertDelivery).toHaveBeenCalledWith('d1', 'dry_run', null, null);
    const t = setup();
    expect(await t.sender.run({ campaignId: 'c1', lot: { name: 'L' } })).toMatchObject({
      stopped: 'off',
    });
    expect(t.db.claimAlertDeliveries).not.toHaveBeenCalled();
  });

  it.each([
    ['config', 'provider_config'],
    ['conflict', 'provider_conflict'],
  ])('%s errors release the unsent batch and stop', async (kind, stopped) => {
    const s = setup({
      batches: [[row(1), row(2)], [row(3)]],
      post: async () => ({ ok: false, kind, status: 401, code: 'HTTP_401' }),
    });
    expect(await run(s)).toMatchObject({ stopped });
    expect(s.db.releaseAlertDelivery.mock.calls.map((c) => c[0])).toEqual(['d1', 'd2']);
    expect(s.db.markAlertDelivery).not.toHaveBeenCalled();
    expect(s.db.claimAlertDeliveries).toHaveBeenCalledTimes(1);
  });

  it('3 consecutive retryable results stop the run and release the rest', async () => {
    const s = setup({
      batches: [[row(1), row(2), row(3), row(4)], []],
      post: async () => ({ ok: false, kind: 'retryable', status: 503, code: 'HTTP_503' }),
    });
    expect(await run(s)).toMatchObject({ stopped: 'provider_down' });
    expect(s.sendEmail).toHaveBeenCalledTimes(3);
    expect(s.db.releaseAlertDelivery.mock.calls.map((c) => c[0])).toEqual(['d4']);
  });

  it('a success resets the consecutive retryable count', async () => {
    const bad = { ok: false, kind: 'retryable', status: 503, code: 'HTTP_503' };
    const good = { ok: true, status: 200, id: 'p' };
    const post = vi
      .fn()
      .mockResolvedValueOnce(bad)
      .mockResolvedValueOnce(bad)
      .mockResolvedValueOnce(good)
      .mockResolvedValueOnce(bad)
      .mockResolvedValue(good);
    const s = setup({ batches: [[row(1), row(2), row(3), row(4), row(5)], []], post });
    expect((await run(s)).stopped).toBe('done');
  });

  it('past the deadline it releases the unsent rows and stops timeboxed', async () => {
    let t = 0;
    const s = setup({
      batches: [[row(1), row(2), row(3)], []],
      clock: () => t,
      cfg: { deadlineMs: 1000 },
    });
    s.sendEmail.mockImplementation(async () => {
      t += 600;
      return { ok: true, status: 200, id: 'p' };
    });
    expect(await run(s)).toMatchObject({ stopped: 'timeboxed' });
    expect(s.sendEmail).toHaveBeenCalledTimes(2);
    expect(s.db.releaseAlertDelivery.mock.calls.map((c) => c[0])).toEqual(['d3']);
  });
});
