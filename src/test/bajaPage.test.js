// @vitest-environment node
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { describe, expect, it, vi } from 'vitest';

const read = (file) => readFileSync(new URL(`../../public/${file}`, import.meta.url), 'utf8');
const html = read('baja.html');
const script = read('baja.js');
const ID = '0b8e4c1a-3f2d-4e5b-9a6c-7d8e9f0a1b2c';
const TOKEN = 'a'.repeat(43);
const PROD = 'https://yxbfneoywgwhcfoxataa.supabase.co/functions/v1/unsubscribe';

const open = (url) => {
  const dom = new JSDOM(html, { url, runScripts: 'outside-only' });
  const { window } = dom;
  const submit = vi.fn();
  window.HTMLFormElement.prototype.submit = submit;
  window.HTMLFormElement.prototype.requestSubmit = submit;
  window.eval(script);
  const doc = window.document;
  const visible = (id) => !doc.getElementById(id).hidden;
  return { doc, submit, visible, window };
};

describe('public/baja.html', () => {
  it('with s and t shows a POST confirmation form with hidden fields and never submits by itself', () => {
    const { doc, submit, visible, window } = open(
      `https://miel.example/baja.html?s=${ID}&t=${TOKEN}`,
    );
    const form = doc.getElementById('unsubscribe-form');
    expect(visible('unsubscribe-form')).toBe(true);
    expect(form.method).toBe('post');
    expect(form.action).toBe(PROD);
    expect(form.elements.s.type).toBe('hidden');
    expect([form.elements.s.value, form.elements.t.value]).toEqual([ID, TOKEN]);
    expect(doc.querySelector('button[type="submit"]').textContent).toMatch(/darme de baja/i);
    expect(submit).not.toHaveBeenCalled();
    expect(window.location.search).toBe('');
    expect([visible('done'), visible('failed')]).toEqual([false, false]);
  });

  it('posts to the local stack when served from localhost', () => {
    const { doc } = open(`http://localhost:5173/baja.html?s=${ID}&t=${TOKEN}`);
    expect(doc.getElementById('unsubscribe-form').action).toBe(
      'http://127.0.0.1:54321/functions/v1/unsubscribe',
    );
  });

  it('shows the result from ?estado and hides the form', () => {
    const ok = open('https://miel.example/baja.html?estado=ok');
    expect([ok.visible('done'), ok.visible('unsubscribe-form')]).toEqual([true, false]);
    expect(ok.doc.getElementById('done').textContent).toMatch(/te diste de baja/i);
    const err = open('https://miel.example/baja.html?estado=error');
    expect([err.visible('failed'), err.visible('done')]).toEqual([true, false]);
  });

  it('without valid parameters shows the error state, not the form', () => {
    const { visible } = open('https://miel.example/baja.html?s=x');
    expect([visible('failed'), visible('unsubscribe-form')]).toEqual([true, false]);
  });

  it('is Spanish, not indexed and leaks no referrer', () => {
    const { doc } = open('https://miel.example/baja.html');
    expect(doc.documentElement.lang).toBe('es');
    expect(doc.querySelector('meta[name="robots"]').content).toMatch(/noindex/);
    expect(doc.querySelector('meta[name="referrer"]').content).toBe('no-referrer');
  });
});
