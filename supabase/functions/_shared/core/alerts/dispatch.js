const summaryText = (r) => {
  const counts = `enviados ${r.sent}, simulados ${r.dry_run}, fallidos ${r.failed}, pendientes ${r.pending}`;
  if (r.stopped === 'rate_limited') {
    return `Envío en pausa: Resend limitó el ritmo. ${counts}. Repite /avisar <codigo> confirmar para continuar.`;
  }
  if (r.stopped === 'cap') {
    return `Quedan envíos pendientes: se alcanzó el tope diario, quedan reintentos u otro envío de este lote sigue en curso (en ese caso te llegará su resumen). ${counts}. Si no llega otro resumen, repite /avisar <codigo> confirmar más tarde.`;
  }
  if (r.stopped.startsWith('provider_') || r.stopped === 'timeboxed') {
    return `Envío en pausa (${r.stopped}): revisa Resend. ${counts}. Repite /avisar <codigo> confirmar para continuar.`;
  }
  if (r.stopped === 'done') return `Envío terminado: ${counts}.`;
  return `El envío se detuvo (${r.stopped}): ${counts}.`;
};

// Entry point the /avisar command calls after creating the campaign: returns at once and runs the
// sender in the background, then tells the admin how it ended. Never throws.
export function createAlertDispatcher({ sender, notify, runInBackground, log = () => {} }) {
  return ({ campaignId, lot, mode, adminId }) => {
    runInBackground(
      (async () => {
        try {
          const result = await sender.run({ campaignId, lot, mode });
          await notify(adminId, summaryText(result));
        } catch (err) {
          log('alert_dispatch_failed', { campaign_id: campaignId, error: err?.name ?? 'Error' });
        }
      })(),
    );
  };
}
