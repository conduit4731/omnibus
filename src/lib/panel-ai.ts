// Fork only: works out how the reader's panel view (src/components/panel-view.tsx) walks through a comic page, on the
// server: each panel, then the texts in it one by one. Four small models in <config>/models: a YOLOv8-nano
// panel detector (AGPL-3.0) and a reading-order classifier (MIT) from huggingface.co/cedarrapidsboy/inkwell-panel-models,
// comic-panels-v2, trained on from that detector to outline slanted and curved panels (own work, so AGPL-3.0 too),
// and detector-v4-s_int8 (Apache-2.0) from huggingface.co/ogkalu/comic-text-and-bubble-detector for speech bubbles,
// caption boxes of any colour and shouts without a bubble. Loaded with the first page, freed after IDLE_MS without one.
// onnxruntime-node stays at 1.24.x: later versions can send telemetry to Microsoft.
import type { InferenceSession } from 'onnxruntime-node';
import path from 'path';
import sharp from 'sharp';
import { CONFIG_DIR } from '@/lib/utils/paths';

export type Rect = { x: number; y: number; w: number; h: number };  // fractions of the page, 0..1
/** One stop of the walk. text: a bubble or caption, of the scene before it or outside every panel. poly: a panel's own outline when it is no rectangle. */
export type Step = Rect & { text?: 'scene' | 'loose'; poly?: number[][] };
/** extra: a cover, ad, credits or letters page, not part of the story */
export type PageSteps = { steps: Step[]; extra: boolean; fixed?: boolean; canFix?: boolean };  // fixed: drawn by hand; canFix: this user may
type Text = Rect & { free: boolean };  // free: lettering without a bubble or box around it
type Scored = Rect & { score: number };

const SIZE = 640, CONF = 0.4, IOU = 0.45, BUBBLE_CONF = 0.35, FREE_TEXT_CONF = 0.45, IDLE_MS = 10 * 60_000;

const overlap = (a: Rect, b: Rect) =>
    Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

/** Panel shapes from the detector: 32 numbers per box, mixed from 32 base pictures (GRID × GRID over the padded square). */
export type Protos = { data: Float32Array; grid: number };

/** The outline of a panel as few corners as describe it: the hull of its pixels, corners that hardly matter dropped. */
export function outline(points: number[][]): number[][] {
    const cross = (o: number[], a: number[], b: number[]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const half = (ps: number[][]) => {
        const h: number[][] = [];
        for (const p of ps) { while (h.length > 1 && cross(h[h.length - 2], h[h.length - 1], p) <= 0) h.pop(); h.push(p); }
        return h.slice(0, -1);
    };
    const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const hull = [...half(sorted), ...half([...sorted].reverse())], whole = area(hull);
    while (hull.length > 3) {
        const cut = hull.map((p, i) => cross(hull.at(i - 1)!, p, hull[(i + 1) % hull.length]) / 2);
        const least = cut.indexOf(Math.min(...cut));
        if (cut[least] > (hull.length > 8 ? 0.02 : 0.004) * whole) break;
        hull.splice(least, 1);
    }
    return hull;
}
const area = (poly: number[][]) => Math.abs(poly.reduce((s, [x, y], i) => { const [u, v] = poly[(i + 1) % poly.length]; return s + x * v - u * y; }, 0)) / 2;

const isInside = (p: Step, x: number, y: number) => {
    if (!p.poly) return x >= p.x && x <= p.x + p.w && y >= p.y && y <= p.y + p.h;
    let inside = false;
    p.poly.forEach(([ax, ay], k) => { const [bx, by] = p.poly![(k + 1) % p.poly!.length]; if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) inside = !inside; });
    return inside;
};

