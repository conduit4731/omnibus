// Fork only: connects reading-list entries with the library's issues, for every list at once. A download used to
// count in Events, on the cards and on the home screen only after its list had been opened.
import { prisma } from '@/lib/db';
import { Logger } from '@/lib/logger';
import { getErrorMessage } from '@/lib/utils/error';

type Pair = { item: string, issue: string };

// By the provider's issue id. `|| ''` keeps SQLite off the metadataSource index (three values, thousands of rows each).
const BY_ID = `SELECT r.id AS item, i.id AS issue FROM "ReadingListItem" r
    JOIN "Issue" i ON i."metadataId" = CAST(r."cvIssueId" AS TEXT) AND i."metadataSource" || '' = r."metadataSource"
    WHERE r."issueId" IS NULL ORDER BY CASE WHEN i."filePath" IS NULL THEN 1 ELSE 0 END`;
// By "Series (Year) #Number", for library issues without a ComicVine id (Metron, local files): the lists only know
// ComicVine's. COALESCE keeps SQLite on the title index.
const BY_TITLE = `WITH k AS MATERIALIZED (
        SELECT i.id, i."filePath", s.name || ' (' || s.year || ') #' || i.number AS title FROM "Issue" i JOIN "Series" s ON s.id = i."seriesId"
        WHERE (i."metadataSource" <> 'COMICVINE' OR i."metadataId" IS NULL OR i."metadataId" LIKE 'unmatched%') AND NOT i."isAnnual" AND i."attachedVolumeId" IS NULL)
    SELECT r.id AS item, k.id AS issue FROM k CROSS JOIN "ReadingListItem" r
    WHERE r.title = k.title AND COALESCE(r."issueId", '') = '' ORDER BY CASE WHEN k."filePath" IS NULL THEN 1 ELSE 0 END`;

let running: Promise<number> | null = null;

/** Links every entry whose issue is in the library by now; returns how many. Never throws: lists also show without it. */
export function linkListItems(): Promise<number> {
    return running ??= link().catch(e => {
        Logger.log(`[Reading Lists] linking failed: ${getErrorMessage(e)}`, 'warn');
        return 0;
    }).finally(() => { running = null; });
}

async function link(): Promise<number> {
    // Entries left pointing at a deleted issue would never be found again
    const dangling = await prisma.$queryRawUnsafe<{ id: string }[]>(`SELECT r.id FROM "ReadingListItem" r LEFT JOIN "Issue" i ON i.id = r."issueId" WHERE r."issueId" IS NOT NULL AND i.id IS NULL`);
    if (dangling.length) await prisma.readingListItem.updateMany({ where: { id: { in: dangling.map(i => i.id) } }, data: { issueId: null } });
    const pairs: Pair[] = [...await prisma.$queryRawUnsafe<Pair[]>(BY_ID), ...await prisma.$queryRawUnsafe<Pair[]>(BY_TITLE)];
    const issueOf = new Map<string, string>();
    for (const { item, issue } of pairs) if (!issueOf.has(item)) issueOf.set(item, issue);  // the first is the best match
    const itemsOf = new Map<string, string[]>();
    for (const [item, issue] of issueOf) itemsOf.set(issue, [...(itemsOf.get(issue) || []), item]);
    const updates = [...itemsOf].map(([issueId, ids]) => prisma.readingListItem.updateMany({ where: { id: { in: ids }, issueId: null }, data: { issueId } }));
    for (let i = 0; i < updates.length; i += 200) await prisma.$transaction(updates.slice(i, i + 200));
    return issueOf.size;
}
