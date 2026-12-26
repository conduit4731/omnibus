// Fork only: which reading lists (events, reading orders, characters) a series appears in, and per issue
// chips like Batcave's "Event: The New 52": the issue's era ("New 52", from its year and the publisher) and its events.
import { NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { getServerSession } from 'next-auth/next';
import { getAuthOptions } from '@/app/api/auth/[...nextauth]/options';
import { getAccessibleLibraryIds, seriesAccessWhere } from '@/lib/library-access';
import { listMeta } from '@/lib/reading-list-meta';
import { displayListName, namedEra, normalizePublisher } from '@/lib/reading-list-groups';

export const dynamic = 'force-dynamic';

type Chip = { name: string, href: string, kind: 'era' | 'event' };

/** Up to 7 other series of the library in the events this series matters most to (its share of the event's issues). */
async function relatedSeries(seriesId: string, events: { id: string, own: number }[], access: Record<string, unknown>) {
    if (!events.length) return [];
    const sizes = new Map((await prisma.readingListItem.groupBy({ by: ['listId'], where: { listId: { in: events.map(e => e.id) } }, _count: { _all: true } })).map(g => [g.listId, g._count._all]));
    const share = new Map(events.map(e => [e.id, e.own / (sizes.get(e.id) || Infinity)]));
    const top = events.map(e => e.id).sort((a, b) => share.get(b)! - share.get(a)!).slice(0, 5);
    const items = await prisma.readingListItem.findMany({ where: { listId: { in: top }, issueId: { not: null } }, select: { listId: true, issue: { select: { seriesId: true } } } });
    const score = new Map<string, number>();
    for (const i of items) if (i.issue && i.issue.seriesId !== seriesId) score.set(i.issue.seriesId, (score.get(i.issue.seriesId) || 0) + share.get(i.listId)!);
    const best = [...score].sort((a, b) => b[1] - a[1]).slice(0, 7).map(s => s[0]);
    const rows = await prisma.series.findMany({ where: { AND: [{ id: { in: best } }, access] }, select: { id: true, name: true, year: true, publisher: true, folderPath: true, coverUrl: true } });
    return rows.sort((a, b) => best.indexOf(a.id) - best.indexOf(b.id));
}

export async function GET(request: Request) {
    const session = await getServerSession(await getAuthOptions());
    const userId = (session?.user as any)?.id;
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const seriesId = new URL(request.url).searchParams.get('seriesId');
    if (!seriesId) return NextResponse.json({ error: 'Missing seriesId' }, { status: 400 });

    const [series, issues] = await Promise.all([
        prisma.series.findUnique({ where: { id: seriesId }, select: { publisher: true, year: true } }),
        prisma.issue.findMany({ where: { seriesId }, select: { id: true, metadataId: true, metadataSource: true, releaseDate: true, characters: true } }),
    ]);
    // Only ComicVine ids: an issue the calendar created carries a Metron id, which could equal an unrelated CV id
    const byCv = new Map(issues.filter(i => i.metadataSource === 'COMICVINE' && /^\d+$/.test(i.metadataId || '')).map(i => [Number(i.metadataId), i.id]));
    const items = await prisma.readingListItem.findMany({
        where: {
            OR: [{ issueId: { in: issues.map(i => i.id) } }, { cvIssueId: { in: [...byCv.keys()] } }],
            list: { OR: [{ userId }, { isGlobal: true }, { userId: null }] },
        },
        select: { listId: true, issueId: true, cvIssueId: true, list: { select: { id: true, name: true, description: true, updatedAt: true } } },
    });

    const ownIds = new Set(issues.map(i => i.id));
    const lists = new Map<string, { id: string, name: string, description: string | null, updatedAt: Date, issues: Set<string> }>();
    for (const it of items) {
        const issueId = it.issueId && ownIds.has(it.issueId) ? it.issueId : (it.cvIssueId ? byCv.get(it.cvIssueId) : undefined);
        if (!issueId) continue;
        const l = lists.get(it.listId) || { ...it.list, issues: new Set<string>() };
        l.issues.add(issueId);
        lists.set(it.listId, l);
    }
    const meta = await listMeta([...lists.values()]);
    // A character once, under its own name and linked to its page: its lists are called "Hulk no events", "Hulk with events", …
    const entries = new Map<string, { id: string, name: string, href: string, category: string, issues: Set<string> }>();
    for (const l of lists.values()) {
        const m = meta.get(l.id);
        const character = m?.category === 'Characters' && m.subject ? `${m.publisher}:${m.subject}` : null;
        const known = character && entries.get(character);
        if (known) { l.issues.forEach(i => known.issues.add(i)); continue; }
        entries.set(character || l.id, {
            id: character || l.id, name: character ? m!.subject! : displayListName(l.name), category: m?.category || 'Lists', issues: new Set(l.issues),
            href: character ? `/characters?c=${encodeURIComponent(character)}` : `/reading-lists?id=${l.id}`,
        });
    }
    const result = [...entries.values()].map(({ issues: own, ...l }) => ({ ...l, issueCount: own.size, issueIds: [...own] })).sort((a, b) => b.issueCount - a.issueCount || a.name.localeCompare(b.name));

    // Era first (every issue has one), then its events; reading orders and character lists only in the summary
    const byIssue: Record<string, Chip[]> = {};
    const publisher = normalizePublisher(series?.publisher);
    for (const i of issues) {
        const year = parseInt(i.releaseDate?.slice(0, 4) || '', 10) || series?.year || null;
        const era = namedEra(publisher, year, parseInt(i.releaseDate?.slice(5, 7) || '', 10) || undefined);
        if (era) byIssue[i.id] = [{ name: era, kind: 'era', href: `/events?publisher=${encodeURIComponent(publisher!)}&era=${encodeURIComponent(era)}` }];
    }
    for (const l of result) {
        if (l.category !== 'Events') continue;
        for (const issueId of l.issueIds) (byIssue[issueId] ||= []).push({ name: l.name, kind: 'event', href: l.href });
    }
    // For the Description tab: who appears in the series (most issues first) and what else shares its events
    const seen = new Map<string, number>();
    for (const i of issues) {
        try { for (const c of JSON.parse(i.characters || '[]')) if (typeof c === 'string') seen.set(c, (seen.get(c) || 0) + 1); } catch { /* not a JSON list */ }
    }
    const characters = [...seen].sort((a, b) => b[1] - a[1]).slice(0, 30).map(c => c[0]);
    const libs = await getAccessibleLibraryIds(userId, (session!.user as any).role);
    const related = await relatedSeries(seriesId, result.filter(l => l.category === 'Events').map(l => ({ id: l.id, own: l.issueCount })), seriesAccessWhere(libs));
    return NextResponse.json({ lists: result.map(({ issueIds: _ids, ...l }) => l), byIssue, characters, related });
}
