// src/lib/character-lists.ts
//
// Fork only: adds a character to the Characters page that the nightly CBL catalog (Unraid repo, comics-ro/omnibus-lists.sh)
// lacks. The page is built from reading lists described "comics-ro: <publisher>/Characters/<name>/…" (subjectOf), so a new
// character is one more such list. The nightly script only touches paths it knows from its own catalog, never these.
// The catalog's own lists often end years ago: refreshCharacters gives every character one more list, "new issues", with
// what ComicVine credits the character in since then.
// Two sources for an added character: a reading order read by the userscript from comicbookreadingorders.com, or every appearance on ComicVine.
import { prisma } from '@/lib/db';
import { Logger } from '@/lib/logger';
import { cachedCvGet } from '@/lib/metadata/metadata-cache';
import { cvKey } from '@/lib/batcave-queue';
import { normIssueNumber, normSeriesName } from '@/lib/batcave';
import { classifyList, normalizePublisher, subjectOf } from '@/lib/reading-list-groups';
import { isCvRateLimited } from '@/lib/metadata-fetcher';

export type OrderEntry = { title: string; year: number | null };   // "Fantastic Four Vol. 6 #32", 2021
export type Row = { title: string; year: number | null; cvIssueId: number | null };
type Known = { name: string; number: string; year: number | null; cvIssueId: number };

/** ComicVine allows about 200 calls an hour per resource, 100 issues each; Spider-Man's 17,000 appearances would use it up. */
export const MAX_APPEARANCES = 8000;
const VOLUMES_PER_NAME = 8;

/** "Fantastic Four Vol. 6 #32", "Fantastic Four (2018) #32" → comparable name + number; null without a number. */
export function parseEntry(title: string): { series: string; name: string; number: string } | null {
    const m = title.trim().match(/^(.+?)\s*#\s*(\S+)$/);
    if (!m) return null;
    const series = m[1].replace(/\s*\(\d{4}[^)]*\)$/, '').replace(/\s+Vol\.?\s*\d+$/i, '');
    return { series, name: normSeriesName(series), number: normIssueNumber(m[2]) };
}

/** The issue of that name and number released in that year (cover dates differ by up to one); null when two fit equally. */
export function pickIssue(known: Known[], name: string, number: string, year: number | null): number | null {
    if (!year) return null;
    const off = (k: Known) => Math.abs((k.year ?? 9999) - year);
    const fits = known.filter(k => k.name === name && k.number === number && off(k) <= 1);
    const best = Math.min(...fits.map(off));
    const ids = new Set(fits.filter(k => off(k) === best).map(k => k.cvIssueId));
    return ids.size === 1 ? [...ids][0] : null;
}

export const samePublisher = (a: string | null | undefined, b: string) => normalizePublisher(a)?.toLowerCase() === b.toLowerCase();  // "Idw" from a URL is "IDW"
export const yearOf = (date?: string | null) => parseInt(date?.slice(0, 4) || '', 10) || null;

/** What this server already knows: every entry of the imported reading lists (90k+) and every ComicVine issue in the library. */
async function knownIssues(names: Set<string>): Promise<Known[]> {
    const items = await prisma.readingListItem.findMany({ where: { cvIssueId: { not: null }, metadataSource: 'COMICVINE' }, select: { title: true, year: true, cvIssueId: true } });
    const series = (await prisma.series.findMany({ select: { id: true, name: true } })).filter(s => names.has(normSeriesName(s.name)));
    const issues = await prisma.issue.findMany({
        where: { seriesId: { in: series.map(s => s.id) }, metadataSource: 'COMICVINE', isAnnual: false },
        select: { seriesId: true, number: true, releaseDate: true, metadataId: true },
    });
    const nameOf = new Map(series.map(s => [s.id, normSeriesName(s.name)]));
    return [
        ...items.flatMap(i => {
            const p = parseEntry(i.title);
            return p && names.has(p.name) ? [{ name: p.name, number: p.number, year: i.year, cvIssueId: i.cvIssueId! }] : [];
        }),
        // placeholder rows carry "unmatched_<uuid>" instead of a ComicVine id
        ...issues.filter(i => /^\d+$/.test(i.metadataId || '')).map(i => ({ name: nameOf.get(i.seriesId)!, number: normIssueNumber(i.number), year: yearOf(i.releaseDate), cvIssueId: Number(i.metadataId) })),
    ];
}

