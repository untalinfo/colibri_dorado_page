import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from '../App';
import Hero from '../domains/landing/presentation/components/Hero';
import Navbar from '../shared/components/Navbar';

const NOTIFY = /Alertas de Cosecha|Avisarme de Próxima Cosecha/i;

describe('notify entry points', () => {
  it('Hero and Navbar hide the notify CTA without onOpenNotify', () => {
    render(
      <>
        <Navbar onOpenOrder={vi.fn()} />
        <Hero onOpenOrder={vi.fn()} />
      </>,
    );
    fireEvent.click(screen.getByRole('button', { name: /Abrir menú/i }));
    expect(screen.queryByRole('button', { name: NOTIFY })).not.toBeInTheDocument();
  });

  it('Hero and Navbar show the notify CTA with onOpenNotify', () => {
    render(
      <>
        <Navbar onOpenNotify={vi.fn()} onOpenOrder={vi.fn()} />
        <Hero onOpenNotify={vi.fn()} onOpenOrder={vi.fn()} />
      </>,
    );
    expect(screen.getAllByRole('button', { name: NOTIFY }).length).toBeGreaterThanOrEqual(2);
  });
});

describe('App alerts wiring', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('renders no notify entry point when alerts config is null', () => {
    vi.stubEnv('VITE_ALERTS_ENABLED', 'false');
    render(<App />);
    expect(screen.queryByRole('button', { name: NOTIFY })).not.toBeInTheDocument();
  });

  it('renders notify entry points and opens the modal when alerts are configured', () => {
    vi.stubEnv('VITE_ALERTS_ENABLED', 'true');
    vi.stubEnv('VITE_SUPABASE_URL', 'https://x.supabase.co');
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'anon');
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: /Avisarme de Próxima Cosecha/i }));
    expect(screen.getByRole('dialog', { name: /Alertas de Cosecha/i })).toBeInTheDocument();
  });
});
