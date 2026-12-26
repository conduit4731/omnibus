// Fork only: the parts of Batcave's character page below its hero card: biography, "Main character in" as covers, chips.
"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { BatcaveButton } from "@/components/batcave-button"
import { CHARACTER_CHIP, CharacterFace } from "@/components/character-portrait"
import { cn } from "@/lib/utils"
import { COVER_GRID_WIDTH, coverSrc } from "@/lib/utils/cover-url"
import { SeriesLink } from "@/components/series-link"
import type { CharacterFacts, CharacterGuide, CharacterSeries } from "@/lib/character-info"

type Collections = { series: CharacterSeries[], events: { id: string, name: string, shared: number }[], guide: CharacterGuide | null, read: number }
export type CharacterInfo = { facts: CharacterFacts | null | undefined, factsError: string | null, collections: Collections | null }

/** Own data at once, ComicVine's facts when they arrive; facts undefined = still loading. */
export function useCharacterInfo(name: string | undefined, publisher: string | undefined, version: unknown): CharacterInfo {
    const [info, setInfo] = useState<CharacterInfo>({ facts: undefined, factsError: null, collections: null })
    useEffect(() => {
        if (!name || !publisher) return
        let current = true
        const url = `/api/characters/info?name=${encodeURIComponent(name)}&publisher=${encodeURIComponent(publisher)}`
        const set = (part: Partial<CharacterInfo>) => { if (current) setInfo(i => ({ ...i, ...part })) }
        set({ facts: undefined, factsError: null, collections: null })
        fetch(url).then(r => r.ok ? r.json() : null).catch(() => null).then(d => set({ collections: d || { series: [], events: [], guide: null, read: 0 } }))
        fetch(`${url}&facts=1`).then(r => r.json()).catch(() => ({ error: "Omnibus is not answering right now." })).then(d => set({ facts: d.facts ?? null, factsError: d.error || null }))
        return () => { current = false }
    }, [name, publisher, version])
    return info
}

export const Tag = ({ children }: { children: React.ReactNode }) => <span className="inline-block text-xs px-3 py-1 rounded-full bg-muted/60 border border-border">{children}</span>

/** Batcave's small caps section title over a line. */
export function Heading({ children }: { children: React.ReactNode }) {
    return <h2 className="text-sm font-bold uppercase tracking-wide text-muted-foreground border-b border-border pb-3">{children}</h2>
}

export function CharacterBio({ info }: { info: CharacterInfo }) {
    const [full, setFull] = useState(false)
    const { facts, factsError, collections } = info
    const guide = collections?.guide
    const more = <button aria-expanded={full} onClick={() => setFull(f => !f)} className="text-sm font-bold text-primary hover:underline">{full ? "Show less" : "Read full biography"}</button>
    if (guide) return (
        <div className="space-y-3 max-w-3xl">
            <div className={cn("prose dark:prose-invert max-w-none", !full && "max-h-56 overflow-hidden [mask-image:linear-gradient(#000_65%,transparent)]")} dangerouslySetInnerHTML={{ __html: guide.description }} />
            {more}
        </div>
    )
    if (facts === undefined) return <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="w-4 h-4 animate-spin" /> Loading the biography from ComicVine…</p>
    if (!facts?.description && !facts?.deck) return <p className="italic text-sm text-muted-foreground">{factsError || "ComicVine has no description of this character."}</p>
    return (
        <div className="space-y-3 max-w-3xl">
            {facts.deck && <p className="leading-relaxed">{facts.deck}</p>}
            {facts.description && <>
                {full && <div className="prose dark:prose-invert max-w-none" dangerouslySetInnerHTML={{ __html: facts.description }} />}
                {more}
            </>}
        </div>
    )
}

// Covers of series the library lacks: one ComicVine call per 100, asked for only when shown
function useSeriesCovers(shown: CharacterSeries[]) {
    const [covers, setCovers] = useState<Record<number, string | null>>({})
    const wanted = shown.flatMap(s => !s.cover && s.cvIssueId && !(s.cvIssueId in covers) ? [s.cvIssueId] : []).slice(0, 100).join(",")
    useEffect(() => {
        if (!wanted) return
        let current = true
        fetch(`/api/characters/covers?ids=${wanted}`).then(r => r.ok ? r.json() : {}).catch(() => ({})).then((found: Record<number, string>) => {
            if (current) setCovers(c => ({ ...c, ...Object.fromEntries(wanted.split(",").map(id => [id, found[Number(id)] ?? null])) }))
        })
        return () => { current = false }
    }, [wanted])
    return (s: CharacterSeries) => s.cover || (s.cvIssueId ? covers[s.cvIssueId] : null)
}

