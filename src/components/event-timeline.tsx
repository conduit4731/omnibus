"use client"

// Fork only: every event in chronological order as a table — years, publisher, era, size, what you own and have
// read, ongoing or ended — with a button that starts or continues reading it (the list's next owned unread issue).
import { useMemo, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { BookOpen, CloudDownload, Loader2, Play } from "lucide-react"
import { useSession } from "next-auth/react"
import { Button } from "@/components/ui/button"
import { AllSources, BatcaveButton, GetComicsButton, RequestIconButton } from "@/components/batcave-button"
import { ConfirmationDialog } from "@/components/ui/confirmation-dialog"
import { useToast } from "@/components/ui/use-toast"
import { FollowStar } from "@/components/follow"
import { Chip, displayName, type ListSummary } from "@/components/list-cards"
import { nextInList } from "@/lib/reading-list-next"
import { ColumnChips, useHiddenColumns } from "@/components/table-columns"
import { requestListItem } from "@/lib/request-list-item"
import { cn } from "@/lib/utils"

export type EventStatus = 'Complete' | 'Ongoing' | 'Ended'
/** Complete = every issue owned; otherwise Ongoing while issues still come out this year or later. */
export function eventStatus(l: Pick<ListSummary, 'itemCount' | 'ownedCount' | 'to'>, year = new Date().getFullYear()): EventStatus {
    if (l.itemCount > 0 && l.ownedCount >= l.itemCount) return 'Complete'
    return (l.to ?? 0) >= year ? 'Ongoing' : 'Ended'
}

/** Chronological: by first year, then last year, then name; lists without years last. */
export function chronological<T extends Pick<ListSummary, 'from' | 'to' | 'name'>>(lists: T[]): T[] {
    return [...lists].sort((a, b) => (a.from ?? 9999) - (b.from ?? 9999) || (a.to ?? 9999) - (b.to ?? 9999) || a.name.localeCompare(b.name))
}

/** Chronological rows grouped under era headers (DC: Golden … Dawn of DC, Marvel: Golden … Modern Marvel, others by
 *  decade); eras sorted by start year, shared names (Golden / Silver / Bronze Age) form one group. */
export function byEra<T extends Pick<ListSummary, 'era' | 'eraStart' | 'from' | 'to' | 'name' | 'publisher'>>(lists: T[]) {
    const groups = new Map<string, { era: string, start: number, rows: T[] }>()
    for (const l of lists) {
        const g = groups.get(l.era) || { era: l.era, start: l.eraStart, rows: [] }
        g.start = Math.min(g.start, l.eraStart); g.rows.push(l)
        groups.set(l.era, g)
    }
    // Star Wars eras read in story order, which the list names carry ("…Complete Reading Order", "…, Part 1: …", "…, Part 4.2: …",
    // then the events) — the publication years of the parts overlap
    const order = (rows: T[]) => rows.every(r => r.publisher === 'Star Wars') ? [...rows].sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true })) : chronological(rows)
    return [...groups.values()].sort((a, b) => a.start - b.start || a.era.localeCompare(b.era)).map(g => ({ ...g, rows: order(g.rows) }))
}

const STATUS_STYLE: Record<EventStatus, string> = { Complete: 'bg-violet-600', Ongoing: 'bg-sky-600', Ended: 'bg-zinc-600' }

export function ReadButton({ l, className = "h-8 w-24 text-xs", suffix = "" }: { l: ListSummary, className?: string, suffix?: string }) {
    const router = useRouter()
    const { toast } = useToast()
    const [busy, setBusy] = useState(false)
    if (l.ownedCount === 0) return <Button size="sm" variant="ghost" className={className} asChild><Link href={`/reading-lists?id=${l.id}`}>Open</Link></Button>
    const go = async () => {
        setBusy(true)
        const d = await fetch(`/api/reading-lists?id=${encodeURIComponent(l.id)}`).then(r => r.ok ? r.json() : null).catch(() => null)
        setBusy(false)
        const { item } = nextInList<any>(d?.items || [])
        if (item?.issue?.filePath) router.push(`/reader?path=${encodeURIComponent(item.issue.filePath)}&series=${encodeURIComponent(item.issue.series.folderPath)}&list=${encodeURIComponent(l.id)}`)
        else toast({ title: displayName(l.name), description: d ? "Nothing left to read that you own." : "Could not load the list." })
    }
    // fixed width (w-24): "Open"/"Start"/"Continue" differ in length and would shift the download buttons beside it
    return (
        <Button size="sm" className={cn("font-bold", className)} disabled={busy} onClick={go}>
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5 mr-1" />}{l.readCount > 0 ? 'Continue' : 'Start'}{suffix}
        </Button>
    )
}

