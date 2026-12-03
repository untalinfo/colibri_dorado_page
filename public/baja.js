// Unsubscribe confirmation page. Opening the link never unsubscribes (mail scanners prefetch
// links): the person must press the button, which POSTs to the unsubscribe Edge Function. The
// function answers 303 back here with ?estado=ok|error. Keep the endpoint in sync with the CSP
// form-action in baja.html.
(() => {
  const PROD_ENDPOINT = 'https://yxbfneoywgwhcfoxataa.supabase.co/functions/v1/unsubscribe';
  const LOCAL_ENDPOINT = 'http://127.0.0.1:54321/functions/v1/unsubscribe';
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

  const params = new URLSearchParams(window.location.search);
  const show = (id) => {
    document.getElementById(id).hidden = false;
  };

  const estado = params.get('estado');
  if (estado === 'ok') return show('done');
  const s = params.get('s') ?? '';
  const t = params.get('t') ?? '';
  if (estado || !UUID_RE.test(s) || !TOKEN_RE.test(t)) return show('failed');

  const local = ['localhost', '127.0.0.1'].includes(window.location.hostname);
  const form = document.getElementById('unsubscribe-form');
  form.action = local ? LOCAL_ENDPOINT : PROD_ENDPOINT;
  form.elements.s.value = s;
  form.elements.t.value = t;
  form.hidden = false;
  // Keep the token out of the address bar and browser history once it is in the form.
  window.history.replaceState(null, '', window.location.pathname);
})();
