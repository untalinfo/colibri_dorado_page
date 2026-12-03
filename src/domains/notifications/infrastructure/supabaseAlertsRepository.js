import { API_TIMEOUT_MS, ApiError, createFunctionsClient } from '../../../shared/lib/supabase';

// Normalises transport/HTTP failures into stable ApiError codes the modal maps to copy:
// INVALID_INPUT (400), RATE_LIMITED (429), SUBSCRIBE_DISABLED (503), NETWORK (fetch failed).
function normalise(error) {
  if (!(error instanceof ApiError)) return new ApiError('NETWORK', 0);
  if (error.status === 400) return new ApiError('INVALID_INPUT', 400);
  if (error.status === 429) return new ApiError('RATE_LIMITED', 429);
  return error;
}

export function createSupabaseAlertsRepository(
  config,
  fetchImpl,
  { timeoutMs = API_TIMEOUT_MS } = {},
) {
  const call = createFunctionsClient(config, fetchImpl, { timeoutMs });

  return {
    // Resolves on 201 (the server answers identically for new, duplicate and honeypot hits).
    async subscribe({ email, consent, website }) {
      try {
        await call('subscribe-alert', { body: { email, consent, website } });
      } catch (error) {
        throw normalise(error);
      }
    },
  };
}
