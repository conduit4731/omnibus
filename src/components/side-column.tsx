// Fork only: parts of the Batcave-style side column (cover, progress, buttons, facts) of the list and character pages.
import type { ReactNode } from "react"

export const SIDE_BUTTON = "w-full h-11 rounded-xl font-bold"

export function SideProgress({ read, total }: { read: number, total: number }) {
    const pct = total ? 100 * read / total : 0
    return (
        <div className="rounded-xl border border-border p-3 space-y-2 text-center">
            <p className="text-2xl font-black">{Math.round(pct)}%</p>
            <div className="h-1.5 rounded-full bg-muted overflow-hidden"><div className="h-full bg-primary transition-all" style={{ width: `${pct}%` }} /></div>
            <p className="text-[11px] uppercase text-muted-foreground">{read} of {total} read</p>
        </div>
    )
}

/** Facts without a value are left out; 0 is a value. */
export function SideFacts({ facts, className = "" }: { facts: (readonly [string, ReactNode])[], className?: string }) {
    return (
        <dl className={`rounded-xl bg-muted/60 p-4 space-y-2 text-sm ${className}`}>
            {facts.map(([label, value]) => (value || value === 0) && <div key={label}><dt className="text-xs text-muted-foreground">{label}:</dt><dd className="font-medium break-words">{value}</dd></div>)}
        </dl>
    )
}
