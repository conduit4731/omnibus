// Fork: panels drawn by hand are kept per page, win over the detected ones, and only an admin may save them.
import fs from 'fs';
import path from 'path';
import { NextRequest } from 'next/server';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
    const dir = `${process.env.TMPDIR || '/tmp'}/omnibus-panels-${process.pid}`;
    process.env.OMNIBUS_CONFIG_DIR = dir; process.env.OMNIBUS_CACHE_DIR = `${dir}/cache`;
    return { dir, session: { user: { id: 'u', role: 'ADMIN' } }, findSteps: vi.fn() };
});
vi.mock('@/lib/db', () => ({ prisma: { library: { findMany: vi.fn(async () => [{ path: h.dir }]) } } }));
vi.mock('next-auth/next', () => ({ getServerSession: vi.fn(async () => h.session) }));
vi.mock('@/lib/library-access', () => ({ getAccessibleLibraryPaths: vi.fn(async () => null), canAccessPath: () => true }));
vi.mock('@/lib/utils/archive-pages', () => ({ readArchivePage: vi.fn(async () => Buffer.from('page')) }));
vi.mock('@/lib/panel-ai', () => ({ findSteps: h.findSteps }));
import { GET, PUT } from '@/app/api/reader/panels/route';

const file = path.join(h.dir, 'a.cbz');
const url = (p = file) => `http://localhost/api/reader/panels?path=${encodeURIComponent(p)}&page=1.jpg&crop=false&rtl=false&i=3&n=20`;
const get = async () => (await GET(new NextRequest(url()))).json();
const put = (panels: unknown, p?: string) => PUT(new NextRequest(url(p), { method: 'PUT', body: JSON.stringify({ panels }) }));
const triangle = [[0, 0], [1, 0], [0.5, 0.55555555]];

describe('API: reader panels', () => {
    beforeEach(() => {
        fs.rmSync(h.dir, { recursive: true, force: true }); fs.mkdirSync(h.dir, { recursive: true }); fs.writeFileSync(file, 'zip');
        vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('no engine')));
        h.session.user.role = 'ADMIN';
        h.findSteps.mockReset().mockImplementation(async (_i, _r, _p, fixed) => ({ steps: fixed ? [{ x: 9, y: 0, w: 1, h: 1 }] : [], extra: false }));
    });
    afterAll(() => { fs.rmSync(h.dir, { recursive: true, force: true }); });

    it('detects once, follows a correction at once, and goes back', async () => {
        expect(await get()).toEqual({ steps: [], extra: false, fixed: false, canFix: true });
        await get();
        expect(h.findSteps).toHaveBeenCalledTimes(1);
        expect((await put([triangle])).status).toBe(200);
        expect(await get()).toMatchObject({ steps: [{ x: 9 }], fixed: true });
        expect(h.findSteps.mock.lastCall![3]).toEqual([[[0, 0], [1, 0], [0.5, 0.5556]]]);
        expect((await put(null)).status).toBe(200);
        expect(await get()).toMatchObject({ steps: [], fixed: false });
    });

    it('refuses anyone but an admin, files outside the library, and what is no outline', async () => {
        for (const bad of ['x', undefined, [[[0, 0], [1, 1]]], [[[0, 0], [1, 0], [1, 'a']]], [[[0, 0], [0.01, 0], [0, 0.01]]], Array(61).fill(triangle)]) expect((await put(bad)).status).toBe(400);
        expect((await put([triangle], '/etc/passwd')).status).toBe(403);
        h.session.user.role = 'USER';
        expect((await put([triangle])).status).toBe(403);
        expect(await get()).toMatchObject({ fixed: false, canFix: false });
        expect(fs.existsSync(path.join(h.dir, 'panel-fixes'))).toBe(false);
    });
});
