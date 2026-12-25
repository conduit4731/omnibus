// Fork only: what a character's list page shows beside the reading order itself — annuals and omnibus / collected editions.
import { prisma } from '@/lib/db';
import type { Prisma } from '@prisma/client';

const ISSUE = {
    id: true, number: true, name: true, filePath: true, coverUrl: true, isAnnual: true, seriesId: true, releaseDate: true,
    attachedVolume: { select: { name: true, kind: true } },
    series: { select: { id: true, name: true, folderPath: true, metadataId: true, metadataSource: true, year: true, publisher: true, status: true } },
} as const;

type ListWithItems = { id: string, description: string | null, items: { cvIssueId: number | null, issueId: string | null, year: number | null, issue: { seriesId: string } | null }[] };

/** Annuals and collected editions in the library of the series the list follows (3+ issues: no guest spots), and the
 *  character's newer collected editions from ComicVine that came out in the list's years. Shaped like list items. */
export async function characterExtras(list: ListWithItems, userId: string, access: Prisma.ReadingListItemWhereInput) {
    const perSeries = new Map<string, number>();
    for (const i of list.items) if (i.issue) perSeries.set(i.issue.seriesId, (perSeries.get(i.issue.seriesId) || 0) + 1);
    const followed = [...perSeries].filter(([, n]) => n >= 3).map(([id]) => id);
    const years = list.items.flatMap(i => i.year ? [i.year] : []);
    const collectedPath = list.description!.replace(/^(comics-ro: [^/]+\/Characters\/)(?:unsorted\/)?([^/]+)\/.*$/, '$1$2/Collected');
    const [library, collected] = await Promise.all([
        prisma.issue.findMany({
            where: { seriesId: { in: followed }, filePath: { not: null }, OR: [{ isAnnual: true }, { attachedVolume: { kind: 'COLLECTED' } }] },
            select: ISSUE, orderBy: [{ releaseDate: 'asc' }, { number: 'asc' }],
        }),
        list.description === collectedPath || !years.length ? [] : prisma.readingListItem.findMany({
            where: { list: { description: collectedPath }, year: { gte: Math.min(...years), lte: Math.max(...years) }, ...access },
            include: { issue: { select: ISSUE } }, orderBy: { order: 'asc' },
        }),
    ]);
    const inList = new Set(list.items.map(i => i.issueId));
    const shown = new Set(collected.map(i => i.issueId));
    const extras = [
        ...library.filter(i => !inList.has(i.id) && !shown.has(i.id)).map(issue => ({
            id: `library-${issue.id}`, issueId: issue.id, cvIssueId: null, year: null, issue,
            title: `${issue.attachedVolume?.name || issue.series.name} #${issue.number}`, kind: issue.isAnnual ? 'annual' as const : 'collected' as const,
        })),
        ...collected.map(i => ({ ...i, kind: 'collected' as const })),
    ];
    const progress = new Map((await prisma.readProgress.findMany({
        where: { userId, issueId: { in: extras.flatMap(e => e.issueId ? [e.issueId] : []) } }, select: { issueId: true, currentPage: true, totalPages: true, isCompleted: true },
    })).map(p => [p.issueId, p]));
    return extras.map(e => ({ ...e, progress: (e.issueId && progress.get(e.issueId)) || null }));
}
