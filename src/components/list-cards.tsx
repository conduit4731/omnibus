// Fork only: cards for the Events and Characters pages (Batcave-style fanned covers).
"use client"

import Link from "next/link"
import { useEffect, useRef, useState } from "react"
import { BookOpen, ListOrdered } from "lucide-react"
import { FollowStar } from "@/components/follow"
import { COVER_GRID_WIDTH, coverSrc } from "@/lib/utils/cover-url"

export type ListSummary = {
    id: string, name: string, itemCount: number, ownedCount: number, readCount: number,
    publisher: string, category: string, subject: string | null, era: string, eraStart: number, covers: string[],
    from?: number | null, to?: number | null,  // fork: first / last release year of its issues
}

import { displayListName } from "@/lib/reading-list-groups"
/** "[Marvel] Civil War" -> "Civil War": the publisher is shown under the title anyway. */
export const displayName = displayListName

// Cards without enough library covers ask the server for ComicVine covers: visible cards are collected
// for a moment and sent together (one ComicVine call per 30 lists on the server).
const coverRequests = new Map<string, (covers: string[]) => void>()
let flushTimer: ReturnType<typeof setTimeout> | null = null
function requestCovers(id: string): Promise<string[]> {
    return new Promise(resolve => {
        coverRequests.set(id, resolve)
        if (flushTimer) return
        flushTimer = setTimeout(async function flush() {
            const batch = [...coverRequests.entries()].slice(0, 30)
            batch.forEach(([k]) => coverRequests.delete(k))
            try {
                const res = await fetch('/api/reading-lists/covers', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: batch.map(([k]) => k) }) })
                const data = res.ok ? await res.json() : {}
                batch.forEach(([k, done]) => done(data[k] || []))
            } catch { batch.forEach(([, done]) => done([])) }
            flushTimer = coverRequests.size ? setTimeout(flush, 300) : null
        }, 200)
    })
}

/** Library covers of the list, topped up from ComicVine once the card is on screen. */
export function useListCovers<T extends HTMLElement = HTMLAnchorElement>(list: { id: string, covers: string[] }) {
    const ref = useRef<T>(null)
    const [found, setFound] = useState<string[]>([])
    const own = list.covers.length
    useEffect(() => {
        if (own >= 3 || !ref.current) return
        const io = new IntersectionObserver(([e]) => {
            if (!e.isIntersecting) return
            io.disconnect()
            requestCovers(list.id).then(setFound)
        }, { rootMargin: "400px" })
        io.observe(ref.current)
        return () => io.disconnect()
    }, [list.id, own])
    const covers = found.length > own ? found : list.covers
    return { ref, covers }
}

/** Reading time like Batcave's "about 58 h": roughly 12 minutes per issue. */
export const readingTime = (issues: number) => {
    const minutes = issues * 12
    return minutes < 90 ? `about ${Math.max(1, Math.round(minutes / 10) * 10)} min` : `about ${Math.round(minutes / 60)} h`
}

/** Three covers fanned out: the first in front, the other two tilted behind it. 4:3 is exactly the fan's outline, so it
 *  never reaches over its box; limit the size with max-h-*. */
export function FannedCovers({ covers, className }: { covers: string[], className: string }) {
    const [front, left, right] = covers
    const card = "absolute top-0 h-full aspect-[2/3] rounded-md overflow-hidden shadow-xl border border-black/30 bg-muted"
    return (
        <div className={`relative mx-auto aspect-[4/3] max-w-full ${className}`}>
            {right && <img src={coverSrc(right, COVER_GRID_WIDTH)} alt="" loading="lazy" decoding="async" className={`${card} left-1/2 translate-x-[-10%] rotate-[8deg] opacity-80`} />}
            {left && <img src={coverSrc(left, COVER_GRID_WIDTH)} alt="" loading="lazy" decoding="async" className={`${card} left-1/2 translate-x-[-90%] -rotate-[8deg] opacity-80`} />}
            {front ? (
                <img src={coverSrc(front, COVER_GRID_WIDTH)} alt="" loading="lazy" decoding="async" className={`${card} left-1/2 -translate-x-1/2 z-10 transition-transform duration-300 group-hover:-translate-y-2`} />
            ) : (
                <div className={`${card} left-1/2 -translate-x-1/2 z-10 flex items-center justify-center`}><ListOrdered className="w-10 h-10 text-muted-foreground/40" /></div>
            )}
        </div>
    )
}