/** How much of a text or panel t lies in the panel p, 0..1; by their outlines if they are no rectangles. */
export function shareIn(p: Step, t: Step): number {
    if (!p.poly && !t.poly) return overlap(p, t) / (t.w * t.h);
    let n = 0, all = 0;
    for (let i = 0; i < 144; i++) {
        const x = t.x + t.w * ((i % 12) + 0.5) / 12, y = t.y + t.h * (Math.floor(i / 12) + 0.5) / 12;
        if (!isInside(t, x, y)) continue;
        all++;
        if (isInside(p, x, y)) n++;
    }
    return all ? n / all : 0;
}

const likeness = (a: Rect, b: Rect) => { const i = overlap(a, b); return i / (a.w * a.h + b.w * b.h - i); };

/**
 * The panels of both detectors. found: from the one that knows real pages best, but only as boxes. shaped: from ours,
 * trained on slanted and curved gutters, which cuts up quiet art now and then. So ours gives a found panel its
 * outline, and adds a panel only where nothing was found.
 */
export function combinePanels(found: Step[], shaped: Step[]): Step[] {
    // No box at all is mostly one big picture: a piece of it is no panel
    if (!found.length && shaped.reduce((sum, s) => sum + s.w * s.h, 0) < 0.7) return [];
    const panels: Step[] = [], used = new Set<Step>();
    for (const box of found) {
        const twin = shaped.reduce<Step | null>((best, s) => likeness(s, box) > Math.max(IOU, best ? likeness(best, box) : 0) ? s : best, null);
        if (twin?.poly && used.has(twin)) continue;  // two boxes on one slanted panel
        if (twin) used.add(twin);
        panels.push(twin?.poly ? twin : box);
    }
    for (const s of shaped) if (!used.has(s) && !panels.some(p => shareIn(p, s) > 0.25 || shareIn(s, p) > 0.25)) panels.push(s);
    return panels;
}

/** A detector's raw output ([cx, cy, w, h, score, then 32 shape numbers if it knows shapes] × n, in pixels of the padded square) as panels of the page. */
export function decodePanels(out: Float32Array, n: number, padX: number, padY: number, w: number, h: number, protos?: Protos): Step[] {
    const found: (Scored & { i: number })[] = [];
    for (let i = 0; i < n; i++) {
        const score = out[4 * n + i];
        if (score < CONF) continue;
        const bw = out[2 * n + i], bh = out[3 * n + i];
        const x0 = Math.max(0, (out[i] - bw / 2 - padX) / w), y0 = Math.max(0, (out[n + i] - bh / 2 - padY) / h);
        const x1 = Math.min(1, (out[i] + bw / 2 - padX) / w), y1 = Math.min(1, (out[n + i] + bh / 2 - padY) / h);
        if (x1 - x0 < 0.03 || y1 - y0 < 0.03) continue;  // slivers, and boxes in the padding beside the page
        found.push({ x: x0, y: y0, w: x1 - x0, h: y1 - y0, score, i });
    }
    if (!protos) {
        const kept: Rect[] = [];
        for (const { x, y, w, h } of found.sort((a, c) => c.score - a.score)) if (!kept.some(k => likeness(k, { x, y, w, h }) > IOU)) kept.push({ x, y, w, h });
        return kept;
    }
    const { data, grid } = protos, cell = SIZE / grid, plane = grid * grid;
    const shapeOf = (b: Scored & { i: number }) => {
        const on = new Set<number>();
        const x0 = Math.floor((b.x * w + padX) / cell), x1 = Math.min(grid - 1, Math.floor(((b.x + b.w) * w + padX) / cell));
        const y0 = Math.floor((b.y * h + padY) / cell), y1 = Math.min(grid - 1, Math.floor(((b.y + b.h) * h + padY) / cell));
        const mix = Array.from({ length: 32 }, (_, k) => out[(5 + k) * n + b.i]);
        for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
            let v = 0;
            for (let k = 0; k < 32; k++) v += mix[k] * data[k * plane + y * grid + x];
            if (v > 0) on.add(y * grid + x);
        }
        // The largest connected piece: a few stray cells in a corner would stretch the outline of a slanted panel to its box
        let mask = new Set<number>();
        for (const start of on) {
            const piece = new Set([start]);
            for (const c of piece) for (const o of [c - grid, c + grid, c - 1, c + 1]) if (on.has(o) && Math.abs((o % grid) - (c % grid)) < 2) piece.add(o);
            piece.forEach(c => on.delete(c));
            if (piece.size > mask.size) mask = piece;
        }
        return mask;
    };
    const kept: (Scored & { mask: Set<number> })[] = [];
    for (const b of found.sort((a, c) => c.score - a.score)) {
        const near = kept.filter(k => likeness(k, b) > IOU);
        const mask = shapeOf(b);
        // The boxes of two slanted neighbours can cover each other almost completely: only the same shape is the same panel
        if (near.some(k => { let i = 0; for (const c of mask) if (k.mask.has(c)) i++; return i / (k.mask.size + mask.size - i || 1) > IOU; })) continue;
        kept.push({ ...b, mask });
    }
    return kept.map(({ x, y, w: bw, h: bh, mask }) => {
        const box = { x, y, w: bw, h: bh };
        const rows = new Map<number, [number, number]>();
        for (const c of mask) { const r = Math.floor(c / grid), q = c % grid, e = rows.get(r); rows.set(r, e ? [Math.min(e[0], q), Math.max(e[1], q)] : [q, q]); }
        if (rows.size < 3) return box;
        const inBox = (px: number, py: number) => [Math.min(x + bw, Math.max(x, (px * cell - padX) / w)), Math.min(y + bh, Math.max(y, (py * cell - padY) / h))];
        const poly = outline([...rows].flatMap(([r, [l, q]]) => [inBox(l, r), inBox(q + 1, r), inBox(l, r + 1), inBox(q + 1, r + 1)]));
        return area(poly) > 0.93 * bw * bh || poly.length < 3 ? box : { ...box, poly };
    });
}

