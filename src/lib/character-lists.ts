// src/lib/character-lists.ts
//
// Fork only: adds a character to the Characters page that the nightly CBL catalog (Unraid repo, comics-ro/omnibus-lists.sh)
// lacks. The page is built from reading lists described "comics-ro: <publisher>/Characters/<name>/…" (subjectOf), so a new
// character is one more such list. The nightly script only touches paths it knows from its own catalog, never these.
// Two sources: a reading order read by the userscript from comicbookreadingorders.com, or every appearance on ComicVine.
import { prisma } from '@/lib/db';
import { Logger } from '@/lib/logger';
import { cachedCvGet } from '@/lib/metadata/metadata-cache';
import { cvKey } from '@/lib/batcave-queue';
import { normIssueNumber, normSeriesName } from '@/lib/batcave';
import { normalizePublisher } from '@/lib/reading-list-groups';

export type OrderEntry = { title: string; year: number | null };   // "Fantastic Four Vol. 6 #32", 2021
type Row = { title: string; year: number | null; cvIssueId: number | null };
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

const samePublisher = (a: string | null | undefined, b: string) => normalizePublisher(a)?.toLowerCase() === b.toLowerCase();  // "Idw" from a URL is "IDW"
const yearOf = (date?: string | null) => parseInt(date?.slice(0, 4) || '', 10) || null;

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

async function cv(path: string, params: Record<string, string | number>) {
    const res = await cachedCvGet(`https://comicvine.gamespot.com/api/${path}/`, {
        params: { api_key: await cvKey(), format: 'json', ...params }, headers: { 'User-Agent': 'Omnibus/1.0' }, timeout: 20000,
    });
    if (res.data?.status_code && res.data.status_code !== 1) throw new Error(`ComicVine: ${res.data.error}`);
    return res.data;
}

/** Issues of the volumes ComicVine has under that name (the publisher's own, largest first), until every wanted entry is found. */
async function lookUpSeries(series: string, publisher: string, wanted: { number: string; year: number | null }[]): Promise<Known[]> {
    const name = normSeriesName(series), latest = Math.max(...wanted.map(w => w.year ?? 0));
    const hits: any[] = (await cv('search', { query: series, resources: 'volume', limit: 50, field_list: 'id,name,start_year,publisher,count_of_issues' })).results || [];
    const volumes = hits.filter(h => normSeriesName(h.name) === name && Number(h.start_year) <= latest && samePublisher(h.publisher?.name, publisher))
        .sort((a, b) => (b.count_of_issues || 0) - (a.count_of_issues || 0)).slice(0, VOLUMES_PER_NAME);
    const found: Known[] = [];
    for (const v of volumes) {
        for (let offset = 0, total = 1; offset < total; offset += 100) {
            const page = await cv('issues', { filter: `volume:${v.id}`, field_list: 'id,issue_number,cover_date', sort: 'issue_number:asc', limit: 100, offset });
            total = Number(page.number_of_total_results) || 0;
            for (const i of page.results || []) found.push({ name, number: normIssueNumber(i.issue_number), year: yearOf(i.cover_date), cvIssueId: i.id });
        }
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
    const c = (await cv(`character/4005-${characterId}`, { field_list: 'id,issue_credits' })).results;
    const ids: number[] = (c?.issue_credits || []).map((i: any) => i.id);
    if (!ids.length) throw new Error('ComicVine nennt keine Hefte für diesen Charakter');
    if (ids.length > MAX_APPEARANCES) throw new Error(`${ids.length} Auftritte bei ComicVine, das sind zu viele (Grenze ${MAX_APPEARANCES})`);
    const byIds = async (path: string, all: number[], field_list: string) => {
        const out: any[] = [];
        for (let i = 0; i < all.length; i += 100) out.push(...((await cv(path, { filter: `id:${all.slice(i, i + 100).join('|')}`, field_list, limit: 100 })).results || []));
        return out;
    };
    const issues = (await byIds('issues', ids, 'id,issue_number,cover_date,volume')).filter(i => i.volume?.id);
    const volumes = new Map((await byIds('volumes', [...new Set(issues.map(i => i.volume.id as number))], 'id,start_year,publisher')).map(v => [v.id, v]));
    return issues.filter(i => samePublisher(volumes.get(i.volume.id)?.publisher?.name, publisher))
        .sort((a, b) => (a.cover_date || '9999').localeCompare(b.cover_date || '9999') || a.id - b.id)
        .map(i => ({ title: `${i.volume.name} (${volumes.get(i.volume.id).start_year}) #${i.issue_number}`, year: yearOf(i.cover_date), cvIssueId: i.id }));
}

const clean = (s: string) => s.replace(/[/\\]/g, '-').trim();
/** Path of an added character's list; the segments are what classifyList and subjectOf read. */
export const characterPath = (publisher: string, name: string, source: string) => `comics-ro: ${clean(publisher)}/Characters/${clean(name)}/${source}`;

/** Creates the character's list, or refills it when it was added before. Read marks hang on the issue, not the entry, and stay. */
export async function saveCharacterList(publisher: string, name: string, source: 'CBRO' | 'ComicVine', rows: Row[]) {
    if (!rows.length) throw new Error('Keine Hefte gefunden');
    const description = characterPath(publisher, name, source);
    const have = new Map<string, string>();
    const ids = [...new Set(rows.flatMap(r => r.cvIssueId ? [String(r.cvIssueId)] : []))];
    for (let i = 0; i < ids.length; i += 500) {
        for (const x of await prisma.issue.findMany({ where: { metadataSource: 'COMICVINE', metadataId: { in: ids.slice(i, i + 500) } }, select: { id: true, metadataId: true } })) have.set(x.metadataId!, x.id);
    }
    // Same owner as the catalog's lists: the first admin
    const owner = await prisma.user.findFirst({ where: { role: 'ADMIN' }, orderBy: { createdAt: 'asc' }, select: { id: true } });
    return prisma.$transaction(async tx => {
        const old = await tx.readingList.findFirst({ where: { description }, select: { id: true } });
        const data = { name: `${name} (${source})`, description, updatedAt: new Date() }; // updatedAt: listMeta's cache key
        const list = old ? await tx.readingList.update({ where: { id: old.id }, data }) : await tx.readingList.create({ data: { ...data, userId: owner?.id } });
        await tx.readingListItem.deleteMany({ where: { listId: list.id } });
        await tx.readingListItem.createMany({ data: rows.map((r, order) => ({ ...r, listId: list.id, order, metadataSource: 'COMICVINE', issueId: have.get(String(r.cvIssueId)) || null })) });
        await tx.systemSetting.deleteMany({ where: { key: `list_covers:${list.id}` } });
        return list.id;
    }, { timeout: 30000 });
}
