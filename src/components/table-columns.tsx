"use client"

// Fork only: chips above a table that hide or show its columns, remembered per table in this browser.
// A cell belongs to a column by data-col; the wrapper's data-hide names the hidden ones (rules in globals.css).
import { useEffect, useState } from "react"
import { cn } from "@/lib/utils"

export function useHiddenColumns(table: string) {
    const key = `omnibus-hidden-columns:${table}`
    const [hidden, setHidden] = useState<string[]>([])
    useEffect(() => { try { const v = JSON.parse(localStorage.getItem(key) || '[]'); if (Array.isArray(v)) setHidden(v) } catch { /* private mode or broken value */ } }, [key])
    const toggle = (col: string) => {
        const next = hidden.includes(col) ? hidden.filter(c => c !== col) : [...hidden, col]
        setHidden(next)
        try { localStorage.setItem(key, JSON.stringify(next)) } catch { /* private mode */ }
    }
    return { hidden, toggle }
}

/** cols: [column, label, class for a chip whose column only exists on wide screens] */
export function ColumnChips({ cols, hidden, toggle, className }: { cols: [string, string, string?][], hidden: string[], toggle: (col: string) => void, className?: string }) {
    return (
        <div role="group" aria-label="Columns" className={cn("flex-wrap items-center gap-1.5", className)}>
            <span className="text-xs text-muted-foreground mr-1">Columns</span>
            {cols.map(([col, label, extra]) => {
                const on = !hidden.includes(col)
                return <button key={col} type="button" aria-pressed={on} onClick={() => toggle(col)} title={on ? `Hide ${label}` : `Show ${label}`}
                    className={cn("h-7 px-2.5 rounded-full border text-xs font-bold transition-colors", on ? "border-primary/50 text-primary bg-primary/10" : "border-border text-muted-foreground line-through hover:text-foreground", extra)}>{label}</button>
            })}
        </div>
    )
}