/** The text model's output as texts of the page. Classes: 0 bubble or caption box, 1 the lettering inside one, 2 text without a bubble. */
export function decodeTexts(labels: ArrayLike<number | bigint>, boxes: ArrayLike<number>, scores: ArrayLike<number>): Text[] {
    const found = Array.from(scores, (score, i) => {
        const x = Math.max(0, boxes[4 * i]), y = Math.max(0, boxes[4 * i + 1]);
        return { kind: Number(labels[i]), score, x, y, w: Math.min(1, boxes[4 * i + 2]) - x, h: Math.min(1, boxes[4 * i + 3]) - y };
    }).filter(b => b.w > 0 && b.h > 0 && (b.kind === 0 ? b.score >= BUBBLE_CONF : b.kind === 2 && b.score >= FREE_TEXT_CONF));
    const kept: Text[] = [];
    for (const { x, y, w, h, kind } of found.sort((a, b) => a.kind - b.kind || b.score - a.score)) {
        const r = { x, y, w, h, free: kind === 2 };
        if (!kept.some(k => overlap(k, r) > 0.5 * Math.min(k.w * k.h, w * h))) kept.push(r);
    }
    return kept;
}

const union = (a: Rect, b: Rect): Rect => {
    const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
    return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
};

/** Bubbles that touch are read together, unless that makes a piece too big to read when zoomed. */
export function joinTouching(texts: Rect[]): Rect[] {
    const out = [...texts], gap = 0.004;
    for (let i = 0; i < out.length; i++) for (let j = i + 1; j < out.length; j++) {
        const a = out[i], u = union(a, out[j]);
        if (u.w > 0.4 || u.h > 0.2 || u.w * u.h > 0.035 || !overlap({ x: a.x - gap, y: a.y - gap, w: a.w + 2 * gap, h: a.h + 2 * gap }, out[j])) continue;
        out[i] = u; out.splice(j, 1); i = -1;  // the joined one may touch others now: start over
        break;
    }
    return out;
}

