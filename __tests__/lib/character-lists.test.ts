import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ items: vi.fn(), series: vi.fn(), issues: vi.fn(), cv: vi.fn(), lists: vi.fn(), del: vi.fn(), settings: vi.fn(), upsert: vi.fn(), create: vi.fn() }));
vi.mock('@/lib/metadata-fetcher', () => ({ isCvRateLimited: (s?: number) => s === 420 || s === 429 }));
vi.mock('@/lib/db', () => ({ prisma: { readingList: { findMany: m.lists, delete: m.del }, systemSetting: { findMany: m.settings, upsert: m.upsert }, user: { findFirst: async () => ({ id: 'admin' }) },
    $transaction: (f: any) => f({ readingList: { findFirst: async () => null, create: async (a: any) => { m.create(a.data); return { id: 'new' }; } }, readingListItem: { deleteMany: vi.fn(), createMany: async (a: any) => m.create(a.data) }, systemSetting: { deleteMany: vi.fn() } }),
    readingListItem: { findMany: m.items }, series: { findMany: m.series }, issue: { findMany: m.issues } } }));
vi.mock('@/lib/metadata/metadata-cache', () => ({ cachedCvGet: m.cv }));
vi.mock('@/lib/batcave-queue', () => ({ cvKey: async () => 'k' }));
vi.mock('@/lib/logger', () => ({ Logger: { log: vi.fn() } }));

import { appearances, characterPath, mainIssues, parseEntry, pickIssue, refreshCharacters, resolveEntries } from '@/lib/character-lists';
import { classifyList, subjectOf } from '@/lib/reading-list-groups';

