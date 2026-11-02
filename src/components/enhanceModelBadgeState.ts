/** Fork: pure state helpers for EnhanceModelBadge, kept apart so they can be tested without a DOM. */
import type { EnhanceModelOption } from '../lib/prompts/enhanceModel';

export type BadgeAvailability = { status: 'loading' } | { status: 'ready' } | { status: 'error'; message: string };

/** Item to focus for a menu key, or null when the key does not move focus.
 * Disabled items are included: they stay focusable so screen readers can read why. */
export function nextMenuIndex(key: string, current: number, count: number): number | null {
  if (count <= 0) return null;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  if (key !== 'ArrowDown' && key !== 'ArrowUp') return null;
  const from = Math.max(0, current);
  return (from + (key === 'ArrowDown' ? 1 : -1) + count) % count;
}

/** Item focused when the menu opens: the current choice, else the first usable one. */
export function initialMenuIndex(selected: number, enabled: readonly number[]): number {
  return enabled.includes(selected) ? selected : enabled[0] ?? selected;
}

/** A choice is ignored while it is unavailable, a save is running or Enhance is running. */
export function canChooseOption(reason: string | null, isSaving: boolean, disabled: boolean): boolean {
  return !reason && !isSaving && !disabled;
}

/** ARIA value for the trigger and items: present only when true, so the attribute is omitted otherwise. */
export const ariaDisabled = (disabled: boolean): true | undefined => disabled || undefined;

/** Messages announced by the menu's polite live region, in display order. */
export function badgeStatusMessages(state: { isSaving: boolean; saveError?: string | null; loadError?: string | null; availability: BadgeAvailability }, lang: 'tr' | 'en' = 'tr'): string[] {
  const { isSaving, saveError, loadError, availability } = state;
  const en = lang === 'en';
  return [
    isSaving ? (en ? 'Saving…' : 'Kaydediliyor…') : null,
    saveError ?? null,
    loadError ?? null,
    availability.status === 'loading' ? (en ? 'Checking the providers…' : 'Sağlayıcı durumu kontrol ediliyor…') : null,
    availability.status === 'error' ? (en
      ? `The provider status could not be read: ${availability.message} You can still choose; Enhance checks again before sending.`
      : `Sağlayıcı durumu okunamadı: ${availability.message} Yine de seçebilirsin; Enhance göndermeden önce yeniden kontrol eder.`) : null,
  ].filter((message): message is string => !!message);
}

/** Accessible name of the trigger; a warning is spoken, not only shown as a dot. */
export function badgeTriggerLabel(title: string, option: Pick<EnhanceModelOption, 'label' | 'detail'>, warning: string | null | undefined, lang: 'tr' | 'en' = 'tr'): string {
  return `${title}: ${option.label} · ${option.detail}${warning ? ` (${warning})` : ''}. ${lang === 'en' ? 'Open to change.' : 'Değiştirmek için aç.'}`;
}
