// src/lib/batcave-events.ts
//
// Fork only: events and publishing lines the nightly CBL catalog (Unraid repo, comics-ro/omnibus-lists.sh) lacks or has
// only in part, taken from Batcave's event catalog. The userscript reads it once a day in the reader's browser (Batcave
// blocks servers) and sends the names; missingEvents says which reading orders to open, importEvent stores one as a list
// described "comics-ro: <publisher>/Events/Batcave/<name>", so the Events page treats it like any other event.
// The nightly script only touches paths it knows from its own catalog, never these.
import { prisma } from '@/lib/db';
import { Logger } from '@/lib/logger';
import { normIssueNumber, normSeriesName, parseBatcaveTitle, pickCvVolume, sameEvent } from '@/lib/batcave';
import { clean, cv, samePublisher, saveList, volumeIssues, yearOf, type Row } from '@/lib/character-lists';
import { normalizePublisher } from '@/lib/reading-list-groups';

export type CatalogEvent = { name: string; publisher: string; issues: number };
export type EventEntry = { series: string; number: string | null; annual?: boolean };   // "Absolute Batman (2024-)", "7"
type Catalog = { fresh: string[]; lines: string[] };

const CATALOG_KEY = 'batcave_event_catalog';
/** { event name: issue count on Batcave when it was imported completely }: a different count means new issues. */
const DONE_KEY = 'batcave_events_done';
const PAUSE_MS = 30_000;   // per series looked up: stays below ComicVine's 200 calls an hour

async function read<T>(key: string, fallback: T): Promise<T> {
    const row = await prisma.systemSetting.findUnique({ where: { key } });
    return row ? JSON.parse(row.value) : fallback;
}
async function write(key: string, data: unknown) {
    const value = JSON.stringify(data);
    await prisma.systemSetting.upsert({ where: { key }, update: { value }, create: { key, value } });
}

/** Names under Batcave's "New & Ongoing" and "Lines & Universes"; empty before the first sync. */
export const eventCatalog = () => read<Catalog>(CATALOG_KEY, { fresh: [], lines: [] });

const eventPath = (e: CatalogEvent) => `comics-ro: ${clean(normalizePublisher(e.publisher) || 'Other')}/Events/Batcave/${clean(e.name)}`;

// shortcut: in memory; a restart forgets waiting imports, the next daily sync then sends them again
const waiting = new Set<string>();
let queue: Promise<unknown> = Promise.resolve();

/** Remembers the catalog; returns the events to fetch: not here, clearly shorter here (< 90 %), or grown since their import.
 *  New ones first, then events, then lines from small to large. */
export async function missingEvents(events: CatalogEvent[], lines: CatalogEvent[], fresh: string[]): Promise<string[]> {
    await write(CATALOG_KEY, { fresh, lines: lines.map(l => l.name) } satisfies Catalog);
    const [done, lists] = await Promise.all([
        read<Record<string, number>>(DONE_KEY, {}),
        prisma.readingList.findMany({ where: { description: { contains: '/Events/' } }, select: { name: true, description: true, _count: { select: { items: true } } } }),
    ]);
    const all = [...events, ...[...lines].sort((a, b) => a.issues - b.issues)].filter(e => e.name && e.issues > 0);
    return [...all.filter(e => fresh.includes(e.name)), ...all.filter(e => !fresh.includes(e.name))].filter(e => {
        if (waiting.has(e.name)) return false;
        if (lists.some(l => l.description === eventPath(e))) return done[e.name] !== e.issues;
        return !lists.some(l => sameEvent(l.name, e.name) && l._count.items >= 0.9 * e.issues);
    }).map(e => e.name);
}

const keyOf = (name: string, year: number | null, number: string) => `${normSeriesName(name)}|${year ?? ''}|${number}`;

