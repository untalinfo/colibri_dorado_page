import { buildSummary, escapeHtml } from './format.js';
import { postEmail } from './resend.js';

export function createEmailChannel({
  apiKey,
  from = 'onboarding@resend.dev',
  to,
  fetch,
  timeoutMs = 8000,
}) {
  return {
    async send(order) {
      const text = buildSummary(order);
      const html = `<p>${escapeHtml(text).replace(/\n/g, '<br>')}</p>`;
      const res = await postEmail(
        { apiKey, fetch, timeoutMs },
        { from, to, subject: `Comprobante pendiente ${order.ref}`, text, html },
      );
      if (!res.ok) throw new Error(`resend http ${res.status || res.code}`);
    },
  };
}
