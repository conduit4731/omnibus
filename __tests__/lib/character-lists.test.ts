import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ items: vi.fn(), series: vi.fn(), issues: vi.fn(), cv: vi.fn() }));
vi.mock('@/lib/db', () => ({ prisma: { readingListItem: { findMany: m.items }, series: { findMany: m.series }, issue: { findMany: m.issues } } }));
vi.mock('@/lib/metadata/metadata-cache', () => ({ cachedCvGet: m.cv }));
vi.mock('@/lib/batcave-queue', () => ({ cvKey: async () => 'k' }));
vi.mock('@/lib/logger', () => ({ Logger: { log: vi.fn() } }));

import { appearances, characterPath, parseEntry, pickIssue, resolveEntries } from '@/lib/character-lists';
import { classifyList, subjectOf } from '@/lib/reading-list-groups';

describe('character lists (fork)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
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
});
