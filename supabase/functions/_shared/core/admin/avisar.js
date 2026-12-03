import { ALERT_COOLDOWN_HOURS } from './constants.js';

const ERRORS = {
  LOT_NOT_FOUND: 'Lote no encontrado. Usa /lotes para ver los códigos.',
  LOT_NOT_AVAILABLE: 'El lote no está activo o no tiene stock disponible.',
  RECENT_CAMPAIGN: `Ya se avisó este lote hace poco (espera ${ALERT_COOLDOWN_HOURS} h).`,
  NO_AUDIENCE: 'No hay suscriptores para avisar.',
};
const FALLBACK = 'No se pudo crear el aviso, reintenta.';
const DISABLED = 'Los avisos están desactivados (ALERTS_EMAIL_MODE=off).';

const preview = (code, lot, count, mode) =>
  count === 0
    ? `Aviso del lote ${code} · ${lot.name}\nNo hay suscriptores activos.`
    : `Aviso del lote ${code} · ${lot.name}\nSuscriptores activos: ${count}\nModo: ${mode}${
        mode === 'dry_run' ? ' (simulado, no se envían correos)' : ''
      }\nPara enviar: /avisar ${code} confirmar`;

const mismatch = (code, campaign, mode) =>
  `Hay un aviso abierto del lote ${code} en modo ${campaign}, distinto al modo actual (${mode}). No se envía nada: ajusta ALERTS_EMAIL_MODE o espera a que termine.`;

const started = (code, c) =>
  `${c.resumed ? 'Retomando' : 'Envío iniciado'} el aviso del lote ${code} en segundo plano (${c.recipients} destinatarios, modo ${c.mode}). Te llegará un resumen al terminar.`;

// Handler for /avisar <code> [confirmar]. Preview never writes; confirm is idempotent per update id.
export function createAvisar({ db, alerts }) {
  return async ({ code, confirm }, { adminId, updateId }) => {
    if (alerts.mode === 'off') return DISABLED;
    try {
      await db.purgeExpiredAlertSubscribers();
    } catch {
      // Retention housekeeping must never block the command.
    }
    const lot = (await db.lotOverview()).find((l) => l.code === code);
    if (!lot) return ERRORS.LOT_NOT_FOUND;
    if (!confirm) return preview(code, lot, await db.alertAudienceCount(), alerts.mode);

    const c = await db.createAlertCampaign({
      code,
      mode: alerts.mode,
      adminId,
      updateId,
      cooldownHours: ALERT_COOLDOWN_HOURS,
    });
    if (c.error) return ERRORS[c.error] ?? FALLBACK;
    if (c.replayed) return 'Ya en proceso: este comando ya se procesó.';
    if (c.mode !== alerts.mode) return mismatch(code, c.mode, alerts.mode);
    alerts.dispatch({ campaignId: c.campaign_id, lot: { name: lot.name }, mode: c.mode, adminId });
    return started(code, c);
  };
}

// Appended after a lot becomes sendable (active, stock available); best-effort, never auto-sends.
export async function subscribersHint({ db, alerts }, code) {
  if (alerts.mode === 'off') return '';
  try {
    const lot = (await db.lotOverview()).find((l) => l.code === code);
    if (!lot?.active || !(lot.available > 0)) return '';
    const n = await db.alertAudienceCount();
    return n > 0 ? `\nHay ${n} suscriptores esperando. Usa /avisar ${code}` : '';
  } catch {
    return '';
  }
}
