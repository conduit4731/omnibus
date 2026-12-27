// Fork only: finds a comic page's panels for the reader's panel view (src/components/panel-view.tsx), on the server.
// Two small models (huggingface.co/cedarrapidsboy/inkwell-panel-models) in <config>/models: a YOLOv8-nano panel detector
// (AGPL-3.0) and a reading-order classifier (MIT). About 0.1 s per page on the Unraid server's N100; loaded with the
// first page, freed after IDLE_MS without one.
// onnxruntime-node stays at 1.24.x: later versions can send telemetry to Microsoft.
import type { InferenceSession } from 'onnxruntime-node';
import path from 'path';
import sharp from 'sharp';
import { CONFIG_DIR } from '@/lib/utils/paths';

export type Rect = { x: number; y: number; w: number; h: number };  // fractions of the page, 0..1
type Scored = Rect & { score: number };

const SIZE = 640, CONF = 0.4, IOU = 0.45, IDLE_MS = 10 * 60_000;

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

/** What the order model looks at for "is a read before b" (its 14 training features, in this order). */
export function pairFeatures(a: Rect, b: Rect, medianH: number, count: number): number[] {
    const acx = a.x + a.w / 2, acy = a.y + a.h / 2, bcx = b.x + b.w / 2, bcy = b.y + b.h / 2;
    const v = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)) / Math.min(a.h, b.h);
    const h = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) / Math.min(a.w, b.w);
    return [bcx - acx, bcy - acy, v, h, a.h / b.h, a.w / b.w, +(acx < 0.5), +(bcx < 0.5), +(acy < 0.5), +(bcy < 0.5),
        +(a.h > medianH * 1.4), +(b.h > medianH * 1.4), count / 20, +(v >= 0.3 && bcx > acx)];
}

type Models = { detector: InferenceSession; order: InferenceSession; Tensor: typeof import('onnxruntime-node').Tensor };
let models: Promise<Models> | null = null;
let idle: NodeJS.Timeout | undefined;
let running = 0;

function load(): Promise<Models> {
    return models ??= (async () => {
        const { InferenceSession, Tensor } = await import('onnxruntime-node');
        const open = (name: string) => InferenceSession.create(path.join(CONFIG_DIR, 'models', name), { intraOpNumThreads: 2 });
        const [detector, order] = await Promise.all([open('comic-panels-v1.onnx'), open('panel-order-v1.onnx')]);
        return { detector, order, Tensor };
    })().catch(e => { models = null; throw e; });
}

function freeWhenIdle() {
    clearTimeout(idle);
    idle = setTimeout(() => {
        if (running) return;
        const old = models;
        models = null;
        old?.then(m => Promise.all([m.detector.release(), m.order.release()])).catch(() => {});
    }, IDLE_MS);
    idle.unref();
}

/** A page's panels in reading order (left to right; the caller's rtl = right to left). Empty: a page without panels. */
export async function findPanels(image: Buffer, rtl: boolean): Promise<Rect[]> {
    running++;
    try {
        const { data, info } = await sharp(image).resize(SIZE, SIZE, { fit: 'inside' }).flatten({ background: '#fff' })
            .toColourspace('srgb').raw().toBuffer({ resolveWithObject: true });
        const { width: w, height: h, channels } = info, plane = SIZE * SIZE;
        const padX = (SIZE - w) >> 1, padY = (SIZE - h) >> 1;
        const input = new Float32Array(3 * plane).fill(114 / 255);
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) {
            input[c * plane + (y + padY) * SIZE + x + padX] = data[(y * w + x) * channels + c] / 255;
        }
        const { detector, order, Tensor } = await load();
        const out = (await detector.run({ [detector.inputNames[0]]: new Tensor('float32', input, [1, 3, SIZE, SIZE]) }))[detector.outputNames[0]];
        const panels = decodePanels(out.data as Float32Array, out.dims[2], padX, padY, w, h);
        const n = panels.length;
        if (n < 2) return panels;

        // The model knows left-to-right pages only: a manga page is ordered as its mirror image
        const seen = rtl ? panels.map(p => ({ ...p, x: 1 - p.x - p.w })) : panels;
        const hs = seen.map(p => p.h).sort((a, b) => a - b);
        const median = (hs[(n - 1) >> 1] + hs[n >> 1]) / 2;
        const pairs = seen.flatMap((a, i) => seen.filter((_, j) => j !== i).flatMap(b => pairFeatures(a, b, median, n)));
        const res = await order.run({ [order.inputNames[0]]: new Tensor('float32', Float32Array.from(pairs), [n * (n - 1), 14]) });
        const p = res[order.outputNames[1]].data as Float32Array;  // [not before, before] per pair
        const score = seen.map((_, i) => { let s = 0; for (let k = 0; k < n - 1; k++) s += p[(i * (n - 1) + k) * 2 + 1]; return s; });
        return panels.map((_, i) => i).sort((a, b) => score[b] - score[a]).map(i => panels[i]);
    } finally {
        running--;
        freeWhenIdle();
    }
}
