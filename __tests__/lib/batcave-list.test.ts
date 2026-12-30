// __tests__/lib/batcave-list.test.ts
// Fork: "Download all" of an event or character over Batcave queues only what is missing — also for list items that
// are not linked to their library issue yet.
import { describe, it, expect, vi } from 'vitest';

const m = vi.hoisted(() => ({ queued: [] as string[], cvGet: vi.fn(), linked: false }));

vi.mock('@/lib/db', () => ({
    prisma: {
        readingListItem: { findMany: vi.fn(async () => [
            { cvIssueId: 1, metadataSource: 'COMICVINE', issue: { seriesId: 's', number: '1', isAnnual: false, status: 'DOWNLOADED' } },
            { cvIssueId: 2, metadataSource: 'COMICVINE', issue: { seriesId: 's', number: '2', isAnnual: false, status: 'WANTED' } },
            { cvIssueId: 4, metadataSource: 'COMICVINE', issue: m.linked ? { seriesId: 's', number: '4', isAnnual: true, status: 'WANTED' } : null },
        ]) },
        batcaveJob: { upsert: vi.fn(async ({ create }: any) => { m.queued.push(`${create.number}${create.isAnnual ? 'A' : ''}`); }) },
    },
}));
vi.mock('@/lib/metadata/metadata-cache', () => ({ cachedCvGet: m.cvGet }));
vi.mock('@/lib/metadata-fetcher', () => ({ syncSeriesMetadata: vi.fn() }));
vi.mock('@/lib/link-list-items', () => ({ linkListItems: vi.fn(async () => { m.linked = true; }) }));
vi.mock('@/lib/follows', () => ({ followSeries: vi.fn() }));
vi.mock('@/lib/logger', () => ({ Logger: { log: vi.fn() } }));
vi.mock('@/lib/import-handoff', () => ({ closeAsCompleted: vi.fn() }));

import { queueRequest } from '@/lib/batcave-queue';

describe('queueRequest for a reading list', () => {
    it('links the entries first, skips every issue on disk and asks ComicVine for none in the library', async () => {
        expect(await queueRequest({ readingListId: 'l' })).toBe(2);
        expect(m.queued).toEqual(['2', '4A']);
        expect(m.cvGet).not.toHaveBeenCalled();
    });
});
