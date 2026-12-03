// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { renderAlertEmail } from './template.js';

const input = {
  lotName: 'Lote <Abril>',
  siteUrl: 'https://colibri.test',
  unsubscribeUrl: 'https://colibri.test/baja.html?s=abc&t=xyz',
};

describe('renderAlertEmail', () => {
  it('writes Spanish copy with the lot name in the subject', () => {
    const { subject, text } = renderAlertEmail(input);
    expect(subject).toBe('Ya hay miel disponible: Lote <Abril>');
    expect(text).toContain('Colibrí Dorado');
    expect(text).toContain('https://colibri.test');
  });
  it('includes the unsubscribe link in both parts', () => {
    const { text, html } = renderAlertEmail(input);
    expect(text).toContain(input.unsubscribeUrl);
    expect(html).toContain('href="https://colibri.test/baja.html?s=abc&amp;t=xyz"');
  });
  it('escapes the lot name in html and has no tracking pixels or scripts', () => {
    const { html } = renderAlertEmail(input);
    expect(html).toContain('Lote &lt;Abril&gt;');
    expect(html).not.toContain('<Abril>');
    expect(html).not.toMatch(/<img|<script|<iframe/i);
  });
});
