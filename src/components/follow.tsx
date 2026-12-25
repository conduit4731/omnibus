// Fork only: the star. Following a list, an event or a character (= all of its lists) shows it on the home screen.
"use client"

import { useEffect, useState, useSyncExternalStore } from "react"
import { Loader2, Star } from "lucide-react"
import { cn } from "@/lib/utils"
import { useToast } from "@/components/ui/use-toast"

// One copy for the whole app: hundreds of cards show a star, the server is asked once
let followed: string[] | null = null
let asked = false
// One save after the other: the server reads, changes and writes the whole list, two at once would lose a star.
// shortcut: per browser tab, move the queue to the server if several devices ever star at the same moment
let saving: Promise<unknown> = Promise.resolve()
const listeners = new Set<() => void>()
const set = (ids: string[]) => { followed = ids; listeners.forEach(f => f()) }
const subscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f) } }

/** Ids of the followed lists; null until the server answered. */
export function useFollowed() {
    useEffect(() => {
        if (asked) return
        asked = true
        fetch('/api/reading-lists/favorites').then(r => r.ok ? r.json() : Promise.reject()).then(d => set(d.listIds || [])).catch(() => { asked = false })
    }, [])
    return useSyncExternalStore(subscribe, () => followed, () => null)
}

/** The star alone, or with "Follow" / "Following" beside it (label). */
export function FollowStar({ listIds, name, label, className }: { listIds: string[], name: string, label?: boolean, className?: string }) {
    const ids = useFollowed()
    const [busy, setBusy] = useState(false)
    const { toast } = useToast()
    if (ids === null) return null
    const on = listIds.some(id => ids.includes(id))  // some: a character's new list must not switch the star off
    const toggle = async (e: React.MouseEvent) => {
        e.preventDefault()
        e.stopPropagation()
        setBusy(true)
        const save = saving.then(async () => {
            const res = await fetch('/api/reading-lists/favorites', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ listIds, favorite: !on }) })
            if (!res.ok) throw new Error()
            set((await res.json()).listIds || [])
        }).catch(() => { toast({ title: "Error", description: `Could not save the star for ${name}.`, variant: "destructive" }) })
        saving = save
        await save
        setBusy(false)
    }
    return (
        <button type="button" aria-pressed={on} aria-label={`Follow ${name}`} title={on ? "Following: shown on the home screen" : "Follow: show on the home screen"} disabled={busy} onClick={toggle}
            className={cn("inline-flex items-center justify-center gap-2 h-10 w-10 shrink-0 rounded-full", className)}>
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Star className={cn("w-4 h-4", on ? "fill-amber-400 text-amber-400" : "text-muted-foreground")} />}
            {label && (on ? "Following" : "Follow")}
        </button>
    )
}
