// src/lib/character-info.ts
//
// Fork only: what the character page shows above its reading orders, like Batcave's: real name, first appearance, powers,
// biography, related characters (ComicVine, remembered for 30 days per character), the series it reads in and the events
// that share issues with its lists (this server's own data).
import { prisma } from '@/lib/db';
import { candidates, characters, cv, stateKey } from '@/lib/character-lists';
import { sanitizeDescription } from '@/lib/utils/sanitize';
import { displayListName, normalizePublisher } from '@/lib/reading-list-groups';
import { normSeriesName } from '@/lib/batcave';
import type { Prisma } from '@prisma/client';

export type CharacterFacts = {
    realName: string | null, aliases: string[], deck: string | null, description: string, firstAppearance: string | null, appearances: number,
    powers: string[], teams: string[], creators: string[], related: { name: string, image: string | null, page?: string }[],  // page: its character here, when that has another name
};
/** What the userscript read from the character's page on Batcave; shown before ComicVine's facts. */
export type CharacterGuide = { at: number, description: string, realName: string | null, firstAppearance: string | null, powers: string[] };
export type CharacterSeries = { name: string, total: number, owned: number, folderPath: string | null, status: string | null, missingIds: string[], cover: string | null, cvIssueId: number | null };  // cvIssueId: its first issue, for a cover

const INFO_MS = 30 * 24 * 60 * 60 * 1000;
const names = (list: any): string[] => (Array.isArray(list) ? list : []).map(x => x?.name).filter(Boolean);
const HIDDEN = /blank\.png$/i;

async function fetchFacts(path: string): Promise<CharacterFacts> {
    const c = (await cv(path, { field_list: 'real_name,aliases,deck,description,first_appeared_in_issue,count_of_issue_appearances,count_of_isssue_appearances,powers,teams,creators,character_friends,character_enemies,characters' }, 60000)).results || {};
    const first = c.first_appeared_in_issue?.id
        ? (await cv('issues', { filter: `id:${c.first_appeared_in_issue.id}`, field_list: 'id,issue_number,cover_date,volume' })).results?.[0] : null;
    // shortcut: ComicVine lists hundreds of friends and enemies unranked; the best known of the first 100. More pages if someone important is missing.
    const ids = [...new Set([...(c.characters || []), ...(c.character_friends || []), ...(c.character_enemies || [])].map((x: any) => x.id))].slice(0, 100);
    const related: any[] = ids.length ? (await cv('characters', { filter: `id:${ids.join('|')}`, limit: 100, field_list: 'id,name,image,count_of_issue_appearances' })).results || [] : [];
    return {
        realName: c.real_name || null,
        aliases: String(c.aliases || '').split(/\r?\n/).map(a => a.trim()).filter(Boolean),
        deck: c.deck || null,
        description: sanitizeDescription(String(c.description || '').slice(0, 60_000), 'https://comicvine.gamespot.com').trim(),
        firstAppearance: first?.volume ? `${first.volume.name} #${first.issue_number}${first.cover_date ? ` (${first.cover_date.slice(0, 4)})` : ''}` : null,
        appearances: Number(c.count_of_issue_appearances ?? c.count_of_isssue_appearances) || 0,  // sic: the team resource spells it so
        powers: names(c.powers), teams: names(c.teams), creators: names(c.creators),
        related: related.sort((a, b) => (Number(b.count_of_issue_appearances) || 0) - (Number(a.count_of_issue_appearances) || 0)).slice(0, 20)
            .map(r => ({ name: r.name, image: r.image?.icon_url && !HIDDEN.test(r.image.icon_url) ? r.image.icon_url : null })),
    };
}

/** ComicVine's facts; the remembered ones while they are fresh, or while ComicVine does not answer. null = not known there. */
export async function characterFacts(publisher: string, name: string): Promise<CharacterFacts | null> {
    const key = `character_info:${publisher}:${name}`.slice(0, 190);
    const [saved, state] = await Promise.all([key, stateKey({ publisher, name })].map(k => prisma.systemSetting.findUnique({ where: { key: k } })));
    const old: { at: number, path: string | null, facts: CharacterFacts | null } | null = saved ? JSON.parse(saved.value) : null;
    // The weekly check identifies the character by its issues; until then the name has to do
    const sure: string | undefined = state && JSON.parse(state.value).cv;
    if (old && old.at > Date.now() - INFO_MS && (!sure || sure === old.path)) return old.facts;
    try {
        const path = sure || (await candidates(name, publisher))[0] || null;
        const value = JSON.stringify({ at: Date.now(), path, facts: path ? await fetchFacts(path) : null });
        await prisma.systemSetting.upsert({ where: { key }, update: { value }, create: { key, value } });
        return JSON.parse(value).facts;
    } catch (e) {
        if (old) return old.facts;
        throw e;
    }
}

