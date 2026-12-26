// __tests__/lib/batcave-events.test.ts
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ settings: new Map<string, string>(), lists: vi.fn(), items: vi.fn(), cv: vi.fn(), volumeIssues: vi.fn() }));
vi.mock('@/lib/logger', () => ({ Logger: { log: vi.fn() } }));
vi.mock('@/lib/db', () => ({ prisma: {
    systemSetting: { findUnique: async ({ where }: any) => m.settings.has(where.key) ? { value: m.settings.get(where.key) } : null, upsert: async ({ where, update }: any) => { m.settings.set(where.key, update.value); } },
    readingList: { findMany: m.lists }, readingListItem: { findMany: m.items }, issue: { findMany: async () => [] },
} }));
vi.mock('@/lib/character-lists', () => ({
    cv: m.cv, volumeIssues: m.volumeIssues, clean: (s: string) => s, yearOf: () => null, samePublisher: (a: string, b: string) => a === b, saveList: vi.fn(),
}));

import { linkEntries, missingEvents } from '@/lib/batcave-events';

const ev = (name: string, issues: number, publisher = 'DC') => ({ name, issues, publisher });
const list = (name: string, items: number, description = 'comics-ro: DC/Events/CBRO/x') => ({ name, description, _count: { items } });

describe('events from Batcave (fork)', () => {
    beforeEach(() => { m.settings.clear(); m.items.mockResolvedValue([]); m.cv.mockReset(); });

    it('wants new events first, then short ones, then lines by size; imported ones only when they grew', async () => {
        m.settings.set('batcave_events_done', JSON.stringify({ 'DC You': 578, 'Absolute Universe': 140 }));
        m.lists.mockResolvedValue([list('Crisis on Infinite Earths', 61), list('Siege', 43), list('DC You', 570, 'comics-ro: DC/Events/Batcave/DC You'), list('Absolute Universe', 140, 'comics-ro: DC/Events/Batcave/Absolute Universe')]);
        const wanted = await missingEvents([ev('Crisis on Infinite Earths', 101), ev('Siege', 44), ev('DC K.O.', 40)], [ev('DC Rebirth', 2456), ev('Planetary', 30), ev('DC You', 578), ev('Absolute Universe', 148)], ['Absolute Universe', 'DC K.O.']);
        expect(wanted).toEqual(['DC K.O.', 'Absolute Universe', 'Crisis on Infinite Earths', 'Planetary', 'DC Rebirth']);
        expect(JSON.parse(m.settings.get('batcave_event_catalog')!).fresh).toEqual(['Absolute Universe', 'DC K.O.']);
    });

    it('links by start year from local data, asks ComicVine per open series, and saves before and after', async () => {
        m.items.mockResolvedValue([{ title: 'Superman (2023) #31', year: 2025, cvIssueId: 7 }, { title: 'Superman (2016) #31', year: 2017, cvIssueId: 8 }]);
        m.cv.mockResolvedValue({ results: [{ id: 1, name: 'DC K.O.', start_year: '2025', publisher: { name: 'Panini' }, count_of_issues: 9 }, { id: 2, name: 'DC K.O.', start_year: '2025', publisher: { name: 'DC' }, count_of_issues: 5 }] });
        m.volumeIssues.mockResolvedValue([{ number: '1', year: 2025, cvIssueId: 50 }]);
        const saved: any[] = [];
        const complete = await linkEntries([{ series: 'Superman (2023-)', number: '31' }, { series: 'DC K.O. (2025-)', number: '1' }, { series: 'DC K.O. (2025-)', number: '9' }, { series: 'Superman (2023-)', number: '2025', annual: true }],
            'DC', async rows => { saved.push(structuredClone(rows)); }, 0);
        expect(complete).toBe(true);
        expect(m.volumeIssues.mock.calls).toEqual([[2]]);
        expect(saved.map(r => r.map((x: any) => x.cvIssueId))).toEqual([[7, null, null, null], [7, 50, null, null]]);
        expect(saved[1].map((x: any) => x.title)).toEqual(['Superman (2023) #31', 'DC K.O. (2025) #1', 'DC K.O. (2025) #9', 'Superman Annual (2023) #2025']);
    });

    it('is not complete when ComicVine fails, but keeps the list', async () => {
        m.cv.mockRejectedValue(new Error('rate limit'));
        const save = vi.fn(async () => {});
        expect(await linkEntries([{ series: 'Imperial (2025-)', number: '1' }], 'Marvel', save, 0)).toBe(false);
        expect(save).toHaveBeenCalledTimes(2);
    });
});