describe('character lists (fork)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        m.lists.mockResolvedValue([]); m.settings.mockResolvedValue([]);
        m.items.mockResolvedValue([]); m.series.mockResolvedValue([]); m.issues.mockResolvedValue([]);
    });

    it('parses CBRO and catalog titles to the same key', () => {
        expect(parseEntry('Fantastic Four Vol. 6 #32')).toEqual({ series: 'Fantastic Four', name: 'fantasticfour', number: '32' });
        expect(parseEntry('Fantastic Four (2018) #032')).toMatchObject({ name: 'fantasticfour', number: '32' });
        expect(parseEntry('Doom')).toBeNull();
    });

    it('tells volumes apart by release year and links nothing when two fit equally', () => {
        const k = (cvIssueId: number, year: number) => ({ name: 'storm', number: '4', year, cvIssueId });
        expect(pickIssue([k(1, 2006), k(2, 2014), k(3, 2025)], 'storm', '4', 2025)).toBe(3);
        expect(pickIssue([k(1, 2006)], 'storm', '4', 2025)).toBeNull();
        expect(pickIssue([k(1, 2025), k(2, 2025)], 'storm', '4', 2025)).toBeNull();
    });

    it('resolves from local data first and asks ComicVine only for the rest', async () => {
        m.items.mockResolvedValue([{ title: 'Iron Man (1968) #149', year: 1981, cvIssueId: 21443 }]);
        m.series.mockResolvedValue([{ id: 's', name: 'Thor' }]);
        m.issues.mockResolvedValue([{ seriesId: 's', number: '31', releaseDate: '2023-02-01', metadataId: '77' }, { seriesId: 's', number: '32', releaseDate: '2023-03-01', metadataId: 'unmatched_x' }]);
        m.cv.mockImplementation(async (url: string, { params }: any) => url.includes('/search/')
            ? { data: { status_code: 1, results: params.query === 'Doom' ? [
                { id: 9, name: 'Doom', start_year: '2000', publisher: { name: 'Marvel' }, count_of_issues: 3 },
                { id: 8, name: 'Doom', start_year: '2000', publisher: { name: 'Panini' }, count_of_issues: 9 }] : [] } }
            : { data: { status_code: 1, number_of_total_results: 1, results: [{ id: 500, issue_number: '1', cover_date: '2000-10-01' }] } });
        const rows = await resolveEntries([{ title: 'Iron Man #149', year: 1981 }, { title: 'Thor Vol. 6 #31', year: 2023 }, { title: 'Thor Vol. 6 #32', year: 2023 }, { title: 'Doom #1', year: 2000 }], 'Marvel');
        expect(rows.map(r => r.cvIssueId)).toEqual([21443, 77, null, 500]);
        expect(m.cv.mock.calls.filter(c => c[0].includes('/issues/')).map(c => c[1].params.filter)).toEqual(['volume:9']);
    });

    it('lists appearances by cover date without other publishers', async () => {
        m.cv.mockImplementation(async (url: string) => ({ data: { status_code: 1, results: url.includes('/character/') ? { issue_credits: [{ id: 1 }, { id: 2 }, { id: 3 }] }
            : url.includes('/issues/') ? [
                { id: 1, issue_number: '2', cover_date: '1963-01-01', volume: { id: 10, name: 'Fantastic Four' } },
                { id: 2, issue_number: '5', cover_date: '1962-07-01', volume: { id: 10, name: 'Fantastic Four' } },
                { id: 3, issue_number: '1', cover_date: '1970-01-01', volume: { id: 11, name: 'Die Fantastischen Vier' } }]
            : [{ id: 10, start_year: '1961', publisher: { name: 'Marvel' } }, { id: 11, start_year: '1970', publisher: { name: 'Williams' } }] } }));
        expect(await appearances(1449, 'Marvel')).toEqual([
            { title: 'Fantastic Four (1961) #5', year: 1962, cvIssueId: 2 }, { title: 'Fantastic Four (1961) #2', year: 1963, cvIssueId: 1 }]);
    });

    it('writes a path the Characters page reads back', () => {
        const description = characterPath('Marvel', 'Doctor Doom', 'CBRO');
        expect(subjectOf(description)).toBe('Doctor Doom');
        expect(classifyList({ name: 'x', description }, [])).toEqual({ publisher: 'Marvel', category: 'Characters' });
        expect(subjectOf(characterPath('Marvel', 'AC/DC', 'CBRO'))).toBe('AC-DC');
    });

    it('new issues: followed series and series mostly about the character, no guest spots', () => {
        const i = (id: number, volume: string, count: number, name = '') => ({ id, name, volume: { id: volume.length, name: volume }, vol: { start_year: '2016', count_of_issues: count } });
        const issues = [i(1, 'Batman', 160), i(2, 'Superman', 100), i(3, 'Joker War', 2), i(4, 'Dark Patterns', 1, 'TPB')];
        expect(mainIssues(issues, new Set(['batman (2016)'])).map(x => x.id)).toEqual([1, 3, 4]);
    });

    it('refresh: finds the right namesake by its issues, lists only what is newer, one failure does not stop the rest', async () => {
        m.lists.mockResolvedValue([
            { id: 'l0', name: 'Nobody', description: 'comics-ro: DC/Characters/Nobody/x.cbl' },
            { id: 'l1', name: 'Flash 5', description: 'comics-ro: DC/Characters/The Flash/x.cbl' },
            { id: 'l2', name: 'Flash 6', description: 'comics-ro: DC/Characters/unsorted/The Flash/y.cbl' },
            { id: 'u', name: 'old', description: characterPath('DC', 'The Flash', 'Updates') }]);
        m.items.mockImplementation(async ({ where }: any) => where.listId.in.includes('l1')
            ? [{ title: 'The Flash (2016) #1', year: 2016, cvIssueId: 100 }, { title: 'The Flash (2016) #2', year: 2020, cvIssueId: 200 }] : []);
        const detail = (n: string) => `https://comicvine.gamespot.com/api/${n}/`;
        m.cv.mockImplementation(async (url: string, { params }: any) => ({ data: { status_code: 1, results:
            url.includes('/search/') ? [{ name: 'Flash', publisher: { name: 'DC Comics' }, api_detail_url: detail('character/4005-1') }, { name: 'Barry Allen', publisher: { name: 'DC Comics' }, api_detail_url: detail('character/4005-2') }]
            : url.includes('4005-1/') ? { issue_credits: [{ id: 300 }] }
            : url.includes('4005-2/') ? { issue_credits: [{ id: 50 }, { id: 100 }, { id: 200 }, { id: 301 }, { id: 302 }, { id: 303 }] }
            : url.includes('/issues/') ? params.filter.slice(3).split('|').map((id: string) => ({ id: Number(id), issue_number: id, name: id === '303' ? 'TPB' : null, cover_date: id === '302' ? '2012-01-01' : '2026-02-01', volume: { id: 9, name: 'The Flash' } }))
            : [{ id: 9, start_year: '2016', publisher: { name: 'DC Comics' }, count_of_issues: 90 }] } }));
        await refreshCharacters(10, 0);
        const list = m.create.mock.calls[0][0], rows = m.create.mock.calls[1][0];
        expect(list).toMatchObject({ name: 'The Flash: New issues since 2020', description: 'comics-ro: DC/Characters/The Flash/Updates' });
        expect(rows.map((r: any) => r.cvIssueId)).toEqual([301]);   // 50, 302: older; 300: the namesake's
        expect(m.create.mock.calls[2][0].description).toBe('comics-ro: DC/Characters/The Flash/Collected');
        expect(m.create.mock.calls[3][0].map((r: any) => r.cvIssueId)).toEqual([303]);
        expect(m.items.mock.calls.every(c => !c[0].where.listId.in.includes('u'))).toBe(true);
        const saved = m.upsert.mock.calls.map(c => [c[0].where.key, JSON.parse(c[0].create.value)]);
        expect(saved).toMatchObject([['character_update:DC:Nobody', {}], ['character_update:DC:The Flash', { cv: 'character/4005-2' }]]);
    });

    it('refresh: stops at the ComicVine limit without marking the character as checked, skips recently checked ones', async () => {
        const l = (n: string) => ({ id: n, name: n, description: `comics-ro: DC/Characters/${n}/x.cbl` });
        m.lists.mockResolvedValue([l('A'), l('B'), l('C')]);
        m.items.mockResolvedValue([{ title: 'A (2016) #1', year: 2016, cvIssueId: 1 }]);
        m.settings.mockResolvedValue([{ key: 'character_update:DC:A', value: JSON.stringify({ at: Date.now(), cv: 'character/4005-1' }) }]);
        m.cv.mockRejectedValue(Object.assign(new Error('420'), { response: { status: 420 } }));
        await refreshCharacters(10, 0);
        expect(m.cv).toHaveBeenCalledTimes(1);
        expect(m.upsert).not.toHaveBeenCalled();
    });
});