/** What this server already knows, by series name, START year and number; null where two volumes share all three. */
async function knownByVolume() {
    const known = new Map<string, { cvIssueId: number; year: number | null } | null>();
    const add = (key: string, cvIssueId: number, year: number | null) => {
        const old = known.get(key);
        if (old === undefined) known.set(key, { cvIssueId, year });
        else if (old && old.cvIssueId !== cvIssueId) known.set(key, null);
        else if (old) old.year ??= year;
    };
    for (const i of await prisma.readingListItem.findMany({ where: { cvIssueId: { not: null }, metadataSource: 'COMICVINE' }, select: { title: true, year: true, cvIssueId: true } })) {
        const m = i.title.match(/^(.+?)\s*\((\d{4})[^)]*\)\s*#\s*(\S+)$/);
        if (m) add(keyOf(m[1], Number(m[2]), normIssueNumber(m[3])), i.cvIssueId!, i.year);
    }
    const issues = await prisma.issue.findMany({
        where: { metadataSource: 'COMICVINE', isAnnual: false },
        select: { number: true, releaseDate: true, metadataId: true, series: { select: { name: true, year: true } } },
    });
    // placeholder rows carry "unmatched_<uuid>" instead of a ComicVine id
    for (const i of issues) if (/^\d+$/.test(i.metadataId || '')) add(keyOf(i.series.name, i.series.year, normIssueNumber(i.number)), Number(i.metadataId), yearOf(i.releaseDate));
    return known;
}

/** The ComicVine volume a Batcave series title means: the publisher's own first (foreign reprints share names). */
async function volumeOf(title: string, publisher: string) {
    const query = parseBatcaveTitle(title)?.name || title;
    const hits: any[] = (await cv('search', { query, resources: 'volume', limit: 50, field_list: 'id,name,start_year,publisher,count_of_issues' })).results || [];
    return pickCvVolume(hits.filter(h => samePublisher(h.publisher?.name, publisher)), title) || pickCvVolume(hits, title);
}

/** Entries → rows with ComicVine ids. Local data first, then one ComicVine volume per series still open. `save` gets the
 *  rows before the slow part and after it; false = ComicVine failed on the way, so try again another day. */
export async function linkEntries(entries: EventEntry[], publisher: string, save: (rows: Row[]) => Promise<unknown>, pauseMs = PAUSE_MS): Promise<boolean> {
    const known = await knownByVolume();
    const open = new Map<string, { row: Row; number: string }[]>();
    const rows = entries.map(({ series, number, annual }): Row => {
        const t = parseBatcaveTitle(series), name = (t?.name || series) + (annual ? ' Annual' : ''), n = normIssueNumber(number ?? '');
        const row: Row = { title: `${name}${t ? ` (${t.year})` : ''}${n ? ` #${n}` : ''}`, year: null, cvIssueId: null };
        const hit = n && known.get(keyOf(name, t?.year ?? null, n));
        if (hit) Object.assign(row, hit);
        // shortcut: annuals link only to what is known here (ComicVine files each as a volume of its own year), look them up if many stay open
        else if (n && !annual) open.set(series, [...(open.get(series) || []), { row, number: n }]);
        return row;
    });
    await save(rows);
    if (!open.size) return true;
    let complete = true;
    for (const [series, group] of open) {
        try {
            const volume = await volumeOf(series, publisher);
            const issues = volume ? await volumeIssues(volume.id) : [];
            for (const { row, number } of group) {
                const hit = issues.find(i => i.number === number);
                if (hit) Object.assign(row, { cvIssueId: hit.cvIssueId, year: hit.year });
            }
        } catch (e) {
            complete = false;
            Logger.log(`[Events] ${series}: ${e instanceof Error ? e.message : e}`, 'warn');
        }
        await new Promise(r => setTimeout(r, pauseMs));
    }
    await save(rows);
    return complete;
}

/** Queues one event: a big line needs an hour of ComicVine lookups, so they run one after another in the background. */
export function importEvent(event: CatalogEvent, entries: EventEntry[]) {
    if (waiting.has(event.name)) return;
    waiting.add(event.name);
    queue = queue.then(async () => {
        try {
            let linked = 0;
            const complete = await linkEntries(entries, normalizePublisher(event.publisher) || 'Other', rows => {
                linked = rows.filter(r => r.cvIssueId).length;
                return saveList(eventPath(event), event.name, rows);
            });
            if (complete) await write(DONE_KEY, { ...await read<Record<string, number>>(DONE_KEY, {}), [event.name]: event.issues });
            Logger.log(`[Events] ${event.name}: ${linked}/${entries.length} issues linked to ComicVine${complete ? '' : ', rest at the next sync'}`, 'info');
        } catch (e) {
            Logger.log(`[Events] ${event.name}: ${e instanceof Error ? e.message : e}`, 'error');
        } finally {
            waiting.delete(event.name);
        }
    });
    return queue;
}
