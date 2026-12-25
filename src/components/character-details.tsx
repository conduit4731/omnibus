// Fork only: Batcave's character page — hero card (portrait, facts, powers) and the Description / Metadata tabs.
"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { BatcaveButton } from "@/components/batcave-button"
import { SeriesLink } from "@/components/series-link"
import type { CharacterFacts, CharacterGuide, CharacterSeries } from "@/lib/character-info"

type Collections = { series: CharacterSeries[], events: { id: string, name: string, shared: number }[], guide: CharacterGuide | null }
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
        fetch(url).then(r => r.ok ? r.json() : null).catch(() => null).then(d => set({ collections: d || { series: [], events: [], guide: null } }))
        fetch(`${url}&facts=1`).then(r => r.json()).catch(() => ({ error: "Omnibus is not answering right now." })).then(d => set({ facts: d.facts ?? null, factsError: d.error || null }))
        return () => { current = false }
    }, [name, publisher, version])
    return info
}

export const Tag = ({ children }: { children: React.ReactNode }) => <span className="inline-block text-xs px-3 py-1 rounded-full bg-muted/60 border border-border">{children}</span>

function Heading({ children }: { children: React.ReactNode }) {
    return <h2 className="text-sm font-bold uppercase tracking-wide text-muted-foreground border-b border-border pb-3">{children}</h2>
}

export function CharacterFactsRow({ facts, fallback }: { facts: Pick<CharacterFacts, 'realName' | 'firstAppearance'> & { appearances?: number } | null | undefined, fallback: [string, React.ReactNode][] }) {
    const rows: [string, React.ReactNode][] = [
        ...(facts?.realName ? [["Real name", facts.realName] as [string, string]] : []),
        ...(facts?.firstAppearance ? [["First appearance", facts.firstAppearance] as [string, string]] : []),
        ...(facts?.appearances ? [["Appearances", facts.appearances.toLocaleString("en")] as [string, string]] : []),
        ...fallback,
    ]
    return (
        <dl className="flex flex-wrap gap-x-6 gap-y-3 text-sm">
            {rows.map(([label, value]) => <div key={label}><dt className="text-xs uppercase text-muted-foreground">{label}</dt><dd className="font-bold">{value}</dd></div>)}
        </dl>
    )
}

export function CharacterDescription({ info, publisher, known }: { info: CharacterInfo, publisher: string, known: Set<string> }) {
    const [full, setFull] = useState(false)
    const [allEvents, setAllEvents] = useState(false)
    const { facts, factsError, collections } = info
    const events = collections?.events || []
    const guide = collections?.guide
    return (
        <>
            {guide && <div className="prose prose-sm dark:prose-invert max-w-4xl" dangerouslySetInnerHTML={{ __html: guide.description }} />}
            {guide ? null : facts === undefined ? <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="w-4 h-4 animate-spin" /> Loading the biography from ComicVine…</p>
                : facts?.description || facts?.deck ? (
                    <div className="space-y-3 max-w-4xl">
                        {facts.deck && <p className="leading-relaxed">{facts.deck}</p>}
                        {facts.description && <>
                            {full && <div className="prose prose-sm dark:prose-invert max-w-none" dangerouslySetInnerHTML={{ __html: facts.description }} />}
                            <button aria-expanded={full} onClick={() => setFull(f => !f)} className="text-sm font-bold text-primary hover:underline">{full ? "Show less" : "Read full biography"}</button>
                        </>}
                    </div>
                ) : <p className="italic text-sm text-muted-foreground">{factsError || "ComicVine has no description of this character."}</p>}
            {!!facts?.related.length && (
                <section className="space-y-4">
                    <Heading>Characters</Heading>
                    <div className="flex flex-wrap gap-2">
                        {facts.related.map(r => {
                            const body = <>
                                {r.image ? <img src={r.image} alt="" loading="lazy" className="w-10 h-10 rounded-full object-cover object-top" /> : <span className="w-10 h-10 rounded-full bg-muted flex items-center justify-center text-xs font-bold text-muted-foreground">{r.name[0]}</span>}
                                <span className="text-sm font-medium">{r.name}</span>
                            </>
                            const cls = "flex items-center gap-3 pl-1 pr-4 py-1 rounded-2xl border border-border bg-card/60"
                            return known.has(`${publisher}:${r.name}`)
                                ? <Link key={r.name} href={`/characters?c=${encodeURIComponent(`${publisher}:${r.name}`)}`} className={`${cls} hover:border-primary hover:text-primary`}>{body}</Link>
                                : <div key={r.name} className={cls}>{body}</div>
                        })}
                    </div>
                </section>
            )}
            {events.length > 0 && (
                <section className="space-y-4">
                    <Heading>In collections</Heading>
                    <div className="flex flex-wrap gap-2">
                        {(allEvents ? events : events.slice(0, 15)).map(e => (
                            <Link key={e.id} href={`/reading-lists?id=${e.id}`} className="text-xs px-3 py-1.5 rounded-full bg-muted/60 border border-border hover:border-primary hover:text-primary" title={`${e.shared} issues in common`}>
                                {e.name} <span className="ml-1 text-muted-foreground">{e.shared}</span>
                            </Link>
                        ))}
                        {events.length > 15 && <button onClick={() => setAllEvents(a => !a)} className="text-xs font-bold px-3 py-1.5 rounded-full border border-dashed border-border text-primary">{allEvents ? "Show less" : `Show all ${events.length}`}</button>}
                    </div>
                </section>
            )}
        </>
    )
}

export function CharacterMetadata({ info }: { info: CharacterInfo }) {
    const [all, setAll] = useState(false)
    const { facts, collections } = info
    if (!collections) return <Loader2 className="w-6 h-6 animate-spin text-primary mx-auto" />
    const { series } = collections
    return (
        <>
            {([["Also known as", facts?.aliases], ["Teams", facts?.teams], ["Created by", facts?.creators]] as const).map(([label, values]) => !!values?.length && (
                <section key={label} className="space-y-3"><Heading>{label}</Heading><div className="flex flex-wrap gap-2">{values.slice(0, 40).map(v => <Tag key={v}>{v}</Tag>)}</div></section>
            ))}
            <section className="space-y-3">
                <Heading>Main character in ({series.length})</Heading>
                <ul className="divide-y divide-border">
                    {(all ? series : series.slice(0, 30)).map(s => (
                        <li key={s.name} className="flex items-center gap-3 py-2 text-sm">
                            <SeriesLink folderPath={s.folderPath} className="font-medium truncate flex-1 min-w-0">{s.name}</SeriesLink>
                            {s.status && <span className="hidden md:inline text-[10px] uppercase font-bold text-muted-foreground">{/ended|completed|cancel/i.test(s.status) ? "Ended" : "Ongoing"}</span>}
                            <div className="hidden sm:block h-1.5 w-28 rounded-full bg-muted overflow-hidden"><div className="h-full bg-emerald-500" style={{ width: `${Math.round(100 * s.owned / s.total)}%` }} /></div>
                            <span className="text-xs text-muted-foreground w-24 text-right">{s.owned} of {s.total} owned</span>
                            <span className="w-10 flex justify-end">{s.owned < s.total && <BatcaveButton title={`Die ${s.total - s.owned} fehlenden über Batcave`} body={{ listItemIds: s.missingIds }} />}</span>
                        </li>
                    ))}
                </ul>
                {series.length > 30 && <Button variant="ghost" size="sm" className="w-full text-xs font-bold" onClick={() => setAll(a => !a)}>{all ? "Show less" : `Show all ${series.length} series`}</Button>}
            </section>
        </>
    )
}
