import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { requestListItem } from '@/lib/request-list-item';

const calls = () => (global.fetch as any).mock.calls.map(([u, o]: [string, any]) => [u, o?.body ? JSON.parse(o.body) : null]);

describe('requestListItem', () => {
    beforeEach(() => { global.fetch = vi.fn(async (url: string) => ({ ok: true, json: async () => ({ volumeId: 77, year: '2013' }) })) as any; });

    it('uses the linked series volume without a lookup', async () => {
        await requestListItem({ title: 'Batman (2011) #24', issue: { series: { metadataId: '42721', metadataSource: 'COMICVINE', year: 2011 } } });
        expect(calls()).toEqual([['/api/request', expect.objectContaining({ cvId: 42721, year: '2011', issueNumber: '24', type: 'issue' })]]);
    });

    it('looks the volume up by the entry\'s issue id, and falls back to a manual GetComics request when refused', async () => {
        (global.fetch as any).mockImplementation(async (url: string) => url === '/api/request'
            ? { ok: false, json: async () => ({}) } : { ok: true, json: async () => ({ volumeId: 77, year: '2013' }) });
        await requestListItem({ title: 'Superman: Doomed #1', cvIssueId: 555 });
        const c = calls();
        expect(c[0][0]).toBe('/api/reading-lists/lookup-volume?issueId=555&provider=COMICVINE');
        expect(c[1][1]).toEqual(expect.objectContaining({ cvId: 77, year: '2013', issueNumber: '1' }));
        expect(c[2]).toEqual(['/api/reading-lists/manual-fallback', expect.objectContaining({ cvId: 77, searchLink: 'https://getcomics.org/?s=Superman+Doomed' })]);
    });

    it('looks a series up once for all its issues', async () => {
        await requestListItem({ title: 'Ultimate Comics X-Men (2011) #1', cvIssueId: 1 });
        await requestListItem({ title: 'Ultimate Comics X-Men (2011) #2', cvIssueId: 2 });
        const c = calls();
        expect(c.map((x: any) => x[0])).toEqual(['/api/reading-lists/lookup-volume?issueId=1&provider=COMICVINE', '/api/request', '/api/request']);
        expect(c[2][1]).toEqual(expect.objectContaining({ cvId: 77, year: '2011', issueNumber: '2' }));
    });

    describe('when the provider does not answer (ComicVine 420)', () => {
        beforeEach(() => { vi.useFakeTimers(); });
        afterEach(() => { vi.useRealTimers(); });

        it('waits, asks again and then requests with the volume', async () => {
            (global.fetch as any).mockResolvedValueOnce({ ok: false, status: 503 });
            const done = requestListItem({ title: 'Ultimates (2002) #1', cvIssueId: 3 });
            await vi.advanceTimersByTimeAsync(60_000);
            await done;
            expect(calls()[2]).toEqual(['/api/request', expect.objectContaining({ cvId: 77 })]);
        });

        it('fails instead of requesting without a series', async () => {
            (global.fetch as any).mockResolvedValue({ ok: false, status: 503 });
            const done = expect(requestListItem({ title: 'Ultimates 2 (2004) #1', cvIssueId: 4 })).rejects.toThrow('rate limit');
            await vi.advanceTimersByTimeAsync(60_000);
            await done;
            expect(calls().map((x: any) => x[0])).not.toContain('/api/request');
        });
    });
});
