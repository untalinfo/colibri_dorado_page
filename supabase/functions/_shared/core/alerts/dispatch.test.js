// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { createAlertDispatcher } from './dispatch.js';

const setup = (result) => {
  const sender = { run: vi.fn(async () => result) };
  const notify = vi.fn(async () => {});
  const background = vi.fn();
  const dispatch = createAlertDispatcher({
    sender,
    notify,
    runInBackground: background,
    log: () => {},
  });
  return { sender, notify, background, dispatch };
};

describe('alert dispatcher', () => {
  it('returns immediately, hands the sender run to the background and reports the summary', async () => {
    const s = setup({ stopped: 'done', sent: 3, dry_run: 0, failed: 1, pending: 0 });
    s.dispatch({ campaignId: 'c1', lot: { name: 'L' }, mode: 'live', adminId: '42' });
    expect(s.background).toHaveBeenCalledTimes(1);
    await s.background.mock.calls[0][0];
    expect(s.sender.run).toHaveBeenCalledWith({
      campaignId: 'c1',
      lot: { name: 'L' },
      mode: 'live',
    });
    const [adminId, text] = s.notify.mock.calls[0];
    expect(adminId).toBe('42');
    expect(text).toContain('3');
  });
  it('tells the admin when Resend paused the run and when the cap was reached', async () => {
    const a = setup({ stopped: 'rate_limited', sent: 1, dry_run: 0, failed: 0, pending: 4 });
    a.dispatch({ campaignId: 'c', lot: {}, adminId: '1' });
    await a.background.mock.calls[0][0];
    expect(a.notify.mock.calls[0][1]).toMatch(/pausa/i);
    const b = setup({ stopped: 'cap', sent: 90, dry_run: 0, failed: 0, pending: 10 });
    b.dispatch({ campaignId: 'c', lot: {}, adminId: '1' });
    await b.background.mock.calls[0][0];
    expect(b.notify.mock.calls[0][1]).toContain('/avisar');
  });
  it('swallows sender and notify failures', async () => {
    const s = setup();
    s.sender.run.mockRejectedValue(new Error('x'));
    s.dispatch({ campaignId: 'c', lot: {}, adminId: '1' });
    await expect(s.background.mock.calls[0][0]).resolves.toBeUndefined();
  });
});
