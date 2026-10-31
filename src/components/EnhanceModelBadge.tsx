import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check } from 'lucide-react';
import type { ProviderAvailability } from '../lib/providers';
import { getProviderAvailability } from '../services/providerRouting';
import { ENHANCE_MODEL_OPTIONS, enhanceModelUnavailableReason, getEnhanceModelOption, type EnhanceModelSlot } from '../lib/prompts/enhanceModel';
import { loadEnhanceTextModels, selectEnhanceTextModel, useEnhanceModelState } from '../services/enhanceModelService';

// Same event AI settings fire after a provider key or route change.
const PROVIDER_ROUTES_EVENT = 'banana-provider-routes-changed';
// Public assets are served from the app root, like /favicon.png and /youtube-preview/.
const logoSrc = (path: string): string => `/${path}`;
const SLOT_LABELS: Record<EnhanceModelSlot, string> = { composer: 'Enhance modeli', galleryEditor: 'Düzenleme Enhance modeli', contentFactory: 'Content Factory metin modeli' };
type AvailabilityState = { status: 'loading' } | { status: 'ready'; available: ProviderAvailability } | { status: 'error'; message: string };

interface EnhanceModelBadgeProps {
  /** Which Enhance button this badge belongs to; each place keeps its own choice. */
  slot: EnhanceModelSlot;
  disabled?: boolean;
}

