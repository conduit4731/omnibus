import { describe, it, expect, vi, beforeEach } from 'vitest';

const findMany = vi.hoisted(() => vi.fn());
const groupBy = vi.hoisted(() => vi.fn(async (): Promise<any[]> => []));
vi.mock('@/lib/db', () => ({ prisma: { readingListItem: { findMany, groupBy } } }));

import { listMeta } from '@/lib/reading-list-meta';

const list = (id: string, updated: number) => ({ id, name: 'Zero Year', description: 'comics-ro: DC/Events/CBRO/2011-2015 - New 52/x.cbl', updatedAt: new Date(updated) });

describe('listMeta (fork)', () => {
    beforeEach(() => findMany.mockReset());

    it('classifies from items once and serves the cache until the list changes', async () => {
        findMany.mockResolvedValue([
            { listId: 'a', title: 'Batman (2011) #24', year: 2013, issue: { coverUrl: 'c1', series: { publisher: 'DC Comics', year: 2011 } } },
            { listId: 'a', title: 'Batman (2011) #25', year: 2014, issue: null },   // CBL issue year, not the series' 2011
            { listId: 'a', title: 'Batman (2011) #26', issue: { coverUrl: 'c2', series: { publisher: 'DC Comics', year: 2011 } } },
        ]);
        const first = await listMeta([list('a', 1)]);
        expect(first.get('a')).toEqual({ publisher: 'DC', category: 'Events', subject: null, era: 'New 52', eraStart: 2011, covers: ['c1', 'c2'], from: 2013, to: 2014 });

        await listMeta([list('a', 1)]);
        expect(findMany).toHaveBeenCalledTimes(1);   // cached

        findMany.mockResolvedValue([]);
        await listMeta([list('a', 2)]);               // list changed -> recomputed
        expect(findMany).toHaveBeenCalledTimes(2);

        groupBy.mockResolvedValueOnce([{ listId: 'a', _count: { _all: 1 } }]);
        await listMeta([list('a', 2)]);               // a download was linked -> its cover may show now
        expect(findMany).toHaveBeenCalledTimes(3);
    });

    it('takes the era from when the issues came out, not from the series start', async () => {
        findMany.mockResolvedValue([{ listId: 'k', title: 'Batman (1940) #497', year: 1993, issue: { coverUrl: null, series: { publisher: 'DC Comics', year: 1940 } } }]);
        expect((await listMeta([list('k', 1)])).get('k')).toEqual(expect.objectContaining({ era: 'Post-Crisis', from: 1993, to: 1993 }));   // Knightfall, not Golden Age
    });
});
