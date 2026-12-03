import { fetchWithTimeout } from './fetchTimeout.js';

const ENDPOINT = 'https://api.resend.com/emails';

// Never throws. The caller decides what to do from `kind`:
//   rate_limited (429): stop sending, nothing was delivered
//   retryable (5xx, timeout, network): try again later
//   config (401/403) and conflict (409): provider-level problem, stop the run
//   permanent (any other 4xx): this message will never be accepted
export async function postEmail(
  { apiKey, fetch, timeoutMs = 8000 },
  { from, to, subject, text, html, headers, idempotencyKey },
) {
  const requestHeaders = { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` };
  if (idempotencyKey) requestHeaders['idempotency-key'] = idempotencyKey;
  const payload = { from, to: [to], subject, text, html };
  if (headers) payload.headers = headers;

  let res;
  try {
    res = await fetchWithTimeout(
      fetch,
      ENDPOINT,
      { method: 'POST', headers: requestHeaders, body: JSON.stringify(payload) },
      timeoutMs,
    );
  } catch (err) {
    return {
      ok: false,
      kind: 'retryable',
      status: 0,
      code: err?.name === 'AbortError' ? 'TIMEOUT' : 'NETWORK',
    };
  }
  const status = res.status;
  if (res.ok) {
    const body = await res.json().catch(() => null);
    return { ok: true, status, id: body?.id ?? null };
  }
  const code = `HTTP_${status}`;
  // Drain the connection; the body of an error is never used.
  await Promise.resolve(res.body?.cancel?.()).catch(() => {});
  if (status === 429) {
    const retryAfter = Number.parseInt(res.headers.get('retry-after') ?? '', 10);
    return { ok: false, kind: 'rate_limited', status, code, retryAfter: retryAfter || null };
  }
  // 401/403: bad key or unverified domain. 409: concurrent request with the same Idempotency-Key.
  let kind = 'permanent';
  if (status >= 500) kind = 'retryable';
  else if (status === 401 || status === 403) kind = 'config';
  else if (status === 409) kind = 'conflict';
  return { ok: false, kind, status, code };
}
