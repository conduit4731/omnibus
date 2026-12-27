import { describe, expect, it } from 'vitest';
import { decodePanels, pairFeatures } from '@/lib/panel-ai';

// Detector output: all cx, then all cy, w, h, score (pixels of the 640 square)
const raw = (boxes: number[][]) => Float32Array.from([0, 1, 2, 3, 4].flatMap(k => boxes.map(b => b[k])));

describe('decodePanels', () => {
    it('maps boxes from the padded square to the page, clamps them, drops doubles, weak ones and boxes beside the page', () => {
        const boxes = [
            [320, 160, 400, 320, 0.9],   // top half of a 400 px wide page (padding 120 each side)
            [322, 162, 400, 320, 0.7],   // the same panel again
            [320, 480, 440, 320, 0.8],   // bottom half, reaching 20 px over both edges
            [320, 320, 100, 100, 0.2],   // too unsure
            [580, 320, 100, 640, 0.9],   // in the padding right of the page
        ];
        expect(decodePanels(raw(boxes), boxes.length, 120, 0, 400, 640)).toEqual([
            { x: 0, y: 0, w: 1, h: 0.5 },
            { x: 0, y: 0.5, w: 1, h: 0.5 },
        ]);
    });
});

describe('pairFeatures', () => {
    it('describes two panels side by side as the order model was trained', () => {
        const f = pairFeatures({ x: 0, y: 0, w: 0.5, h: 0.5 }, { x: 0.5, y: 0, w: 0.5, h: 0.25 }, 0.25, 4);
        expect(f).toEqual([0.5, -0.125, 1, 0, 2, 1, 1, 0, 1, 1, 1, 0, 0.2, 1]);
    });
});
