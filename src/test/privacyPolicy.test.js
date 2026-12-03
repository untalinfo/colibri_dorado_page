// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CONSENT_VERSION } from '../../supabase/functions/_shared/core/alerts/rules.js';

const html = readFileSync(
  new URL('../../public/politica-de-privacidad.html', import.meta.url),
  'utf8',
);
const text = html
  .replace(/<style[\s\S]*?<\/style>/g, ' ')
  .replace(/<[^>]+>/g, ' ')
  .replace(/\s+/g, ' ');

describe('privacy policy: harvest availability alerts', () => {
  it('states the alert purpose and separate authorization', () => {
    expect(text).toMatch(/avisos de disponibilidad de cosecha/i);
    expect(text).toMatch(/autorización (independiente|separada)/i);
  });

  it('explains how to unsubscribe, including the contact channel', () => {
    expect(text).toMatch(/darte de baja|cancelar la suscripción/i);
    expect(text).toMatch(/enlace de baja/i);
    expect(html).toContain('mailto:maitoez@gmail.com');
  });

  it('states retention: deleted on unsubscribe or after 2 years without an alert', () => {
    expect(text).toMatch(/al darte de baja/i);
    expect(text).toMatch(/dos \(2\) años sin que se te envíe ningún aviso/i);
  });

  it('names Resend as processor of the alert emails', () => {
    expect(text).toMatch(/Resend[^.]*avisos de disponibilidad/i);
  });

  it('lists the data collected for alerts: email, consent date/version, IP hash', () => {
    expect(text).toMatch(/correo electrónico[^.]*fecha[^.]*versión[^.]*huella cifrada/i);
  });

  it('no longer claims data is not used for advertising', () => {
    expect(text).not.toMatch(/ni los usamos para publicidad/i);
    expect(text).not.toMatch(/no publicidad/i);
  });

  it('shows an update date that matches the server CONSENT_VERSION', () => {
    expect(text).toContain('Última actualización: 2 de diciembre de 2026');
    expect(CONSENT_VERSION).toBe('2026-12-02');
  });
});
