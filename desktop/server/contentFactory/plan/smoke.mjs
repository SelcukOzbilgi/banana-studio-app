#!/usr/bin/env node
// Manual smoke run: one real "Boğaz Düellosu" plan through the local Claude CLI
// (subscription, no API charge) with the critic on. Never run by tests.
// The call budget is capped (default 2 = plan + critic), so a revise round or
// repair is recorded as skipped instead of spending another call.
//
//   node desktop/server/contentFactory/plan/smoke.mjs <out.json> [topic] [maxCalls]
//   node desktop/server/contentFactory/plan/smoke.mjs --critique <plan.json> <out.json>
//     Critic only on a saved plan: exactly one call, no repair, no revise.
import fs from 'node:fs';
import path from 'node:path';
import { createClaudeCliLocator } from '../../claudeCli.mjs';
import { critiquePlan, generatePlan } from './engine.mjs';
import { createClaudeRunner } from './providers.mjs';

const argv = process.argv.slice(2);
if (argv[0] === '--critique') await critiqueOnly(argv[1], argv[2]);
const [out, topicArg, maxArg] = argv;
if (!out) { console.error('usage: smoke.mjs <out.json> [topic] [maxCalls]'); process.exit(2); }
const topic = topicArg || 'Boğaz\'ın iki rüzgârı ilk kez karşı karşıya: kuzeyin soğuk rüzgârını taşıyan bir dövüşçü Avrupa yakasını, güneybatının sıcak rüzgârını taşıyan bir dövüşçü Asya yakasını savunuyor. Köprünün tepesinden onları izleyen gizemli üçüncü bir figür, seriye kanca atıyor.';
const maxProviderCalls = Number(maxArg) || 2;

const locator = createClaudeCliLocator();
const cli = await locator.refresh();
if (!cli.available) { console.error(cli.error); process.exit(1); }
console.error(`claude ${cli.version} at ${cli.path}; budget ${maxProviderCalls} call(s)`);

const runClaude = createClaudeRunner({ locator });
const logged = async request => {
  const started = Date.now();
  console.error(`→ ${request.step} (effort ${request.effort})`);
  try { return await runClaude(request); } finally { console.error(`← ${request.step} ${Math.round((Date.now() - started) / 1000)} s`); }
};
const input = { format: 'bogaz-duellosu', topic, provider: 'claude', critic: true, lang: 'tr', maxProviderCalls };
const result = await generatePlan(input, { runClaude: logged });
fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
fs.writeFileSync(out, JSON.stringify({ input: { ...input, model: 'claude-opus-5-5 · Claude Code CLI (abonelik)' }, ...result }, null, 2) + '\n');
console.error(`validation ok=${result.validation.ok} errors=${result.validation.errors.length} warnings=${result.validation.warnings.length}; critic=${result.critique?.verdict ?? 'none'} score=${result.critique?.score ?? '-'}; calls=${result.usage.calls}`);

async function critiqueOnly(source, target) {
  if (!source || !target) { console.error('usage: smoke.mjs --critique <plan.json> <out.json>'); process.exit(2); }
  const saved = JSON.parse(fs.readFileSync(source, 'utf8'));
  const plan = saved.plan ?? saved;
  const locator = createClaudeCliLocator();
  const cli = await locator.refresh();
  if (!cli.available) { console.error(cli.error); process.exit(1); }
  console.error(`claude ${cli.version} at ${cli.path}; critic only, 1 call`);
  const runClaude = createClaudeRunner({ locator });
  const started = Date.now();
  const input = { format: plan.formatId, plan, provider: 'claude', lang: plan.language };
  const result = await critiquePlan(input, { runClaude });
  fs.writeFileSync(target, JSON.stringify({ input: { source: path.basename(source), formatId: input.format, provider: 'claude', lang: input.lang, model: 'claude-opus-5-5 · Claude Code CLI (abonelik)', reviseRun: false }, ...result }, null, 2) + '\n');
  console.error(`critic verdict=${result.critique.verdict} score=${result.critique.score} findings=${result.critique.findings.length}; ${Math.round((Date.now() - started) / 1000)} s`);
  process.exit(0);
}
