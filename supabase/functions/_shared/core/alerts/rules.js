// Pure validation for harvest alert subscriptions. No runtime-specific imports.
import { EMAIL_RE, isHoneypotHit, MAX_LENGTHS } from '../orderRules.js';

// Server-side constant (= privacy policy date) so the client cannot forge the consent version.
// Bump it whenever public/politica-de-privacidad.html changes its alerts wording.
export const CONSENT_VERSION = '2026-12-01';
export const MAX_ALERT_BODY_BYTES = 2048;

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

export function validateSubscribeInput(body) {
  if (!isPlainObject(body)) return { ok: false };
  if (isHoneypotHit(body.website)) return { ok: true, honeypot: true };
  if (body.consent !== true) return { ok: false };
  if (typeof body.email !== 'string') return { ok: false };
  const email = body.email.trim().toLowerCase();
  if (email.length < 3 || email.length > MAX_LENGTHS.email || !EMAIL_RE.test(email)) {
    return { ok: false };
  }
  return { ok: true, honeypot: false, value: { email } };
}
