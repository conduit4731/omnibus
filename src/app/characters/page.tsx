// Fork only: Batcave-style character index built from the character reading lists (A–Z, publisher, portraits).
"use client"

import { Suspense, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { Loader2, Plus, RefreshCw, Search, Star, User } from "lucide-react"
import { useSession } from "next-auth/react"
import { Input } from "@/components/ui/input"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Chip, type ListSummary, ListCard, useStoredView, ViewToggle } from "@/components/list-cards"
import { PageTabs } from "@/components/page-tabs"
import { AllSources, BatcaveButton } from "@/components/batcave-button"
import { SIDE_BUTTON, SideFacts, SideProgress } from "@/components/side-column"
import { CharacterDescription, CharacterMetadata, useCharacterInfo } from "@/components/character-details"
import { byEra, chronological, EventTimeline, ReadButton, RequestMissingButton } from "@/components/event-timeline"

type Character = { key: string, name: string, publisher: string, lists: ListSummary[], issues: number, owned: number, read: number }

// ComicVine allows ~200 requests an hour: fetch portraits one at a time, only for cards on screen
let queue: Promise<unknown> = Promise.resolve()
const portraits = new Map<string, Promise<string | null>>()
function portrait(name: string, publisher: string) {
    const key = `${publisher}:${name}`
    if (!portraits.has(key)) {
        const p = queue.then(() => fetch(`/api/characters/portrait?name=${encodeURIComponent(name)}&publisher=${encodeURIComponent(publisher)}`)
            .then(r => r.ok ? r.json() : { url: null }).then(d => d.url as string | null).catch(() => null))
        queue = p
        portraits.set(key, p)
    }
    return portraits.get(key)!
}

function Portrait({ c, className }: { c: Character, className: string }) {
    const ref = useRef<HTMLDivElement>(null)
    const [url, setUrl] = useState<string | null | undefined>(undefined)
    useEffect(() => {
        const el = ref.current
        if (!el) return
        const io = new IntersectionObserver(([e]) => {
            if (e.isIntersecting) { io.disconnect(); portrait(c.name, c.publisher).then(setUrl) }
        }, { rootMargin: "300px" })
        io.observe(el)
        return () => io.disconnect()
    }, [c.name, c.publisher])
    const fallback = c.lists.find(l => l.covers[0])?.covers[0]
    const src = url || (url === null ? fallback : undefined)
    return (
        <div ref={ref} className={`bg-muted overflow-hidden ${className}`}>
            {src ? <img src={src} alt={c.name} className="w-full h-full object-cover object-top" />
                : <div className="w-full h-full flex items-center justify-center"><User className="w-10 h-10 text-muted-foreground/30" /></div>}
        </div>
    )
}

// Admin: pick one of ComicVine's matches, paste an image URL, or go back to the automatic pick
type Candidate = { id: number, appearances: number, name: string, publisher: string | null, deck: string | null, url: string }
function PortraitEditor({ c, onChanged }: { c: Character, onChanged: () => void }) {
    const [open, setOpen] = useState(false)
    const [candidates, setCandidates] = useState<Candidate[] | null>(null)
    const [error, setError] = useState<string | null>(null)
    const [url, setUrl] = useState("")
    const [saving, setSaving] = useState(false)
    useEffect(() => {
        if (!open || candidates) return
        fetch(`/api/characters/portrait?name=${encodeURIComponent(c.name)}&publisher=${encodeURIComponent(c.publisher)}&candidates=1`)
            .then(r => r.json()).then(d => { setCandidates(d.candidates || []); setError(d.error || null) }).catch(() => setError("ComicVine is not answering right now."))
    }, [open, candidates, c.name, c.publisher])
    const save = async (value: string) => {
        setSaving(true)
        const res = await fetch('/api/characters/portrait', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: c.name, publisher: c.publisher, url: value }) })
        const d = await res.json().catch(() => ({}))
        setSaving(false)
        if (!res.ok) { setError(d.error || 'Could not save.'); return }
        portraits.set(`${c.publisher}:${c.name}`, value ? Promise.resolve(value) : fetch(`/api/characters/portrait?name=${encodeURIComponent(c.name)}&publisher=${encodeURIComponent(c.publisher)}`).then(r => r.json()).then(d => d.url ?? null).catch(() => null))
        setOpen(false); onChanged()
    }
    return (
        <>
            <Button variant="secondary" className={SIDE_BUTTON} onClick={() => setOpen(true)}><User className="w-4 h-4 mr-2" /> Change portrait</Button>
            <Dialog open={open} onOpenChange={setOpen}>
                <DialogContent className="sm:max-w-2xl w-[95%] max-h-[85vh] overflow-y-auto bg-background border-border">
                    <DialogHeader>
                        <DialogTitle>Portrait for {c.name}</DialogTitle>
                        <DialogDescription>Pick ComicVine's match, or paste an image URL.</DialogDescription>
                    </DialogHeader>
                    {error && <p className="text-sm text-destructive">{error}</p>}
                    {candidates === null ? <div className="flex justify-center py-8"><Loader2 className="w-6 h-6 animate-spin text-primary" /></div>
                        : candidates.length === 0 ? <p className="text-sm text-muted-foreground">ComicVine has no pictures for this name.</p> : (
                        <div className="grid grid-cols-3 sm:grid-cols-5 gap-3">
                            {candidates.map(k => (
                                <button key={k.url} disabled={saving} onClick={() => save(k.url)} className="text-left space-y-1 group" title={k.deck || k.name}>
                                    <img src={k.url} alt="" className="w-full aspect-[2/3] object-cover object-top rounded-md border border-border group-hover:ring-2 group-hover:ring-primary" />
                                    <p className="text-[11px] font-bold leading-tight line-clamp-2">{k.name}</p>
                                    <p className="text-[10px] text-muted-foreground line-clamp-1">{k.publisher || '–'}</p>
                                </button>
                            ))}
                        </div>
                    )}
                    <div className="flex gap-2 pt-2">
                        <Input placeholder="https://… image URL" value={url} onChange={e => setUrl(e.target.value)} />
                        <Button disabled={saving || !url.trim()} onClick={() => save(url.trim())}>Use URL</Button>
                    </div>
                    <Button variant="ghost" size="sm" className="self-start text-muted-foreground" disabled={saving} onClick={() => save('')}>Reset to automatic</Button>
                </DialogContent>
            </Dialog>
        </>
    )
}

