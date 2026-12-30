// Fork only: the filters of an overview (events, characters): menus whose numbers follow every other filter and the
// search, how many are shown, and one button to clear it all.
"use client"

import type { ReactNode } from "react"
import { ChevronDown, Search, X } from "lucide-react"
import { Input } from "@/components/ui/input"

/** One filter: which value an entry has, and the value picked (null = any). order: the menu's order, else the most first. */
export type Filter<T> = { key: string, label: string, all: string, value: string | null, onPick: (value: string | null) => void, of: (item: T) => string, order?: (a: T, b: T) => number }

/** The entries that pass every filter, and per filter its values with what picking them would show. */
export function applyFilters<T>(items: T[], filters: Filter<T>[]) {
    const passes = (item: T, except?: Filter<T>) => filters.every(f => f === except || f.value === null || f.of(item) === f.value)
    const options = filters.map(f => {
        const rest = items.filter(i => passes(i, f)), counts = new Map<string, number>()
        for (const i of f.order ? [...rest].sort(f.order) : rest) counts.set(f.of(i), (counts.get(f.of(i)) || 0) + 1)
        if (f.value !== null && !counts.has(f.value)) counts.set(f.value, 0)
        const values = [...counts]
        return { total: rest.length, values: f.order ? values : values.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])) }
    })
    return { shown: items.filter(i => passes(i)), options }
}

/** The system's own menu (a wheel or sheet on phones and tablets) in the look of the page. */
function Menu({ label, value, onPick, on, children }: { label: string, value: string, onPick: (value: string) => void, on?: boolean, children: ReactNode }) {
    return (
        <div className={`relative min-w-0 ${on ? 'text-primary' : ''}`}>
            <select aria-label={label} value={value} onChange={e => onPick(e.target.value)}
                className={`h-10 w-full sm:w-auto truncate appearance-none cursor-pointer rounded-full border bg-background hover:bg-muted pl-4 pr-9 text-sm font-bold ${on ? 'border-primary' : 'border-border'}`}>{children}</select>
            <ChevronDown className="w-4 h-4 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
        </div>
    )
}

/** A menu that looks like the filters but only sorts. */
export function SortMenu<T extends string>({ value, onPick, options }: { value: T, onPick: (value: T) => void, options: readonly (readonly [T, string])[] }) {
    return (
        <Menu label="Sort" value={value} onPick={v => onPick(v as T)}>
            {options.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
        </Menu>
    )
}

/** children: what else belongs into the row (sort, view). active: a filter outside of the menus is on. */
export function FilterBar<T>({ items, filters, noun, query, onQuery, active, onClear, children }: {
    items: ReturnType<typeof applyFilters<T>>, filters: Filter<T>[], noun: string, query: string, onQuery: (q: string) => void, active?: boolean, onClear?: () => void, children?: ReactNode,
}) {
    const on = active || !!query.trim() || filters.some(f => f.value !== null)
    const n = items.shown.length
    return (
        <div className="space-y-3">
            <div className="relative">
                <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
                <Input type="search" value={query} onChange={e => onQuery(e.target.value)} placeholder={`Search ${noun}s…`} aria-label={`Search ${noun}s`} className="pl-10 rounded-full h-11" />
            </div>
            <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2">
                {filters.map((f, i) => (
                    <Menu key={f.key} label={f.label} value={f.value ?? ""} on={f.value !== null} onPick={v => f.onPick(v || null)}>
                        <option value="">{f.all} ({items.options[i].total})</option>
                        {items.options[i].values.map(([v, count]) => <option key={v} value={v}>{v} ({count})</option>)}
                    </Menu>
                ))}
                {children}
            </div>
            <div className="flex items-center gap-3 min-h-9 text-sm">
                <p role="status" className="font-bold text-muted-foreground">{n} {noun}{n === 1 ? '' : 's'}</p>
                {on && <button type="button" onClick={() => { filters.forEach(f => f.onPick(null)); onQuery(""); onClear?.() }}
                    className="h-9 px-3 rounded-full font-bold text-primary hover:bg-muted flex items-center gap-1"><X className="w-4 h-4" /> Clear filters</button>}
            </div>
        </div>
    )
}

/** What a search finds: the words as typed, and only if nothing has them like that, every word somewhere. */
export function searchItems<T>(items: T[], query: string, textOf: (item: T) => string): T[] {
    const q = query.trim().toLowerCase().replace(/\s+/g, ' ')
    if (!q) return items
    const texts = items.map(i => [i, textOf(i).toLowerCase()] as const), whole = texts.filter(([, t]) => t.includes(q))
    return (whole.length ? whole : texts.filter(([, t]) => q.split(' ').every(w => t.includes(w)))).map(([i]) => i)
}
