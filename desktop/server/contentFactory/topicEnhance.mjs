// Content Factory topic Enhance (spec 09 §3.2, design 10 §2.2): one schema'd
// call that sharpens the episode topic and proposes hooks and risks. It goes
// through the same injected runners as the plan engine (claude --json-schema
// or Gemini responseJsonSchema), so tests use fakes and nothing here spawns a
// CLI, reads a key or touches the network.

import { parseModelJson, normalizeUsage } from './plan/engine.mjs';
import { validateSchema } from './plan/schema.mjs';
import { PlanError, stepParams } from './plan/errors.mjs';

export const TOPIC_ENHANCE_MAX_CHARS = 2000;
export const HOOK_OPTIONS = 3;
const RUNNER_KEYS = { claude: 'runClaude', gemini: 'runGemini' };

/** Claude structured-output subset: no maxItems/minLength; limits live in descriptions. */
export function buildTopicEnhanceSchema() {
  return {
    title: 'ContentFactoryTopicEnhance',
    type: 'object', additionalProperties: false,
    required: ['improvedTopic', 'angle', 'hookOptions', 'risks'],
    properties: {
      improvedTopic: { type: 'string', description: 'The improved topic brief in the output language, 2–5 sentences, at most 1200 characters. Keep the user\'s idea, names and intent; make the conflict, stakes and twist concrete.' },
      angle: { type: 'string', description: 'One sentence: the angle that makes this episode stand out, in the output language.' },
      hookOptions: { type: 'array', minItems: 1, items: { type: 'string' }, description: `Exactly ${HOOK_OPTIONS} different hook captions for the first 2 seconds, each at most 40 characters, in the output language.` },
      risks: { type: 'array', items: { type: 'string' }, description: 'Short risk labels in the output language (real person names, copyrighted characters or franchises, brand names, unsafe content). Empty when there is no risk.' },
    },
  };
}

const LANGUAGE = { tr: 'Turkish', en: 'English' };

export function buildTopicEnhancePrompt({ format, topic, lang, characters }) {
  const system = [
    'You are the topic editor of a short-form vertical video series. You improve one episode topic so a planner can turn it into a scene-by-scene plan.',
    `Write every field in ${LANGUAGE[lang]}.${lang === 'tr' ? ' Use correct Turkish letters and casing (İ/ı, Ş/ş, Ğ/ğ, Ç/ç, Ö/ö, Ü/ü).' : ''}`,
    'Keep the user\'s idea: do not replace the characters, the place or the core conflict. Sharpen it: who faces whom, what is at stake, the turn, the open ending.',
    'Characters must stay original: never borrow existing anime, film or game characters, real people or brands. If the topic does, list it under risks.',
    'Return only the JSON object that matches the schema.',
  ].join('\n');
  const card = format ? JSON.stringify({ title: format.title, description: format.description, hookPattern: format.card?.hookPattern, setting: format.setting, roles: format.roles, totalSeconds: format.rules?.totalSeconds }, null, 2) : 'No format card (free mode): keep it short-form, 9:16, one clear conflict.';
  const locked = Array.isArray(characters) && characters.length
    ? `\n\nSeries characters (keep these names and roles):\n${characters.map(c => `- ${c.name} (${c.role})`).join('\n')}`
    : '';
  const user = `Format card:\n${card}${locked}\n\nTopic from the user:\n"""\n${topic}\n"""`;
  return { system, user };
}

const clean = (value, max) => (typeof value === 'string' ? value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, max) : '');

/** Validates and trims a model answer; null when it cannot be used. */
export function normalizeTopicEnhance(value) {
  if (!value || typeof value !== 'object' || validateSchema(value, buildTopicEnhanceSchema()).length) return null;
  const improvedTopic = clean(value.improvedTopic, TOPIC_ENHANCE_MAX_CHARS);
  const hookOptions = [...new Set(value.hookOptions.map(hook => clean(hook, 60)).filter(Boolean))].slice(0, HOOK_OPTIONS);
  if (!improvedTopic || !hookOptions.length) return null;
  return {
    improvedTopic,
    angle: clean(value.angle, 300),
    hookOptions,
    risks: [...new Set(value.risks.map(risk => clean(risk, 80)).filter(Boolean))].slice(0, 6),
  };
}

/**
 * @param {{ topic: string, format?: object|null, provider: 'claude'|'gemini', lang: 'tr'|'en', characters?: object[], signal?: AbortSignal }} input
 * @param {{ runClaude?: Function, runGemini?: Function }} deps
 */
export async function enhanceTopic(input, deps) {
  const { provider, lang = 'tr', signal } = input;
  const topic = typeof input.topic === 'string' ? input.topic.trim() : '';
  if (!topic) throw new PlanError('empty_topic', {}, { lang });
  if (topic.length > TOPIC_ENHANCE_MAX_CHARS) throw new PlanError('topic_too_long', { length: topic.length, max: TOPIC_ENHANCE_MAX_CHARS }, { lang });
  const run = deps[RUNNER_KEYS[provider]];
  if (typeof run !== 'function') throw new PlanError('provider_unavailable', stepParams('enhance', provider), { lang });
  const prompt = buildTopicEnhancePrompt({ format: input.format, topic, lang, characters: input.characters });
  let output;
  try {
    output = await run({ step: 'enhance', system: prompt.system, user: prompt.user, schema: buildTopicEnhanceSchema(), effort: 'medium', signal });
  } catch (error) {
    if (signal?.aborted || error?.code === 'aborted') throw new PlanError('aborted', {}, { lang });
    throw new PlanError('provider_failed', { ...stepParams('enhance', provider), detail: error?.message || String(error) }, { lang, cause: error });
  }
  const parsed = parseModelJson(output);
  const result = parsed.ok ? normalizeTopicEnhance(parsed.value) : null;
  if (!result) throw new PlanError('bad_enhance', stepParams('enhance', provider), { lang });
  return { ...result, provider, usage: normalizeUsage(output?.usage), originalTopic: topic };
}