// Starts the server's background job for a character and waits for its result
async function runCharacterJob(body: { name: string, publisher: string, cvCharacterId?: number }): Promise<{ total?: number, error?: string }> {
    const res = await fetch('/api/batcave/character', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null)
    if (!res?.ok) return { error: (await res?.json().catch(() => null))?.error || "Omnibus is not answering right now." }
    for (let misses = 0; misses < 5;) {
        await new Promise(r => setTimeout(r, 3000))
        const job = await fetch(`/api/batcave/character?name=${encodeURIComponent(body.name)}&publisher=${encodeURIComponent(body.publisher)}`).then(r => r.ok ? r.json() : null).catch(() => null)
        if (!job) { misses++; continue }
        misses = 0
        if (job.state === 'running') continue
        return job.state === 'done' ? { total: job.total } : { error: job.error || "Omnibus was restarted. Please try again." }
    }
    return { error: "Omnibus is not answering. Check the Characters page in a few minutes." }
}

// Admin: look for new issues now instead of waiting for the weekly check
function UpdateCharacter({ c, onUpdated }: { c: Character, onUpdated: () => void }) {
    const [busy, setBusy] = useState(false)
    const [message, setMessage] = useState<string | null>(null)
    const run = async () => {
        setBusy(true); setMessage("Asking ComicVine. This can take a few minutes.")
        const { total, error } = await runCharacterJob({ name: c.name, publisher: c.publisher })
        setBusy(false); setMessage(error || (total ? `${total} new issues listed.` : "Already up to date."))
        if (!error) onUpdated()
    }
    return (
        <>
            <Button variant="secondary" className={SIDE_BUTTON} disabled={busy} onClick={run} title="Runs by itself once a week">
                {busy ? <Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> : <RefreshCw className="w-4 h-4 mr-1.5" />} Check for new issues
            </Button>
            {message && <p role="status" className="text-xs text-center text-muted-foreground">{message}</p>}
        </>
    )
}

