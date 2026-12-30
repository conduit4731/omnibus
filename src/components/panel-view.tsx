// Fork only: the reader's panel view — the whole page (PanelOptions.page), then each panel and its bubbles and captions
// one by one; past the last step comes the next page, back from the first one the previous page's last step. The
// steps come from AI models on the server (/api/reader/panels, src/lib/panel-ai.ts), asked for this page and the next two only.
"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import type { PageSteps, Step } from "@/lib/panel-ai"

const FULL: Step = { x: 0, y: 0, w: 1, h: 1 }
const TEXT_ZOOM = 3  // a short "No!" is not blown up beyond this many times the whole page's size
const cache = new Map<string, Promise<PageSteps | null>>()  // null: detection failed

/** The reader's choices for the panel view, remembered per browser. */
export type PanelOptions = {
    page: 'start' | 'end' | 'both' | 'never'  // when the whole page is shown
    bubbles: boolean                          // zoom into the texts of a panel too
    extras: 'show' | 'skip'                   // covers, ads and credits: once as a whole page, or not at all
}
export const PANEL_DEFAULTS: PanelOptions = { page: 'start', bubbles: true, extras: 'show' }

/** What the reader steps through on one page. Extra pages and pages without panels are one step: the whole page. */
export function walkOf(found: PageSteps | null | undefined, { page, bubbles }: PanelOptions): Step[] {
    const steps = found && !found.extra ? found.steps.filter(s => bubbles || !s.text) : []
    if (!steps.length) return [FULL]
    const first = page === 'start' || page === 'both'
    // A splash page is its own first panel: do not show it twice
    if (first && !steps[0].text && steps[0].w * steps[0].h > 0.9) steps.shift()
    return [...(first ? [FULL] : []), ...steps, ...(page === 'end' || page === 'both' ? [FULL] : [])]
}

/** After a page's panels were changed by hand: ask again. */
export const forgetSteps = (url: string) => cache.delete(url)

export function stepsOf(url: string): Promise<PageSteps | null> {
    let p = cache.get(url)
    if (!p) {
        p = fetch(url).then(async r => r.ok ? await r.json() as PageSteps : null).catch(() => null)
        cache.set(url, p)
        p.then(r => { if (!r) cache.delete(url) })  // try again when the page is opened again
    }
    return p
}

