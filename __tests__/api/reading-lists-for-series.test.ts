import { describe, it, expect, vi } from 'vitest';

const m = vi.hoisted(() => ({ series: vi.fn(), issues: vi.fn(), items: vi.fn(), sizes: vi.fn(async (): Promise<any[]> => []), related: vi.fn(async (): Promise<any[]> => []) }));
vi.mock('next-auth/next', () => ({ getServerSession: vi.fn(async () => ({ user: { id: 'u1' } })) }));
vi.mock('@/app/api/auth/[...nextauth]/options', () => ({ getAuthOptions: vi.fn() }));
vi.mock('@/lib/db', () => ({ prisma: { series: { findUnique: m.series, findMany: m.related }, issue: { findMany: m.issues }, readingListItem: { findMany: m.items, groupBy: m.sizes } } }));
vi.mock('@/lib/library-access', () => ({ getAccessibleLibraryIds: vi.fn(async () => ['lib1']), seriesAccessWhere: (ids: string[]) => ({ libraryId: { in: ids } }) }));
vi.mock('@/lib/reading-list-meta', () => ({
    listMeta: vi.fn(async (lists: any[]) => new Map(lists.map(l => [l.id, { publisher: 'Marvel', subject: l.id.startsWith('hulk') ? 'Hulk' : null, category: ({ ev: 'Events', mro: 'Master Reading Order' } as any)[l.id] || 'Characters' }]))),
}));

import { GET } from '@/app/api/reading-lists/for-series/route';

const list = (id: string, name: string) => ({ id, name, description: null, updatedAt: new Date(0) });

describe('GET /api/reading-lists/for-series (fork)', () => {
    it('lists by linked issue or ComicVine id; chips = era + events, not reading orders', async () => {
        m.series.mockResolvedValue({ publisher: 'DC Comics', year: 2011 });
        m.issues.mockResolvedValue([
            { id: 'i1', metadataId: '101', metadataSource: 'COMICVINE', releaseDate: '2013-06-05' },
            { id: 'i2', metadataId: '102', metadataSource: 'COMICVINE', releaseDate: '2016-08-01' },   // Rebirth by date
            { id: 'i3', metadataId: '103', metadataSource: 'COMICVINE', releaseDate: null },           // falls back to the series year
            { id: 'i4', metadataId: '101', metadataSource: 'METRON', releaseDate: '2011-08-31' },  // Metron id 101 is not CV 101; Aug 2011 is pre-New 52
        ]);
        m.items.mockResolvedValue([
            { listId: 'ev', issueId: 'i1', cvIssueId: 101, list: list('ev', '[DC] Zero Year') },
            { listId: 'ev', issueId: null, cvIssueId: 102, list: list('ev', '[DC] Zero Year') },   // not linked yet
            { listId: 'mro', issueId: 'i1', cvIssueId: 101, list: list('mro', 'New 52 Reading Order: New Part #1') },
            { listId: 'ch', issueId: null, cvIssueId: 101, list: list('ch', 'Batman, Part 4') },
        ]);
        const body = await (await GET(new Request('http://x/api/reading-lists/for-series?seriesId=s1'))).json();

        expect(body.lists.map((l: any) => [l.id, l.category, l.issueCount])).toEqual([['ev', 'Events', 2], ['ch', 'Characters', 1], ['mro', 'Master Reading Order', 1]]);
        const era = (name: string) => ({ name, kind: 'era', href: `/events?publisher=DC&era=${encodeURIComponent(name)}` });
        const event = { name: 'Zero Year', kind: 'event', href: '/reading-lists?id=ev' };
        expect(body.byIssue).toEqual({ i1: [era('New 52'), event], i2: [era('Rebirth'), event], i3: [era('New 52')], i4: [era('Post-Crisis')] });
    });

    it('a character appears once, by its own name, not once per list', async () => {
        m.series.mockResolvedValue({ publisher: 'Marvel', year: 2010 });
        m.issues.mockResolvedValue([{ id: 'i1', metadataId: null, releaseDate: null }, { id: 'i2', metadataId: null, releaseDate: null }]);
        m.items.mockResolvedValue([
            { listId: 'hulk1', issueId: 'i1', cvIssueId: null, list: list('hulk1', 'Hulk no events') },
            { listId: 'hulk2', issueId: 'i1', cvIssueId: null, list: list('hulk2', 'Hulk with events') },
            { listId: 'hulk2', issueId: 'i2', cvIssueId: null, list: list('hulk2', 'Hulk with events') },
        ]);
        const body = await (await GET(new Request('http://x/api/reading-lists/for-series?seriesId=s1'))).json();
        expect(body.lists).toEqual([{ id: 'Marvel:Hulk', name: 'Hulk', category: 'Characters', issueCount: 2, href: '/characters?c=Marvel%3AHulk' }]);
    });

    it('characters by number of issues; related series from the events this series matters most to, only visible ones', async () => {
        m.series.mockResolvedValue({ publisher: 'Image', year: 2014 });
        m.issues.mockResolvedValue([{ id: 'i1', metadataId: null, releaseDate: null, characters: '["Joker","Batman"]' }, { id: 'i2', metadataId: null, releaseDate: null, characters: '["Batman"]' }, { id: 'i3', metadataId: null, releaseDate: null, characters: 'broken' }]);
        m.items.mockResolvedValueOnce([{ listId: 'ev', issueId: 'i1', cvIssueId: null, list: list('ev', 'Zero Year') }])
            .mockResolvedValueOnce([{ listId: 'ev', issue: { seriesId: 's1' } }, { listId: 'ev', issue: { seriesId: 's2' } }, { listId: 'ev', issue: { seriesId: 's3' } }, { listId: 'ev', issue: { seriesId: 's3' } }]);
        m.sizes.mockResolvedValueOnce([{ listId: 'ev', _count: { _all: 4 } }]);
        m.related.mockResolvedValueOnce([{ id: 's2' }, { id: 's3' }]);
        const body = await (await GET(new Request('http://x/api/reading-lists/for-series?seriesId=s1'))).json();
        expect(body.characters).toEqual(['Batman', 'Joker']);
        expect(body.related.map((r: any) => r.id)).toEqual(['s3', 's2']);
        expect((m.related.mock.calls as any)[0][0].where).toEqual({ AND: [{ id: { in: ['s3', 's2'] } }, { libraryId: { in: ['lib1'] } }] });
    });

    it('no era chip for publishers without named eras', async () => {
        m.series.mockResolvedValue({ publisher: 'Image', year: 2014 });
        m.issues.mockResolvedValue([{ id: 'i1', metadataId: null, releaseDate: '2014-01-01' }]);
        m.items.mockResolvedValue([]);
        const body = await (await GET(new Request('http://x/api/reading-lists/for-series?seriesId=s1'))).json();
        expect(body.byIssue).toEqual({});
    });
});