// Admin: a character the catalog lacks. ComicVine search → a list of every issue it appears in, built in the background
function AddCharacter({ onAdded }: { onAdded: () => void }) {
    const [open, setOpen] = useState(false)
    const [name, setName] = useState("")
    const [candidates, setCandidates] = useState<Candidate[] | null>(null)
    const [busy, setBusy] = useState(false)
    const [message, setMessage] = useState<string | null>(null)
    const search = async () => {
        setBusy(true); setMessage(null); setCandidates(null)
        const d = await fetch(`/api/characters/portrait?name=${encodeURIComponent(name.trim())}&candidates=1`).then(r => r.json()).catch(() => ({ error: "ComicVine is not answering right now." }))
        setBusy(false); setCandidates(d.candidates || null); setMessage(d.error || null)
    }
    const add = async (k: Candidate) => {
        setBusy(true); setMessage(`Adding ${k.name}: reading ${k.appearances || 'all'} appearances from ComicVine. This can take a few minutes; you can close this window.`)
        const { total, error } = await runCharacterJob({ name: k.name, publisher: k.publisher || '', cvCharacterId: k.id })
        setBusy(false); setMessage(error || `${k.name} added with ${total} issues.`)
        if (!error) onAdded()
    }
    return (
        <>
            <Button size="sm" className="font-bold" onClick={() => setOpen(true)}><Plus className="w-4 h-4 mr-1.5" /> Add character</Button>
            <Dialog open={open} onOpenChange={setOpen}>
                <DialogContent className="sm:max-w-2xl w-[95%] max-h-[85vh] overflow-y-auto bg-background border-border">
                    <DialogHeader>
                        <DialogTitle>Add a character</DialogTitle>
                        <DialogDescription>Lists every issue ComicVine names the character in, cameos and collected editions included. For a curated order, use the userscript&apos;s button on comicbookreadingorders.com.</DialogDescription>
                    </DialogHeader>
                    <form className="flex gap-2" onSubmit={e => { e.preventDefault(); if (name.trim() && !busy) search() }}>
                        <Input autoFocus aria-label="Character name" placeholder="Doctor Doom" value={name} onChange={e => setName(e.target.value)} />
                        <Button type="submit" disabled={busy || !name.trim()}>{busy ? <Loader2 className="w-4 h-4 animate-spin" /> : "Search"}</Button>
                    </form>
                    {message && <p role="status" className="text-sm">{message}</p>}
                    {candidates?.length === 0 && <p className="text-sm text-muted-foreground">ComicVine has no character by this name.</p>}
                    <div className="grid grid-cols-3 sm:grid-cols-5 gap-3">
                        {candidates?.map(k => (
                            <button key={k.id} disabled={busy || !k.publisher} onClick={() => add(k)} className="text-left space-y-1 group disabled:opacity-50" title={k.deck || k.name}>
                                <img src={k.url} alt="" className="w-full aspect-[2/3] object-cover object-top rounded-md border border-border group-hover:ring-2 group-hover:ring-primary" />
                                <p className="text-[11px] font-bold leading-tight line-clamp-2">{k.name}</p>
                                <p className="text-[10px] text-muted-foreground line-clamp-1">{k.publisher || 'no publisher'} · {k.appearances} issues</p>
                            </button>
                        ))}
                    </div>
                </DialogContent>
            </Dialog>
        </>
    )
}

// Star a character: all of its reading lists become favorites and show on the home screen under "Characters"
function FavoriteCharacter({ c }: { c: Character }) {
    const [ids, setIds] = useState<string[] | null>(null)
    const [busy, setBusy] = useState(false)
    useEffect(() => { fetch('/api/reading-lists/favorites').then(r => r.ok ? r.json() : { listIds: [] }).then(d => setIds(d.listIds || [])).catch(() => setIds([])) }, [])
    if (ids === null) return null
    const on = c.lists.some(l => ids.includes(l.id))  // some: a new list (new issues) must not switch the star off
    const toggle = async () => {
        setBusy(true)
        let next = ids
        for (const l of c.lists) {
            if (ids.includes(l.id) === !on) continue
            const res = await fetch('/api/reading-lists/favorites', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ listId: l.id, favorite: !on }) })
            if (res.ok) next = (await res.json()).listIds || next
        }
        setIds(next)
        setBusy(false)
    }
    return (
        <Button variant="secondary" className={SIDE_BUTTON} aria-pressed={on} disabled={busy} onClick={toggle}
            title={on ? "Von der Startseite nehmen" : "Auf der Startseite unter „Characters“ zeigen"}>
            {busy ? <Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> : <Star className={`w-4 h-4 mr-1.5 ${on ? 'fill-amber-400 text-amber-400' : ''}`} />}
            {on ? "On the home screen" : "Add to home screen"}
        </Button>
    )
}

const VIEWS = ["list", "cards"] as const

