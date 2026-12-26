// src/app/api/batcave/events/route.ts
//
// Fork-only (see src/lib/batcave-events.ts).
//   GET (session)  → { fresh: ["DC K.O.", …], lines: ["DC Rebirth", …] }, for the Events page
// The userscript's daily sync, with an admin API key:
//   POST { events: [{ name, publisher, issues }], lines: […], fresh: [names] } → { wanted: [names] }
//   POST { event: { name, publisher, issues }, entries: [{ series: "Absolute Batman (2024-)", number: "7", annual }] } → 202
import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth/next';
import { getAuthOptions } from '@/app/api/auth/[...nextauth]/options';
import { validateApiKey } from '@/lib/api-auth';
import { eventCatalog, importEvent, missingEvents, type CatalogEvent, type EventEntry } from '@/lib/batcave-events';

export const dynamic = 'force-dynamic';

export async function GET() {
    if (!await getServerSession(await getAuthOptions())) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    return NextResponse.json(await eventCatalog());
}

const text = (v: unknown) => typeof v === 'string' ? v.trim().slice(0, 200) : '';
const toEvent = (e: any): CatalogEvent => ({ name: text(e?.name), publisher: text(e?.publisher), issues: Number(e?.issues) || 0 });

export async function POST(req: NextRequest) {
    const auth = await validateApiKey(req);
    if (!auth.valid || (auth.keyType !== 'ADMIN_KEY' && auth.keyType !== 'LEGACY_ADMIN')) {
        return NextResponse.json({ error: 'Admin API key required' }, { status: 401 });
    }
    const body = await req.json().catch(() => null);
    if (Array.isArray(body?.events) && Array.isArray(body.lines) && Array.isArray(body.fresh)) {
        const list = (a: unknown[]) => a.slice(0, 2000).map(toEvent);
        return NextResponse.json({ wanted: await missingEvents(list(body.events), list(body.lines), body.fresh.slice(0, 50).map(text).filter(Boolean)) });
    }
    const event = toEvent(body?.event);
    const entries: EventEntry[] = (Array.isArray(body?.entries) ? body.entries : []).slice(0, 5000)
        .map((e: any) => ({ series: text(e?.series), number: text(e?.number) || null, annual: e?.annual === true })).filter((e: EventEntry) => e.series);
    if (!event.name || !event.issues || !entries.length) return NextResponse.json({ error: 'event and entries required' }, { status: 400 });
    void importEvent(event, entries);
    return NextResponse.json({ state: 'running' }, { status: 202 });
}
