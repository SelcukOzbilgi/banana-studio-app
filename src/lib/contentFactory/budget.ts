/** Fork: Content Factory budget cap, shared by the panel and the desktop server.
 * Stored on the project as `budgetCapUsd: number | null` (null = no cap, "Yok").
 * Pure; the generation step reads the cap through getBudgetCapUsd(). */

export const BUDGET_CAP_MIN_USD = 0.5;
export const BUDGET_CAP_MAX_USD = 1000;
/** Quick picks in setup; any other valid amount is "custom". */
export const BUDGET_QUICK_PICKS = [null, 10, 20] as const;

export type BudgetCapError = 'empty' | 'not_number' | 'too_small' | 'too_large' | 'decimals';
export type BudgetCapParse = { ok: true; value: number } | { ok: false; error: BudgetCapError };

const hasTwoDecimalsAtMost = (value: number) => Math.abs(Math.round(value * 100) - value * 100) < 1e-6;

/** A storable cap: null, or a finite USD amount in range with at most 2 decimals. */
export function isValidBudgetCap(value: unknown): value is number | null {
  if (value === null) return true;
  return typeof value === 'number' && Number.isFinite(value) && value >= BUDGET_CAP_MIN_USD && value <= BUDGET_CAP_MAX_USD && hasTwoDecimalsAtMost(value);
}

/** Parses what the user typed in the custom field ("12,5", "$7.25", " 40 "). */
export function parseBudgetCapInput(text: string): BudgetCapParse {
  const cleaned = String(text ?? '').trim().replace(/^\$\s*/, '').replace(',', '.');
  if (!cleaned) return { ok: false, error: 'empty' };
  if (!/^\d+(\.\d+)?$/.test(cleaned)) return { ok: false, error: 'not_number' };
  const value = Number(cleaned);
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return { ok: false, error: 'decimals' };
  if (value < BUDGET_CAP_MIN_USD) return { ok: false, error: 'too_small' };
  if (value > BUDGET_CAP_MAX_USD) return { ok: false, error: 'too_large' };
  return { ok: true, value: Math.round(value * 100) / 100 };
}

/**
 * Migrates whatever an older build stored ('10', '20', 'none', '$15', 0, a
 * number out of range) to the current shape. Unreadable values fall back to
 * `fallback` (the default cap) so a broken record never loses its cap silently
 * to "no cap"; an explicit none/empty/0 means no cap.
 */
export function normalizeStoredBudgetCap(raw: unknown, fallback: number | null = 10): number | null {
  if (raw === undefined) return fallback;
  if (raw === null) return null;
  if (typeof raw === 'number') {
    if (raw === 0) return null;
    if (!Number.isFinite(raw)) return fallback;
    const clamped = Math.min(BUDGET_CAP_MAX_USD, Math.max(BUDGET_CAP_MIN_USD, Math.round(raw * 100) / 100));
    return clamped;
  }
  if (typeof raw === 'string') {
    const text = raw.trim().toLowerCase();
    if (!text || text === 'none' || text === 'null' || text === 'yok' || text === '0') return null;
    const parsed = parseBudgetCapInput(text);
    if (parsed.ok) return parsed.value;
    const number = Number(text.replace(/^\$\s*/, '').replace(',', '.'));
    return Number.isFinite(number) ? normalizeStoredBudgetCap(number, fallback) : fallback;
  }
  return fallback;
}

/**
 * The cap of a project (or draft fields) in USD, or null when there is none.
 * Same reading as migrateProject (what the panel shows): a missing or unreadable
 * stored cap is the default cap, never "no cap"; only an explicit none is no cap.
 */
export function getBudgetCapUsd(project: { budgetCapUsd?: unknown } | null | undefined): number | null {
  return project ? normalizeStoredBudgetCap(project.budgetCapUsd) : null;
}

/** By how much `totalUsd` exceeds the cap (USD, rounded to cents), or null when within it or uncapped. */
export function budgetOverage(totalUsd: number, capUsd: number | null): number | null {
  if (capUsd == null || !Number.isFinite(totalUsd)) return null;
  const over = Math.round((totalUsd - capUsd) * 100) / 100;
  return over > 0 ? over : null;
}

export const isQuickPickCap = (value: number | null): boolean => (BUDGET_QUICK_PICKS as readonly (number | null)[]).includes(value);
