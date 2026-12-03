import { isUsableSecret, UUID_RE, verifyUnsubscribeToken } from '../alerts/unsubscribeToken.js';
import { readCappedText } from '../body.js';
import { errorResponse } from '../http.js';

export const MAX_UNSUBSCRIBE_BODY_BYTES = 1024;
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

const siteOrigin = (raw) => {
  try {
    const url = new URL(String(raw ?? '').trim());
    return url.protocol === 'https:' || url.hostname === 'localhost' ? url.origin : null;
  } catch {
    return null;
  }
};

// Called from public/baja.html (form POST, answered with a 303 back to the page) and by mail
// clients (RFC 8058 one-click POST with s/t in the query, answered 200/400 without a redirect).
// GET never mutates: link scanners prefetch URLs. An invalid token and an unknown subscriber
// give the same answer.
export function createUnsubscribeHandler({ db, config, log = () => {} }) {
  const origin = siteOrigin(config.siteUrl);
  const redirect = (query) =>
    new Response(null, {
      status: 303,
      headers: {
        location: `${origin}/baja.html?${query}`,
        'cache-control': 'no-store',
        'referrer-policy': 'no-referrer',
      },
    });
  const done = (ok) => redirect(`estado=${ok ? 'ok' : 'error'}`);
  const oneClickDone = (ok) =>
    new Response(ok ? 'Unsubscribed' : 'Invalid request', {
      status: ok ? 200 : 400,
      headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
    });

  return async (req) => {
    if (!origin) {
      log('unsubscribe_misconfigured', { missing: 'ALERTS_SITE_URL' });
      return errorResponse(500, 'INTERNAL', 'Unexpected error');
    }
    const query = new URL(req.url).searchParams;

    if (req.method === 'GET' || req.method === 'HEAD') {
      const s = query.get('s') ?? '';
      const t = query.get('t') ?? '';
      if (!UUID_RE.test(s) || !TOKEN_RE.test(t)) return done(false);
      return redirect(new URLSearchParams({ s, t }).toString());
    }
    if (req.method !== 'POST') return errorResponse(405, 'METHOD_NOT_ALLOWED', 'Use POST');

    let finish = done;
    try {
      const form = new URLSearchParams(await readCappedText(req, MAX_UNSUBSCRIBE_BODY_BYTES));
      if (form.get('List-Unsubscribe') === 'One-Click') finish = oneClickDone;
      const s = form.get('s') ?? query.get('s');
      const t = form.get('t') ?? query.get('t');
      if (!isUsableSecret(config.unsubscribeSecret)) {
        log('unsubscribe_misconfigured', {});
        return finish(false);
      }
      if (!(await verifyUnsubscribeToken(config.unsubscribeSecret, s, t))) return finish(false);

      const { data, error } = await db.unsubscribeAlert(s.toLowerCase());
      if (error || data !== true) {
        log('unsubscribe_failed', { error: error?.code ?? 'UNEXPECTED_RESULT' });
        return finish(false);
      }
      return finish(true);
    } catch (err) {
      log('unsubscribe_failed', { error: err?.name ?? 'Error' });
      return finish(false);
    }
  };
}
