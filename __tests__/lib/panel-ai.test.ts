import { describe, expect, it } from 'vitest';
import { combinePanels, decodePanels, decodeTexts, fixedSteps, isExtra, outline, pageFeatures, shareIn, joinTouching, orderTexts, pairFeatures, readingSteps, sceneTexts } from '@/lib/panel-ai';

// Detector output: all cx, then all cy, w, h, score (pixels of the 640 square), then 32 shape numbers
const raw = (boxes: number[][]) => Float32Array.from(Array.from({ length: 37 }, (_, k) => boxes.map(b => b[k] ?? (k === 5 ? 1 : 0))).flat());
// Base pictures on a 160 grid: the first is on everywhere, the second right of the diagonal, the third left of it
const protos = { data: new Float32Array(32 * 160 * 160), grid: 160 };
for (let y = 0; y < 160; y++) for (let x = 0; x < 160; x++) [1, x > y ? 1 : -1, x < y ? 1 : -1].forEach((v, k) => { protos.data[k * 25600 + y * 160 + x] = v; });

describe('decodePanels', () => {
    it('maps boxes from the padded square to the page, clamps them, drops doubles, weak ones and boxes beside the page', () => {
        const boxes = [
            [320, 160, 400, 320, 0.9],   // top half of a 400 px wide page (padding 120 each side)
            [322, 162, 400, 320, 0.7],   // the same panel again
            [320, 480, 440, 320, 0.8],   // bottom half, reaching 20 px over both edges
            [320, 320, 100, 100, 0.2],   // too unsure
            [580, 320, 100, 640, 0.9],   // in the padding right of the page
        ];
        expect(decodePanels(raw(boxes), boxes.length, 120, 0, 400, 640, protos)).toEqual([
            { x: 0, y: 0, w: 1, h: 0.5 },
            { x: 0, y: 0.5, w: 1, h: 0.5 },
        ]);
    });
});

describe('slanted panels', () => {
    it('keeps two panels whose boxes are the same but whose shapes are not, each with its outline', () => {
        const boxes = [[320, 320, 640, 640, 0.9, 0, 1], [320, 320, 640, 640, 0.8, 0, 0, 1], [320, 320, 640, 640, 0.7, 0, 1]];
        const [right, left, ...more] = decodePanels(raw(boxes), 3, 0, 0, 640, 640, protos);
        expect(more).toEqual([]);
        expect(right.poly!.length).toBeLessThanOrEqual(5);
        const text = { x: 0.7, y: 0.1, w: 0.2, h: 0.1 };
        expect(shareIn(right, text)).toBe(1);
        expect(shareIn(left, text)).toBe(0);
    });

    it('takes the boxes of one detector, the outlines and the missed panels of the other', () => {
        const r = (x: number, y: number, w: number, h: number) => ({ x, y, w, h });
        const upper = { ...r(0, 0, 1, 0.5), poly: [[0, 0], [1, 0], [0, 0.5]] }, lower = { ...r(0, 0, 1, 0.5), poly: [[1, 0], [1, 0.5], [0, 0.5]] };
        const quiet = r(0, 0.5, 0.6, 0.5);
        const got = combinePanels([r(0, 0, 0.9, 0.45), quiet], [upper, lower, r(0, 0.5, 0.25, 0.5), r(0.65, 0.5, 0.35, 0.5)]);
        // the slanted box gets its outline, its neighbour is added, half of the quiet panel is not, the missed one is
        expect(got).toEqual([upper, quiet, lower, r(0.65, 0.5, 0.35, 0.5)]);
        expect(combinePanels([], [r(0, 0, 1, 0.55)])).toEqual([]);                         // a splash page
        expect(combinePanels([], [upper, lower, quiet])).toHaveLength(3);
    });

    it('describes an outline by its corners', () => {
        const square = [[0, 0], [0.5, 0], [1, 0], [1, 1], [0.5, 0.5], [0, 1], [0, 0.5]];
        expect(outline(square)).toHaveLength(4);
        expect(outline([[0, 0], [1, 1], [0.5, 0.5]])).toHaveLength(2);  // a line: no area, the caller keeps the box
    });
});

