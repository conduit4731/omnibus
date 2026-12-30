// Fork only: panels drawn by hand in the reader ("Fix Panels"). One small file per page in the config folder: it is
// what the reader follows from then on, and what the panel model can be trained and measured with later.
// shortcut: found by the file's path, so moving or renaming an issue loses its corrections; key them by issue id if that hurts
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { CONFIG_DIR } from '@/lib/utils/paths';

export type PanelFix = { path: string; page: string; crop: boolean; panels: number[][][]; at: string };

const fileOf = (filePath: string, page: string, crop: boolean) =>
    path.join(CONFIG_DIR, 'panel-fixes', crypto.createHash('md5').update(`${filePath}\n${page}\n${crop}`).digest('hex') + '.json');

const area = (poly: number[][]) => Math.abs(poly.reduce((s, [x, y], i) => { const [u, v] = poly[(i + 1) % poly.length]; return s + x * v - u * y; }, 0)) / 2;

/** Outlines in reading order as the reader sent them (corners as fractions of the page), or null if they are none. */
export function readPanels(value: unknown): number[][][] | null {
    if (!Array.isArray(value) || value.length > 60) return null;
    const panels = value.map(poly => Array.isArray(poly) && poly.length >= 3 && poly.length <= 40
        && poly.every(c => Array.isArray(c) && c.length === 2 && c.every(Number.isFinite))
        ? poly.map(c => c.map((v: number) => Math.round(Math.min(1, Math.max(0, v)) * 1e4) / 1e4)) : null);
    return panels.every((p): p is number[][] => !!p && area(p) > 0.0005) ? panels : null;
}

export const loadFix = (filePath: string, page: string, crop: boolean): Promise<PanelFix | null> =>
    fs.promises.readFile(fileOf(filePath, page, crop), 'utf8').then(JSON.parse).catch(() => null);

export async function saveFix(fix: PanelFix) {
    const file = fileOf(fix.path, fix.page, fix.crop);
    await fs.promises.mkdir(path.dirname(file), { recursive: true });
    await fs.promises.writeFile(`${file}.tmp`, JSON.stringify(fix));
    await fs.promises.rename(`${file}.tmp`, file);
}

export const deleteFix = (filePath: string, page: string, crop: boolean) => fs.promises.rm(fileOf(filePath, page, crop), { force: true });
