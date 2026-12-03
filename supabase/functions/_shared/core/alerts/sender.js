import { renderAlertEmail } from './template.js';
import { createUnsubscribeToken, isUsableSecret } from './unsubscribeToken.js';

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// Links carry a per-person token: keep it out of logs.
const redact = (text) => text.replace(/\?s=\S+/g, '?s=…');

const RANK = { off: 0, dry_run: 1, live: 2 };
// Env and campaign must both allow a mode; the more conservative one wins. Unknown = off.
const conservative = (a, b) => ((RANK[a] ?? 0) <= (RANK[b] ?? 0) ? a : b);
const HALTS = {
  rate_limited: 'rate_limited',
  config: 'provider_config',
  conflict: 'provider_conflict',
};
const MAX_CONSECUTIVE_RETRYABLE = 3;

// Sequential send loop for one campaign. Env mode (off | dry_run | live, see emailMode.js) and the
// campaign's own mode both apply. Logs carry delivery ids and error codes only: never emails or tokens.
export function createAlertSender({
  db,
  sendEmail,
  config,
  log = () => {},
  sleep = defaultSleep,
  now = Date.now,
}) {
  const { dailyCap, delayMs = 0, batchSize = 10, deadlineMs = 100000 } = config;
  const base = (stopped, counts = {}) => ({
    stopped,
    sent: counts.sent ?? 0,
    dry_run: counts.dry_run ?? 0,
    failed: counts.failed ?? 0,
    pending: counts.pending ?? 0,
  });

  const links = async (subscriberId) => {
    const token = await createUnsubscribeToken(config.unsubscribeSecret, subscriberId);
    const query = `?s=${subscriberId}&t=${token}`;
    return {
      page: `${config.siteUrl}/baja.html${query}`,
      oneClick: `${config.functionsUrl}/unsubscribe${query}`,
    };
  };

  return {
    async run({ campaignId, lot, mode: campaignMode }) {
      const mode = conservative(config.mode, campaignMode);
      if (mode !== 'live' && mode !== 'dry_run') return base('off');
      if (!isUsableSecret(config.unsubscribeSecret) || !config.siteUrl) {
        log('alert_sender_misconfigured', { campaign_id: campaignId });
        return base('misconfigured');
      }
      const deadline = now() + deadlineMs;
      let retryable = 0;

      // Returns a stop reason, or null to carry on. Claim never returns an orphaned subscriber
      // (it joins alert_subscribers); a person who unsubscribes between claim and send can still
      // get at most this one email.
      const deliver = async (delivery) => {
        const url = await links(delivery.subscriber_id);
        const message = renderAlertEmail({
          lotName: lot.name,
          siteUrl: config.siteUrl,
          unsubscribeUrl: url.page,
        });
        if (mode === 'dry_run') {
          log('alert_dry_run', {
            delivery_id: delivery.delivery_id,
            subject: message.subject,
            preview: redact(message.text),
          });
          await db.markAlertDelivery(delivery.delivery_id, 'dry_run', null, null);
          return null;
        }
        const result = await sendEmail({
          from: config.from,
          to: delivery.email,
          ...message,
          idempotencyKey: delivery.delivery_id,
          // RFC 8058: exactly one https URI; the page link stays in the body.
          headers: {
            'List-Unsubscribe': `<${url.oneClick}>`,
            'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
          },
        });
        if (result.ok) {
          retryable = 0;
          await db.markAlertDelivery(delivery.delivery_id, 'sent', result.id, null);
          await sleep(delayMs);
          return null;
        }
        log('alert_send_failed', {
          delivery_id: delivery.delivery_id,
          code: result.code,
          kind: result.kind,
        });
        if (HALTS[result.kind]) return HALTS[result.kind];
        // Retryable keeps the attempt (claim enforces the ceiling); permanent ends the row.
        const retry = result.kind === 'retryable';
        await db.markAlertDelivery(
          delivery.delivery_id,
          retry ? 'pending' : 'failed',
          null,
          result.code,
        );
        retryable = retry ? retryable + 1 : 0;
        if (retryable >= MAX_CONSECUTIVE_RETRYABLE) return 'provider_down';
        await sleep(delayMs);
        return null;
      };

      let stopped = 'done';
      try {
        while (stopped === 'done') {
          const batch = await db.claimAlertDeliveries(campaignId, batchSize, dailyCap);
          if (batch.length === 0) break;
          for (const [i, delivery] of batch.entries()) {
            // Not this email's fault: hand back the unsent rows with the attempt refunded.
            const halt = now() >= deadline ? 'timeboxed' : await deliver(delivery);
            if (!halt) continue;
            // provider_down already marked the current row pending; every other halt left it in flight.
            const unsent = halt === 'provider_down' ? i + 1 : i;
            for (const rest of batch.slice(unsent)) {
              await db.releaseAlertDelivery(rest.delivery_id, halt.toUpperCase());
            }
            stopped = halt;
            break;
          }
        }
      } catch (err) {
        log('alert_sender_failed', { campaign_id: campaignId, error: err?.name ?? 'Error' });
        return base('error');
      }
      const counts = await db.completeAlertCampaign(campaignId);
      if (stopped === 'done' && counts.pending > 0) stopped = 'cap';
      return base(stopped, counts);
    },
  };
}