export async function cv(path: string, params: Record<string, string | number>, timeout = 20000) {
    const res = await cachedCvGet(`https://comicvine.gamespot.com/api/${path}/`, {
        params: { api_key: await cvKey(), format: 'json', ...params }, headers: { 'User-Agent': 'Omnibus/1.0' }, timeout,
    });
    if (res.data?.status_code && res.data.status_code !== 1) throw new Error(`ComicVine: ${res.data.error}`);
    return res.data;
}

/** Every issue of a ComicVine volume, 100 per call. */
export async function volumeIssues(volumeId: number): Promise<Omit<Known, 'name'>[]> {
    const found: Omit<Known, 'name'>[] = [];
    for (let offset = 0, total = 1; offset < total; offset += 100) {
        const page = await cv('issues', { filter: `volume:${volumeId}`, field_list: 'id,issue_number,cover_date', sort: 'issue_number:asc', limit: 100, offset });
        total = Number(page.number_of_total_results) || 0;
        for (const i of page.results || []) found.push({ number: normIssueNumber(i.issue_number), year: yearOf(i.cover_date), cvIssueId: i.id });
    }
    return found;
}

/** Issues of the volumes ComicVine has under that name (the publisher's own, largest first), until every wanted entry is found. */
async function lookUpSeries(series: string, publisher: string, wanted: { number: string; year: number | null }[]): Promise<Known[]> {
    const name = normSeriesName(series), latest = Math.max(...wanted.map(w => w.year ?? 0));
    const hits: any[] = (await cv('search', { query: series, resources: 'volume', limit: 50, field_list: 'id,name,start_year,publisher,count_of_issues' })).results || [];
    const volumes = hits.filter(h => normSeriesName(h.name) === name && Number(h.start_year) <= latest && samePublisher(h.publisher?.name, publisher))
        .sort((a, b) => (b.count_of_issues || 0) - (a.count_of_issues || 0)).slice(0, VOLUMES_PER_NAME);
    const found: Known[] = [];
    for (const v of volumes) {
        found.push(...(await volumeIssues(v.id)).map(i => ({ name, ...i })));
        if (wanted.every(w => pickIssue(found, name, w.number, w.year))) break;
    }
    return found;
}

/** A reading order's titles → ComicVine issue ids. Local data first; one ComicVine search per series still open. */
export async function resolveEntries(entries: OrderEntry[], publisher: string): Promise<Row[]> {
    const parsed = entries.map(e => ({ ...e, p: parseEntry(e.title) }));
    const known = await knownIssues(new Set(parsed.flatMap(e => e.p ? [e.p.name] : [])));
    const idOf = (e: typeof parsed[number], from: Known[]) => e.p && pickIssue(from, e.p.name, e.p.number, e.year);
    const rows = parsed.map(e => ({ e, id: idOf(e, known) }));
    const open = new Map<string, typeof rows>();
    for (const r of rows) if (!r.id && r.e.p) open.set(r.e.p.name, [...(open.get(r.e.p.name) || []), r]);
    for (const group of open.values()) {
        const { series } = group[0].e.p!;
        try {
            const found = await lookUpSeries(series, publisher, group.map(r => ({ number: r.e.p!.number, year: r.e.year })));
            for (const r of group) r.id = idOf(r.e, found);
        } catch (e) {
            Logger.log(`[Characters] ${series}: ${e instanceof Error ? e.message : e}`, 'warn'); // stays in the list without a link
        }
    }
    return rows.map(({ e, id }) => ({ title: e.title, year: e.year, cvIssueId: id || null }));
}

/** Every issue ComicVine credits the character in, by cover date; other publishers' volumes (foreign reprints) left out. */
export async function appearances(characterId: number, publisher: string): Promise<Row[]> {
    const ids = await credits(`character/4005-${characterId}`);
    if (!ids.length) throw new Error('ComicVine nennt keine Hefte für diesen Charakter');
    return (await publishedIssues(ids, publisher)).map(toRow);
}

