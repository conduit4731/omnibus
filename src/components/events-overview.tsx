// Fork only: Batcave-style overview of every event (filter by length, publisher, era) and of all other reading lists.
"use client"

import { useEffect, useMemo, useState, type ReactNode } from "react"
import { Search, Zap } from "lucide-react"
import { Input } from "@/components/ui/input"
import { CHIP_ROW, Chip, ListCard, useStoredView, ViewToggle, type ListSummary } from "@/components/list-cards"
import { EventTimeline } from "@/components/event-timeline"
import { useFollowed } from "@/components/follow"
import { dropTwins, sameEvent } from "@/lib/batcave"

// Batcave's buckets: how long reading the whole event takes
const LENGTHS = [
    { label: "An evening", test: (n: number) => n <= 12 },
    { label: "A few nights", test: (n: number) => n > 12 && n <= 40 },
    { label: "A month", test: (n: number) => n > 40 && n <= 150 },
    { label: "The big ones", test: (n: number) => n > 150 },
]

const VIEWS = ["cards", "timeline"] as const

const INTRO = {
    events: "Crossovers jump between series. Here they are in reading order. Pick one, press Start, and Omnibus keeps track of what comes next.",
    lines: "Relaunches, universes, imprints and author runs, each in one reading order.",
    other: "Your own and imported lists, teams, creator runs and whole-publisher reading orders.",
}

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
    const [group, setGroup] = useState<keyof typeof INTRO>("events")
    const [length, setLength] = useState<string | null>(null)
    const [publisher, setPublisher] = useState("All")
    const [era, setEra] = useState("All")
    const [sort, setSort] = useState<"size" | "era" | "name">("size")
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

    const lists = useMemo(() => dropTwins(all.filter(l => l.category === 'Events')), [all])
    // Relaunches, universes and author runs are no crossovers: they have their own chip
    const [crossovers, lines] = useMemo(() => {
        const isLine = (l: ListSummary) => catalog.lines.some(n => sameEvent(n, l.name))
        return [lists.filter(l => !isLine(l)), lists.filter(isLine)]
    }, [lists, catalog])
    // Characters have a page of their own
    const other = useMemo(() => all.filter(l => l.category !== 'Events' && l.category !== 'Characters'), [all])
    const following = useMemo(() => all.filter(l => l.category !== 'Characters' && followed?.includes(l.id)), [all, followed])
    const fresh = useMemo(() => catalog.fresh.flatMap(n => lists.find(l => sameEvent(n, l.name)) ?? []).filter(l => !following.includes(l)), [lists, catalog, following])
    // A search looks everywhere: nobody has to know which chip a list hides behind
    const searching = !!query.trim()
    const events = useMemo(() => searching ? [...lists, ...other] : { events: crossovers, lines, other }[group], [searching, lists, other, crossovers, lines, group])
    const byPublisher = useMemo(() => {
        const m = new Map<string, number>()
        for (const l of events) m.set(l.publisher, (m.get(l.publisher) || 0) + 1)
        return [...m].sort((a, b) => b[1] - a[1])
    }, [events])
    const eras = useMemo(() => [...new Map(events.filter(l => publisher === "All" || l.publisher === publisher)
        .map(l => [l.era, l.eraStart])).entries()].sort((a, b) => a[1] - b[1]).map(e => e[0]), [events, publisher])

    const shown = useMemo(() => {
        const q = query.trim().toLowerCase()
        const bucket = LENGTHS.find(b => b.label === length)
        return events
            .filter(l => (!bucket || bucket.test(l.itemCount)) && (publisher === "All" || l.publisher === publisher)
                && (era === "All" || l.era === era) && (!q || l.name.toLowerCase().includes(q)))
            .sort((a, b) => sort === "size" ? b.itemCount - a.itemCount : sort === "era" ? a.eraStart - b.eraStart || a.name.localeCompare(b.name) : a.name.localeCompare(b.name))
    }, [events, length, publisher, era, sort, query])

    return (
        <div className="space-y-6">
            <div className="space-y-2">
                <div className="flex items-center justify-between gap-4">
                <h1 className="text-2xl sm:text-3xl font-bold flex items-center gap-2"><Zap className="w-7 h-7 text-primary" /> Comic Events</h1>
                {action}
                </div>
                <p className="hidden sm:block text-muted-foreground max-w-2xl">{INTRO[group]}</p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
                <div className={CHIP_ROW}>
                {LENGTHS.map(b => <Chip key={b.label} active={length === b.label} onClick={() => setLength(length === b.label ? null : b.label)} label={b.label} count={events.filter(l => b.test(l.itemCount)).length} />)}
                <div className="w-px h-6 bg-border mx-1 shrink-0" />
                <Chip active={publisher === "All"} onClick={() => { setPublisher("All"); setEra("All") }} label="All" count={events.length} />
                {byPublisher.map(([p, n]) => <Chip key={p} active={publisher === p} onClick={() => { setPublisher(p); setEra("All") }} label={p} count={n} />)}
                {([["lines", "Lines & Universes", lines], ["other", "Other Lists", other]] as const).map(([g, label, rows]) => rows.length > 0 &&
                    <Chip key={g} active={group === g} onClick={() => { setGroup(group === g ? "events" : g); setPublisher("All"); setEra("All") }} label={label} count={rows.length} />)}
                </div>
                <div className="hidden sm:block flex-1" />
                <ViewToggle views={VIEWS} view={view} onPick={pickView} />
                <select value={era} onChange={e => setEra(e.target.value)} className="h-9 min-w-0 max-sm:flex-1 rounded-full border border-border bg-background px-3 text-xs sm:text-sm font-bold">
                    <option value="All">All eras</option>
                    {eras.map(e => <option key={e} value={e}>{e}</option>)}
                </select>
                {view === "cards" && <select value={sort} onChange={e => setSort(e.target.value as typeof sort)} className="h-9 min-w-0 max-sm:flex-1 rounded-full border border-border bg-background px-3 text-xs sm:text-sm font-bold">
                    <option value="size">Biggest first</option>
                    <option value="era">Chronological</option>
                    <option value="name">A–Z</option>
                </select>}
                <div className="relative w-full sm:w-60">
                    <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                    <Input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search all lists…" aria-label="Search all lists" className="pl-9 rounded-full h-9" />
                </div>
            </div>

            {group === "events" && !length && publisher === "All" && era === "All" && !searching && (<>
                {following.length > 0 && <Row title="Following" lists={following} />}
                {fresh.length > 0 && <Row title="New & Ongoing" lists={fresh} />}
            </>)}

            {shown.length === 0 ? (
                <p className="text-center text-muted-foreground italic py-20">Nothing matches.</p>
            ) : view === "timeline" ? (
                <EventTimeline events={shown} />
            ) : (
                <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-x-3 sm:gap-x-4 gap-y-6 sm:gap-y-8">
                    {shown.map(l => <ListCard key={l.id} list={l} />)}
                </div>
            )}
        </div>
    )
}
