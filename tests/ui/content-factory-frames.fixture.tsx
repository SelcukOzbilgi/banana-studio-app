import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import '../../src/styles/index.css';
import '../../src/components/contentFactory/factory.css';

// Synthetic and self-contained: the Kareler step and the cart dialog with a
// canned production view. No server, keys, network or paid calls.
window.__BANANA_STUDIO_CONFIG__ = { mode: 'local', userId: '00000000-0000-0000-0000-000000000001', sessionId: '00000000-0000-0000-0000-000000000002' };
const { FramesStep } = await import('../../src/components/contentFactory/FramesStep');
const { CartDialog } = await import('../../src/components/contentFactory/CartDialog');
const { withoutLines } = await import('../../src/lib/contentFactory/production');
const { validPlan } = await import('../fixtures/content-factory-plan.mjs');

const svg = (label: string, color: string, w = 270, h = 480) => 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${color}"/><stop offset="1" stop-color="#0b0d14"/></linearGradient></defs><rect width="${w}" height="${h}" fill="url(#g)"/><text x="${w / 2}" y="${h / 2}" font-size="22" font-family="sans-serif" text-anchor="middle" fill="#fff">${label}</text></svg>`);
const done = (n: number, url: string, extra = {}) => ({ n, status: 'done', estimateUsd: 0.063, verified: false, actualUsd: 0.0588, charged: true, basePrompt: null, createdAt: 1, submittedAt: 2, finishedAt: 3, waitReason: null, error: null, planGeneration: 1, asset: { generationId: `g${n}`, storagePath: 'x', mediaType: 'image', url }, ...extra });
const at = (n: number, status: string, extra = {}) => ({ n, status, estimateUsd: 0.063, verified: false, actualUsd: null, charged: null, basePrompt: null, createdAt: 1, submittedAt: null, finishedAt: null, waitReason: null, error: null, planGeneration: 1, asset: null, ...extra });
const plan = validPlan();
const items = [
  { id: 'char:char_poyraz', kind: 'character', ref: 'char_poyraz', phase: 'characters', label: 'POYRAZ', deps: [], locked: true, selected: 2, stale: false, attempts: [done(1, svg('POYRAZ v1', '#2FE6D8', 480, 270)), done(2, svg('POYRAZ v2', '#2FE6D8', 480, 270))] },
  { id: 'char:char_lodos', kind: 'character', ref: 'char_lodos', phase: 'characters', label: 'LODOS', deps: [], locked: false, selected: null, stale: false, attempts: [done(1, svg('LODOS v1', '#FF7A1A', 480, 270))] },
  { id: 'char:char_golge', kind: 'character', ref: 'char_golge', phase: 'characters', label: '???', deps: [], locked: false, selected: null, stale: false, attempts: [at(1, 'failed', { error: { code: 'rejected', message: 'Open Provider keys and add your Wiro API key and secret.' }, charged: false })] },
  ...plan.scenes.map((scene, i) => ({ id: `still:${scene.id}`, kind: 'still', ref: scene.id, phase: 'stills', label: scene.id, deps: ['char:char_poyraz', 'char:char_lodos'], locked: i < 2, selected: null, stale: false,
    attempts: i < 4 ? [done(1, svg(scene.id, i % 2 ? '#FF7A1A' : '#2FE6D8'))] : i < 6 ? [at(1, 'running', { submittedAt: 5 })] : i < 8 ? [at(1, 'queued', { waitReason: 'needs_locked_sheet' })] : [] })),
];
const cartLines = plan.scenes.slice(8).map(scene => ({ itemId: `still:${scene.id}`, n: 1, kind: 'still', phase: 'stills', ref: scene.id, label: scene.id, estimateUsd: 0.063, verified: false, regenerate: false }))
  .concat([{ itemId: 'video:s01', n: 1, kind: 'video', phase: 'video', ref: 's01', label: 's01', estimateUsd: 1.25, verified: false, regenerate: false }]);
const quote = { mode: 'cart', phase: null, lines: cartLines, totalUsd: 1.502, approximate: true, skipped: [], unavailable: [{ itemId: 'audio:narration', kind: 'audio', code: 'no_audio_path', tr: 'Uygulamada ses üretim yolu yok (Wiro TTS bağlı değil); ses sonraki sürümde.', en: 'No audio path.' }],
  budget: { capUsd: 10, spentUsd: 0.38, inFlightUsd: 0.126, pendingUsd: 0.126, committedUsd: 0.506, spentApprox: false, afterUsd: 2.134, exceeds: false } };
const view = { projectId: 'p', revision: 3, paymentMode: 'cart', planGeneration: 1, available: { image: true, video: true, audio: false },
  unitPrices: { image: { usd: 0.063, verified: false }, video: { usd: 1.25, verified: false } }, folder: null, items,
  budget: { capUsd: 10, spentUsd: 0.38, inFlightUsd: 0.126, pendingUsd: 0.126, committedUsd: 0.506, spentApprox: false, approvedUsd: 0.252, remainingUsd: 4.12, remainingApprox: true },
  cart: quote, active: true, wiroConfigured: true };

function App() {
  const [extras, setExtras] = useState(new Map<string, string | null>());
  const [open, setOpen] = useState(new URLSearchParams(location.search).has('cart'));
  const [removed, setRemoved] = useState<Set<string>>(new Set());
  const [ack, setAck] = useState(false);
  const over = new URLSearchParams(location.search).has('over');
  const base = over ? { ...quote, budget: { ...quote.budget, capUsd: 1, afterUsd: 2.134, exceeds: true } } : quote;
  const production = { view, error: null, notice: null, dismissNotice() {}, refresh() {}, setView() {}, async lock() {}, async select() {}, async cancel() {} };
  const cart = {
    status: open ? 'ready' : 'closed', quote: withoutLines(base as never, removed), fullQuote: base, removed, toggleLine: (id: string) => setRemoved(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; }), restore: () => setRemoved(new Set()),
    extras, addExtra: (id: string, p: string | null = null) => setExtras(m => new Map(m).set(id, p)), removeExtra: (id: string) => setExtras(m => { const n = new Map(m); n.delete(id); return n; }),
    error: null, overAck: ack, setOverAck: setAck, resume: null, open: async () => setOpen(true), openResume() {}, close: () => setOpen(false), approve: async () => setOpen(false), request: { current: {} },
  };
  return <div className="cf-scale-root relative h-screen overflow-auto bg-[#0d1117] p-5 text-[12px] text-gray-200">
    <div className="mx-auto max-w-[1040px]"><FramesStep language="tr" projectId="p" plan={plan} production={production as never} cart={cart as never} onEditPlan={() => {}} onGoPlan={() => {}} /></div>
    <CartDialog language="tr" cart={cart as never} />
  </div>;
}
createRoot(document.getElementById('root')!).render(<App />);
