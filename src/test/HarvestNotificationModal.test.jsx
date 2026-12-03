import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import HarvestNotificationModal from '../domains/notifications/presentation/components/HarvestNotificationModal';
import { ApiError } from '../shared/lib/supabase';

const setup = (subscribe = vi.fn(async () => {}), props = {}) => {
  const onClose = vi.fn();
  render(
    <HarvestNotificationModal
      isOpen={true}
      onClose={onClose}
      repository={{ subscribe }}
      {...props}
    />,
  );
  return { subscribe, onClose };
};
const fill = (email = 'mateo@ejemplo.com') =>
  fireEvent.change(screen.getByLabelText(/Correo electrónico/i), { target: { value: email } });
const consent = () => screen.getByRole('checkbox', { name: /Ley 1581/i });
const submit = () =>
  fireEvent.click(screen.getByRole('button', { name: /Suscribirme a las Alertas/i }));

describe('HarvestNotificationModal', () => {
  it('does not render when isOpen is false', () => {
    const { container } = render(
      <HarvestNotificationModal isOpen={false} onClose={vi.fn()} repository={null} />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('renders an email-only form with consent link and hidden honeypot', () => {
    setup();

    expect(screen.getByRole('dialog', { name: /Alertas de Cosecha/i })).toBeInTheDocument();
    expect(screen.queryByLabelText(/Nombre/i)).not.toBeInTheDocument();
    expect(screen.getByLabelText(/Correo electrónico/i)).toBeInTheDocument();
    expect(consent()).not.toBeChecked();
    expect(screen.getByRole('link', { name: /política de privacidad/i })).toHaveAttribute(
      'href',
      '/politica-de-privacidad.html',
    );
    const honeypot = document.getElementById('hp_website');
    expect(honeypot).toHaveAttribute('tabindex', '-1');
    expect(honeypot.closest('[aria-hidden="true"]')).not.toBeNull();
  });

  it('blocks submit without consent: no request, error announced, aria-invalid set', async () => {
    const { subscribe } = setup();
    fill();
    submit();

    expect(await screen.findByRole('alert')).toHaveTextContent(/autoriza/i);
    expect(consent()).toHaveAttribute('aria-invalid', 'true');
    expect(subscribe).not.toHaveBeenCalled();
  });

  it('submits email, consent and honeypot, then shows generic success without a name', async () => {
    const { subscribe } = setup();
    fill();
    fireEvent.click(consent());
    submit();

    expect(
      await screen.findByRole('heading', { name: /Quedaste en la lista/i }),
    ).toBeInTheDocument();
    expect(subscribe).toHaveBeenCalledWith({
      email: 'mateo@ejemplo.com',
      consent: true,
      website: '',
    });
  });

  it('sends honeypot content untouched so the server can drop it', async () => {
    const { subscribe } = setup();
    fill();
    fireEvent.click(consent());
    fireEvent.change(document.getElementById('hp_website'), { target: { value: 'spam' } });
    submit();

    await waitFor(() => expect(subscribe).toHaveBeenCalled());
    expect(subscribe.mock.calls[0][0].website).toBe('spam');
  });

  it('disables the button while the request is in flight', async () => {
    let finish;
    const subscribe = vi.fn(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    setup(subscribe);
    fill();
    fireEvent.click(consent());
    submit();

    const button = await screen.findByRole('button', { name: /Enviando/i });
    expect(button).toBeDisabled();
    finish();
    await screen.findByRole('heading', { name: /Quedaste en la lista/i });
  });

  it.each([
    ['RATE_LIMITED', 429, /más tarde/i],
    ['SUBSCRIBE_DISABLED', 503, /no están disponibles por ahora/i],
    ['NETWORK', 0, /Inténtalo de nuevo/i],
    ['REQUEST_FAILED', 500, /Inténtalo de nuevo/i],
    ['INVALID_INPUT', 400, /correo/i],
  ])('shows a retryable %s error and keeps the input', async (code, status, message) => {
    const subscribe = vi.fn(async () => {
      throw new ApiError(code, status);
    });
    setup(subscribe);
    fill();
    fireEvent.click(consent());
    submit();

    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(screen.getByLabelText(/Correo electrónico/i)).toHaveValue('mateo@ejemplo.com');
    expect(screen.getByRole('button', { name: /Suscribirme a las Alertas/i })).toBeEnabled();
  });

  it('closes on Escape and restores focus to the opener', () => {
    const opener = document.createElement('button');
    document.body.append(opener);
    opener.focus();
    const onClose = vi.fn();
    const repository = { subscribe: vi.fn() };
    const { rerender } = render(
      <HarvestNotificationModal isOpen={true} onClose={onClose} repository={repository} />,
    );

    expect(screen.getByLabelText(/Correo electrónico/i)).toHaveFocus();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();

    rerender(<HarvestNotificationModal isOpen={false} onClose={onClose} repository={repository} />);
    expect(opener).toHaveFocus();
    opener.remove();
  });

  it('ignores a late result after the modal was closed and reopens clean', async () => {
    let settle;
    const subscribe = vi.fn(
      () =>
        new Promise((resolve, reject) => {
          settle = { resolve, reject };
        }),
    );
    const onClose = vi.fn();
    const repository = { subscribe };
    const { rerender } = render(
      <HarvestNotificationModal isOpen={true} onClose={onClose} repository={repository} />,
    );
    fill();
    fireEvent.click(consent());
    submit();
    await screen.findByRole('button', { name: /Enviando/i });

    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    rerender(<HarvestNotificationModal isOpen={false} onClose={onClose} repository={repository} />);
    await act(async () => settle.resolve());
    rerender(<HarvestNotificationModal isOpen={true} onClose={onClose} repository={repository} />);

    expect(screen.getByLabelText(/Correo electrónico/i)).toHaveValue('');
    expect(
      screen.queryByRole('heading', { name: /Quedaste en la lista/i }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Suscribirme a las Alertas/i })).toBeEnabled();
  });

  it('keeps focus inside the dialog after success so Escape still closes', async () => {
    const { onClose } = setup();
    fill();
    fireEvent.click(consent());
    submit();
    await screen.findByRole('heading', { name: /Quedaste en la lista/i });

    expect(screen.getByRole('dialog')).toContainElement(document.activeElement);
    fireEvent.keyDown(document.activeElement, { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();
  });

  it('clears the consent error once the checkbox is ticked', async () => {
    setup();
    fill();
    submit();
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    fireEvent.click(consent());
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(consent()).not.toHaveAttribute('aria-invalid');
  });

  it('does not throw when the opener was removed before closing', () => {
    const opener = document.createElement('button');
    document.body.append(opener);
    opener.focus();
    const repository = { subscribe: vi.fn() };
    const { rerender } = render(
      <HarvestNotificationModal isOpen={true} onClose={vi.fn()} repository={repository} />,
    );
    opener.remove();
    expect(() =>
      rerender(
        <HarvestNotificationModal isOpen={false} onClose={vi.fn()} repository={repository} />,
      ),
    ).not.toThrow();
  });
});
