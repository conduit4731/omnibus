"use client"

// Fork only: the series page in Batcave's layout — rating box, Description tab, cover tiles.
// Kept out of src/app/library/series/page.tsx so the weekly upstream merge touches as little fork code as possible.
import type { ReactNode, SyntheticEvent } from "react"
import { useState } from "react"
import Link from "next/link"
import { Check, CheckSquare, Square, Star } from "lucide-react"
import { CharacterChip } from "@/components/character-portrait"
import { CollectionChip, Heading } from "@/components/character-details"
import { SeriesLink } from "@/components/series-link"
import type { SeriesListRef } from "@/components/series-issue-extras"
import { deDate } from "@/lib/date-de"
import { cn } from "@/lib/utils"
import { COVER_GRID_WIDTH, coverSrc } from "@/lib/utils/cover-url"

/** Big average, five stars (a click rates), number of votes. */
export function RatingBox({ avg, total, mine, onRate }: { avg: number | string, total: number, mine: number, onRate: (stars: number) => void }) {
    return (
        <div className="rounded-xl border border-border p-2 lg:p-3 text-center space-y-1">
            <p className="text-2xl lg:text-4xl font-black">{total ? avg : "–"}</p>
            <div className="flex justify-center gap-0.5" role="radiogroup" aria-label="Your rating">
                {[1, 2, 3, 4, 5].map(star => (
                    <button key={star} type="button" role="radio" aria-checked={mine === star} aria-label={`${star} star${star > 1 ? 's' : ''}`} onClick={() => onRate(star)}>
                        <Star className={cn("w-5 h-5 transition-colors", (mine || Math.round(Number(avg))) >= star ? 'fill-yellow-500 text-yellow-500' : 'text-muted-foreground hover:text-yellow-500')} />
                    </button>
                ))}
            </div>
            <p className="text-[11px] uppercase text-muted-foreground">{total} vote{total === 1 ? '' : 's'}</p>
        </div>
    )
}

export type RelatedSeries = { id: string, name: string, year: number, publisher: string | null, folderPath: string, coverUrl: string | null }

function Chips({ title, field, values }: { title: string, field: string, values: string[] }) {
    if (!values.length) return null
    return (
        <section className="space-y-4">
            <Heading>{title}</Heading>
            <div className="flex flex-wrap gap-2">
                {values.map(v => <Link key={v} href={`/library?q=${encodeURIComponent(`${field}:"${v}"`)}`} className="text-xs px-3 py-1.5 rounded-full bg-muted/60 border border-border hover:border-primary hover:text-primary">{v}</Link>)}
            </div>
        </section>
    )
}

// ComicVine calls everything a "concept": events, imprints, awards, "Boxing", "Silent Issue". Only these are genres.
const CV_GENRES = new Set(['super-hero', 'superhero', 'science fiction', 'horror', 'fantasy', 'action', 'adventure', 'crime', 'humor', 'comedy', 'black comedy', 'war', 'western',
    'historical', 'romance', 'espionage', 'mystery', 'thriller', 'drama', 'martial arts', 'supernatural', 'sword and sorcery', 'alternate reality', 'time travel', 'anthology', 'adult'])
/** The genres to show: other providers' lists are genres already. */
export const shownGenres = (genres: string[], source: string) => source === 'COMICVINE' ? genres.filter(g => CV_GENRES.has(g.toLowerCase())) : genres

const LONG = 2500  // characters of HTML
/** A provider's text; a long one (whole wiki pages with tables) starts folded. Tables scroll sideways on a phone. */
function Prose({ html, className }: { html: string, className?: string }) {
    const [full, setFull] = useState(false)
    const folded = html.length > LONG && !full
    return (
        <div className="space-y-3">
            <div className={cn("prose dark:prose-invert max-w-none break-words [&_table]:block [&_table]:overflow-x-auto [&_table]:text-sm [&_th]:whitespace-nowrap [&_td]:min-w-20", className, folded && "max-h-72 overflow-hidden [mask-image:linear-gradient(#000_65%,transparent)]")} dangerouslySetInnerHTML={{ __html: html }} />
            {html.length > LONG && <button type="button" aria-expanded={full} onClick={() => setFull(f => !f)} className="text-sm font-bold text-primary hover:underline">{full ? "Show less" : "Read more"}</button>}
        </div>
    )
}

