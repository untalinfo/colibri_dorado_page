import { createSubscribeAlertHandler } from '../_shared/core/handlers/subscribeAlert.js';
import { buildDeps, loadSubscribeConfig } from '../_shared/deps.js';

Deno.serve(createSubscribeAlertHandler(buildDeps(loadSubscribeConfig())));