/** Texts of one scene as they are read: line by line, side by side ones left to right (rtl: right to left). */
export function orderTexts(texts: Rect[], rtl: boolean): Rect[] {
    const before = (a: Rect, b: Rect) => {
        const sameLine = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) >= 0.35 * Math.min(a.h, b.h);
        return sameLine ? (rtl ? a.x + a.w > b.x + b.w : a.x < b.x) : a.y < b.y;
    };
    const left = [...texts], out: Rect[] = [];
    while (left.length) {
        // "before" can run in a circle over three bubbles: take the one with the fewest others before it
        const waits = left.map(t => left.filter(o => o !== t && before(o, t)).length);
        out.push(...left.splice(waits.indexOf(Math.min(...waits)), 1));
    }
    return out;
}

/** Sorts the texts into the panels; those outside every panel are scenes of their own. */
export function sceneTexts(panels: Step[], texts: Rect[]): { scenes: Step[]; inside: Map<Rect, Rect[]> } {
    const inside = new Map<Rect, Rect[]>(), loose: Rect[] = [];
    for (const t of texts) {
        // Most of the text; of two panels that both have it (an inset), the smaller one
        const share = (p: Step) => shareIn(p, t);
        const best = Math.max(0, ...panels.map(share));
        const home = best < 0.4 ? undefined : panels.filter(p => share(p) > best - 0.1).sort((a, b) => a.w * a.h - b.w * b.h)[0];
        if (home) inside.set(home, [...(inside.get(home) || []), t]); else loose.push(t);
    }
    return { scenes: [...panels, ...joinTouching(loose)], inside };
}

/** The walk through the page: each scene, then its texts. scenes in reading order. */
export function readingSteps(scenes: Step[], panels: Step[], inside: Map<Rect, Rect[]>, rtl: boolean): Step[] {
    return scenes.flatMap((s): Step[] => {
        if (!panels.includes(s)) return [{ ...s, text: 'loose' }];
        // A text that nearly fills its panel is readable there already
        const texts = orderTexts(joinTouching(inside.get(s) || []), rtl).filter(t => t.w < 0.7 * s.w || t.h < 0.7 * s.h);
        return [s, ...texts.map(t => ({ ...t, text: 'scene' as const }))];
    });
}

/** What the order model looks at for "is a read before b" (its 14 training features, in this order). */
export function pairFeatures(a: Rect, b: Rect, medianH: number, count: number): number[] {
    const acx = a.x + a.w / 2, acy = a.y + a.h / 2, bcx = b.x + b.w / 2, bcy = b.y + b.h / 2;
    const v = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)) / Math.min(a.h, b.h);
    const h = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) / Math.min(a.w, b.w);
    return [bcx - acx, bcy - acy, v, h, a.h / b.h, a.w / b.w, +(acx < 0.5), +(bcx < 0.5), +(acy < 0.5), +(bcy < 0.5),
        +(a.h > medianH * 1.4), +(b.h > medianH * 1.4), count / 20, +(v >= 0.3 && bcx > acx)];
}

type Models = { detector: InferenceSession; shapes: InferenceSession; order: InferenceSession; text: InferenceSession; Tensor: typeof import('onnxruntime-node').Tensor };
let models: Promise<Models> | null = null;
let idle: NodeJS.Timeout | undefined;
let running = 0;

function load(): Promise<Models> {
    return models ??= (async () => {
        const { InferenceSession, Tensor } = await import('onnxruntime-node');
        const open = (name: string) => InferenceSession.create(path.join(CONFIG_DIR, 'models', name), { intraOpNumThreads: 2 });
        const [detector, shapes, order, text] = await Promise.all([open('comic-panels-v1.onnx'), open('comic-panels-v2.onnx'), open('panel-order-v1.onnx'), open('comic-text-v1.onnx')]);
        return { detector, shapes, order, text, Tensor };
    })().catch(e => { models = null; throw e; });
}

function freeWhenIdle() {
    clearTimeout(idle);
    idle = setTimeout(() => {
        if (running) return;
        const old = models;
        models = null;
        old?.then(m => Promise.all([m.detector.release(), m.shapes.release(), m.order.release(), m.text.release()])).catch(() => {});
    }, IDLE_MS);
    idle.unref();
}

