// Fork only: the parts of the reader's settings sheets (Batcave's look): a sheet from the right, a segmented control under
// or beside its label, a group that folds open.
"use client"

import { useId } from "react"
import { ChevronDown } from "lucide-react"

const BOX = 'rounded-[10px] bg-white/[0.06]'

export function Sheet({ title, onClose, children, footer }: { title: string, onClose: () => void, children: React.ReactNode, footer?: React.ReactNode }) {
  return (
    <>
      <div className="fixed inset-0 z-[60] bg-black/20 backdrop-blur-md" onClick={onClose} />
      <aside role="dialog" aria-label={title} className="fixed inset-y-0 right-0 z-[61] w-[380px] max-w-full flex flex-col text-[13px] font-semibold text-[#f2f2f7] bg-[#18191d] border-l border-white/10 animate-in slide-in-from-right duration-200 motion-reduce:animate-none">
        <div className="shrink-0 h-[54px] flex items-center justify-between pl-4 pr-1.5 border-b border-white/10">
          <h2 className="text-[17px] font-bold">{title}</h2>
          <button type="button" onClick={onClose} className="h-11 px-3 rounded-[10px] text-[15px] text-[#ffa332] hover:bg-white/5">Done</button>
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain">{children}</div>
        {footer && <div className="shrink-0 flex gap-2 p-4 border-t border-white/10">{footer}</div>}
      </aside>
    </>
  );
}

/** The chosen segment is orange. inline: label left, control right, for short choices. */
export function Seg<T extends string>({ label, hint, value, options, onChange, inline }: { label: string, hint?: string, value: T, options: [T, string][], onChange: (v: T) => void, inline?: boolean }) {
  return (
    <div className={inline ? 'flex items-center justify-between gap-3 min-h-11' : 'space-y-1.5'}>
      <div className={inline ? '' : 'px-0.5 text-white/60'}>{label}{hint && <span className="ml-1.5 text-[11px] text-white/45 pointer-coarse:hidden">({hint})</span>}</div>
      <div role="radiogroup" aria-label={label} className={`flex p-[3px] ${BOX} ${inline ? 'shrink-0' : ''}`}>
        {options.map(([v, l]) => (
          <button key={v} type="button" role="radio" aria-checked={v === value} onClick={() => onChange(v)}
            className={`h-8 pointer-coarse:h-10 rounded-[8px] whitespace-nowrap transition-colors ${inline ? 'px-3' : 'flex-1 px-1'} ${v === value ? 'bg-[#ffa332] text-black' : 'text-white/60 hover:text-white'}`}>
            {l}
          </button>
        ))}
      </div>
    </div>
  );
}

export function Slider({ label, min, max, step, value, onChange }: { label: string, min: number, max: number, step: number, value: number, onChange: (v: number) => void }) {
  return (
    <div className="space-y-1.5">
      <div className="px-0.5 text-white/60">{label}</div>
      <div className={`flex items-center gap-3 h-11 px-3 ${BOX}`}>
        <input type="range" min={min} max={max} step={step} value={value} aria-label={label} onChange={e => onChange(parseInt(e.target.value))} className="flex-1 min-w-0 h-full accent-[#ffa332] cursor-pointer" />
        <span className="w-11 text-right tabular-nums">{value}%</span>
      </div>
    </div>
  );
}

export function Stepper({ label, less, more, onLess, onMore }: { label: string, less: string, more: string, onLess: () => void, onMore: () => void }) {
  const button = 'w-12 h-8 pointer-coarse:h-10 rounded-[8px] bg-white/[0.08] hover:bg-white/15 text-[17px] text-[#ffa332]';
  return (
    <div className={`flex items-center p-[3px] ${BOX}`}>
      <button type="button" aria-label={less} onClick={onLess} className={button}>−</button>
      <span className="flex-1 text-center tabular-nums">{label}</span>
      <button type="button" aria-label={more} onClick={onMore} className={button}>+</button>
    </div>
  );
}

/** summary: what is set inside, so it need not be opened to look. */
export function Group({ title, summary, open, onToggle, children }: { title: string, summary: string, open: boolean, onToggle: () => void, children: React.ReactNode }) {
  const id = useId();
  return (
    <section className="border-t border-white/10">
      <button type="button" aria-expanded={open} aria-controls={id} onClick={onToggle} className="w-full flex items-center justify-between px-4 py-2.5 text-left hover:bg-white/5">
        <span className="min-w-0">
          <span className="block text-[14px] font-bold">{title}</span>
          <span className="block truncate text-white/50">{summary}</span>
        </span>
        <ChevronDown className={`w-4 h-4 shrink-0 text-white/60 transition-transform motion-reduce:transition-none ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && <div id={id} className="px-4 pt-1 pb-4 space-y-2">{children}</div>}
    </section>
  );
}
