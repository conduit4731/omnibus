// Fork only: state of the Batcave queue (src/lib/batcave-queue.ts) — what is waiting, what Batcave did not have,
// and whether the userscript worker in a Batcave tab is polling.
"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { Loader2, Moon, RotateCcw, Trash2, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Chip, CHIP_ROW } from "@/components/list-cards"
import { seriesHref } from "@/components/series-link"

type Job = { id: string; seriesId: string; series: string; seriesPath: string | null; number: string; isAnnual: boolean; newsId: number | null; status: string; message: string | null; updatedAt: string }
type Status = { counts: Record<string, number>; jobs: Job[]; recent: Job[]; workerSeen: number | null }

const LABEL: Record<string, string> = { QUEUED: "Wartet", NOT_FOUND: "Bei Batcave nicht gefunden", ERROR: "Fehler", DONE: "Geladen" }

function ago(ms: number) {
    const m = Math.round((Date.now() - ms) / 60000)
    return m < 1 ? "gerade eben" : m < 60 ? `vor ${m} Min.` : m < 1440 ? `vor ${Math.round(m / 60)} Std.` : `vor ${Math.round(m / 1440)} Tagen`
}

/** Batcave calls the series something else: paste the address of its page there. */
function LinkSeries({ seriesId, series, onLinked }: { seriesId: string; series: string; onLinked: () => void }) {
    const [url, setUrl] = useState("")
    const [error, setError] = useState<string | null>(null)
    const save = async (e: React.FormEvent) => {
        e.preventDefault()
        const res = await fetch('/api/batcave/status', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'link', seriesId, url }) }).catch(() => null)
        if (res?.ok) return onLinked()
        setError((await res?.json().catch(() => null))?.error || "Omnibus ist nicht erreichbar.")
    }
    return (
        <form onSubmit={save} className="space-y-1">
            <div className="flex gap-2">
                <Input value={url} onChange={e => { setUrl(e.target.value); setError(null) }} aria-label={`Batcave-Adresse für ${series}`} placeholder="Adresse der Serie bei Batcave einfügen" className="h-9 text-sm" />
                <Button type="submit" size="sm" variant="outline" className="h-9" disabled={!url.trim()}>Verknüpfen</Button>
            </div>
            {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
        </form>
    )
}

const SHOWN = 30  // issue chips per series; "2000 AD" alone has 700

