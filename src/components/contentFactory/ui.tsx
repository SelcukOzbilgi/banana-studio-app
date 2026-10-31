import React, { useId } from 'react';

/** Fork: small Content Factory building blocks in the app's visual language
 * (dark panels, violet accent, lime primary, 8/12/16 px corners). */

export const LABEL_CLASS = 'mb-1.5 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-gray-500';
export const CARD_CLASS = 'rounded-xl border border-white/[0.07] bg-[#161b22]';
export const FIELD_CLASS = 'w-full rounded-xl border border-white/[0.07] bg-black/20 px-3 py-2.5 text-[13px] text-gray-100 outline-none transition-colors placeholder:text-gray-600 focus:border-violet-400/40 focus:bg-black/30';
export const CHIP_CLASS = 'inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-3 py-1.5 text-[11.5px] transition-colors';

export interface SegmentOption<T extends string | number | null> { value: T; label: string; badge?: string }
interface SegmentedProps<T extends string | number | null> {
  label: string;
  value: T;
  options: readonly SegmentOption<T>[];
  onChange: (value: T) => void;
  size?: 'sm' | 'md';
}

/** Radio group drawn as a segmented control; arrow keys move the choice. */
export function Segmented<T extends string | number | null>({ label, value, options, onChange, size = 'md' }: SegmentedProps<T>) {
  const index = Math.max(0, options.findIndex(option => option.value === value));
  const move = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const next = options[(index + step + options.length) % options.length];
    onChange(next.value);
    const buttons = event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]');
    buttons[(index + step + options.length) % options.length]?.focus();
  };
  return <div role="radiogroup" aria-label={label} onKeyDown={move} className="inline-flex flex-wrap rounded-[10px] border border-white/10 bg-black/15 p-0.5">
    {options.map((option, i) => {
      const on = i === index;
      return <button key={String(option.value)} type="button" role="radio" aria-checked={on} tabIndex={on ? 0 : -1} onClick={() => onChange(option.value)}
        className={`cf-motion-safe flex items-center gap-1.5 rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/50 ${size === 'sm' ? 'min-h-7 px-2.5 py-1 text-[11.5px]' : 'min-h-8 px-3 py-1.5 text-[12px]'} ${on ? 'bg-violet-500/15 font-semibold text-violet-300' : 'text-gray-400 hover:bg-white/[0.04] hover:text-gray-200'}`}>
        {option.label}
        {option.badge && <span className="rounded-md border border-white/10 px-1 text-[10px] font-semibold uppercase tracking-wide text-gray-500">{option.badge}</span>}
      </button>;
    })}
  </div>;
}

interface SwitchProps { checked: boolean; onChange: (checked: boolean) => void; label: string; description?: string }
export function Switch({ checked, onChange, label, description }: SwitchProps) {
  const id = useId();
  return <div className="flex items-start gap-2.5">
    <button type="button" role="switch" aria-checked={checked} aria-labelledby={`${id}-label`} aria-describedby={description ? `${id}-desc` : undefined} onClick={() => onChange(!checked)}
      className={`cf-motion-safe relative mt-0.5 h-5 w-9 shrink-0 rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/50 ${checked ? 'bg-violet-600' : 'bg-gray-800'}`}>
      <span className={`cf-motion-safe absolute left-0.5 top-0.5 h-4 w-4 rounded-full transition-transform ${checked ? 'translate-x-4 bg-white' : 'bg-gray-400'}`} />
    </button>
    <span className="min-w-0">
      <span id={`${id}-label`} className="block text-[12.5px] text-gray-200">{label}</span>
      {description && <span id={`${id}-desc`} className="block text-[11px] leading-snug text-gray-500">{description}</span>}
    </span>
  </div>;
}

export function Badge({ tone, children }: { tone: 'ok' | 'warn' | 'info' | 'free' | 'video' | 'still' | 'soon'; children: React.ReactNode }) {
  const tones = {
    ok: 'bg-emerald-500/[0.12] text-emerald-300',
    warn: 'bg-amber-500/[0.12] text-amber-300',
    info: 'bg-violet-500/15 text-violet-300',
    free: 'bg-lime-400/10 text-lime-300',
    video: 'border border-cyan-400/25 bg-cyan-500/[0.14] text-cyan-300',
    still: 'border border-white/10 bg-white/[0.04] text-gray-400',
    soon: 'border border-white/10 bg-white/[0.03] text-gray-500',
  } as const;
  return <span className={`inline-flex items-center gap-1 rounded-md px-1.5 py-px text-[10.5px] font-bold uppercase tracking-[0.04em] ${tones[tone]}`}>{children}</span>;
}

/** Why a button is disabled, shown next to it. With `onFix` it is a link to the fix. */
export function BlockerHint({ text, onFix, className = '' }: { text: string | null; onFix?: (() => void) | null; className?: string }) {
  if (!text) return null;
  return onFix
    ? <button type="button" onClick={onFix} className={`rounded-md px-1 text-[11px] text-violet-300 underline decoration-violet-400/40 underline-offset-2 hover:text-violet-200 hover:decoration-violet-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/50 ${className}`}>{text}</button>
    : <span role="status" className={`text-[11px] text-gray-500 ${className}`}>{text}</span>;
}
