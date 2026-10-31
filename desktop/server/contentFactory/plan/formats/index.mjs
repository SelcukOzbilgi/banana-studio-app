import bogazDuellosu from './bogaz-duellosu.mjs';

export const FORMATS = Object.freeze({ [bogazDuellosu.id]: bogazDuellosu });

/** Accepts a format id or an already-loaded format card. Returns null when unknown. */
export function resolveFormat(format) {
  if (typeof format === 'string') return FORMATS[format] ?? null;
  if (format && typeof format === 'object' && typeof format.id === 'string' && format.rules && format.card) return format;
  return null;
}
