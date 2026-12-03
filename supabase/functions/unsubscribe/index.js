import { createUnsubscribeHandler } from '../_shared/core/handlers/unsubscribe.js';
import { buildDeps, loadUnsubscribeConfig, log } from '../_shared/deps.js';

const { db, config } = buildDeps(loadUnsubscribeConfig());
Deno.serve(createUnsubscribeHandler({ db, config, log }));
