// Fork only: what a drag in "Fix Panels" does to an outline (corners as fractions of the page)
export type Point = number[]  // [x, y]
export type Grip = { kind: 'panel' } | { kind: 'side' | 'corner', i: number }  // side i runs from corner i to the next one

const SNAP = 0.012  // this close to the page's edge is the edge
const place = (v: number) => v < SNAP ? 0 : v > 1 - SNAP ? 1 : v

/** The outline after dragging the grip by dx, dy pixels on a page shown w × h pixels large. */
export function dragged(poly: Point[], grip: Grip, dx: number, dy: number, w: number, h: number): Point[] {
    if (grip.kind === 'panel') {  // keeps its shape, stops at the page's edge
        const [mx, my] = [dx / w, dy / h].map((d, k) => {
            const lo = Math.min(...poly.map(c => c[k])), hi = Math.max(...poly.map(c => c[k]))
            return lo + d < SNAP ? -lo : hi + d > 1 - SNAP ? 1 - hi : d
        })
        return poly.map(([x, y]) => [x + mx, y + my])
    }
    if (grip.kind === 'corner') return poly.map((c, j) => j === grip.i ? [place(c[0] + dx / w), place(c[1] + dy / h)] : c)
    // A side only moves straight outwards or inwards, however crooked the finger goes, and stays parallel. Its ends slide
    // along the sides next to it, so those keep their direction; next to an almost parallel side they would shoot off
    const n = poly.length, end = (grip.i + 1) % n, [a, b] = [poly[grip.i], poly[end]]
    const sx = (b[0] - a[0]) * w, sy = (b[1] - a[1]) * h, long = Math.hypot(sx, sy) || 1
    const nx = -sy / long, ny = sx / long, out = dx * nx + dy * ny
    const slide = (c: Point, next: Point): Point => {
        const vx = (next[0] - c[0]) * w, vy = (next[1] - c[1]) * h, along = vx * nx + vy * ny
        const [mx, my] = Math.abs(along) > 0.4 * Math.hypot(vx, vy) ? [vx * out / along, vy * out / along] : [nx * out, ny * out]
        return [place(c[0] + mx / w), place(c[1] + my / h)]
    }
    return poly.map((c, j) => j === grip.i ? slide(a, poly[(grip.i + n - 1) % n]) : j === end ? slide(b, poly[(end + 1) % n]) : c)
}

/** The point of side i closest to p (fractions of a page shown w × h pixels large). */
export function onSide(poly: Point[], i: number, p: Point, w: number, h: number): Point {
    const a = poly[i], b = poly[(i + 1) % poly.length], sx = (b[0] - a[0]) * w, sy = (b[1] - a[1]) * h
    const t = Math.min(1, Math.max(0, ((p[0] - a[0]) * w * sx + (p[1] - a[1]) * h * sy) / (sx * sx + sy * sy || 1)))
    return [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]
}