/** The order the scenes are read in (left to right; rtl = right to left). */
async function orderScenes(scenes: Step[], rtl: boolean, { order, Tensor }: Models): Promise<Step[]> {
    const n = scenes.length;
    if (n < 2) return scenes;
    // The model knows left-to-right pages only: a manga page is ordered as its mirror image
    const seen = rtl ? scenes.map(p => ({ ...p, x: 1 - p.x - p.w })) : scenes;
    const hs = seen.map(p => p.h).sort((a, b) => a - b);
    const median = (hs[(n - 1) >> 1] + hs[n >> 1]) / 2;
    const pairs = seen.flatMap((a, i) => seen.filter((_, j) => j !== i).flatMap(b => pairFeatures(a, b, median, n)));
    const res = await order.run({ [order.inputNames[0]]: new Tensor('float32', Float32Array.from(pairs), [n * (n - 1), 14]) });
    const p = res[order.outputNames[1]].data as Float32Array;  // [not before, before] per pair
    const score = seen.map((_, i) => { let s = 0; for (let k = 0; k < n - 1; k++) s += p[(i * (n - 1) + k) * 2 + 1]; return s; });
    return scenes.map((_, i) => i).sort((a, b) => score[b] - score[a]).map(i => scenes[i]);
}

/** What tells a cover, ad, credits or letters page from the story: how much is panels, bubbles and bare lettering, and where in the issue. */
export function pageFeatures(panels: Rect[], texts: Text[], ratio: number, { index, count }: Place): number[] {
    const size = (rs: Rect[]) => rs.reduce((sum, r) => sum + r.w * r.h, 0);
    const free = texts.filter(t => t.free), boxed = texts.filter(t => !t.free), left = count - 1 - index;
    return [panels.length, size(panels), boxed.length, free.length, size(boxed), size(free), Math.max(0, ...free.map(t => t.w * t.h)), ratio,
        ...[index === 0, index === 1, index === 2, index === 3, left === 0, left === 1, left === 2 || left === 3].map(Number)];
}
type Place = { index: number; count: number };

// Logistic regression over pageFeatures(), fitted on 892 pages of 90 issues sorted by hand
const EXTRA_WEIGHTS = [0.11, -1.66, -0.32, 0.54, 3.60, 4.29, 2.88, 2.18, 8.46, 4.66, 0.44, 1.08, 5.83, 4.31, 3.51], EXTRA_BIAS = -5.89, EXTRA_SURE = 0.85;
export function isExtra(features: number[]): boolean {
    const sum = features.reduce((s, f, i) => s + f * EXTRA_WEIGHTS[i], EXTRA_BIAS);
    return 1 / (1 + Math.exp(-sum)) > EXTRA_SURE;
}

