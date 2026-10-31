/** Fork: who owns the keyboard while the Content Factory overlay is open (10 §6 G1).
 * The gallery and the composer stay mounted underneath and listen on window and
 * document: ⌘Z there undoes a gallery deletion the user cannot see, ⌘⇧E runs the
 * composer's Enhance, ⌘K opens gallery search. The overlay therefore contains
 * every key that starts in it or on the page background. Default actions
 * (typing, ⌘C/⌘V, native text undo) are never prevented, only propagation.
 * Pure: the decision is tested without a DOM. */

/** Where the key event started. `foreign` = menus, dialogs and portals the
 * overlay does not own (e.g. the model badge menu); they handle their own keys. */
export type KeyZone = 'panel' | 'panel-text' | 'background' | 'foreign';
/** `enhance` = ⌘⇧E inside the panel runs the factory's topic Enhance (never the composer's). */
export type FactoryKeyAction = 'close' | 'save' | 'enhance' | 'contain' | 'pass';

export interface KeyLike {
  key: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
  repeat?: boolean;
  isComposing?: boolean;
}

export function factoryKeyAction(event: KeyLike, zone: KeyZone): FactoryKeyAction {
  if (zone === 'foreign') return 'pass';
  // An IME composition owns its keys (Escape cancels the composition, not the panel).
  if (event.isComposing) return 'contain';
  const mod = !!(event.metaKey || event.ctrlKey);
  if (event.key === 'Escape' && !mod && !event.altKey && !event.shiftKey) return event.repeat ? 'contain' : 'close';
  if (mod && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 's') return event.repeat ? 'contain' : 'save';
  if (mod && !event.altKey && event.shiftKey && event.key.toLowerCase() === 'e' && zone !== 'background') return event.repeat ? 'contain' : 'enhance';
  return 'contain';
}

/** Selector for elements that count as text fields for the zone. */
export const TEXT_TARGET_SELECTOR = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';
/** Selector for things that own their keys even inside the overlay. */
export const FOREIGN_TARGET_SELECTOR = 'dialog, [role="dialog"], [role="menu"], [role="listbox"]';
