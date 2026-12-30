// Fork: a Batcave page linked by hand on /batcave holds for every issue of the series, also against a tab that is
// still working with the old page.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

type Job = { id: string; seriesId: string; number: string; isAnnual: boolean; status: string; message: string | null };
const m = vi.hoisted(() => ({ settings: new Map<string, string>(), jobs: [] as Job[] }));
const matches = (j: Job, w: any) => (!w.id || j.id === w.id) && (!w.status || (w.status.in ? w.status.in.includes(j.status) : j.status === w.status))
    && (!w.seriesId || (w.seriesId.notIn ? !w.seriesId.notIn.includes(j.seriesId) : j.seriesId === w.seriesId));

vi.mock('@/lib/db', () => ({ prisma: {
    systemSetting: {
        findUnique: vi.fn(async ({ where }: any) => m.settings.has(where.key) ? { value: m.settings.get(where.key) } : null),
        upsert: vi.fn(async ({ where, update }: any) => { m.settings.set(where.key, update.value); }),
    },
    series: { findMany: vi.fn(async () => [{ id: 's1', name: 'Tales', year: 2014 }, { id: 's2', name: 'Other', year: 2014 }]) },
    issue: { findMany: vi.fn(async () => []) },
    request: { findMany: vi.fn(async () => []) },
    batcaveJob: {
        findMany: vi.fn(async ({ where }: any) => m.jobs.filter(j => matches(j, where))),
        updateMany: vi.fn(async ({ where, data }: any) => { m.jobs.filter(j => matches(j, where)).forEach(j => Object.assign(j, data)); }),
        update: vi.fn(async ({ where, data }: any) => { Object.assign(m.jobs.find(j => j.id === where.id)!, data); }),
        count: vi.fn(async () => 0),
    },
} }));
vi.mock('@/lib/api-auth', () => ({ validateApiKey: vi.fn(async () => ({ valid: true, keyType: 'ADMIN_KEY' })) }));
vi.mock('@/lib/metadata/metadata-cache', () => ({ cachedCvGet: vi.fn() }));
vi.mock('@/lib/metadata-fetcher', () => ({ syncSeriesMetadata: vi.fn() }));
vi.mock('@/lib/follows', () => ({ followSeries: vi.fn() }));
vi.mock('@/lib/logger', () => ({ Logger: { log: vi.fn() } }));
vi.mock('@/lib/import-handoff', () => ({ closeAsCompleted: vi.fn() }));

import { GET, POST } from '@/app/api/batcave/worker/route';
import { linkNews } from '@/lib/batcave-queue';

const job = (id: string, seriesId: string, status: string): Job => ({ id, seriesId, number: id, isAnnual: false, status, message: null });
const poll = async () => (await GET(new NextRequest('http://x/api/batcave/worker'))).json();
const report = (body: object) => POST(new NextRequest('http://x/api/batcave/worker', { method: 'POST', body: JSON.stringify(body) }));
const status = (id: string) => m.jobs.find(j => j.id === id)!.status;

describe('Batcave page linked by hand', () => {
    beforeEach(() => {
        vi.useFakeTimers({ now: 1_000_000 });
        m.settings.clear();
        m.jobs = [job('1', 's1', 'NOT_FOUND'), job('2', 's1', 'ERROR'), job('3', 's1', 'QUEUED'), job('4', 's2', 'NOT_FOUND')];
    });

    it('tries every failed issue of that series again and hands the page to the tab', async () => {
        await linkNews('s1', 77);
        expect(m.jobs.map(j => j.status)).toEqual(['QUEUED', 'QUEUED', 'QUEUED', 'NOT_FOUND']);
        const { jobs } = await poll();
        expect(jobs.map((j: any) => [j.id, j.newsId, j.linked])).toEqual([['1', 77, true], ['2', 77, true], ['3', 77, true]]);
    });

    it('a round fetched before the link neither overwrites the page nor puts the issues back to not found', async () => {
        await poll();
        vi.advanceTimersByTime(5000);
        await linkNews('s1', 77);
        await report({ results: [{ id: '1', status: 'NOT_FOUND' }, { id: '2', status: 'ERROR' }, { id: '3', status: 'DONE' }, { id: '4', status: 'ERROR' }], news: { s1: 11, s2: 22 } });
        expect(m.jobs.map(j => j.status)).toEqual(['QUEUED', 'QUEUED', 'DONE', 'ERROR']);
        expect(JSON.parse(m.settings.get('batcave_news_map')!)).toEqual({ s1: 77, s2: 22 });
    });

    it('a round fetched after the link counts', async () => {
        await linkNews('s1', 77);
        vi.advanceTimersByTime(5000);
        await poll();
        await report({ results: [{ id: '1', status: 'NOT_FOUND', message: 'Heft bei Batcave nicht vorhanden' }] });
        expect(status('1')).toBe('NOT_FOUND');
    });
});