/** Synopsis, genres, characters, collections, related series: Batcave's Description tab. `issue` = the selected issue's own synopsis. */
export function SeriesDescription({ description, issue, genres, characters, publisher, lists, related, storyArcs, teams, locations }: {
    description: string | null, issue: { name: string, description?: string | null } | null, genres: string[], characters: string[], publisher: string | null,
    lists: SeriesListRef[], related: RelatedSeries[], storyArcs: string[], teams: string[], locations: string[],
}) {
    const [all, setAll] = useState(false)
    // Characters with a page of their own (a reading order here) link to it and come first
    const pages = new Map(lists.filter(l => l.category === 'Characters').map(l => [l.name, l.href]))
    const people = [...characters.filter(c => pages.has(c)), ...[...pages.keys()].filter(c => !characters.includes(c)), ...characters.filter(c => !pages.has(c))]
    const collections = lists.filter(l => l.category !== 'Characters')
    return (
        <>
            {description ? <Prose key={description} html={description} />
                : !issue?.description && <p className="italic text-muted-foreground">No synopsis available.</p>}
            {issue?.description && (
                <section className="space-y-3">
                    <Heading>{issue.name}</Heading>
                    <Prose key={issue.description} html={issue.description} className="prose-sm" />
                </section>
            )}
            {genres.length > 0 && <div className="flex flex-wrap gap-2 border-y border-border py-4">{genres.slice(0, 8).map(g => <span key={g} className="text-sm px-3 py-1 rounded-full bg-muted">{g}</span>)}</div>}
            {people.length > 0 && (
                <section className="space-y-4">
                    <Heading>Characters</Heading>
                    <div className="flex flex-wrap gap-2">
                        {(all ? people : people.slice(0, 20)).map(c => <CharacterChip key={c} name={c} publisher={publisher} href={pages.get(c) || `/library?q=${encodeURIComponent(`character:"${c}"`)}`} />)}
                        {people.length > 20 && <button onClick={() => setAll(a => !a)} className="text-sm font-bold px-4 rounded-2xl border border-dashed border-border text-primary">{all ? "Show less" : `Show all ${people.length}`}</button>}
                    </div>
                </section>
            )}
            {collections.length > 0 && (
                <section className="space-y-4">
                    <Heading>In collections</Heading>
                    <div className="flex flex-wrap gap-2">{collections.map(l => <CollectionChip key={l.id} href={l.href} name={l.name} count={l.issueCount} />)}</div>
                </section>
            )}
            <Chips title="Story arcs" field="arc" values={storyArcs} />
            <Chips title="Teams" field="team" values={teams} />
            <Chips title="Locations" field="location" values={locations} />
            {related.length > 0 && (
                <section className="space-y-4">
                    <Heading>Related</Heading>
                    <div className="grid grid-cols-3 md:grid-cols-5 lg:grid-cols-7 gap-3">
                        {related.map(r => (
                            <SeriesLink key={r.id} folderPath={r.folderPath} className="block min-w-0 space-y-1.5">
                                <span className="block aspect-[2/3] rounded-lg overflow-hidden bg-muted">{r.coverUrl && <img src={coverSrc(r.coverUrl, COVER_GRID_WIDTH)} alt="" loading="lazy" decoding="async" className="w-full h-full object-cover" />}</span>
                                <span className="block text-sm font-bold leading-tight line-clamp-2">{r.name} ({r.year})</span>
                                <span className="block text-xs text-muted-foreground truncate">{r.publisher}</span>
                            </SeriesLink>
                        ))}
                    </div>
                </section>
            )}
        </>
    )
}

export const COVER_TILES = "grid grid-cols-3 sm:grid-cols-4 xl:grid-cols-6 gap-x-3 gap-y-5"

type TileIssue = { id: string, name: string, parsedNum: number | null, isAnnual?: boolean, releaseDate?: string | null, coverUrl?: string | null, isRead?: boolean, readProgress?: number }
/** One issue as Batcave shows it: cover, "#26", date. A click opens the reader (href) or selects it (onSelect). */
export function IssueTile({ issue, cover, onCoverError, href, selected, onSelect, children }: {
    issue: TileIssue, cover?: string | null, onCoverError?: (e: SyntheticEvent<HTMLImageElement>) => void, href?: string, selected?: boolean, onSelect?: () => void, children?: ReactNode,
}) {
    const read = issue.isRead || (issue.readProgress || 0) >= 100
    const label = issue.parsedNum === null ? issue.name : `${issue.isAnnual ? "Annual " : ""}#${issue.parsedNum}`
    const body = <>
        <span className={cn("relative block aspect-[2/3] rounded-lg overflow-hidden bg-muted", selected && "ring-4 ring-primary", !href && !onSelect && "grayscale opacity-70")}>
            {(issue.coverUrl || cover) && <img src={coverSrc((issue.coverUrl || cover)!, COVER_GRID_WIDTH)} onError={onCoverError} alt="" loading="lazy" decoding="async" className={cn("w-full h-full object-cover", read && "opacity-60")} />}
            {read && <span className="absolute top-1.5 right-1.5 rounded-full bg-green-600 p-1 text-white" title="Read"><Check className="w-3 h-3" /></span>}
            {selected !== undefined && <span className="absolute top-1.5 left-1.5 rounded bg-black/60 p-1 text-white">{selected ? <CheckSquare className="w-4 h-4 text-primary" /> : <Square className="w-4 h-4" />}</span>}
            {!read && !!issue.readProgress && <span className="absolute inset-x-0 bottom-0 h-1.5 bg-black/50"><span className="block h-full bg-primary" style={{ width: `${issue.readProgress}%` }} /></span>}
        </span>
        <span className="block text-sm font-bold leading-tight line-clamp-2">{label}</span>
        <span className="block text-xs text-muted-foreground">{issue.releaseDate ? deDate(issue.releaseDate) : "\u00a0"}</span>
    </>
    const cls = "block w-full space-y-1 text-left hover:text-primary"
    return (
        <div className="min-w-0 space-y-2" title={issue.name}>
            {onSelect ? <button type="button" aria-pressed={selected} onClick={onSelect} className={cls}>{body}</button> : href ? <Link href={href} prefetch={false} className={cls}>{body}</Link> : <div className="space-y-1">{body}</div>}
            {children}
        </div>
    )
}
