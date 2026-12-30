// Fork only: correct the panels of one page by hand. Drag a corner to where the panel ends, drag the dot on an edge to
// bend it, tap the panels in reading order to number them. What is saved is what the reader follows from then on.
"use client"

import { useEffect, useRef, useState } from "react"
import { ListOrdered, Plus, Trash2, Undo2 } from "lucide-react"
import { stepsOf } from "@/components/panel-view"

type Point = number[]  // [x, y], fractions of the page
const SNAP = 0.012     // this close to the page's edge is the edge
const LOUPE = 150, LOUPE_ZOOM = 3
const centre = (poly: Point[]) => [0, 1].map(k => poly.reduce((s, c) => s + c[k], 0) / poly.length)
const place = (v: number) => v < SNAP ? 0 : v > 1 - SNAP ? 1 : v

export function PanelEditor({ src, panelsUrl, onClose }: { src: string, panelsUrl: string, onClose: (saved: boolean) => void }) {
    const boxRef = useRef<HTMLDivElement>(null), pageRef = useRef<HTMLDivElement>(null)
    const [panels, setPanels] = useState<Point[][] | null>(null)
    const [fixed, setFixed] = useState(false)
    const [past, setPast] = useState<Point[][][]>([])
    const [selected, setSelected] = useState<number | null>(null)
    const [corner, setCorner] = useState<number | null>(null)
    const [order, setOrder] = useState<number[] | null>(null)  // numbering: the panels tapped so far
    const [drag, setDrag] = useState(false)
    const [saving, setSaving] = useState(false)
    const [error, setError] = useState('')
    const [natural, setNatural] = useState<{ w: number, h: number } | null>(null)
    const [box, setBox] = useState({ w: 0, h: 0 })

    useEffect(() => {
        stepsOf(panelsUrl).then(found => {
            setPanels((found?.steps ?? []).filter(s => !s.text).map(s => s.poly ?? [[s.x, s.y], [s.x + s.w, s.y], [s.x + s.w, s.y + s.h], [s.x, s.y + s.h]]))
            setFixed(!!found?.fixed)
        })
    }, [panelsUrl])
    useEffect(() => {
        const el = boxRef.current!, measure = () => setBox({ w: el.clientWidth, h: el.clientHeight })
        measure()
        const ro = new ResizeObserver(measure)
        ro.observe(el)
        return () => ro.disconnect()
    }, [])

    const scale = natural ? Math.min(box.w / natural.w, box.h / natural.h) : 0
    const w = natural ? natural.w * scale : 0, h = natural ? natural.h * scale : 0
    const remember = () => setPast(p => [...p.slice(-49), panels!])
    const change = (next: Point[][]) => { remember(); setPanels(next); setError('') }
    const at = (e: React.PointerEvent): Point => {
        const r = pageRef.current!.getBoundingClientRect()
        return [place((e.clientX - r.left) / r.width), place((e.clientY - r.top) / r.height)]
    }

    const grab = (e: React.PointerEvent, i: number, isNew: boolean) => {
        e.stopPropagation()
        e.currentTarget.setPointerCapture?.(e.pointerId)
        remember(); setError('')
        if (isNew) setPanels(ps => ps!.map((p, k) => k === selected ? [...p.slice(0, i), at(e), ...p.slice(i)] : p))
        setCorner(i); setDrag(true)
    }
    const move = (e: React.PointerEvent) => {
        if (!drag || corner === null) return
        const c = at(e)
        setPanels(ps => ps!.map((p, k) => k === selected ? p.map((q, j) => j === corner ? c : q) : p))
    }
    const pick = (i: number) => {
        if (!order) { setSelected(i); setCorner(null); return }
        if (order.includes(i)) return
        const next = [...order, i]
        if (next.length < panels!.length) { setOrder(next); return }
        change(next.map(k => panels![k])); setOrder(null); setSelected(null)
    }
    const save = async (what: Point[][] | null) => {
        setSaving(true); setError('')
        const res = await fetch(panelsUrl, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ panels: what }) }).catch(() => null)
        if (res?.ok) return onClose(true)
        setSaving(false)
        setError((await res?.json().catch(() => null))?.error || 'Could not save. Try again.')
    }

    const current = selected === null ? null : panels?.[selected] ?? null
    const cornerNow = current && corner !== null ? current[corner] : null
    const hint = error || (!panels ? 'Looking for panels…'
        : order ? `Tap the panels in reading order: ${order.length + 1} of ${panels.length}`
        : !panels.length ? 'No panels: this page is shown as a whole, like a cover'
        : !current ? 'Tap a panel to change it' : 'Drag the corners to where the panel ends, or a dot to bend an edge')
    const tool = 'h-11 px-2 sm:px-3 rounded-[10px] flex items-center gap-1 sm:gap-1.5 whitespace-nowrap bg-white/[0.08] hover:bg-white/15 disabled:opacity-35 [&_svg]:size-4'

    return (
        <div role="dialog" aria-label="Fix Panels" className="fixed inset-0 z-[60] bg-[#18191d] flex flex-col text-[13px] font-semibold text-[#f2f2f7]">
            <div className="shrink-0 h-[54px] px-1.5 flex items-center justify-between gap-2 border-b border-white/10">
                <button type="button" className="h-11 px-3 text-[15px] text-[#ffa332]" onClick={() => onClose(false)}>Cancel</button>
                <p role="status" className={`min-w-0 text-center leading-tight ${error ? 'text-red-400' : 'text-white/70'}`}>{hint}</p>
                <button type="button" className="h-11 px-3 text-[15px] font-bold text-[#ffa332] disabled:opacity-35" disabled={!past.length || saving || !!order} onClick={() => save(panels)}>{saving ? 'Saving…' : 'Save'}</button>
            </div>

            <div ref={boxRef} className="relative flex-1 min-h-0 m-5 flex items-center justify-center touch-none select-none" onPointerDown={() => { if (!order) { setSelected(null); setCorner(null) } }}>
                <div ref={pageRef} className="relative shrink-0" style={{ width: w, height: h }} onPointerMove={move} onPointerUp={() => setDrag(false)} onPointerCancel={() => setDrag(false)}>
                    <img src={src} alt="The page" draggable={false} className="w-full h-full" ref={el => { if (el?.complete && el.naturalWidth && !natural) setNatural({ w: el.naturalWidth, h: el.naturalHeight }) }}
                        onLoad={e => setNatural({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })} />
                    {natural && panels && (
                        <svg viewBox={`0 0 ${w} ${h}`} className="absolute inset-0 w-full h-full overflow-visible">
                            {panels.map((poly, i) => [poly, i] as const).sort((a, b) => Number(a[1] === selected) - Number(b[1] === selected)).map(([poly, i]) => {
                                const on = order ? order.includes(i) : i === selected, [cx, cy] = centre(poly)
                                const number = order ? (on ? order.indexOf(i) + 1 : '') : i + 1
                                return (
                                    <g key={i} role="button" aria-label={`Panel ${i + 1}`} aria-pressed={on} className="cursor-pointer" onPointerDown={e => { e.stopPropagation(); pick(i) }}>
                                        <polygon points={poly.map(([x, y]) => `${x * w},${y * h}`).join(' ')} fill={on ? 'rgba(255,163,50,0.25)' : 'rgba(80,160,255,0.14)'} stroke={on ? '#ffa332' : '#4aa3ff'} strokeWidth={on ? 3 : 2} strokeLinejoin="round" />
                                        <circle cx={cx * w} cy={cy * h} r={15} fill={on ? '#ffa332' : '#1f6fd0'} />
                                        <text x={cx * w} y={cy * h} dy="0.36em" textAnchor="middle" fontSize={15} fontWeight={700} fill={on ? '#000' : '#fff'}>{number}</text>
                                    </g>
                                )
                            })}
                            {!order && current?.map(([x, y], i) => {
                                const [u, v] = current[(i + 1) % current.length], mx = (x + u) / 2 * w, my = (y + v) / 2 * h
                                return Math.hypot((x - u) * w, (y - v) * h) > 70 && (
                                    <g key={`m${i}`} data-testid={`edge-${i}`} className="cursor-pointer" onPointerDown={e => grab(e, i + 1, true)}>
                                        <circle cx={mx} cy={my} r={16} fill="transparent" /><circle cx={mx} cy={my} r={5} fill="#fff" stroke="#ffa332" strokeWidth={2} />
                                    </g>
                                )
                            })}
                            {!order && current?.map(([x, y], i) => (
                                <g key={i} data-testid={`corner-${i}`} className="cursor-move" onPointerDown={e => grab(e, i, false)}>
                                    <circle cx={x * w} cy={y * h} r={22} fill="transparent" />
                                    <circle cx={x * w} cy={y * h} r={9} fill={i === corner ? '#fff' : '#ffa332'} stroke="#000" strokeWidth={1.5} />
                                </g>
                            ))}
                        </svg>
                    )}
                </div>
                {/* What is under the finger, enlarged, on the other side of the screen */}
                {drag && cornerNow && (
                    <div data-testid="loupe" className={`absolute top-0 z-10 rounded-full border-2 border-white shadow-2xl bg-black bg-no-repeat pointer-events-none ${cornerNow[0] > 0.5 ? 'left-0' : 'right-0'}`}
                        style={{ width: LOUPE, height: LOUPE, backgroundImage: `url("${src}")`, backgroundSize: `${w * LOUPE_ZOOM}px ${h * LOUPE_ZOOM}px`, backgroundPosition: `${LOUPE / 2 - cornerNow[0] * w * LOUPE_ZOOM}px ${LOUPE / 2 - cornerNow[1] * h * LOUPE_ZOOM}px` }}>
                        <span className="absolute left-1/2 top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[#ffa332]" />
                    </div>
                )}
            </div>

            <div className="shrink-0 p-2 sm:p-3 flex flex-wrap items-center justify-center gap-1.5 sm:gap-2 border-t border-white/10">
                <button type="button" className={tool} disabled={!panels || !!order} onClick={() => { change([...panels!, [[0.3, 0.4], [0.7, 0.4], [0.7, 0.6], [0.3, 0.6]]]); setSelected(panels!.length); setCorner(null) }}><Plus /> Add Panel</button>
                {cornerNow && current!.length > 3
                    ? <button type="button" className={tool} onClick={() => { change(panels!.map((p, k) => k === selected ? p.filter((_, j) => j !== corner) : p)); setCorner(null) }}><Trash2 /> Delete Corner</button>
                    : <button type="button" className={tool} disabled={!current || !!order} onClick={() => { change(panels!.filter((_, k) => k !== selected)); setSelected(null); setCorner(null) }}><Trash2 /> Delete Panel</button>}
                <button type="button" className={`${tool} ${order ? 'text-[#ffa332]' : ''}`} disabled={!panels || panels.length < 2} onClick={() => { setOrder(o => o ? null : []); setSelected(null); setCorner(null) }}><ListOrdered /> {order ? 'Stop Numbering' : 'Number'}</button>
                <button type="button" className={tool} disabled={!past.length || !!order} onClick={() => { setPanels(past.at(-1)!); setPast(p => p.slice(0, -1)); setSelected(null); setCorner(null) }}><Undo2 /> Undo</button>
                {fixed && <button type="button" className={tool} disabled={saving} onClick={() => save(null)}>Back to Automatic</button>}
            </div>
        </div>
    )
}
