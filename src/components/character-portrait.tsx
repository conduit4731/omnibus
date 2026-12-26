// Fork only: character portraits (Characters page, character chips on a series page), looked up once and then remembered by the server.
"use client"

import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import { normalizePublisher } from "@/lib/reading-list-groups"

// ComicVine allows ~200 requests an hour: fetch portraits one at a time, only for characters on screen
let queue: Promise<unknown> = Promise.resolve()
export const portraits = new Map<string, Promise<string | null>>()
export function portrait(name: string, publisher: string) {
    const key = `${publisher}:${name}`
    if (!portraits.has(key)) {
        const p = queue.then(() => fetch(`/api/characters/portrait?name=${encodeURIComponent(name)}&publisher=${encodeURIComponent(publisher)}`)
            .then(r => r.ok ? r.json() : { url: null }).then(d => d.url as string | null).catch(() => null))
        queue = p
        portraits.set(key, p)
    }
    return portraits.get(key)!
}

export const CHARACTER_CHIP = "flex items-center gap-3 pl-1 pr-4 py-1 rounded-2xl border border-border bg-card/60 hover:border-primary hover:text-primary"
export function CharacterFace({ name, image }: { name: string, image?: string | null }) {
    return image ? <img src={image} alt="" loading="lazy" className="w-10 h-10 rounded-full object-cover object-top" />
        : <span className="w-10 h-10 rounded-full bg-muted flex items-center justify-center text-xs font-bold text-muted-foreground">{name[0]}</span>
}

/** Batcave's character chip: round portrait and name. */
export function CharacterChip({ name, publisher, href }: { name: string, publisher?: string | null, href: string }) {
    const ref = useRef<HTMLAnchorElement>(null)
    const [image, setImage] = useState<string | null>(null)
    useEffect(() => {
        const io = new IntersectionObserver(([e]) => {
            if (e.isIntersecting) { io.disconnect(); portrait(name, normalizePublisher(publisher) || "").then(setImage) }
        })
        if (ref.current) io.observe(ref.current)
        return () => io.disconnect()
    }, [name, publisher])
    return <Link ref={ref} href={href} className={CHARACTER_CHIP}><CharacterFace name={name} image={image} /><span className="text-sm font-medium">{name}</span></Link>
}
