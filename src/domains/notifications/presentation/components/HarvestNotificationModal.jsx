import { Bell, CheckCircle2, X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { FIELD_BORDER } from '../../../orders/presentation/fieldStyles';

const INPUT = `w-full px-4 py-3 rounded-xl bg-forest-950 border ${FIELD_BORDER.className} text-sand-50 placeholder-sand-500 text-sm focus:outline-none focus:border-honey-500 transition-colors motion-reduce:transition-none font-sans aria-[invalid=true]:border-red-400`;
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([tabindex="-1"])';

const ERROR_COPY = {
  RATE_LIMITED: 'Has hecho muchos intentos. Inténtalo de nuevo más tarde.',
  SUBSCRIBE_DISABLED:
    'Las alertas no están disponibles por ahora. Vuelve a intentarlo más adelante.',
  INVALID_INPUT: 'Revisa tu correo electrónico e inténtalo de nuevo.',
};
const GENERIC_ERROR = 'Algo salió mal. Inténtalo de nuevo en unos minutos.';
const CONSENT_ERROR = 'Debes autorizar el tratamiento de tus datos para recibir las alertas.';

export default function HarvestNotificationModal({ isOpen, onClose, repository }) {
  const uid = useId();
  const dialogRef = useRef(null);
  const emailRef = useRef(null);
  const doneRef = useRef(null);
  const requestId = useRef(0); // bumped on reset so a late result from a closed session is ignored
  const [email, setEmail] = useState('');
  const [consent, setConsent] = useState(false);
  const [website, setWebsite] = useState('');
  const [status, setStatus] = useState('idle'); // idle | sending | done
  const [errorCode, setErrorCode] = useState(null);

  // Focus the email field on open and give focus back to whatever opened the dialog.
  useEffect(() => {
    if (!isOpen) return undefined;
    const opener = document.activeElement;
    emailRef.current?.focus();
    // The opener can be gone by now (e.g. the mobile menu item that launched us unmounts).
    return () => {
      if (opener?.isConnected) opener.focus();
    };
  }, [isOpen]);

  // The form unmounts on success; move focus into the dialog so Escape/Tab keep working.
  useEffect(() => {
    if (status === 'done') doneRef.current?.focus();
  }, [status]);

  if (!isOpen) return null;

  const ids = { title: `${uid}-title`, email: `${uid}-email`, consent: `${uid}-consent` };
  const consentError = errorCode === 'CONSENT';
  const emailError = errorCode === 'INVALID_INPUT';
  const errorText = consentError ? CONSENT_ERROR : (ERROR_COPY[errorCode] ?? GENERIC_ERROR);

  const handleReset = () => {
    requestId.current += 1;
    setStatus('idle');
    setErrorCode(null);
    setEmail('');
    setConsent(false);
    setWebsite('');
    onClose();
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Escape') {
      handleReset();
      return;
    }
    if (e.key !== 'Tab') return;
    const items = dialogRef.current?.querySelectorAll(FOCUSABLE);
    if (!items?.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (status === 'sending') return;
    if (!consent) {
      setErrorCode('CONSENT');
      return;
    }
    setErrorCode(null);
    setStatus('sending');
    const id = requestId.current;
    try {
      await repository.subscribe({ email: email.trim(), consent: true, website });
      if (id === requestId.current) setStatus('done');
    } catch (error) {
      if (id !== requestId.current) return;
      setErrorCode(error?.code ?? 'UNKNOWN');
      setStatus('idle');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      {/* Accessible Backdrop */}
      <button
        type="button"
        aria-label="Cerrar modal"
        tabIndex={-1}
        className="absolute inset-0 w-full h-full bg-forest-950/80 backdrop-blur-sm transition-opacity cursor-default border-0"
        onClick={handleReset}
      />

      {/* Modal Card */}
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={ids.title}
        onKeyDown={handleKeyDown}
        className="relative w-full max-w-md p-6 sm:p-8 rounded-3xl bg-forest-900 border border-moss-700/60 shadow-2xl z-10 overflow-hidden text-left"
      >
        <button
          type="button"
          aria-label="Cerrar ventana"
          onClick={handleReset}
          className="absolute top-5 right-5 text-sand-400 hover:text-sand-100 transition-colors p-1 rounded-lg hover:bg-forest-800"
        >
          <X className="w-5 h-5" />
        </button>

        {status !== 'done' ? (
          <div>
            <div className="w-10 h-10 rounded-full bg-moss-800/80 border border-moss-700/60 flex items-center justify-center text-honey-400 mb-5">
              <Bell className="w-4 h-4" />
            </div>

            <h3 id={ids.title} className="text-2xl font-serif text-sand-50 mb-2 font-normal">
              Alertas de Cosecha
            </h3>

            <p className="text-sm text-sand-300 leading-relaxed mb-6 font-sans">
              Las abejas en la Finca Los Colibríes trabajan con los ciclos de floración de la
              cordillera. Dejanos tu correo para recibir un aviso respetuoso cuando un nuevo lote
              esté listo para envasar.
            </p>

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label htmlFor={ids.email} className="block text-xs font-sans text-sand-300 mb-1.5">
                  Correo electrónico
                </label>
                <input
                  ref={emailRef}
                  id={ids.email}
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="camila@ejemplo.com"
                  aria-invalid={emailError ? 'true' : undefined}
                  aria-describedby={emailError ? `${ids.email}-error` : undefined}
                  className={INPUT}
                />
              </div>

              {/* Honeypot: invisible to people, tempting to bots. */}
              <div aria-hidden="true" className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
                <label>
                  No completar
                  <input
                    type="text"
                    name="hp_website"
                    id="hp_website"
                    tabIndex={-1}
                    autoComplete="off"
                    value={website}
                    onChange={(e) => setWebsite(e.target.value)}
                  />
                </label>
              </div>

              <div className="flex items-start gap-2.5">
                <input
                  id={ids.consent}
                  type="checkbox"
                  checked={consent}
                  onChange={(e) => {
                    setConsent(e.target.checked);
                    if (consentError) setErrorCode(null);
                  }}
                  aria-invalid={consentError ? 'true' : undefined}
                  aria-describedby={consentError ? `${ids.consent}-error` : undefined}
                  className="mt-0.5 h-4 w-4 accent-honey-500"
                />
                <label htmlFor={ids.consent} className="text-xs text-sand-300 leading-relaxed">
                  Autorizo el tratamiento de mi correo para recibir avisos de disponibilidad de
                  cosecha, según la Ley 1581 de 2012 y la{' '}
                  <a
                    href="/politica-de-privacidad.html"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline text-honey-300 hover:text-honey-200"
                  >
                    política de privacidad
                  </a>
                  .
                </label>
              </div>

              {errorCode && (
                <p
                  id={`${ids[consentError ? 'consent' : 'email']}-error`}
                  role="alert"
                  className="text-sm text-red-300"
                >
                  {errorText}
                </p>
              )}

              <button
                type="submit"
                disabled={status === 'sending'}
                className="w-full mt-2 py-3 px-6 rounded-full font-medium text-sm text-sand-50 bg-honey-700 hover:bg-honey-600 border border-honey-600 shadow-sm transition-colors motion-reduce:transition-none disabled:opacity-60"
              >
                {status === 'sending' ? 'Enviando…' : 'Suscribirme a las Alertas'}
              </button>
            </form>

            <p className="mt-4 text-[11px] text-sand-400 text-center font-sans">
              Cero spam. Solo un aviso directo cuando el frasco esté listo.
            </p>
          </div>
        ) : (
          <div className="text-center py-6">
            <div className="w-12 h-12 rounded-full bg-moss-800/80 border border-moss-700 text-honey-400 flex items-center justify-center mx-auto mb-4">
              <CheckCircle2 className="w-6 h-6" />
            </div>

            <h3 id={ids.title} className="text-2xl font-serif text-sand-50 mb-2 font-normal">
              ¡Quedaste en la lista!
            </h3>

            <p className="text-sm text-sand-300 mb-6 font-sans">
              Te avisaremos en cuanto la próxima cosecha de montaña esté lista en la Finca Los
              Colibríes.
            </p>

            <button
              ref={doneRef}
              type="button"
              onClick={handleReset}
              className="py-2 px-6 rounded-full text-xs font-medium text-sand-200 bg-forest-800 hover:bg-forest-700 border border-moss-700/60 transition-colors"
            >
              Cerrar
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
