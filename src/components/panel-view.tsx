// Fork only: the reader's panel view — the whole page (PanelOptions.page), then each panel and its bubbles and captions
// one by one; past the last step comes the next page, back from the first one the previous page's last step. The
// steps come from AI models on the server (/api/reader/panels, src/lib/panel-ai.ts), asked for this page and the next two only.
"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import type { PageSteps, Step } from "@/lib/panel-ai"

const FULL: Step = { x: 0, y: 0, w: 1, h: 1 }
const SPLASH: Step = { ...FULL }  // the whole page, and its only panel: large enough to read comes after the overview
const READABLE = 1000  // px a comic page is wide when its lettering reads well on a laptop or tablet
const TEXT_ZOOM = 3  // a short "No!" is not blown up beyond this many times the whole page's size
const cache = new Map<string, Promise<PageSteps | null>>()  // null: detection failed

/** The reader's choices for the panel view, remembered per browser. */
export type PanelOptions = {
    page: 'start' | 'end' | 'both' | 'never'  // when the whole page is shown
    bubbles: boolean                          // zoom into the texts of a panel too
    big: 'fit' | 'large' | 'width'            // panels too tall to read on one screen: whole, or larger and in parts
    extras: 'show' | 'skip'                   // covers, ads and credits: once as a whole page, or not at all
}
export const PANEL_DEFAULTS: PanelOptions = { page: 'start', bubbles: true, big: 'large', extras: 'show' }

/** What the reader steps through on one page. Extra pages and pages without panels are one step: the whole page. */
export function walkOf(found: PageSteps | null | undefined, { page, bubbles }: PanelOptions): Step[] {
    const steps = found && !found.extra ? found.steps.filter(s => bubbles || !s.text) : []
    if (!steps.length) return [FULL]
    const first = page === 'start' || page === 'both'
    // A splash page is its own first panel: do not show it twice
    const splash = first && !steps[0].text && steps[0].w * steps[0].h > 0.9
    if (splash) steps.shift()
    return [...(first ? [splash ? SPLASH : FULL] : []), ...steps, ...(page === 'end' || page === 'both' ? [FULL] : [])]
}

type Size = { w: number, h: number }
/** The screens one step takes: how large the page is shown (scale) and which point of it is in the middle. */
export function viewsOf(step: Step, page: Size, box: Size, big: PanelOptions['big']): { s: number, x: number, y: number }[] {
    const pw = step.w * page.w, ph = step.h * page.h, x = step.x * page.w + pw / 2, y = step.y * page.h + ph / 2
    const fit = Math.min(box.w / pw, box.h / ph), whole = [{ s: fit, x, y }]
    if (step === FULL) return whole
    if (step.text) return [{ s: Math.min(fit * 0.85, Math.min(box.w / page.w, box.h / page.h) * TEXT_ZOOM), x, y }]
    const panel = [{ s: fit * 0.95, x, y }], fill = box.w / pw * 0.95
    // A scanned double page is two pages wide
    const wide = big === 'width' ? Math.max(READABLE, box.w * 0.95) : READABLE  // the page's own width: a narrow panel is not blown up beyond it
    const s = big === 'fit' ? 0 : Math.min(fill, wide / (page.w > page.h ? page.w / 2 : page.w))
    if (s < fit * 0.95 * 1.15) return step === SPLASH ? whole : panel  // hardly larger: not worth another tap
    const seen = box.h * 0.95 / s, n = 1 + Math.ceil((ph - seen) / (seen * 0.85))  // parts overlap, so no line of text is cut in both
    const parts = Array.from({ length: n }, (_, i) => ({ s, x, y: step.y * page.h + seen / 2 + (ph - seen) * i / (n - 1) }))
    return step === SPLASH ? [...whole, ...parts] : parts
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
    const [part, setPart] = useState(enterAtEnd ? Infinity : 0)  // of a large panel, held inside its parts below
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
    const views = walk.map(s => natural && box.w && box.h ? viewsOf(s, natural, box, options.big) : [])
    const parts = views[at].length, seen = Math.max(0, Math.min(part, parts - 1))
    const go = useCallback((to: number, toPart: number) => { setMoved(true); setStep(to); setPart(toPart); onStep() }, [onStep])
    const next = useCallback(() => {
        if (found === undefined) setWaiting(true)
        else if (seen < parts - 1) go(at, seen + 1)
        else if (at < walk.length - 1) go(at + 1, 0)
        else onNextPage()
    }, [found, at, seen, parts, walk.length, go, onNextPage])
    const prev = useCallback(() => { if (seen > 0) go(at, seen - 1); else if (at > 0) go(at - 1, Infinity); else onPrevPage() }, [at, seen, go, onPrevPage])
    useEffect(() => {
        if (!waiting || found === undefined) return
        setWaiting(false)
        // Without the whole page first, the panels appearing is the step that was asked for
        if (walk[0] === FULL || walk[0] === SPLASH) next(); else setMoved(true)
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

    // The current step in the middle of the screen, with some of the art around it
    const current = walk[at], view = views[at][seen]
    const transform = view ? `translate(${box.w / 2 - view.x * view.s}px, ${box.h / 2 - view.y * view.s}px) scale(${view.s})` : 'none'
    const screens = views.map(v => v.length || 1), count = (to: number) => screens.slice(0, to).reduce((s, n) => s + n, 0)
    const label = waiting ? 'Looking for panels…' : found === null ? 'Panel detection is not available'
        : `${pageLabel}${count(walk.length) > 1 ? ` · ${count(at) + seen + 1}/${count(walk.length)}` : ''}`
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
            {natural && current !== FULL && current !== SPLASH && (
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