// Request every entry of the lists that has no file yet, one after another (same request as the reading list page).
// only: the entries to take — a character's lists overlap, so its page names each missing issue once and asks before starting
export function RequestMissingButton({ lists, only, title, onDone }: { lists: ListSummary[], only?: string[], title: string, onDone?: () => void }) {
    const { toast } = useToast()
    const [progress, setProgress] = useState<string | null>(null)
    const [ask, setAsk] = useState<{ source?: 'getcomics' } | null>(null)
    const missing = only ? only.length : lists.reduce((n, l) => n + l.itemCount - l.ownedCount, 0)
    if (missing <= 0) return null
    const go = async (directSource?: 'getcomics') => {
        setProgress('…')
        const wanted = only && new Set(only)
        const items: any[] = []
        for (const l of lists) {
            const d = await fetch(`/api/reading-lists?id=${encodeURIComponent(l.id)}`).then(r => r.ok ? r.json() : null).catch(() => null)
            items.push(...(d?.items || []).filter((i: any) => !i.issue?.filePath && (!wanted || wanted.has(i.id))))
        }
        let ok = 0
        for (const [n, item] of items.entries()) {
            setProgress(`${n + 1}/${items.length}`)
            try { await requestListItem(item, null, directSource); ok++ } catch { /* counted as failed */ }
            await new Promise(res => setTimeout(res, 300))
        }
        setProgress(null)
        toast({ title, description: `Requested ${ok} of ${items.length} missing issues.` })
        onDone?.()
    }
    const press = (source?: 'getcomics') => only ? setAsk({ source }) : go(source)
    return (
        <>
            <RequestIconButton title={progress ? `Anfragen ${progress}` : `Die ${missing} fehlenden anfragen (Usenet)`} busy={progress !== null} onClick={() => press()} />
            <GetComicsButton title={`Die ${missing} fehlenden über GetComics`} disabled={progress !== null} onClick={() => press('getcomics')} />
            <ConfirmationDialog isOpen={ask !== null} variant="default" onClose={() => setAsk(null)} confirmText="Request all"
                title={`Request ${missing} issues?`} description={`Every missing issue of ${title} is requested${ask?.source ? ' from GetComics' : ''}, one after another. Keep this page open until it is done.`}
                onConfirm={() => { const a = ask; setAsk(null); go(a?.source) }} />
        </>
    )
}

