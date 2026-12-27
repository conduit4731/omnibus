// Fork only: works out how the reader's panel view (src/components/panel-view.tsx) walks through a comic page, on the
// server: each panel, then the texts in it one by one. Three small models in <config>/models: a YOLOv8-nano
// panel detector (AGPL-3.0) and a reading-order classifier (MIT) from huggingface.co/cedarrapidsboy/inkwell-panel-models,
// and detector-v4-s_int8 (Apache-2.0) from huggingface.co/ogkalu/comic-text-and-bubble-detector for speech bubbles,
// caption boxes of any colour and shouts without a bubble. Loaded with the first page, freed after IDLE_MS without one.
// onnxruntime-node stays at 1.24.x: later versions can send telemetry to Microsoft.
import type { InferenceSession } from 'onnxruntime-node';
import path from 'path';
import sharp from 'sharp';
import { CONFIG_DIR } from '@/lib/utils/paths';

export type Rect = { x: number; y: number; w: number; h: number };  // fractions of the page, 0..1
export type Step = Rect & { text?: 'scene' | 'loose' };  // a bubble or caption: of the scene before it, or outside every panel
type Scored = Rect & { score: number };

const SIZE = 640, CONF = 0.4, IOU = 0.45, BUBBLE_CONF = 0.35, FREE_TEXT_CONF = 0.45, IDLE_MS = 10 * 60_000;

const overlap = (a: Rect, b: Rect) =>
    Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

/** The detector's raw output ([cx, cy, w, h, score] × n, in pixels of the padded square) as panels of the page. */
export function decodePanels(out: Float32Array, n: number, padX: number, padY: number, w: number, h: number): Rect[] {
    const found: Scored[] = [];
    for (let i = 0; i < n; i++) {
        const score = out[4 * n + i];
        if (score < CONF) continue;
        const bw = out[2 * n + i], bh = out[3 * n + i];
        const x0 = Math.max(0, (out[i] - bw / 2 - padX) / w), y0 = Math.max(0, (out[n + i] - bh / 2 - padY) / h);
        const x1 = Math.min(1, (out[i] + bw / 2 - padX) / w), y1 = Math.min(1, (out[n + i] + bh / 2 - padY) / h);
        if (x1 - x0 < 0.03 || y1 - y0 < 0.03) continue;  // slivers, and boxes in the padding beside the page
        found.push({ x: x0, y: y0, w: x1 - x0, h: y1 - y0, score });
    }
    const kept: Scored[] = [];
    for (const b of found.sort((a, c) => c.score - a.score)) {
        if (!kept.some(k => { const i = overlap(k, b); return i / (k.w * k.h + b.w * b.h - i) > IOU; })) kept.push(b);
    }
    return kept.map(({ x, y, w, h }) => ({ x, y, w, h }));
}

/** The text model's output as texts of the page. Classes: 0 bubble or caption box, 1 the lettering inside one, 2 text without a bubble. */
export function decodeTexts(labels: ArrayLike<number | bigint>, boxes: ArrayLike<number>, scores: ArrayLike<number>): Rect[] {
    const found = Array.from(scores, (score, i) => {
        const x = Math.max(0, boxes[4 * i]), y = Math.max(0, boxes[4 * i + 1]);
        return { kind: Number(labels[i]), score, x, y, w: Math.min(1, boxes[4 * i + 2]) - x, h: Math.min(1, boxes[4 * i + 3]) - y };
    }).filter(b => b.w > 0 && b.h > 0 && (b.kind === 0 ? b.score >= BUBBLE_CONF : b.kind === 2 && b.score >= FREE_TEXT_CONF));
    const kept: Rect[] = [];
    for (const { x, y, w, h } of found.sort((a, b) => a.kind - b.kind || b.score - a.score)) {
        const r = { x, y, w, h };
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
export function sceneTexts(panels: Rect[], texts: Rect[]): { scenes: Rect[]; inside: Map<Rect, Rect[]> } {
    const inside = new Map<Rect, Rect[]>(), loose: Rect[] = [];
    for (const t of texts) {
        // Most of the text; of two panels that both have it (an inset), the smaller one
        const share = (p: Rect) => overlap(p, t) / (t.w * t.h);
        const best = Math.max(0, ...panels.map(share));
        const home = best < 0.4 ? undefined : panels.filter(p => share(p) > best - 0.1).sort((a, b) => a.w * a.h - b.w * b.h)[0];
        if (home) inside.set(home, [...(inside.get(home) || []), t]); else loose.push(t);
    }
    return { scenes: [...panels, ...joinTouching(loose)], inside };
}

/** The walk through the page: each scene, then its texts. scenes in reading order. */
export function readingSteps(scenes: Rect[], panels: Rect[], inside: Map<Rect, Rect[]>, rtl: boolean): Step[] {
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

type Models = { detector: InferenceSession; order: InferenceSession; text: InferenceSession; Tensor: typeof import('onnxruntime-node').Tensor };
let models: Promise<Models> | null = null;
let idle: NodeJS.Timeout | undefined;
let running = 0;

function load(): Promise<Models> {
    return models ??= (async () => {
        const { InferenceSession, Tensor } = await import('onnxruntime-node');
        const open = (name: string) => InferenceSession.create(path.join(CONFIG_DIR, 'models', name), { intraOpNumThreads: 2 });
        const [detector, order, text] = await Promise.all([open('comic-panels-v1.onnx'), open('panel-order-v1.onnx'), open('comic-text-v1.onnx')]);
        return { detector, order, text, Tensor };
    })().catch(e => { models = null; throw e; });
}

function freeWhenIdle() {
    clearTimeout(idle);
    idle = setTimeout(() => {
        if (running) return;
        const old = models;
        models = null;
        old?.then(m => Promise.all([m.detector.release(), m.order.release(), m.text.release()])).catch(() => {});
    }, IDLE_MS);
    idle.unref();
}

/** The order the scenes are read in (left to right; rtl = right to left). */
async function orderScenes(scenes: Rect[], rtl: boolean, { order, Tensor }: Models): Promise<Rect[]> {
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

/** The steps through a page in reading order. Empty: a page with neither panels nor text. */
export async function findSteps(image: Buffer, rtl: boolean): Promise<Step[]> {
    running++;
    try {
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
        const { width: w, height: h } = padded.info, padX = (SIZE - w) >> 1, padY = (SIZE - h) >> 1;
        const m = await load(), { detector, text, Tensor } = m;
        const out = (await detector.run({ [detector.inputNames[0]]: new Tensor('float32', planes(padded, padX, padY), [1, 3, SIZE, SIZE]) }))[detector.outputNames[0]];
        const found = await text.run({
            images: new Tensor('float32', planes(square, 0, 0), [1, 3, SIZE, SIZE]),
            orig_target_sizes: new Tensor('int64', BigInt64Array.from([BigInt(1), BigInt(1)]), [1, 2]),  // boxes as fractions
        });
        const texts = decodeTexts(found.labels.data as BigInt64Array, found.boxes.data as Float32Array, found.scores.data as Float32Array);
        let panels = decodePanels(out.data as Float32Array, out.dims[2], padX, padY, w, h);
        if (!panels.length && texts.length) panels = [{ x: 0, y: 0, w: 1, h: 1 }];  // a splash page is one scene
        const { scenes, inside } = sceneTexts(panels, texts);
        return readingSteps(await orderScenes(scenes, rtl, m), panels, inside, rtl);
    } finally {
        running--;
        freeWhenIdle();
    }
}