/** Ids of every issue a character or team is credited in; path "character/4005-1699" or "team/4060-…". */
const credits = async (path: string): Promise<number[]> =>
    ((await cv(path, { field_list: 'id,issue_credits' }, 90000)).results?.issue_credits || []).map((i: any) => i.id);  // Batman: 25,000 entries, slow

const volumeTitle = (i: any) => `${i.volume.name} (${i.vol.start_year})`;
const toRow = (i: any): Row => ({ title: `${volumeTitle(i)} #${i.issue_number}`, year: yearOf(i.cover_date), cvIssueId: i.id });

/** Those issues with their volume (vol), by cover date; only the publisher's own. */
async function publishedIssues(ids: number[], publisher: string): Promise<any[]> {
    if (ids.length > MAX_APPEARANCES) throw new Error(`${ids.length} Auftritte bei ComicVine, das sind zu viele (Grenze ${MAX_APPEARANCES})`);
    const byIds = async (path: string, all: number[], field_list: string) => {
        const out: any[] = [];
        for (let i = 0; i < all.length; i += 100) out.push(...((await cv(path, { filter: `id:${all.slice(i, i + 100).join('|')}`, field_list, limit: 100 })).results || []));
        return out;
    };
    const issues = (await byIds('issues', ids, 'id,name,issue_number,cover_date,volume')).filter(i => i.volume?.id);
    const volumes = new Map((await byIds('volumes', [...new Set(issues.map(i => i.volume.id as number))], 'id,start_year,publisher,count_of_issues')).map(v => [v.id, v]));
    return issues.map(i => ({ ...i, vol: volumes.get(i.volume.id) })).filter(i => samePublisher(i.vol?.publisher?.name, publisher))
        .sort((a, b) => (a.cover_date || '9999').localeCompare(b.cover_date || '9999') || a.id - b.id);
}

export const clean = (s: string) => s.replace(/[/\\]/g, '-').trim();
/** Path of an added character's list; the segments are what classifyList and subjectOf read. */
export const characterPath = (publisher: string, name: string, source: string) => `comics-ro: ${clean(publisher)}/Characters/${clean(name)}/${source}`;

/** Last path segment of a character's "new issues" list. */
const UPDATES = 'Updates';
/** … and of its list of new omnibus editions, trade paperbacks and hardcovers. */
const COLLECTED_LIST = 'Collected';

/** Creates the character's list, or refills it when it was added before. Read marks hang on the issue, not the entry, and stay. */
export async function saveCharacterList(publisher: string, name: string, source: 'CBRO' | 'ComicVine' | typeof UPDATES | typeof COLLECTED_LIST, rows: Row[], title = `${name} (${source})`) {
    return saveList(characterPath(publisher, name, source), title, rows);
}

/** Creates or refills the list with that path (its description). */
export async function saveList(description: string, title: string, rows: Row[]) {
    if (!rows.length) throw new Error('Keine Hefte gefunden');
    const have = new Map<string, string>();
    const ids = [...new Set(rows.flatMap(r => r.cvIssueId ? [String(r.cvIssueId)] : []))];
    for (let i = 0; i < ids.length; i += 500) {
        for (const x of await prisma.issue.findMany({ where: { metadataSource: 'COMICVINE', metadataId: { in: ids.slice(i, i + 500) } }, select: { id: true, metadataId: true } })) have.set(x.metadataId!, x.id);
    }
    // Same owner as the catalog's lists: the first admin
    const owner = await prisma.user.findFirst({ where: { role: 'ADMIN' }, orderBy: { createdAt: 'asc' }, select: { id: true } });
    return prisma.$transaction(async tx => {
        const old = await tx.readingList.findFirst({ where: { description }, select: { id: true } });
        const data = { name: title, description, updatedAt: new Date() }; // updatedAt: listMeta's cache key
        const list = old ? await tx.readingList.update({ where: { id: old.id }, data }) : await tx.readingList.create({ data: { ...data, userId: owner?.id } });
        await tx.readingListItem.deleteMany({ where: { listId: list.id } });
        await tx.readingListItem.createMany({ data: rows.map((r, order) => ({ ...r, listId: list.id, order, metadataSource: 'COMICVINE', issueId: have.get(String(r.cvIssueId)) || null })) });
        await tx.systemSetting.deleteMany({ where: { key: `list_covers:${list.id}` } });
        return list.id;
    }, { timeout: 30000 });
}

