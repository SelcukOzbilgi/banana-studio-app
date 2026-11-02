// Fork: Content Factory generation core, server entry. The Video, Ses and
// Montaj steps reuse this: the same items, cart, approvals and adapters.
// Documented in docs/fork/content-factory/11-uretim-cekirdegi.md.
import { createGenerationCore } from './core.mjs';
import { createAudioAdapter, createImageAdapter, createVideoAdapter } from './adapters.mjs';
import { createProductionRoutes } from './routes.mjs';

export { createGenerationCore, DEFAULT_LIMITS } from './core.mjs';
export { AUDIO_JOBS, createAudioAdapter, createImageAdapter, createVideoAdapter, invokeRoute } from './adapters.mjs';
export { createProductionRoutes, PRODUCTION_MESSAGES } from './routes.mjs';
export {
  ADAPTER_OF, DESIGN_PRICES, PHASES, STATUS, attemptGenerationId, authorizeAttempt, budgetView, buildQuote, checkApproval, planItems, unitPrice,
} from './model.mjs';
export { factoryUnitPrices, selectedStillFiles } from './store.mjs';

/**
 * Production wiring for main.mjs: the app's image queue handler and its
 * Seedance route become the image and video adapters; the signed Wiro client
 * (api/_lib/wiro.ts helpers) becomes the audio adapter. Call `core.start()`
 * once the local server has its origin (asset URLs use it).
 * @param {{ workspace: any, enqueue: Function, seedance: Function, wiroAudio?: Parameters<typeof createAudioAdapter>[0]['wiro'], wake?: () => void, log?: (line: string) => void }} options
 */
export function createFactoryProduction({ workspace, enqueue, seedance, wiroAudio, wake, log = line => console.info(line) }) {
  const adapters = {
    ...(enqueue ? { image: createImageAdapter({ workspace, enqueue, wake }) } : {}),
    ...(seedance ? { video: createVideoAdapter({ workspace, seedance }) } : {}),
    ...(wiroAudio ? { audio: createAudioAdapter({ workspace, wiro: wiroAudio }) } : {}),
  };
  const core = createGenerationCore({ workspace, adapters, log });
  return { core, routes: createProductionRoutes({ core, workspace }).routes };
}
