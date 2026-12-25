// Fork only: parts of the Batcave-style side column (cover, progress, buttons, facts) of the list and character pages.
import type { ReactNode } from "react"

/** The card itself: cover left and the rest beside it on phones and tablets, one column from lg up. */
export const SIDE_CARD = "rounded-2xl border border-border bg-card p-3 sm:p-4 grid grid-cols-[96px_minmax(0,1fr)] sm:grid-cols-[140px_minmax(0,1fr)] gap-3 items-start lg:block lg:space-y-3 lg:col-start-1 lg:row-start-1 lg:row-span-2"
/** Page grid around it: title, card, content on phones; the title moves beside the card from lg up. */
export const SIDE_PAGE = "grid gap-4 sm:gap-6 lg:grid-cols-[300px_minmax(0,1fr)] lg:grid-rows-[auto_1fr] items-start"
export const SIDE_BUTTONS = "flex flex-wrap gap-2 lg:grid lg:gap-3"
export const SIDE_BUTTON = "w-full h-11 rounded-xl font-bold"
/** The lesser buttons: icons only (wrap their text in SIDE_LABEL) until there is room for words. */
export const SIDE_ICON = `${SIDE_BUTTON} max-lg:w-11 max-lg:px-0 max-lg:[&_svg]:mr-0`
export const SIDE_LABEL = "max-lg:sr-only"

export function SideProgress({ read, total }: { read: number, total: number }) {
    const pct = total ? 100 * read / total : 0
    return (
        <div className="rounded-xl border border-border p-2 lg:p-3 space-y-1 lg:space-y-2 text-center">
            <p className="text-lg lg:text-2xl font-black">{Math.round(pct)}%</p>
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