type Subject = { publisher: string; name: string; listIds: string[]; ownIds: Record<string, string> };

/** Every character of the Characters page with its lists; the two lists written here (ownIds) kept apart. */
export async function characters(): Promise<Subject[]> {
    const lists = await prisma.readingList.findMany({ where: { description: { contains: '/Characters/' } }, select: { id: true, name: true, description: true } });
    const out = new Map<string, Subject>();
    for (const l of lists) {
        const name = subjectOf(l.description), { publisher } = classifyList(l, []);
        if (!name) continue;
        const s = out.get(`${publisher}:${name}`) || { publisher, name, listIds: [], ownIds: {} };
        const own = [UPDATES, COLLECTED_LIST].find(x => l.description === characterPath(publisher, name, x));
        if (own) s.ownIds[own] = l.id; else s.listIds.push(l.id);
        out.set(`${publisher}:${name}`, s);
    }
    return [...out.values()].filter(s => s.listIds.length);
}

/** ComicVine paths ("character/4005-1699") of characters and teams by that name, exact names first. */
export async function candidates(name: string, publisher: string): Promise<string[]> {
    const bare = (n?: string) => (n || '').toLowerCase().replace(/^the\s+/, '').trim();
    const hits: any[] = (await cv('search', { query: name, resources: 'character,team', limit: 20, field_list: 'id,name,publisher,api_detail_url' })).results || [];
    return hits.filter(h => !h.publisher?.name || samePublisher(h.publisher.name, publisher))
        .sort((a, b) => Number(bare(b.name) === bare(name)) - Number(bare(a.name) === bare(name)))
        .flatMap(h => h.api_detail_url?.match(/(?:character|team)\/\d{4}-\d+/)?.[0] ?? []).slice(0, 4);
}

export const stateKey = (s: { publisher: string; name: string }) => `character_update:${s.publisher}:${s.name}`.slice(0, 190);
type State = { at: number; cv?: string };
async function states(): Promise<Map<string, State>> {
    const rows = await prisma.systemSetting.findMany({ where: { key: { startsWith: 'character_update:' } } });
    return new Map(rows.map(r => [r.key, JSON.parse(r.value) as State]));
}
async function setState(s: Subject, state: State) {
    const value = JSON.stringify(state);
    await prisma.systemSetting.upsert({ where: { key: stateKey(s) }, update: { value }, create: { key: stateKey(s), value } });
}

// ComicVine has no "collected edition" field, only issue names such as "TPB", "HC", "Volume One"
export const COLLECTED = /^(?:vol(?:ume|\.)|sc\b|gn\b)|\b(?:tpb|hc|hardcover|softcover|trade paperback|omnibus|compendium)\b/i;

/** The credited issues that carry the lists on: series the lists already follow, and new ones that are mostly about the
 *  character (credited in at least half of the issues). Guest spots elsewhere stay out. */
export function mainIssues(issues: any[], listed: Set<string>): any[] {
    const perVolume = new Map<number, number>();
    for (const i of issues) perVolume.set(i.volume.id, (perVolume.get(i.volume.id) || 0) + 1);
    return issues.filter(i => listed.has(volumeTitle(i).toLowerCase()) || perVolume.get(i.volume.id)! * 2 >= (Number(i.vol.count_of_issues) || 1));
}