/** The character's issues by series (biggest first), each issue once however many of its lists have it. */
export function groupSeries(items: { id: string, title: string, cvIssueId: number | null, issue: { filePath: string | null, coverUrl?: string | null, series: { name: string, year: number, folderPath: string | null, status: string | null, coverUrl?: string | null } } | null }[]): CharacterSeries[] {
    const seen = new Set<number | string>(), out = new Map<string, CharacterSeries>();
    for (const i of items) {
        const id = i.cvIssueId ?? i.title;
        if (seen.has(id)) continue;
        seen.add(id);
        const lib = i.issue?.series, name = lib ? `${lib.name}${lib.year ? ` (${lib.year})` : ''}` : i.title.replace(/\s*#\s*[^#]*$/, '').trim();
        const s = out.get(name) || { name, total: 0, owned: 0, folderPath: null, status: null, missingIds: [], cover: null, cvIssueId: i.cvIssueId };
        s.total++;
        if (i.issue?.filePath) s.owned++; else s.missingIds.push(i.id);
        s.cover ||= lib?.coverUrl || i.issue?.coverUrl || null;
        if (lib) { s.folderPath = lib.folderPath; s.status = lib.status; }
        out.set(name, s);
    }
    return [...out.values()].sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
}

/** Series of the character's lists and the events sharing issues with them, as far as the user may see them. */
export async function characterCollections(publisher: string, name: string, userId: string, access: Prisma.ReadingListItemWhereInput) {
    const s = (await characters()).find(c => c.publisher === publisher && c.name === name);
    if (!s) return null;
    const visible: Prisma.ReadingListWhereInput = { OR: [{ userId }, { isGlobal: true }, { userId: null }] };
    const listId = { in: [...s.listIds, ...Object.values(s.ownIds)] };
    const items = await prisma.readingListItem.findMany({
        where: { listId, list: visible, ...access }, orderBy: { order: 'asc' },
        select: { id: true, title: true, cvIssueId: true, issueId: true, issue: { select: { filePath: true, coverUrl: true, series: { select: { name: true, year: true, folderPath: true, status: true, coverUrl: true } } } } },
    });
    const mine = new Set(items.map(i => i.cvIssueId).filter(Boolean));
    const events = (await prisma.readingList.findMany({
        where: { AND: [visible, { description: { contains: '/Events/' } }] },
        select: { id: true, name: true, items: { where: { cvIssueId: { not: null } }, select: { cvIssueId: true } } },
    })).map(e => ({ id: e.id, name: displayListName(e.name), shared: e.items.filter(i => mine.has(i.cvIssueId)).length }))
        .filter(e => e.shared > 0).sort((a, b) => b.shared - a.shared);
    const done = new Set((await prisma.readProgress.findMany({ where: { userId, isCompleted: true }, select: { issueId: true } })).map(p => p.issueId));
    const read = new Set(items.flatMap(i => i.issueId && done.has(i.issueId) ? [i.issueId] : [])).size;
    const guide = await prisma.systemSetting.findUnique({ where: { key: guideKey(s) } });
    return { series: groupSeries(items), events, read, guide: guide ? JSON.parse(guide.value) as CharacterGuide : null };
}

const guideKey = (c: { publisher: string, name: string }) => `character_guide:${c.publisher}:${c.name}`.slice(0, 190);
// Batcave lists heroes under the person's name where ComicVine does
const BATCAVE_NAMES: Record<string, string> = {
    flash: 'barryallen', greenlantern: 'haljordan', nightwing: 'dickgrayson', batgirl: 'barbaragordon', constantine: 'johnconstantine', batmanbeyond: 'terrymcginnis',
    shazam: 'billybatson', incrediblehulk: 'hulk', submariner: 'namor', msmarvel: 'kamalakhan', superboy: 'connerkent', spidergwen: 'gwenstacy',
};

/** The character with reading orders here that a ComicVine name stands for: "Dick Grayson" is Nightwing. */
export function knownAs<C extends { name: string, publisher: string }>(name: string, publisher: string, all: C[]): C | undefined {
    const mine = all.filter(c => c.publisher === publisher), n = normSeriesName(name);
    return mine.find(c => c.name === name) || mine.find(c => normSeriesName(c.name) === n) || mine.find(c => BATCAVE_NAMES[normSeriesName(c.name)] === n);
}

/** Whether a character without reading orders may be looked up: only one that another character's page names. */
export async function isRelatedCharacter(name: string): Promise<boolean> {
    return !!name && !!(await prisma.systemSetting.findFirst({ where: { key: { startsWith: 'character_info:' }, value: { contains: `{"name":${JSON.stringify(name)},` } }, select: { key: true } }));
}

/** Which characters here still want the description of one of these Batcave cards (missing, or older than 30 days), and how
 *  many wait for a later page. Batcave lists the best known first, so the first card that fits is the right namesake. */
export async function wantedCharacters(cards: { name: string, publisher: string }[]) {
    const [all, saved] = await Promise.all([characters(), prisma.systemSetting.findMany({ where: { key: { startsWith: 'character_guide:' } } })]);
    const fresh = new Set(saved.filter(r => (JSON.parse(r.value) as CharacterGuide).at > Date.now() - INFO_MS).map(r => r.key));
    const open = all.filter(c => !fresh.has(guideKey(c)));
    const wanted = open.flatMap(c => {
        const key = normSeriesName(c.name);
        const index = cards.findIndex(b => [key, BATCAVE_NAMES[key]].includes(normSeriesName(b.name)) && normalizePublisher(b.publisher) === c.publisher);
        return index < 0 ? [] : [{ index, name: c.name, publisher: c.publisher }];
    });
    return { wanted, open: open.length - wanted.length };
}

export async function saveCharacterGuide(publisher: string, name: string, page: { html?: unknown, realName?: unknown, firstAppearance?: unknown, powers?: unknown }): Promise<boolean> {
    const description = sanitizeDescription(typeof page.html === 'string' ? page.html.slice(0, 200_000) : '', 'https://batcave.biz').trim();
    if (!description || !(await characters()).some(c => c.publisher === publisher && c.name === name)) return false;
    const text = (v: unknown) => typeof v === 'string' && v.trim() ? v.trim().slice(0, 200) : null;
    const guide: CharacterGuide = {
        at: Date.now(), description, realName: text(page.realName), firstAppearance: text(page.firstAppearance),
        powers: (Array.isArray(page.powers) ? page.powers : []).map(text).filter((p): p is string => !!p).slice(0, 30),
    };
    const key = guideKey({ publisher, name }), value = JSON.stringify(guide);
    await prisma.systemSetting.upsert({ where: { key }, update: { value }, create: { key, value } });
    return true;
}
