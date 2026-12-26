// __tests__/lib/batcave-list.test.ts
// Fork: "Download all" of an event or character over Batcave queues only what is missing — also for list items that
// are not linked to their library issue yet.
import { describe, it, expect, vi } from 'vitest';

const m = vi.hoisted(() => ({ queued: [] as string[], cvGet: vi.fn() }));

vi.mock('@/lib/db', () => ({
    prisma: {
        readingListItem: { findMany: vi.fn(async () => [
            { cvIssueId: 1, metadataSource: 'COMICVINE', issue: { seriesId: 's', number: '1', isAnnual: false, status: 'DOWNLOADED' } },
            { cvIssueId: 2, metadataSource: 'COMICVINE', issue: { seriesId: 's', number: '2', isAnnual: false, status: 'WANTED' } },
            { cvIssueId: 3, metadataSource: 'COMICVINE', issue: null },
            { cvIssueId: 4, metadataSource: 'COMICVINE', issue: null },
        ]) },
        issue: { findMany: vi.fn(async () => [
            { metadataId: '3', seriesId: 's', number: '3', isAnnual: false, status: 'DOWNLOADED' },
            { metadataId: '4', seriesId: 's', number: '4', isAnnual: true, status: 'WANTED' },
        ]) },
        batcaveJob: { upsert: vi.fn(async ({ create }: any) => { m.queued.push(`${create.number}${create.isAnnual ? 'A' : ''}`); }) },
    },
}));
vi.mock('@/lib/metadata/metadata-cache', () => ({ cachedCvGet: m.cvGet }));
vi.mock('@/lib/metadata-fetcher', () => ({ syncSeriesMetadata: vi.fn() }));
vi.mock('@/lib/follows', () => ({ followSeries: vi.fn() }));
vi.mock('@/lib/logger', () => ({ Logger: { log: vi.fn() } }));
vi.mock('@/lib/import-handoff', () => ({ closeAsCompleted: vi.fn() }));

import { queueRequest } from '@/lib/batcave-queue';

describe('queueRequest for a reading list', () => {
    it('skips every issue on disk, linked or not, and asks ComicVine for none of them', async () => {
        expect(await queueRequest({ readingListId: 'l' })).toBe(2);
        expect(m.queued).toEqual(['2', '4A']);
        expect(m.cvGet).not.toHaveBeenCalled();
    });
});
