import { MAX_ALERT_BODY_BYTES, validateSubscribeInput } from '../alerts/rules.js';
import { BodyTooLarge, readCappedText } from '../body.js';
import { resolveClientIp as defaultResolveClientIp } from '../clientIp.js';
import { corsHeaders, handlePreflight } from '../cors.js';
import { errorResponse, jsonResponse } from '../http.js';
import { hashToken } from '../tokens.js';

const DEFAULT_RETRY_AFTER_SECONDS = 3600;
const NO_STORE = { 'cache-control': 'no-store' };
const RESULTS = new Set(['created', 'noop']);

export function createSubscribeAlertHandler({
  db,
  config,
  resolveClientIp = defaultResolveClientIp,
}) {
  return async (req) => {
    const preflight = handlePreflight(req, config.allowedOrigins);
    if (preflight) return preflight;
    const cors = corsHeaders(req.headers.get('origin'), config.allowedOrigins);
    const retryAfter =
      Number.isInteger(config.retryAfterSeconds) && config.retryAfterSeconds > 0
        ? config.retryAfterSeconds
        : DEFAULT_RETRY_AFTER_SECONDS;
    const fail = (status, code, message, headers = {}) =>
      errorResponse(status, code, message, { ...headers, ...cors });
    // Identical for created, noop and honeypot: never reveals whether an email exists.
    const generic = () => jsonResponse({ ok: true }, 201, { ...NO_STORE, ...cors });

    if (req.method !== 'POST') return fail(405, 'METHOD_NOT_ALLOWED', 'Use POST');
    // Runtime kill switch: checked before anything touches the DB.
    if (config.subscribeEnabled !== true) {
      return fail(503, 'SUBSCRIBE_DISABLED', 'Subscriptions are disabled');
    }
    // Config errors must never reach the RPC (a bad limit would disable throttling).
    if (!Number.isInteger(config.rateLimit) || config.rateLimit < 1) {
      return fail(500, 'INTERNAL', 'Unexpected error');
    }
    if (typeof config.ipSalt !== 'string' || !config.ipSalt) {
      return fail(500, 'INTERNAL', 'Unexpected error');
    }
    if (typeof config.consentVersion !== 'string' || !config.consentVersion) {
      return fail(500, 'INTERNAL', 'Unexpected error');
    }

    let body;
    try {
      body = JSON.parse(await readCappedText(req, MAX_ALERT_BODY_BYTES));
    } catch (e) {
      if (e instanceof BodyTooLarge) return fail(413, 'PAYLOAD_TOO_LARGE', 'Body too large');
      return fail(400, 'INVALID_INPUT', 'Invalid JSON');
    }

    try {
      const checked = validateSubscribeInput(body);
      if (!checked.ok) return fail(400, 'INVALID_INPUT', 'Invalid subscription data');
      if (checked.honeypot) return generic();

      const ip = resolveClientIp(req.headers) || 'unknown';
      const ipHash = await hashToken(`${ip}${config.ipSalt}`);
      const { data, error } = await db.subscribeAlert({
        email: checked.value.email,
        consentVersion: config.consentVersion,
        ipHash,
        rateLimit: config.rateLimit,
      });
      if (error) {
        const message = String(error.message ?? '');
        if (message.includes('RATE_LIMITED')) {
          return fail(429, 'RATE_LIMITED', 'Too many requests', {
            'retry-after': String(retryAfter),
          });
        }
        if (message.includes('INVALID_ARGS')) {
          return fail(400, 'INVALID_INPUT', 'Invalid subscription data');
        }
        return fail(500, 'INTERNAL', 'Unexpected error');
      }
      if (!RESULTS.has(data?.result)) return fail(500, 'INTERNAL', 'Unexpected error');
      return generic();
    } catch {
      return fail(500, 'INTERNAL', 'Unexpected error');
    }
  };
}
