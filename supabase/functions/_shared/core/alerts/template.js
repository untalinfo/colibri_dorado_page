import { escapeHtml } from '../notify/format.js';

// Plain text plus minimal HTML. No images, no tracking pixels: the only link besides the shop is
// the unsubscribe one, which every message must carry.
export function renderAlertEmail({ lotName, siteUrl, unsubscribeUrl }) {
  const subject = `Ya hay miel disponible: ${lotName}`;
  const text = [
    'Hola,',
    '',
    `Te escribimos de Colibrí Dorado: ya hay miel disponible (${lotName}).`,
    `Puedes hacer tu pedido aquí: ${siteUrl}`,
    '',
    'Recibes este aviso porque pediste que te escribiéramos cuando hubiera cosecha.',
    `Si ya no quieres recibirlo, puedes darte de baja aquí: ${unsubscribeUrl}`,
  ].join('\n');
  const html = [
    '<p>Hola,</p>',
    `<p>Te escribimos de Colibrí Dorado: ya hay miel disponible (${escapeHtml(lotName)}).</p>`,
    `<p><a href="${escapeHtml(siteUrl)}">Haz tu pedido aquí</a></p>`,
    '<p style="color:#666;font-size:13px">Recibes este aviso porque pediste que te escribiéramos cuando hubiera cosecha. ',
    `<a href="${escapeHtml(unsubscribeUrl)}">Darme de baja</a></p>`,
  ].join('\n');
  return { subject, text, html };
}
