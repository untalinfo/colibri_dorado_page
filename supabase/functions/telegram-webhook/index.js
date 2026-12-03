import { createAdminCommands } from '../_shared/core/admin/commands.js';
import { createTelegramWebhookHandler } from '../_shared/core/handlers/telegramWebhook.js';
import {
  buildAlertsDispatcher,
  buildDeps,
  loadWebhookConfig,
  log,
  telegramClientFromEnv,
} from '../_shared/deps.js';

const { db } = buildDeps();
// Without a bot token the client is null: every callback then fails closed inside the handler.
const telegram = telegramClientFromEnv() ?? {
  call: () => Promise.reject(new Error('telegram not configured')),
};
// Sender entry point for /avisar (wired in the next PR); idle while ALERTS_EMAIL_MODE is off.
const alerts = buildAlertsDispatcher(db, telegram);
const commands = createAdminCommands({ db, alerts });
Deno.serve(
  createTelegramWebhookHandler({ db, telegram, commands, config: loadWebhookConfig(), log }),
);
