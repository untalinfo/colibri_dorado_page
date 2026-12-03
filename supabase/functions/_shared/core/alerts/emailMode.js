const MODES = new Set(['off', 'dry_run', 'live']);

// ALERTS_EMAIL_MODE: off | dry_run | live. Anything else is off (fail closed). `live` also needs
// the provider credentials; without them it degrades to off and `reason` tells the caller to log.
export function resolveEmailMode(env) {
  const raw = String(env.ALERTS_EMAIL_MODE ?? '')
    .trim()
    .toLowerCase();
  const mode = MODES.has(raw) ? raw : 'off';
  if (mode !== 'live') return { mode, reason: null };
  if (!String(env.RESEND_API_KEY ?? '').trim()) {
    return { mode: 'off', reason: 'missing_resend_api_key' };
  }
  if (!String(env.RESEND_FROM ?? '').trim()) {
    return { mode: 'off', reason: 'missing_resend_from' };
  }
  return { mode, reason: null };
}