/** Rebuilds a character's "new issues" list from scratch: once the catalog catches up, its issues leave this list again. */
async function updateSubject(s: Subject, state?: State): Promise<number> {
    const items = await prisma.readingListItem.findMany({ where: { listId: { in: s.listIds }, cvIssueId: { not: null } }, select: { title: true, year: true, cvIssueId: true } });
    const have = new Set(items.map(i => i.cvIssueId!));
    const newest = Math.max(...items.map(i => i.year ?? 0));
    if (newest <= 0) throw new Error('keine Hefte mit Jahr in den Listen');
    let path = state?.cv, ids = path ? await credits(path) : [];
    if (!path) {
        // Names are ambiguous ("Flash", "Titans"): the right one is credited in the issues the lists already have
        let best = 0.3;
        for (const c of await candidates(s.name, s.publisher)) {
            const found = await credits(c), share = found.filter(i => have.has(i)).length / have.size;
            if (share > best) { best = share; path = c; ids = found; }
            if (share > 0.7) break;
        }
        if (!path) throw new Error('bei ComicVine nicht eindeutig gefunden');
    }
    // ComicVine numbers issues as they are entered: only what came after the lists' newest issue can be new
    const last = Math.max(...items.filter(i => i.year === newest).map(i => i.cvIssueId!));
    const fresh = ids.filter(i => i > last && !have.has(i));
    if (fresh.length > MAX_APPEARANCES) throw new Error(`${fresh.length} neue Auftritte, das sind zu viele`);
    const listed = new Set(items.map(i => i.title.replace(/\s*#\s*\S+$/, '').toLowerCase()));
    const rows = mainIssues((await publishedIssues(fresh, s.publisher)).filter(i => (yearOf(i.cover_date) ?? 0) >= newest), listed);
    const isCollected = (i: any) => COLLECTED.test(i.name || '') || COLLECTED.test(i.volume.name);
    for (const [kind, label, part] of [
        [UPDATES, 'New issues', rows.filter(i => !isCollected(i))], [COLLECTED_LIST, 'New omnibus & collected editions', rows.filter(isCollected)],
    ] as const) {
        if (part.length) await saveCharacterList(s.publisher, s.name, kind, part.map(toRow), `${s.name}: ${label} since ${newest}`);
        else if (s.ownIds[kind]) await prisma.readingList.delete({ where: { id: s.ownIds[kind] } });
    }
    await setState(s, { at: Date.now(), cv: path });
    return rows.length;
}

/** By name alone (the page's button, the userscript on Batcave): brings a known character up to date, adds an unknown one. */
export async function updateOrAdd(publisher: string, name: string): Promise<number> {
    const s = (await characters()).find(c => c.publisher.toLowerCase() === publisher.toLowerCase() && c.name.toLowerCase() === name.toLowerCase());
    if (s) return updateSubject(s, (await states()).get(stateKey(s)));
    const found = (await candidates(name, publisher)).find(c => c.startsWith('character/'));
    if (!found) throw new Error('bei ComicVine nicht gefunden');
    const rows = await appearances(Number(found.split('-')[1]), publisher);
    await saveCharacterList(publisher, name, 'ComicVine', rows);
    return rows.length;
}

const RECHECK_MS = 6 * 24 * 60 * 60 * 1000;
let refreshing = false;
/** Daily, after the series monitor: the characters checked longest ago. 30 a day reach all ~80 in three days, then weekly,
 *  and stay far below ComicVine's 200 calls an hour. */
export async function refreshCharacters(max = 30, pauseMs = 5000): Promise<void> {
    if (refreshing) return;
    refreshing = true;
    try {
        const state = await states(), at = (s: Subject) => state.get(stateKey(s))?.at ?? 0;
        const due = (await characters()).filter(s => at(s) < Date.now() - RECHECK_MS).sort((a, b) => at(a) - at(b)).slice(0, max);
        let issues = 0;
        const failed: string[] = [];
        for (const s of due) {
            const old = state.get(stateKey(s));
            try {
                issues += await updateSubject(s, old);
            } catch (e: any) {
                if (isCvRateLimited(e?.response?.status) || /rate limit/i.test(e?.message)) { failed.push('ComicVine-Limit erreicht, Rest beim nächsten Lauf'); break; }
                failed.push(`${s.name}: ${e instanceof Error ? e.message : e}`);
                await setState(s, { ...old, at: Date.now() });  // next week again, so it never blocks the others
            }
            await new Promise(r => setTimeout(r, pauseMs));
        }
        if (due.length) Logger.log(`[Characters] ${due.length} checked, ${issues} new issues listed${failed.length ? `; ${failed.join('; ')}` : ''}`, failed.length ? 'warn' : 'info');
    } finally {
        refreshing = false;
    }
}