export function PanelView({ src, panelsUrl, nextPanelsUrls, options, canSkip, rtl, forwardOnly, enterAtEnd, onNextPage, onPrevPage, onStep, onToggleUI, onFound, pageLabel, imgStyle }: {
    src: string
    panelsUrl: string
    nextPanelsUrls: string[]       // the pages after this one, worked out in the background
    options: PanelOptions
    canSkip: boolean               // false on the first and the last page: there is always something to stop at
    rtl: boolean
    forwardOnly: boolean           // a tap at either side goes on
    enterAtEnd: boolean            // came back from the next page: start on its last step
    onNextPage: () => void
    onPrevPage: () => void
    onStep: () => void             // the reader moves on: put the bar away
    onToggleUI: () => void
    onFound: (found: PageSteps | null) => void
    pageLabel: string
    imgStyle?: React.CSSProperties // brightness from the reader settings
}) {
    const boxRef = useRef<HTMLDivElement>(null)
    const imgRef = useRef<HTMLImageElement>(null)
    const [found, setFound] = useState<PageSteps | null | undefined>(undefined)  // undefined: still looking, null: failed
    const [step, setStep] = useState(enterAtEnd ? Infinity : 0)  // held inside the walk below
    const [moved, setMoved] = useState(false)      // a page appears in place; only steps the reader takes are animated
    const [waiting, setWaiting] = useState(false)  // "next" was pressed before the steps were there
    const [natural, setNatural] = useState<{ w: number, h: number } | null>(null)
    const [box, setBox] = useState({ w: 0, h: 0 })

    // One mounted view per page (key = page), so this runs once
    useEffect(() => {
        let gone = false
        stepsOf(panelsUrl).then(list => {
            if (gone) return
            nextPanelsUrls.forEach(stepsOf)
            if (list?.extra && options.extras === 'skip' && canSkip) return enterAtEnd ? onPrevPage() : onNextPage()
            setFound(list)
            onFound(list)
        })
        // A page the browser already had can finish loading before React attaches onLoad
        const img = imgRef.current
        if (img?.complete && img.naturalWidth) setNatural({ w: img.naturalWidth, h: img.naturalHeight })
        return () => { gone = true }
        // eslint-disable-next-line react-hooks/exhaustive-deps -- once per mounted page
    }, [])

    useEffect(() => {
        const el = boxRef.current
        if (!el) return
        const measure = () => setBox({ w: el.clientWidth, h: el.clientHeight })
        measure()
        const ro = new ResizeObserver(measure)
        ro.observe(el)
        return () => ro.disconnect()
    }, [])

    const walk = walkOf(found, options)
    const at = Math.min(step, walk.length - 1)
    const go = useCallback((to: number) => { setMoved(true); setStep(to); onStep() }, [onStep])
    const next = useCallback(() => {
        if (found === undefined) setWaiting(true)
        else if (at < walk.length - 1) go(at + 1)
        else onNextPage()
    }, [found, at, walk.length, go, onNextPage])
    const prev = useCallback(() => { if (at > 0) go(at - 1); else onPrevPage() }, [at, go, onPrevPage])
    useEffect(() => {
        if (!waiting || found === undefined) return
        setWaiting(false)
        // Without the whole page first, the panels appearing is the step that was asked for
        if (walk[0] === FULL) next(); else setMoved(true)
        // eslint-disable-next-line react-hooks/exhaustive-deps -- when the steps arrive
    }, [waiting, found])

    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if ((e.target as HTMLElement | null)?.closest?.('input, select, textarea, [role="dialog"]')) return
            if (e.key === (rtl ? 'ArrowLeft' : 'ArrowRight')) { e.preventDefault(); next() }
            else if (e.key === (rtl ? 'ArrowRight' : 'ArrowLeft')) { e.preventDefault(); prev() }
        }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
    }, [next, prev, rtl])

    const touch = useRef<{ x: number, y: number } | null>(null)

    // The current step, centred and fitted into the screen with some of the art around it
    const current = walk[at]
    let transform = 'none'
    if (natural && box.w && box.h) {
        const pw = current.w * natural.w, ph = current.h * natural.h
        const s = Math.min(Math.min(box.w / pw, box.h / ph) * (current === FULL ? 1 : current.text ? 0.85 : 0.95),
            current.text ? Math.min(box.w / natural.w, box.h / natural.h) * TEXT_ZOOM : Infinity)
        const tx = box.w / 2 - (current.x * natural.w + pw / 2) * s, ty = box.h / 2 - (current.y * natural.h + ph / 2) * s
        transform = `translate(${tx}px, ${ty}px) scale(${s})`
    }
    const label = waiting ? 'Looking for panels…' : found === null ? 'Panel detection is not available'
        : `${pageLabel}${walk.length > 1 ? ` · ${at + 1}/${walk.length}` : ''}`
    const move = moved ? 'transform 350ms ease-out' : undefined
    const outline = (current.poly ?? [[current.x, current.y], [current.x + current.w, current.y], [current.x + current.w, current.y + current.h], [current.x, current.y + current.h]])
        .map(([x, y]) => `${x} ${y}`).join('L')

    return (
        <div ref={boxRef} className="relative w-full h-full overflow-hidden z-10"
            onTouchStart={e => { touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY } }}
            onTouchEnd={e => {
                const t = touch.current; touch.current = null
                if (!t) return
                const dx = e.changedTouches[0].clientX - t.x, dy = e.changedTouches[0].clientY - t.y
                if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) { if ((dx < 0) !== rtl) next(); else prev() }
            }}>
            <img ref={imgRef} src={src} alt="" draggable={false} onLoad={e => setNatural({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
                className="absolute top-0 left-0 max-w-none origin-top-left motion-reduce:transition-none"
                style={{ ...imgStyle, transform, transition: move, visibility: natural ? 'visible' : 'hidden' }} />
            {/* the art around the current panel or text, dimmed along the panel's own outline; moves with the page */}
            {natural && current !== FULL && (
                <svg aria-hidden viewBox="0 0 1 1" preserveAspectRatio="none" className="absolute top-0 left-0 origin-top-left overflow-visible pointer-events-none z-10 motion-reduce:transition-none"
                    style={{ width: natural.w, height: natural.h, maxWidth: 'none', transform, transition: move }}>
                    <path key={at} d={`M-9 -9H10V10H-9ZM${outline}Z`} fillRule="evenodd" className="animate-in fade-in duration-300 motion-reduce:animate-none" fill="rgba(0,0,0,0.6)" />
                </svg>
            )}
            {/* tap zones: back / menu / forward */}
            <button type="button" aria-label="Back" className="absolute inset-y-0 left-0 w-[30%] z-20 bg-transparent" onClick={rtl || forwardOnly ? next : prev} />
            <button type="button" aria-label="Menu" className="absolute inset-y-0 left-[30%] w-[40%] z-20 bg-transparent" onClick={onToggleUI} />
            <button type="button" aria-label="Forward" className="absolute inset-y-0 right-0 w-[30%] z-20 bg-transparent" onClick={rtl && !forwardOnly ? prev : next} />
            <div role="status" className="absolute bottom-3 right-3 z-30 text-[11px] font-bold text-white/80 bg-black/60 rounded px-1.5 py-0.5 pointer-events-none">{label}</div>
        </div>
    )
}
