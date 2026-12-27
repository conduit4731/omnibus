import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ find: vi.fn(), upsert: vi.fn(), cv: vi.fn(), candidates: vi.fn(), characters: vi.fn(), many: vi.fn() }));
vi.mock('@/lib/db', () => ({ prisma: { systemSetting: { findMany: m.many, findUnique: m.find, upsert: m.upsert } } }));
vi.mock('@/lib/character-lists', () => ({ cv: m.cv, candidates: m.candidates, characters: m.characters, stateKey: () => 'state' }));

import { characterFacts, groupSeries, knownAs, saveCharacterGuide, wantedCharacters } from '@/lib/character-info';

describe('character page data (fork)', () => {
    beforeEach(() => { vi.clearAllMocks(); m.find.mockResolvedValue(null); });
    const saved = (at: number, path: string) => ({ value: JSON.stringify({ at, path, facts: { realName: 'Saved' } }) });

    it('counts an issue once however many lists have it, biggest series first', () => {
        const series = { name: 'Batman', year: 2016, folderPath: '/b', status: 'Ended', coverUrl: '/c.jpg' };
        const s = groupSeries([
            { id: 'a', title: 'Batman (2016) #1', cvIssueId: 1, issue: { filePath: '/1', series } },
            { id: 'b', title: 'Batman (2016) #1', cvIssueId: 1, issue: { filePath: '/1', series } },
            { id: 'c', title: 'Robin (1993) #5', cvIssueId: 2, issue: null },
            { id: 'd', title: 'Batman (2016) #2', cvIssueId: 3, issue: null }]);
        expect(s.map(x => [x.name, x.owned, x.total, x.missingIds])).toEqual([['Batman (2016)', 1, 2, ['d']], ['Robin (1993)', 0, 1, ['c']]]);
        expect(s.map(x => [x.cover, x.cvIssueId])).toEqual([['/c.jpg', 1], [null, 2]]);
    });

    it('finds the page a ComicVine name stands for, within its publisher', () => {
        const all = [['DC', 'Nightwing'], ['DC', 'Batman'], ['Marvel', 'Robin']].map(([publisher, name]) => ({ publisher, name }));
        expect(['Dick Grayson', 'Batman', 'Robin', 'Alfred Pennyworth'].map(n => knownAs(n, 'DC', all)?.name)).toEqual(['Nightwing', 'Batman', undefined, undefined]);
    });

    it('reads the facts from ComicVine and strips scripts from the biography', async () => {
        m.candidates.mockResolvedValue(['character/4005-1699']);
        m.cv.mockImplementation(async (path: string) => ({ results: path.startsWith('character/') ? {
            real_name: 'Bruce Wayne', aliases: 'The Bat\r\nMatches Malone', description: '<p>Hi</p><script>x()</script>', count_of_issue_appearances: 9,
            first_appeared_in_issue: { id: 5 }, powers: [{ name: 'Agility' }], character_friends: [{ id: 1 }, { id: 2 }] }
            : path === 'issues' ? [{ issue_number: '27', cover_date: '1939-05-01', volume: { name: 'Detective Comics' } }]
            : [{ name: 'Extra', count_of_issue_appearances: 2 }, { name: 'Robin', count_of_issue_appearances: 900 }] }));
        expect(await characterFacts('DC', 'Batman')).toMatchObject({
            realName: 'Bruce Wayne', aliases: ['The Bat', 'Matches Malone'], description: '<p>Hi</p>', firstAppearance: 'Detective Comics #27 (1939)', powers: ['Agility'],
            related: [{ name: 'Robin' }, { name: 'Extra' }] });
        expect(m.upsert).toHaveBeenCalledTimes(1);
    });

    it('uses saved facts while fresh, renews them when the weekly check found another character, keeps them when ComicVine fails', async () => {
        m.find.mockImplementation(async ({ where }: any) => where.key === 'state' ? null : saved(Date.now(), 'character/4005-1'));
        expect(await characterFacts('DC', 'Flash')).toEqual({ realName: 'Saved' });
        expect(m.cv).not.toHaveBeenCalled();
        m.find.mockImplementation(async ({ where }: any) => where.key === 'state' ? { value: '{"at":1,"cv":"character/4005-2"}' } : saved(Date.now(), 'character/4005-1'));
        m.cv.mockRejectedValue(new Error('420'));
        expect(await characterFacts('DC', 'Flash')).toEqual({ realName: 'Saved' });
        expect(m.cv.mock.calls[0][0]).toBe('character/4005-2');
    });

    it('Batcave descriptions: matches names and publishers, skips fresh ones, renews old ones', async () => {
        m.characters.mockResolvedValue([['DC', 'The Flash'], ['DC', 'Batman'], ['DC', 'Superman'], ['Marvel', 'RoboCop']].map(([publisher, name]) => ({ publisher, name })));
        m.many.mockResolvedValue([['Batman', Date.now()], ['Superman', 1]].map(([n, at]) => ({ key: `character_guide:DC:${n}`, value: JSON.stringify({ at }) })));
        const cards = [{ name: 'Superman', publisher: 'DC Comics' }, { name: 'Batman', publisher: 'DC Comics' }, { name: 'Barry Allen', publisher: 'DC Comics' }, { name: 'RoboCop', publisher: 'Dark Horse Comics' }];
        expect(await wantedCharacters(cards)).toEqual({ wanted: [{ index: 2, name: 'The Flash', publisher: 'DC' }, { index: 0, name: 'Superman', publisher: 'DC' }], open: 1 });
    });

    it('Batcave descriptions: stored without scripts, only for characters that exist here', async () => {
        m.characters.mockResolvedValue([{ publisher: 'DC', name: 'Batman' }]);
        expect(await saveCharacterGuide('DC', 'Nobody', { html: '<p>x</p>' })).toBe(false);
        expect(await saveCharacterGuide('DC', 'Batman', { html: '<script>x</script>' })).toBe(false);
        expect(m.upsert).not.toHaveBeenCalled();
        expect(await saveCharacterGuide('DC', 'Batman', { html: '<p onclick="x()">Hi</p><script>x</script>', realName: ' Bruce Wayne ', powers: ['Agility', 5] })).toBe(true);
        expect(JSON.parse(m.upsert.mock.calls[0][0].create.value)).toMatchObject({ description: '<p>Hi</p>', realName: 'Bruce Wayne', firstAppearance: null, powers: ['Agility'] });
    });
});