/** "Main character in 636": every series of the character's lists as a cover, title and year. */
export function CharacterSeriesGrid({ info }: { info: CharacterInfo }) {
    const [count, setCount] = useState(10)
    const series = info.collections?.series
    const shown = (series || []).slice(0, count)
    const coverOf = useSeriesCovers(shown)
    if (!series) return <Loader2 className="w-6 h-6 animate-spin text-primary" />
    return (
        <section className="space-y-4">
            <h2 className="text-xl font-bold flex items-center gap-3">Main character in <span className="text-sm px-2.5 py-0.5 rounded-full bg-muted text-muted-foreground">{series.length}</span></h2>
            <div className="grid grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3 sm:gap-4 gap-y-6">
                {shown.map(s => {
                    const cover = coverOf(s), [, title, year] = s.name.match(/^(.*?)\s*\((\d{4})[^)]*\)$/) || [null, s.name, ""]
                    return (
                        <div key={s.name} className="min-w-0 space-y-1.5">
                            <SeriesLink folderPath={s.folderPath} className="group block space-y-2">
                                <span className="block aspect-[2/3] rounded-lg overflow-hidden bg-muted">
                                    {cover ? <img src={coverSrc(cover, COVER_GRID_WIDTH)} alt="" loading="lazy" decoding="async" className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]" />
                                        : <span className="flex h-full items-center justify-center p-2 text-center text-xs font-bold text-muted-foreground">{title}</span>}
                                </span>
                                <span className="block text-sm font-bold leading-tight line-clamp-2">{title}</span>
                            </SeriesLink>
                            <div className="flex items-center justify-between gap-1 text-xs text-muted-foreground min-h-8">
                                <span>{year}{year && " · "}{s.owned}/{s.total}</span>
                                {s.owned < s.total && <BatcaveButton className="max-sm:hidden" title={`Die ${s.total - s.owned} fehlenden über Batcave`} body={{ listItemIds: s.missingIds }} />}
                            </div>
                        </div>
                    )
                })}
            </div>
            {series.length > count && <Button variant="secondary" className="w-full font-bold" onClick={() => setCount(c => c + 30)}>Show more ({series.length - count} left)</Button>}
        </section>
    )
}

export function CharacterMore({ info, publisher, known }: { info: CharacterInfo, publisher: string, known: Set<string> }) {
    const [allEvents, setAllEvents] = useState(false)
    const { facts, collections } = info
    const events = collections?.events || []
    return (
        <>
            {!!facts?.related.length && (
                <section className="space-y-4">
                    <Heading>Characters</Heading>
                    <div className="flex flex-wrap gap-2">
                        {facts.related.map(r => {
                            const body = <><CharacterFace name={r.name} image={r.image} /><span className="text-sm font-medium">{r.name}</span></>
                            return known.has(`${publisher}:${r.name}`)
                                ? <Link key={r.name} href={`/characters?c=${encodeURIComponent(`${publisher}:${r.name}`)}`} className={CHARACTER_CHIP}>{body}</Link>
                                : <div key={r.name} className="flex items-center gap-3 pl-1 pr-4 py-1 rounded-2xl border border-border bg-card/60">{body}</div>
                        })}
                    </div>
                </section>
            )}
            {events.length > 0 && (
                <section className="space-y-4">
                    <Heading>In collections</Heading>
                    <div className="flex flex-wrap gap-2">
                        {(allEvents ? events : events.slice(0, 15)).map(e => <CollectionChip key={e.id} href={`/reading-lists?id=${e.id}`} name={e.name} count={e.shared} />)}
                        {events.length > 15 && <button onClick={() => setAllEvents(a => !a)} className="text-xs font-bold px-3 py-1.5 rounded-full border border-dashed border-border text-primary">{allEvents ? "Show less" : `Show all ${events.length}`}</button>}
                    </div>
                </section>
            )}
            {([["Also known as", facts?.aliases], ["Teams", facts?.teams], ["Created by", facts?.creators]] as const).map(([label, values]) => !!values?.length && (
                <section key={label} className="space-y-3"><Heading>{label}</Heading><div className="flex flex-wrap gap-2">{values.slice(0, 40).map(v => <Tag key={v}>{v}</Tag>)}</div></section>
            ))}
        </>
    )
}

/** Batcave's "In collections" chip: name and how many issues are shared. */
export function CollectionChip({ href, name, count }: { href: string, name: string, count?: number }) {
    return <Link href={href} title={`${count} issues in common`} className="text-xs px-3 py-1.5 rounded-full bg-muted/60 border border-border hover:border-primary hover:text-primary">{name} <span className="ml-1 text-muted-foreground">{count}</span></Link>
}