/** Owned / read badge: green when everything is owned. */
export function OwnedBadge({ list }: { list: ListSummary }) {
    const all = list.itemCount > 0 && list.ownedCount >= list.itemCount
    return (
        <span className={`inline-block text-[11px] font-bold px-2 py-0.5 rounded-md ${all ? 'bg-emerald-500/15 text-emerald-500' : 'bg-muted text-foreground'}`}>
            {all ? 'All issues owned' : `${list.ownedCount} of ${list.itemCount} owned`}
        </span>
    )
}

/** compact: smaller covers, for a narrow card in a scrolling row */
export function ListCard({ list, compact }: { list: ListSummary, compact?: boolean }) {
    const readPct = list.itemCount ? Math.round(100 * list.readCount / list.itemCount) : 0
    const { ref, covers } = useListCovers(list)
    return (
        <div className="relative min-w-0">
        <FollowStar listIds={[list.id]} name={displayName(list.name)} className="absolute right-0 top-0 z-20 bg-background/80" />
        {/* no prefetch: hundreds of cards would each ask the server for their page while scrolling */}
        <Link ref={ref} href={`/events?id=${list.id}`} prefetch={false} className="group flex flex-col items-center text-center gap-1.5 p-1 sm:p-3 rounded-xl hover:bg-muted/40 transition-colors">
            <FannedCovers covers={covers} className={compact ? "h-28 sm:h-36 mb-2 sm:mb-3" : "w-full max-h-36 sm:max-h-56 mb-2 sm:mb-3"} />
            <h3 className="font-bold text-sm sm:text-base leading-tight line-clamp-2 break-words max-w-full">{displayName(list.name)}</h3>
            <p className="hidden sm:block text-[11px] font-bold uppercase tracking-widest text-muted-foreground">{list.publisher} · {list.era}</p>
            <p className="text-xs text-muted-foreground">{list.itemCount} issues<span className="hidden sm:inline"> · {readingTime(list.itemCount)}</span></p>
            <OwnedBadge list={list} />
            {list.readCount > 0 && (
                <div className="flex items-center gap-2 w-32 mt-1" title={`${list.readCount} read`}>
                    <BookOpen className="w-3 h-3 text-primary shrink-0" />
                    <div className="h-1 flex-1 rounded-full bg-muted overflow-hidden"><div className="h-full bg-primary" style={{ width: `${readPct}%` }} /></div>
                </div>
            )}
        </Link>
        </div>
    )
}

/** Which view a page shows (first = default), remembered per browser. */
export function useStoredView<T extends string>(key: string, views: readonly T[]) {
    const [view, setView] = useState<T>(views[0])
    useEffect(() => { try { const v = localStorage.getItem(key) as T; if (views.includes(v)) setView(v) } catch { /* private mode */ } }, [key, views])
    return [view, (v: T) => { setView(v); try { localStorage.setItem(key, v) } catch { /* private mode */ } }] as const
}

export function ViewToggle<T extends string>({ views, view, onPick }: { views: readonly T[], view: T, onPick: (v: T) => void }) {
    return (
        <div className="flex gap-1 bg-background p-1 rounded-full border border-border">
            {views.map(v => (
                <button key={v} aria-pressed={view === v} onClick={() => onPick(v)} className={`h-7 px-3 rounded-full text-xs font-bold capitalize ${view === v ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"}`}>{v}</button>
            ))}
        </div>
    )
}

/** Width of a cover in a swipe row on the home page: 2 on phones, 3-5 on tablets, 7 on desktops. */
export const SHELF_CARD = "w-[calc(50%-0.5rem)] sm:w-[calc(33.333%-0.667rem)] md:w-[calc(25%-0.75rem)] lg:w-[calc(20%-0.8rem)] xl:w-[calc(14.285%-0.857rem)]"

/** A row of chips: one line to swipe on phones, wrapping from tablets up. */
export const CHIP_ROW = "flex items-center gap-2 max-sm:overflow-x-auto max-sm:[scrollbar-width:none] sm:flex-wrap min-w-0 max-w-full"

/** Toggle chip with a count, like Batcave's filter bar. */
export function Chip({ active, onClick, label, count }: { active: boolean, onClick: () => void, label: string, count?: number }) {
    return (
        <button type="button" aria-pressed={active} onClick={onClick}
            className={`h-9 px-3 sm:px-4 shrink-0 whitespace-nowrap rounded-full border text-xs sm:text-sm font-bold transition-colors ${active ? 'border-primary text-primary bg-primary/10' : 'border-border text-foreground hover:bg-muted'}`}>
            {label}{count !== undefined && <span className="ml-2 text-xs opacity-60">{count}</span>}
        </button>
    )
}
