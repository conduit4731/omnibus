// src/app/api/batcave/worker/route.ts
//
// Fork-only: the userscript worker in an open Batcave tab (admin API key).
//   GET  ?limit=40 → queued jobs, oldest first, with series name/year and the remembered Batcave news id.
//        Jobs whose issue is on disk by now, or whose series is gone, are closed on the way.
//   POST { results: [{ id, status: DONE|NOT_FOUND|ERROR|QUEUED, message? }], news?: { seriesId: newsId } }
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { validateApiKey } from '@/lib/api-auth';
import { normIssueNumber } from '@/lib/batcave';
import { closeDeliveredRequests, readNewsLinks, readNewsMap, rememberNews } from '@/lib/batcave-queue';
import { Logger } from '@/lib/logger';

export const dynamic = 'force-dynamic';

const WORKER_SEEN_KEY = 'batcave_worker_seen';  // epoch ms of the last poll, shown on /batcave
const STATUSES = new Set(['DONE', 'NOT_FOUND', 'ERROR', 'QUEUED']);

async function authorized(req: NextRequest) {
    const auth = await validateApiKey(req);
    return auth.valid && (auth.keyType === 'ADMIN_KEY' || auth.keyType === 'LEGACY_ADMIN');
}

export async function GET(req: NextRequest) {
    if (!(await authorized(req))) return NextResponse.json({ error: 'Admin API key required' }, { status: 401 });
    const now = String(Date.now());
    await prisma.systemSetting.upsert({ where: { key: WORKER_SEEN_KEY }, update: { value: now }, create: { key: WORKER_SEEN_KEY, value: now } });
    const limit = Math.min(200, Math.max(1, Number(req.nextUrl.searchParams.get('limit')) || 40));
    const jobs = await prisma.batcaveJob.findMany({ where: { status: 'QUEUED' }, orderBy: { createdAt: 'asc' }, take: limit * 2 });
    const seriesIds = [...new Set(jobs.map(j => j.seriesId))];
    const series = new Map((await prisma.series.findMany({ where: { id: { in: seriesIds } }, select: { id: true, name: true, year: true } })).map(s => [s.id, s]));
    const issues = await prisma.issue.findMany({ where: { seriesId: { in: seriesIds } }, select: { seriesId: true, number: true, isAnnual: true, status: true } });
    // total/lowest let the tab tell a one-shot from issue 1 of 6, and a volume that starts at #100 from a new #1
    const range = new Map<string, { total: number; lowest: number }>();
    for (const i of issues) {
        const r = range.get(i.seriesId) || { total: 0, lowest: Infinity }, n = Number(normIssueNumber(i.number));
        range.set(i.seriesId, { total: r.total + 1, lowest: n > 0 ? Math.min(r.lowest, n) : r.lowest });
    }
    const have = new Set(issues.filter(i => i.status === 'DOWNLOADED').map(i => `${i.seriesId}|${normIssueNumber(i.number)}|${i.isAnnual}`));
    const [map, linked] = [await readNewsMap(), await readNewsLinks()];
    const out = [];
    for (const j of jobs) {
        const s = series.get(j.seriesId);
        if (!s) { await prisma.batcaveJob.update({ where: { id: j.id }, data: { status: 'ERROR', message: 'Serie in Omnibus gelöscht' } }); continue; }
        const number = normIssueNumber(j.number), r = range.get(j.seriesId);
        if (have.has(`${j.seriesId}|${number}|${j.isAnnual}`)) { await prisma.batcaveJob.update({ where: { id: j.id }, data: { status: 'DONE', message: 'schon vorhanden' } }); continue; }
        if (out.length < limit) out.push({ id: j.id, seriesId: j.seriesId, seriesName: s.name, year: s.year, number, isAnnual: j.isAnnual, total: r?.total ?? 0, lowest: r && Number.isFinite(r.lowest) ? r.lowest : 1, newsId: map[j.seriesId] || null, linked: !!linked[j.seriesId] });
    }
    const queued = await prisma.batcaveJob.count({ where: { status: 'QUEUED' } });
    // Requests whose issue Batcave delivered leave "Needs action" / Awaiting (the tab polls every few minutes)
    await closeDeliveredRequests().catch(e => Logger.log(`[Batcave] closing delivered requests: ${e}`, 'warn'));
    return NextResponse.json({ jobs: out, queued });
}

export async function POST(req: NextRequest) {
    if (!(await authorized(req))) return NextResponse.json({ error: 'Admin API key required' }, { status: 401 });
    const body = await req.json().catch(() => null);
    // Linked by hand after the tab fetched this round: its "not found" is about the old page, the issue stays queued
    const seen = Number((await prisma.systemSetting.findUnique({ where: { key: WORKER_SEEN_KEY } }))?.value) || 0;
    const relinked = Object.entries(await readNewsLinks()).filter(([, at]) => at >= seen).map(([id]) => id);
    for (const r of Array.isArray(body?.results) ? body.results : []) {
        if (typeof r?.id !== 'string' || !STATUSES.has(r.status)) continue;
        const stale = relinked.length && r.status !== 'DONE' ? { seriesId: { notIn: relinked } } : {};
        await prisma.batcaveJob.updateMany({ where: { id: r.id, ...stale }, data: { status: r.status, message: typeof r.message === 'string' ? r.message.slice(0, 300) : null } }).catch(() => {});
    }
    if (body?.news && typeof body.news === 'object') await rememberNews(body.news);
    return NextResponse.json({ ok: true });
}