/** Fork: picks the text model for one Enhance button. */
export function EnhanceModelBadge({ slot, disabled = false }: EnhanceModelBadgeProps) {
  const enhanceState = useEnhanceModelState();
  const [availability, setAvailability] = useState<AvailabilityState>({ status: 'loading' });
  const [isOpen, setIsOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [menuStyle, setMenuStyle] = useState<React.CSSProperties>({});
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const menuId = useId();
  const statusId = `${menuId}-status`;
  const selected = getEnhanceModelOption(enhanceState.models[slot]);
  const saveError = enhanceState.saveErrors[slot];
  const title = SLOT_LABELS[slot];

  const mounted = useRef(true);
  const revision = useRef(0);
  const refresh = useCallback(async () => {
    const version = ++revision.current;
    let next: AvailabilityState;
    try { next = { status: 'ready', available: await getProviderAvailability() }; }
    catch (error) { next = { status: 'error', message: error instanceof Error && error.message ? error.message : 'Bilinmeyen hata.' }; }
    if (mounted.current && version === revision.current) setAvailability(next);
  }, []);
  useEffect(() => {
    mounted.current = true;
    const run = () => { void refresh(); };
    run();
    window.addEventListener(PROVIDER_ROUTES_EVENT, run);
    window.addEventListener('focus', run);
    return () => {
      mounted.current = false;
      window.removeEventListener(PROVIDER_ROUTES_EVENT, run);
      window.removeEventListener('focus', run);
    };
  }, [refresh]);

  // A failed status check never locks the options; the request re-checks its route.
  const reasonFor = (index: number): string | null => availability.status !== 'ready' ? null
    : enhanceModelUnavailableReason(ENHANCE_MODEL_OPTIONS[index], availability.available);
  const enabledIndexes = ENHANCE_MODEL_OPTIONS.flatMap((_, index) => reasonFor(index) ? [] : [index]);
  const selectedReason = reasonFor(ENHANCE_MODEL_OPTIONS.indexOf(selected));

  const close = (restoreFocus: boolean) => {
    setIsOpen(false);
    if (restoreFocus) triggerRef.current?.focus({ preventScroll: true });
  };
  // The trigger stays focusable (aria-disabled), so focus can return to it when Enhance starts.
  useEffect(() => {
    if (!disabled || !isOpen) return;
    close(!!panelRef.current?.contains(document.activeElement));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [disabled]);
  const open = () => {
    if (disabled) return;
    void refresh();
    void loadEnhanceTextModels(); // Retries a failed read of the saved choice; no-op once loaded.
    setIsOpen(true);
  };
  const choose = async (index: number) => {
    if (reasonFor(index) || isSaving || disabled) return;
    const next = ENHANCE_MODEL_OPTIONS[index].model;
    if (next === selected.model && !saveError) { close(true); return; }
    setIsSaving(true);
    const saved = await selectEnhanceTextModel(slot, next);
    if (!mounted.current) return;
    setIsSaving(false);
    // On a failed save the menu stays open so the error is seen; the choice already applies.
    if (saved) close(true);
  };

  useEffect(() => {
    if (!isOpen) return;
    const position = () => {
      const rect = triggerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const width = Math.min(300, window.innerWidth - 16);
      setMenuStyle({
        position: 'fixed', zIndex: 9999, width: `${width}px`,
        left: `${Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8))}px`,
        bottom: `${window.innerHeight - rect.top + 8}px`,
      });
    };
    position();
    // Focus the current choice, or the first usable one, once the menu exists.
    const frame = requestAnimationFrame(() => {
      const current = ENHANCE_MODEL_OPTIONS.indexOf(selected);
      const target = enabledIndexes.includes(current) ? current : enabledIndexes[0] ?? current;
      itemRefs.current[target]?.focus({ preventScroll: true });
    });
    window.addEventListener('resize', position);
    window.addEventListener('scroll', position, true);
    return () => { cancelAnimationFrame(frame); window.removeEventListener('resize', position); window.removeEventListener('scroll', position, true); };
    // Focus only when the menu opens, not on every availability refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  const onMenuKeyDown = (event: React.KeyboardEvent) => {
    event.stopPropagation();
    if (event.key === 'Escape') { event.preventDefault(); close(true); return; }
    if (event.key === 'Tab') { close(true); return; }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    // Disabled items stay focusable so screen readers can read why.
    const count = ENHANCE_MODEL_OPTIONS.length;
    const current = Math.max(0, itemRefs.current.findIndex(element => element === document.activeElement));
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? count - 1
      : (current + (event.key === 'ArrowDown' ? 1 : -1) + count) % count;
    itemRefs.current[next]?.focus({ preventScroll: true });
  };

  // Status lives outside role="menu": a menu may only hold its items.
  const statusMessages = [
    isSaving ? 'Kaydediliyor…' : null,
    saveError ?? null,
    enhanceState.loadError,
    availability.status === 'loading' ? 'Sağlayıcı durumu kontrol ediliyor…' : null,
    availability.status === 'error' ? `Sağlayıcı durumu okunamadı: ${availability.message} Yine de seçebilirsin; Enhance göndermeden önce yeniden kontrol eder.` : null,
  ].filter((message): message is string => !!message);
  const warning = selectedReason || saveError || enhanceState.loadError;
  const triggerLabel = `${title}: ${selected.label} · ${selected.detail}${warning ? ` (${warning})` : ''}. Değiştirmek için aç.`;
  return (
    <>
      <button
        type="button"
        ref={triggerRef}
        aria-label={triggerLabel}
        title={triggerLabel}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        aria-controls={isOpen ? menuId : undefined}
        aria-disabled={disabled || undefined}
        onClick={event => { event.stopPropagation(); if (isOpen) close(false); else open(); }}
        onKeyDown={event => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); event.stopPropagation(); open(); }
          if (event.key === 'Escape' && isOpen) { event.preventDefault(); event.stopPropagation(); close(true); }
        }}
        className={`relative flex h-[42px] w-8 shrink-0 items-center justify-center rounded-xl border bg-[#171e28] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/50 ${disabled ? 'cursor-not-allowed opacity-40 border-white/[0.07]' : isOpen ? 'border-violet-400/40' : 'border-white/[0.07] hover:border-violet-400/25 hover:bg-violet-500/[0.07]'}`}
      >
        <img src={logoSrc(selected.logo)} alt="" aria-hidden="true" width={18} height={18} className="h-[18px] w-[18px] object-contain" draggable={false} />
        {warning && <span aria-hidden="true" className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-amber-400" />}
      </button>

      {isOpen && createPortal(
        <>
          <div className="fixed inset-0 z-[9998]" aria-hidden="true" onMouseDown={event => event.stopPropagation()} onClick={event => { event.stopPropagation(); close(true); }} />
          <div
            ref={panelRef}
            style={menuStyle}
            className="rounded-xl border border-gray-700 bg-[#0d1117] p-1.5 shadow-2xl animate-in fade-in slide-in-from-bottom-2 duration-200"
            onClick={event => event.stopPropagation()}
            onMouseDown={event => event.stopPropagation()}
            onKeyDown={onMenuKeyDown}
          >
            <p className="px-2.5 pb-1.5 pt-1 text-[10px] font-bold uppercase tracking-wider text-gray-500" aria-hidden="true">{title}</p>
            <div id={menuId} role="menu" aria-label={title} aria-describedby={statusMessages.length ? statusId : undefined} aria-busy={isSaving || undefined}>
              {ENHANCE_MODEL_OPTIONS.map((option, index) => {
                const reason = reasonFor(index);
                const checked = option.model === selected.model;
                const reasonId = `${menuId}-reason-${index}`;
                return (
                  <button
                    type="button"
                    key={option.model}
                    ref={element => { itemRefs.current[index] = element; }}
                    role="menuitemradio"
                    aria-checked={checked}
                    aria-disabled={reason || isSaving ? true : undefined}
                    aria-describedby={reason ? reasonId : undefined}
                    tabIndex={-1}
                    onClick={() => { void choose(index); }}
                    className={`mb-0.5 flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium transition-colors last:mb-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-violet-400/50 ${
                      reason ? 'cursor-not-allowed text-gray-600' : checked ? 'bg-gray-800 text-white' : 'text-gray-300 hover:bg-gray-800/50 hover:text-white'}`}
                  >
                    <img src={logoSrc(option.logo)} alt="" aria-hidden="true" width={18} height={18} className={`h-[18px] w-[18px] shrink-0 object-contain ${reason ? 'opacity-40 grayscale' : ''}`} draggable={false} />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate">{option.label} <span className="text-gray-500">· {option.detail}</span></span>
                      {reason && <span id={reasonId} className="truncate text-[10px] text-amber-300/80">{reason}</span>}
                    </span>
                    {checked && <Check aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-violet-400" />}
                  </button>
                );
              })}
            </div>
            <div id={statusId} role="status" aria-live="polite" className="empty:hidden">
              {statusMessages.map(message => <p key={message} className="px-2.5 pt-1.5 text-[10px] leading-snug text-amber-200/80">{message}</p>)}
            </div>
          </div>
        </>,
        document.body,
      )}
    </>
  );
}