/** Panels and texts on a page. */
export async function analysePage(image: Buffer) {
    // The panel model wants the page in a padded square, the text model stretched to the square
    const pixels = (fit: 'inside' | 'fill') => sharp(image).resize(SIZE, SIZE, { fit }).flatten({ background: '#fff' })
        .toColourspace('srgb').raw().toBuffer({ resolveWithObject: true });
    const [padded, square] = await Promise.all([pixels('inside'), pixels('fill')]);
    const plane = SIZE * SIZE;
    const planes = ({ data, info: { width: w, height: h, channels } }: typeof padded, padX: number, padY: number) => {
        const input = new Float32Array(3 * plane).fill(114 / 255);
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) {
            input[c * plane + (y + padY) * SIZE + x + padX] = data[(y * w + x) * channels + c] / 255;
        }
        return input;
    };
    const { width: w, height: h, channels } = padded.info, padX = (SIZE - w) >> 1, padY = (SIZE - h) >> 1;
    const models = await load(), { detector, shapes, text, Tensor } = models;
    const input = new Tensor('float32', planes(padded, padX, padY), [1, 3, SIZE, SIZE]);
    const look = async (model: InferenceSession) => {
        const seen = await model.run({ [model.inputNames[0]]: input });
        const [out, protos] = model.outputNames.map(name => seen[name]);
        return decodePanels(out.data as Float32Array, out.dims[2], padX, padY, w, h, protos && { data: protos.data as Float32Array, grid: protos.dims[2] });
    };
    const found = await text.run({
        images: new Tensor('float32', planes(square, 0, 0), [1, 3, SIZE, SIZE]),
        orig_target_sizes: new Tensor('int64', BigInt64Array.from([BigInt(1), BigInt(1)]), [1, 2]),  // boxes as fractions
    });
    const texts = decodeTexts(found.labels.data as BigInt64Array, found.boxes.data as Float32Array, found.scores.data as Float32Array);
    // A bar of one colour is page margin, not a panel, unless someone speaks in it
    const plain = (p: Step) => {
        let n = 0, sum = 0, squares = 0;
        for (let y = Math.ceil((p.y + 0.01) * h); y < (p.y + p.h - 0.01) * h; y += 3) for (let x = Math.ceil((p.x + 0.01) * w); x < (p.x + p.w - 0.01) * w; x += 3) {
            if (p.poly && !isInside(p, x / w, y / h)) continue;
            const v = padded.data[(y * w + x) * channels + 1]; n++; sum += v; squares += v * v;
        }
        return n > 0 && squares / n - (sum / n) ** 2 < 16;
    };
    const panels = combinePanels(await look(detector), await look(shapes))
        .filter(p => texts.some(t => shareIn(p, t) > 0.5) || !plain(p));
    return { panels, texts, ratio: w / h, models };
}

const asStep = (poly: number[][]): Step => {
    const xs = poly.map(c => c[0]), ys = poly.map(c => c[1]), x = Math.min(...xs), y = Math.min(...ys);
    const box = { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
    return area(poly) > 0.995 * box.w * box.h ? box : { ...box, poly };
};

/** The steps through a page whose panels were drawn by hand, in their order; a text outside of them follows the nearest one. */
export function fixedSteps(polys: number[][][], texts: Rect[], rtl: boolean): PageSteps {
    const panels = polys.map(asStep), { scenes, inside } = sceneTexts(panels, texts), loose = scenes.slice(panels.length);
    const away = (p: Rect, t: Rect) => Math.hypot(Math.max(p.x - t.x - t.w, t.x - p.x - p.w, 0), Math.max(p.y - t.y - t.h, t.y - p.y - p.h, 0));
    const nearest = (t: Rect) => panels.reduce((best, p) => away(p, t) < away(best, t) ? p : best);
    return { steps: readingSteps(panels.flatMap(p => [p, ...loose.filter(t => nearest(t) === p)]), panels, inside, rtl), extra: !panels.length };
}

/**
 * The steps through a page in reading order. Empty: a page with neither panels nor text. place: which page of the issue it is.
 * fixed: the panels drawn by hand; none of them means the page is no story page.
 */
export async function findSteps(image: Buffer, rtl: boolean, place: Place, fixed?: number[][][]): Promise<PageSteps> {
    if (fixed && !fixed.length) return { steps: [], extra: true };
    running++;
    try {
        const { panels: found, texts, ratio, models } = await analysePage(image);
        if (fixed) return fixedSteps(fixed, texts.map(({ x, y, w, h }) => ({ x, y, w, h })), rtl);
        const extra = (place.index === 0 && place.count > 2) || isExtra(pageFeatures(found, texts, ratio, place));  // an issue opens with its cover
        const panels = found.length || !texts.length ? found : [{ x: 0, y: 0, w: 1, h: 1 }];  // a splash page is one scene
        const { scenes, inside } = sceneTexts(panels, texts.map(({ x, y, w, h }) => ({ x, y, w, h })));
        return { steps: readingSteps(await orderScenes(scenes, rtl, models), panels, inside, rtl), extra };
    } finally {
        running--;
        freeWhenIdle();
    }
}