function CharactersContent() {
    const { data: session } = useSession()
    const isAdmin = (session?.user as any)?.role === 'ADMIN'
    const [view, pickView] = useStoredView("omnibus-character-view", VIEWS)
    const canRequest = isAdmin || !!(session?.user as any)?.canRequest
    const [portraitVersion, setPortraitVersion] = useState(0)
    const params = useSearchParams()
    const selected = params.get("c")
    const [lists, setLists] = useState<ListSummary[] | null>(null)
    const [letter, setLetter] = useState("All")
    const [publisher, setPublisher] = useState("All")
    const [query, setQuery] = useState("")
    // Starred characters (any of their lists is a favorite) come first and can be shown alone
    const [favoriteIds, setFavoriteIds] = useState<string[]>([])
    const [favOnly, setFavOnly] = useState(false)
    useEffect(() => { fetch('/api/reading-lists/favorites').then(r => r.ok ? r.json() : { listIds: [] }).then(d => setFavoriteIds(d.listIds || [])).catch(() => {}) }, [selected])

    const loadLists = () => fetch('/api/reading-lists').then(r => r.ok ? r.json() : []).then((all: ListSummary[]) => setLists(all.filter(l => l.category === 'Characters' && l.subject)))
    useEffect(() => { loadLists() }, [])

    const characters = useMemo(() => {
        const m = new Map<string, Character>()
        for (const l of lists || []) {
            const key = `${l.publisher}:${l.subject}`
            const c = m.get(key) || { key, name: l.subject!, publisher: l.publisher, lists: [], issues: 0, owned: 0, read: 0 }
            c.lists.push(l); c.issues += l.itemCount; c.owned += l.ownedCount; c.read += l.readCount
            m.set(key, c)
        }
        return [...m.values()].sort((a, b) => b.lists.length - a.lists.length || b.issues - a.issues)
    }, [lists])

    const current = selected ? characters.find(c => c.key === selected) : null
    const info = useCharacterInfo(current?.name, current?.publisher, lists)
    const facts = info.facts || info.collections?.guide  // ComicVine, until then (or without it) what the userscript brought from Batcave
    const [tab, setTab] = useState(params.get("tab") || "lists")

    if (lists === null) return <div className="flex justify-center py-20"><Loader2 className="w-8 h-8 animate-spin text-primary" /></div>

    if (current) {
        // Each issue once: the lists of a character overlap
        const series = info.collections?.series || []
        const total = info.collections ? series.reduce((n, x) => n + x.total, 0) : current.issues
        const missing = series.flatMap(x => x.missingIds)
        const ordered = chronological(current.lists).filter(l => l.ownedCount > l.readCount)
        const readNext = ordered.find(l => l.readCount > 0) || ordered[0]
        return (
            <div className="container mx-auto py-10 px-6 max-w-[1400px] space-y-8">
                <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-sm font-medium text-muted-foreground"><Link href="/characters" className="text-foreground hover:text-primary">Characters</Link> » <span aria-current="page">{current.name}</span></nav>
                {/* Same layout as a reading list's page: portrait, buttons and facts beside the tabs */}
                <div className="grid gap-6 lg:grid-cols-[300px_minmax(0,1fr)] items-start">
                    <aside className="rounded-2xl border border-border bg-card p-4 space-y-3">
                        <Portrait key={`${current.key}${portraitVersion}`} c={current} className="w-40 lg:w-full mx-auto aspect-[2/3] rounded-xl" />
                        <SideProgress read={info.collections?.read ?? current.read} total={total} />
                        <div className="grid grid-cols-2 lg:grid-cols-1 gap-3">
                            {readNext && <ReadButton l={readNext} className={`${SIDE_BUTTON} text-sm`} suffix=" Reading" />}
                            <FavoriteCharacter key={`F:${current.key}`} c={current} />
                            {isAdmin && <UpdateCharacter key={`U:${current.key}`} c={current} onUpdated={loadLists} />}
                            {isAdmin && <PortraitEditor c={current} onChanged={() => setPortraitVersion(v => v + 1)} />}
                        </div>
                        <SideFacts className="hidden lg:block" facts={[
                            ["Publisher", current.publisher], ["Real name", facts?.realName], ["First appearance", facts?.firstAppearance],
                            ["Appearances", info.facts?.appearances.toLocaleString("en")], ["Reading lists", current.lists.length], ["Issues", total], ["Owned", total - missing.length],
                        ]} />
                    </aside>
                    <div className="min-w-0 space-y-6">
                        <h1 className="text-2xl sm:text-3xl font-bold leading-tight break-words">{current.name}</h1>
                        <PageTabs value={tab} onValueChange={setTab} tabs={[
                            { value: "description", label: "Description", content: <CharacterDescription key={current.key} info={info} publisher={current.publisher} known={new Set(characters.map(c => c.key))} /> },
                            { value: "metadata", label: "Metadata", content: <CharacterMetadata key={current.key} info={info} /> },
                            { value: "lists", label: `Reading lists (${current.lists.length})`, content: <>
                                <div className="flex flex-wrap items-center justify-end gap-3">
                                    <ViewToggle views={VIEWS} view={view} onPick={pickView} />
                                    {missing.length > 0 && (
                                        <AllSources label="Download all">
                                            {canRequest && <RequestMissingButton key={current.key} lists={current.lists} only={missing} title={current.name} />}
                                            <BatcaveButton title={`Die ${missing.length} fehlenden über Batcave`} body={{ listItemIds: missing }} />
                                        </AllSources>
                                    )}
                                </div>
                                {/* Chronologisch unter Ära-Überschriften, mit Request / GetComics / Batcave pro Leseliste (wie Events → Timeline) */}
                                {view === "list" ? <EventTimeline events={current.lists} noun="reading list" /> : byEra(current.lists).map(g => (
                                    <section key={g.era} className="space-y-3">
                                        <h2 className="text-sm font-black uppercase tracking-widest text-primary">{g.era} <span className="text-muted-foreground font-bold normal-case tracking-normal">· {g.rows.length} reading list{g.rows.length === 1 ? '' : 's'}</span></h2>
                                        <div className="grid grid-cols-2 md:grid-cols-3 gap-x-8 gap-y-8 px-5">{g.rows.map(l => <ListCard key={l.id} list={l} />)}</div>
                                    </section>
                                ))}
                            </> },
                        ]} />
                    </div>
                </div>
            </div>
        )
    }

    const letters = ["All", ..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"]
    const publishers = [...new Set(characters.map(c => c.publisher))]
    const q = query.trim().toLowerCase()
    const isFav = (c: Character) => c.lists.some(l => favoriteIds.includes(l.id))
    const favCount = characters.filter(isFav).length
    const shown = characters.filter(c => (letter === "All" || c.name.toUpperCase().startsWith(letter))
        && (publisher === "All" || c.publisher === publisher) && (!q || c.name.toLowerCase().includes(q)) && (!favOnly || isFav(c)))
        .sort((a, b) => Number(isFav(b)) - Number(isFav(a)))  // stable: favorites first, otherwise the usual order

    return (
        <div className="container mx-auto py-10 px-6 max-w-[1400px] space-y-6">
            <div className="space-y-2">
                <h1 className="text-3xl font-bold flex items-center gap-3">Characters <span className="text-sm font-bold px-2 py-0.5 rounded-md bg-muted text-muted-foreground">{characters.length}</span></h1>
                <p className="text-muted-foreground max-w-2xl">Every hero and team with a reading order. Pick one to see all of their reading orders, from the oldest era to today.</p>
            </div>
            <div className="flex flex-wrap gap-1.5">
                {letters.map(l => (
                    <button key={l} onClick={() => setLetter(l)} className={`h-8 min-w-8 px-2 rounded-md text-sm font-bold ${letter === l ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground hover:text-foreground'}`}>{l}</button>
                ))}
            </div>
            <div className="flex flex-wrap items-center gap-2">
                {favCount > 0 && <Chip active={favOnly} onClick={() => setFavOnly(v => !v)} label="★ Favoriten" count={favCount} />}
                <Chip active={publisher === "All"} onClick={() => setPublisher("All")} label="All" count={characters.length} />
                {publishers.map(p => <Chip key={p} active={publisher === p} onClick={() => setPublisher(p)} label={p} count={characters.filter(c => c.publisher === p).length} />)}
                <div className="flex-1" />
                {isAdmin && <AddCharacter onAdded={loadLists} />}
                <div className="relative w-full sm:w-60">
                    <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                    <Input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search characters…" className="pl-9 rounded-full h-9" />
                </div>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 gap-4">
                {shown.map(c => (
                    <Link key={c.key} href={`/characters?c=${encodeURIComponent(c.key)}`} className="group space-y-2">
                        <Portrait c={c} className="aspect-[2/3] rounded-xl transition-transform duration-300 group-hover:scale-[1.02]" />
                        <div>
                            <p className="font-bold leading-tight">{isFav(c) && <Star className="inline w-3.5 h-3.5 mr-1 -mt-0.5 fill-amber-400 text-amber-400" />}{c.name}</p>
                            <p className="text-xs text-muted-foreground">{c.publisher}</p>
                            <p className="text-xs font-bold text-primary">{c.lists.length} reading order{c.lists.length > 1 ? 's' : ''} · {c.owned}/{c.issues} owned</p>
                        </div>
                    </Link>
                ))}
            </div>
        </div>
    )
}

export default function CharactersPage() {
    return <Suspense fallback={<div className="flex justify-center py-20"><Loader2 className="w-8 h-8 animate-spin text-primary" /></div>}><CharactersContent /></Suspense>
}
