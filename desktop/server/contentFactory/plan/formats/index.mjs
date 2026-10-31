import bogazDuellosu from './bogaz-duellosu.mjs';
import { freeFormat, freeFormatId } from './free.mjs';

export { FREE_DURATIONS, freeFormatId } from './free.mjs';

export const FORMATS = Object.freeze({ [bogazDuellosu.id]: bogazDuellosu });

/** Accepts a format id (including `free-<seconds>`) or an already-loaded format card. Returns null when unknown. */
export function resolveFormat(format) {
  if (typeof format === 'string') return FORMATS[format] ?? freeFormat(format);
  if (format && typeof format === 'object' && typeof format.id === 'string' && format.rules && format.card) return format;
  return null;
}

/**
 * Format id a project plans with: its own format card (whose length is fixed),
 * or the free card for the chosen length when there is no format (stilsiz).
 */
export const planFormatId = project => project?.formatId ?? freeFormatId(project?.durationSec);
