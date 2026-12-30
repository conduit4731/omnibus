// Fork only: Batcave-style overview of every event (filter by length, publisher, era) and of all other reading lists.
"use client"

import { useEffect, useMemo, useState, type ReactNode } from "react"
import { Zap } from "lucide-react"
import { applyFilters, FilterBar, searchItems, SortMenu, type Filter } from "@/components/filter-bar"
import { ListCard, useStoredView, ViewToggle, type ListSummary } from "@/components/list-cards"
import { EventTimeline } from "@/components/event-timeline"
import { useFollowed } from "@/components/follow"
import { dropTwins, sameEvent } from "@/lib/batcave"

// Batcave's buckets: how long reading the whole event takes
const LENGTHS: [string, number][] = [["An evening", 12], ["A few nights", 40], ["A month", 150], ["The big ones", Infinity]]
const lengthOf = (l: ListSummary) => LENGTHS.find(([, max]) => l.itemCount <= max)![0]

const VIEWS = ["cards", "timeline"] as const
const SORTS = [["size", "Biggest first"], ["era", "Chronological"], ["name", "A–Z"]] as const
const byName = (a: ListSummary, b: ListSummary) => a.name.localeCompare(b.name)
const ORDER = { size: (a: ListSummary, b: ListSummary) => b.itemCount - a.itemCount, era: (a: ListSummary, b: ListSummary) => a.eraStart - b.eraStart || byName(a, b), name: byName }

const KINDS = ["Crossovers", "Lines & Universes", "Other Lists"]

/** A scrolling row of small cards on a darker ground. */
function Row({ title, lists }: { title: string, lists: ListSummary[] }) {
    return (
        <section className="rounded-xl border border-border bg-muted/70 dark:bg-black/60 p-3 sm:p-5 space-y-3">
            <h2 className="font-bold">{title}</h2>
            {/* pt: room for the covers' hover lift and tilt, which a scrolling row would cut off */}
            <div className="flex gap-3 sm:gap-5 overflow-x-auto snap-x pt-3 pb-3">
                {lists.map(l => <div key={l.id} className="w-40 sm:w-52 shrink-0 snap-start"><ListCard list={l} compact /></div>)}
            </div>
        </section>
    )
}

/** action: the "New / Import" button beside the title */
export function EventsOverview({ lists: all, action }: { lists: ListSummary[], action?: ReactNode }) {
    const followed = useFollowed()
    // Batcave's "New & Ongoing" and "Lines & Universes" (names), brought by the userscript's daily sync
    const [catalog, setCatalog] = useState<{ fresh: string[], lines: string[] }>({ fresh: [], lines: [] })
    const [kind, setKind] = useState<string | null>(null)
    const [publisher, setPublisher] = useState<string | null>(null)
    const [era, setEra] = useState<string | null>(null)
    const [length, setLength] = useState<string | null>(null)
    const [sort, setSort] = useState<keyof typeof ORDER>("size")
    const [query, setQuery] = useState("")
    // Cards or the chronological timeline; remembered per browser
    const [view, pickView] = useStoredView("omnibus-events-view", VIEWS)

    // Era chips on series pages link here with ?publisher=DC&era=New%2052
    useEffect(() => {
        const p = new URLSearchParams(window.location.search)
        if (p.get('publisher')) setPublisher(p.get('publisher')!)
        if (p.get('era')) setEra(p.get('era')!)
    }, [])

    useEffect(() => {
        fetch('/api/batcave/events').then(r => r.ok ? r.json() : null).then(c => c && setCatalog(c)).catch(() => {})
    }, [])

    // Characters have a page of their own
    const lists = useMemo(() => [...dropTwins(all.filter(l => l.category === 'Events')), ...all.filter(l => l.category !== 'Events' && l.category !== 'Characters')], [all])
    const following = useMemo(() => all.filter(l => l.category !== 'Characters' && followed?.includes(l.id)), [all, followed])
    const fresh = useMemo(() => catalog.fresh.flatMap(n => lists.find(l => l.category === 'Events' && sameEvent(n, l.name)) ?? []).filter(l => !following.includes(l)), [lists, catalog, following])

    // Relaunches, universes and author runs are no crossovers
    const kinds = useMemo(() => new Map(lists.map(l => [l.id, l.category !== 'Events' ? KINDS[2] : catalog.lines.some(n => sameEvent(n, l.name)) ? KINDS[1] : KINDS[0]])), [lists, catalog])
    const kindOf = (l: ListSummary) => kinds.get(l.id)!
    const filters: Filter<ListSummary>[] = [
        { key: "kind", label: "Kind", all: "All kinds", value: kind, onPick: setKind, of: kindOf, order: (a, b) => KINDS.indexOf(kindOf(a)) - KINDS.indexOf(kindOf(b)) },
        { key: "publisher", label: "Publisher", all: "All publishers", value: publisher, onPick: setPublisher, of: l => l.publisher },
        { key: "era", label: "Era", all: "All eras", value: era, onPick: setEra, of: l => l.era, order: (a, b) => a.eraStart - b.eraStart },
        { key: "length", label: "Length", all: "Any length", value: length, onPick: setLength, of: lengthOf, order: (a, b) => a.itemCount - b.itemCount },
    ]
    const items = applyFilters(searchItems(lists, query, l => `${l.name} ${l.publisher} ${l.era}`), filters)
    const shown = [...items.shown].sort(ORDER[sort])
    const filtered = !!query.trim() || filters.some(f => f.value !== null)

    return (
        <div className="space-y-6">
            <div className="space-y-2">
                <div className="flex items-center justify-between gap-4">
                <h1 className="text-2xl sm:text-3xl font-bold flex items-center gap-2"><Zap className="w-7 h-7 text-primary" /> Comic Events</h1>
                {action}
                </div>
                <p className="hidden sm:block text-muted-foreground max-w-2xl">Crossovers, universes and your own lists, each in reading order. Pick one, press Start, and Omnibus keeps track of what comes next.</p>
            </div>

            <FilterBar items={items} filters={filters} noun="list" query={query} onQuery={setQuery}>
                {view === "cards" && <SortMenu value={sort} onPick={setSort} options={SORTS} />}
                <div className="sm:ml-auto justify-self-end col-start-2"><ViewToggle views={VIEWS} view={view} onPick={pickView} /></div>
            </FilterBar>

            {!filtered && (<>
                {following.length > 0 && <Row title="Following" lists={following} />}
                {fresh.length > 0 && <Row title="New & Ongoing" lists={fresh} />}
            </>)}

            {shown.length === 0 ? (
                <p className="text-center text-muted-foreground italic py-20">Nothing matches.</p>
            ) : view === "timeline" ? (
                <EventTimeline events={shown} />
            ) : KINDS.map(k => [k, shown.filter(l => kindOf(l) === k)] as const).filter(([, rows]) => rows.length > 0).map(([k, rows]) => (
                <section key={k} aria-label={k} className="space-y-4">
                    <h2 className="text-lg font-bold">{k} <span className="text-sm text-muted-foreground">{rows.length}</span></h2>
                    <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-x-3 sm:gap-x-4 gap-y-6 sm:gap-y-8">
                        {rows.map(l => <ListCard key={l.id} list={l} />)}
                    </div>
                </section>
            ))}
        </div>
    )
}