export function EventTimeline({ events, noun = "event" }: { events: ListSummary[], noun?: string }) {
    const { data: session } = useSession()
    const canRequest = (session?.user as any)?.role === 'ADMIN' || !!(session?.user as any)?.canRequest
    const [requested, setRequested] = useState<Set<string>>(new Set())
    const [ownedOnly, setOwnedOnly] = useState(false)
    const columns = useHiddenColumns("timeline")
    const publisher = 'All' // the events page filters by publisher; era headers name them under "All"
    const rows = useMemo(() => events.filter(e => !ownedOnly || e.ownedCount > 0), [events, ownedOnly])
    const groups = useMemo(() => byEra(rows), [rows])

    return (
        <div className="space-y-3 @container">
            {/* by the room the table has, not the screen: beside a side column a tablet is as narrow as a phone. Narrow = name and status only */}
            <div className="flex flex-wrap items-center gap-3">
                <Chip active={ownedOnly} onClick={() => setOwnedOnly(o => !o)} label="Only with owned issues" count={events.filter(e => e.ownedCount > 0).length} />
                <span className="hidden @4xl:inline text-xs text-muted-foreground">{rows.length} {noun}s · years of their issues · owned and read from your library</span>
            </div>
            <ColumnChips className="hidden @4xl:flex" {...columns} cols={[["years", "Years"], ["publisher", "Publisher", "hidden @6xl:inline-block"], ["era", "Era", "hidden @6xl:inline-block"], ["issues", "Issues"], ["owned", "Owned"], ["read", "Read"], ["status", "Status"]]} />
            <div data-hide={columns.hidden.join(" ")} className="rounded-xl border border-border bg-background/80 overflow-x-auto px-2 sm:px-3">
                        <table className="w-full text-sm">
                            <thead className="text-xs text-muted-foreground uppercase sticky top-0 bg-background">
                                <tr className="border-b border-border text-left">
                                    <th data-col="years" className="py-2 pr-3 hidden @4xl:table-cell">Years</th><th className="py-2 pr-3">{noun}</th>
                                    <th data-col="publisher" className="py-2 pr-3 hidden @6xl:table-cell">Publisher</th><th data-col="era" className="py-2 pr-3 hidden @6xl:table-cell">Era</th>
                                    <th data-col="issues" className="py-2 pr-3 text-right hidden @4xl:table-cell">Issues</th><th data-col="owned" className="py-2 pr-3 w-40 hidden @4xl:table-cell">Owned</th>
                                    <th data-col="read" className="py-2 pr-3 text-right hidden @4xl:table-cell">Read</th><th data-col="status" className="py-2 @4xl:pr-3 max-@4xl:text-right">Status</th><th className="py-2 hidden @4xl:table-cell" />
                                </tr>
                            </thead>
                            {groups.map(g => (
                            <tbody key={g.era} className="divide-y divide-border">
                                <tr className="bg-muted/60">
                                    <td colSpan={9} className="py-1.5 px-2 text-xs font-black uppercase tracking-widest text-primary">
                                        {g.era} <span className="text-muted-foreground font-bold normal-case tracking-normal">· {g.start > 0 ? `from ${g.start}` : 'earliest'} · {g.rows.length} {g.rows.length === 1 ? noun : `${noun}s`}{publisher === 'All' ? ` · ${[...new Set(g.rows.map(x => x.publisher))].join(', ')}` : ''}</span>
                                    </td>
                                </tr>
                                {g.rows.map(l => {
                                    const st = eventStatus(l)
                                    const pct = l.itemCount ? Math.round(100 * l.ownedCount / l.itemCount) : 0
                                    return (
                                        <tr key={l.id} className="hover:bg-muted/40">
                                            <td data-col="years" className="py-2 pr-3 hidden @4xl:table-cell whitespace-nowrap text-muted-foreground font-mono text-xs">{l.from ? (l.to && l.to !== l.from ? `${l.from}–${l.to}` : l.from) : '–'}</td>
                                            <td className="py-1 pr-3 font-bold"><div className="flex items-center gap-1">
                                                <FollowStar listIds={[l.id]} name={displayName(l.name)} className="-ml-2" />
                                                <Link href={`/reading-lists?id=${l.id}`} prefetch={false} className="hover:text-primary py-2 min-w-0 break-words">{displayName(l.name)}</Link>
                                            </div></td>
                                            <td data-col="publisher" className="py-2 pr-3 hidden @6xl:table-cell text-muted-foreground">{l.publisher}</td>
                                            <td data-col="era" className="py-2 pr-3 hidden @6xl:table-cell text-muted-foreground">{l.era}</td>
                                            <td data-col="issues" className="py-2 pr-3 text-right hidden @4xl:table-cell">{l.itemCount}</td>
                                            <td data-col="owned" className="py-2 pr-3 hidden @4xl:table-cell">
                                                <div className="flex items-center gap-2">
                                                    <div className="flex-1 h-1.5 rounded-full bg-muted overflow-hidden"><div className="h-full bg-emerald-500" style={{ width: `${pct}%` }} /></div>
                                                    <span className="text-xs text-muted-foreground w-16 text-right">{l.ownedCount}/{l.itemCount}</span>
                                                </div>
                                            </td>
                                            <td data-col="read" className="py-2 pr-3 text-right hidden @4xl:table-cell">{l.readCount > 0 ? <span className="inline-flex items-center gap-1"><BookOpen className="w-3 h-3" />{l.readCount}</span> : '–'}</td>
                                            <td data-col="status" className="py-2 @4xl:pr-3 max-@4xl:text-right whitespace-nowrap"><span className="@4xl:hidden mr-2 text-xs text-muted-foreground">{l.ownedCount}/{l.itemCount}</span><span className={cn("text-[10px] font-black uppercase tracking-wider text-white px-1.5 py-0.5 rounded", STATUS_STYLE[st])}>{st}</span></td>
                                            <td className="py-2 text-right whitespace-nowrap hidden @4xl:table-cell">
                                                <div className="inline-flex items-center gap-3">
                                                    {l.ownedCount < l.itemCount && (
                                                        <AllSources>
                                                            {canRequest && !requested.has(l.id) && <RequestMissingButton lists={[l]} title={displayName(l.name)} onDone={() => setRequested(prev => new Set(prev).add(l.id))} />}
                                                            <BatcaveButton title={`Die ${l.itemCount - l.ownedCount} fehlenden über Batcave`} body={{ readingListId: l.id }} />
                                                        </AllSources>
                                                    )}
                                                    <ReadButton l={l} />
                                                </div>
                                            </td>
                                        </tr>
                                    )
                                })}
                            </tbody>
                            ))}
                        </table>
            </div>
        </div>
    )
}
