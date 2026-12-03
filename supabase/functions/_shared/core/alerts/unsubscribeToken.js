import { hmacSha256Base64Url, safeEqual } from '../crypto.js';

// Versioned message: rotating the scheme only needs a new prefix.
const PREFIX = 'unsub:v1:';
// HMAC keys shorter than this are guessable enough to forge links: fail closed instead.
export const MIN_SECRET_LENGTH = 32;
export const isUsableSecret = (secret) =>
  typeof secret === 'string' && secret.length >= MIN_SECRET_LENGTH;
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function createUnsubscribeToken(secret, subscriberId) {
  if (!isUsableSecret(secret)) throw new Error('Missing or too short unsubscribe secret');
  return hmacSha256Base64Url(secret, `${PREFIX}${String(subscriberId).toLowerCase()}`);
}

// Never throws: any missing or malformed input is simply not valid.
export async function verifyUnsubscribeToken(secret, subscriberId, token) {
  if (
    !isUsableSecret(secret) ||
    typeof token !== 'string' ||
    !UUID_RE.test(String(subscriberId ?? ''))
  ) {
    return false;
  }
  return safeEqual(await createUnsubscribeToken(secret, subscriberId), token);
}