describe('panels drawn by hand', () => {
    it('keeps their order and outline; a text outside of them follows the nearest one', () => {
        const slanted = [[0, 0], [1, 0], [1, 0.3], [0, 0.5]], box = [[0, 0.6], [0.5, 0.6], [0.5, 0.9], [0, 0.9]];
        const inside = { x: 0.1, y: 0.05, w: 0.2, h: 0.1 }, beside = { x: 0.6, y: 0.7, w: 0.2, h: 0.1 };
        const { steps, extra } = fixedSteps([box, slanted], [inside, beside], false);
        expect(extra).toBe(false);
        expect(steps.map(s => [s.text, s.poly?.length, s.y])).toEqual([[undefined, undefined, 0.6], ['loose', undefined, 0.7], [undefined, 4, 0], ['scene', undefined, 0.05]]);
    });
});

describe('covers, ads and credits', () => {
    const r = { x: 0, y: 0, w: 0.4, h: 0.3 }, bubble = { x: 0, y: 0, w: 0.1, h: 0.05, free: false }, title = { x: 0, y: 0, w: 0.8, h: 0.3, free: true };
    it('knows a cover and a credits page from a story page in the middle', () => {
        const story = pageFeatures([r, r, r, r, r], [bubble, bubble, bubble, bubble], 0.65, { index: 9, count: 24 });
        expect(story).toHaveLength(15);
        expect(isExtra(story)).toBe(false);
        expect(isExtra(pageFeatures([], [title, title], 0.65, { index: 0, count: 24 }))).toBe(true);
        expect(isExtra(pageFeatures([], [title, title], 0.65, { index: 23, count: 24 }))).toBe(true);
    });
});

describe('pairFeatures', () => {
    it('describes two panels side by side as the order model was trained', () => {
        const f = pairFeatures({ x: 0, y: 0, w: 0.5, h: 0.5 }, { x: 0.5, y: 0, w: 0.5, h: 0.25 }, 0.25, 4);
        expect(f).toEqual([0.5, -0.125, 1, 0, 2, 1, 1, 0, 1, 1, 1, 0, 0.2, 1]);
    });
});

describe('texts of a page', () => {
    const r = (x: number, y: number, w: number, h: number) => ({ x, y, w, h });

    it('keeps bubbles and sure free text, not the lettering inside a bubble or the same text twice', () => {
        const boxes = [0.1, 0.1, 0.3, 0.2, /**/ 0.12, 0.12, 0.28, 0.18, /**/ 0.11, 0.1, 0.3, 0.2, /**/ 0.6, 0.5, 1.1, 0.75, /**/ 0.5, 0.9, 0.6, 0.95];
        const texts = decodeTexts([0, 1, 2, 2, 2].map(BigInt), boxes, [0.9, 0.9, 0.8, 0.5, 0.3]);
        expect(texts.map(t => [t.x, t.y])).toEqual([[0.1, 0.1], [0.6, 0.5]]);
        expect(texts[1].w).toBeCloseTo(0.4);
    });

    it('joins touching bubbles, but not into a piece too big to read', () => {
        expect(joinTouching([r(0.1, 0.1, 0.1, 0.05), r(0.5, 0.1, 0.1, 0.05), r(0.18, 0.14, 0.1, 0.05)])).toHaveLength(2);
        expect(joinTouching([r(0, 0, 0.3, 0.1), r(0.29, 0, 0.3, 0.1)])).toHaveLength(2);
    });

    it('reads line by line, a manga from the right', () => {
        const a = r(0.1, 0.12, 0.1, 0.1), b = r(0.5, 0.1, 0.1, 0.1), c = r(0.1, 0.4, 0.1, 0.1);
        expect(orderTexts([c, b, a], false)).toEqual([a, b, c]);
        expect(orderTexts([c, a, b], true)).toEqual([b, a, c]);
    });

    it('walks scene by scene, each with its texts; a text outside every panel is a step, one in an inset belongs to the inset', () => {
        const big = r(0, 0, 1, 0.5), inset = r(0.6, 0.1, 0.3, 0.3), silent = r(0, 0.5, 0.5, 0.3);
        const one = r(0.1, 0.1, 0.1, 0.05), two = r(0.65, 0.15, 0.1, 0.05), loose = r(0.7, 0.9, 0.1, 0.05);
        const panels = [big, inset, silent], { scenes, inside } = sceneTexts(panels, [two, one, loose]);
        expect(scenes).toEqual([big, inset, silent, loose]);
        const text = (t: object) => ({ ...t, text: 'scene' });
        expect(readingSteps(scenes, panels, inside, false)).toEqual([big, text(one), inset, text(two), silent, { ...loose, text: 'loose' }]);
    });
});