export default function BatcavePage() {
    const [data, setData] = useState<Status | null>(null)
    const [error, setError] = useState<string | null>(null)
    const [filter, setFilter] = useState<string | null>(null)  // status, null = all
    const load = useCallback(() => {
        fetch('/api/batcave/status').then(async r => r.ok ? setData(await r.json()) : setError((await r.json().catch(() => ({}))).error || `HTTP ${r.status}`))
    }, [])
    useEffect(() => { load(); const t = setInterval(load, 15000); return () => clearInterval(t) }, [load])
    const act = async (action: string, ids?: string[]) => {
        await fetch('/api/batcave/status', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, ids }) })
        load()
    }

    if (error) return <div className="container mx-auto py-10 px-6 text-destructive">{error}</div>
    if (!data) return <div className="flex justify-center py-20"><Loader2 className="w-8 h-8 animate-spin text-muted-foreground" /></div>

    const workerFresh = data.workerSeen && Date.now() - data.workerSeen < 10 * 60000
    const groups = (status: string) => {
        const m = new Map<string, Job[]>()
        for (const j of data.jobs) if (j.status === status) { const l = m.get(j.seriesId); if (l) l.push(j); else m.set(j.seriesId, [j]) }
        return [...m]
    }
    const issueLabel = (j: Job) => j.isAnnual ? `Annual ${j.number}` : `#${j.number}`

    return (
        <div className="container mx-auto py-10 px-4 sm:px-6 max-w-[1100px] space-y-8">
            <div className="space-y-2">
                <h1 className="text-3xl font-black flex items-center gap-3"><Moon className="w-7 h-7 text-indigo-500" /> Batcave-Warteschlange</h1>
                <p className="text-muted-foreground text-sm max-w-2xl">
                    Hefte, die über den Batcave-Button eingereiht wurden. Geladen werden sie von einem offenen Batcave-Tab mit dem
                    Userscript „Batcave → Omnibus“ („Warteschlange aus Omnibus laden“ an), nacheinander und im Rahmen des Tageslimits.
                </p>
                <p className={workerFresh ? "text-sm text-green-600 dark:text-green-400" : "text-sm text-amber-600 dark:text-amber-400"}>
                    {data.workerSeen ? `Batcave-Tab hat zuletzt ${ago(data.workerSeen)} nach Arbeit gefragt.` : "Noch kein Batcave-Tab hat nach Arbeit gefragt."}
                    {!workerFresh && " Öffne batcave.biz und schalte im Skript-Fenster unter „Warteschlange“ den Schalter „Warteschlange aus Omnibus laden“ ein."}
                </p>
            </div>

            <div className={CHIP_ROW}>
                <Chip active={!filter} onClick={() => setFilter(null)} label="Alle" />
                {Object.keys(LABEL).map(s => <Chip key={s} active={filter === s} onClick={() => setFilter(filter === s ? null : s)} label={LABEL[s]} count={data.counts[s] || 0} />)}
            </div>
            <div className="flex flex-wrap gap-2 empty:hidden">
                {(data.counts.NOT_FOUND || data.counts.ERROR) ? <Button size="sm" variant="outline" onClick={() => act('retry')}><RotateCcw className="w-4 h-4 mr-1.5" /> Fehlgeschlagene erneut</Button> : null}
                {data.counts.DONE ? <Button size="sm" variant="outline" onClick={() => act('clearDone')}><Trash2 className="w-4 h-4 mr-1.5" /> Geladene ausblenden</Button> : null}
            </div>

            {["QUEUED", "NOT_FOUND", "ERROR"].map(status => (!filter || filter === status) && groups(status).length > 0 && (
                <section key={status} className="space-y-3">
                    <h2 className="text-lg font-bold">{LABEL[status]}</h2>
                    {status === "NOT_FOUND" && <p className="text-muted-foreground text-sm max-w-2xl">Heißt die Serie bei Batcave anders? Such sie dort, kopier die Adresse der Serienseite und füg sie hier ein. Das gilt für alle Hefte der Serie, auch für spätere.</p>}
                    <div className="divide-y divide-border rounded-lg border border-border">
                        {groups(status).map(([seriesId, jobs]) => { const series = jobs[0].series; const message = jobs.every(j => j.message === jobs[0].message) ? jobs[0].message : null; return (
                            <div key={seriesId} className="p-3 flex flex-col sm:flex-row sm:items-start gap-2">
                                {jobs[0].seriesPath
                                    ? <Link href={seriesHref(jobs[0].seriesPath)} className="font-semibold sm:w-72 shrink-0 hover:text-primary">{series}</Link>
                                    : <span className="font-semibold sm:w-72 shrink-0">{series}</span>}
                                <div className="flex-1 min-w-0 space-y-2">
                                {status === 'NOT_FOUND' && jobs[0].newsId
                                    ? <p className="text-xs text-muted-foreground">Die <a href={`https://batcave.biz/index.php?newsid=${jobs[0].newsId}`} target="_blank" rel="noreferrer" className="underline hover:text-primary">Serie bei Batcave</a> ist verknüpft, dort {jobs.length === 1 ? 'fehlt dieses Heft' : 'fehlen diese Hefte'}. Falsche Serie? Dann füg die richtige Adresse ein.</p>
                                    : message && status !== 'QUEUED' && <p className="text-xs text-muted-foreground">{message}</p>}
                                <div className="flex flex-wrap gap-1.5">
                                    {jobs.slice(0, SHOWN).map(j => (
                                        <span key={j.id} title={j.message || undefined} className="inline-flex items-center gap-1 text-xs rounded border border-border px-1.5 py-0.5">
                                            {issueLabel(j)}
                                            {j.message && !message && status === 'ERROR' && <span className="text-muted-foreground">· {j.message}</span>}
                                            <button aria-label="Entfernen" className="text-muted-foreground hover:text-destructive" onClick={() => act('remove', [j.id])}><X className="w-3 h-3" /></button>
                                        </span>
                                    ))}
                                    {jobs.length > SHOWN && <span className="text-xs text-muted-foreground py-0.5">und {jobs.length - SHOWN} weitere</span>}
                                </div>
                                {status === "NOT_FOUND" && jobs[0].seriesPath && <LinkSeries seriesId={seriesId} series={series} onLinked={load} />}
                                </div>
                                {status !== 'QUEUED' && <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => act('retry', jobs.map(j => j.id))}>Erneut</Button>}
                            </div>
                        ) })}
                    </div>
                </section>
            ))}

            {filter && !data.counts[filter] && <p className="text-muted-foreground text-sm">Hier ist gerade nichts.</p>}

            {(!filter || filter === 'DONE') && data.recent.length > 0 && (
                <section className="space-y-3">
                    <h2 className="text-lg font-bold">Zuletzt geladen</h2>
                    <ul className="text-sm text-muted-foreground space-y-1">
                        {data.recent.map(j => <li key={j.id}>{j.series} {issueLabel(j)} · {ago(new Date(j.updatedAt).getTime())}{j.message ? ` · ${j.message}` : ''}</li>)}
                    </ul>
                </section>
            )}
        </div>
    )
}
