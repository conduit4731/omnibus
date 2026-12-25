// src/app/api/batcave/character/route.ts
//
// Fork-only (see src/lib/character-lists.ts). Adds a character to the Characters page. Admin session (the "Add character"
// dialog) or admin API key (the userscript on comicbookreadingorders.com):
//   POST { name, publisher, entries: [{ title: "Fantastic Four #5", year: 1962 }, …] }   a reading order
//   POST { name, publisher, cvCharacterId }                                              every appearance on ComicVine
//   POST { name, publisher }                                                             new issues of a known character, else as above by name
//   GET  ?name=&publisher=   → { state: 'running' | 'done' | 'error' | null, linked, total, error }
// Looking the issues up takes minutes (one ComicVine call per 100), longer than the proxy waits: POST answers 202 at once.
import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth/next';
import { getAuthOptions } from '@/app/api/auth/[...nextauth]/options';
import { validateApiKey } from '@/lib/api-auth';
import { Logger } from '@/lib/logger';
import { appearances, resolveEntries, saveCharacterList, updateOrAdd, type OrderEntry } from '@/lib/character-lists';
import { normalizePublisher } from '@/lib/reading-list-groups';

export const dynamic = 'force-dynamic';

type Job = { state: 'running' | 'done' | 'error'; linked?: number; total?: number; error?: string };
// shortcut: in memory, one entry per added character; a restart forgets a running job, then add the character again.
const jobs = new Map<string, Job>();
const jobKey = (publisher: string, name: string) => `${publisher}:${name}`;

async function isAdmin(req: NextRequest) {
    if (req.headers.has('x-api-key')) {
        const auth = await validateApiKey(req);
        return auth.valid && (auth.keyType === 'ADMIN_KEY' || auth.keyType === 'LEGACY_ADMIN');
    }
    return (await getServerSession(await getAuthOptions()))?.user?.role === 'ADMIN';
}

export async function GET(req: NextRequest) {
    if (!await isAdmin(req)) return NextResponse.json({ error: 'Admins only' }, { status: 401 });
    const q = req.nextUrl.searchParams;
    return NextResponse.json(jobs.get(jobKey(normalizePublisher(q.get('publisher')) || '', (q.get('name') || '').trim())) || { state: null });
}

export async function POST(req: NextRequest) {
    if (!await isAdmin(req)) return NextResponse.json({ error: 'Admins only' }, { status: 401 });
    const body = await req.json().catch(() => null);
    const name = typeof body?.name === 'string' ? body.name.trim().slice(0, 100) : '';
    const publisher = normalizePublisher(typeof body?.publisher === 'string' ? body.publisher : '');
    const cvCharacterId = Number(body?.cvCharacterId) || 0;
    const entries: OrderEntry[] = (Array.isArray(body?.entries) ? body.entries : []).slice(0, 5000)
        .filter((e: any) => typeof e?.title === 'string' && e.title.trim())
        .map((e: any) => ({ title: e.title.trim().slice(0, 200), year: Number.isInteger(e.year) ? e.year : null }));
    if (!name || !publisher) return NextResponse.json({ error: 'name and publisher required' }, { status: 400 });

    const key = jobKey(publisher, name);
    if (jobs.get(key)?.state === 'running') return NextResponse.json({ error: `${name} wird schon angelegt` }, { status: 409 });
    jobs.set(key, { state: 'running' });
    void (async () => {
        try {
            if (!cvCharacterId && !entries.length) {
                const total = await updateOrAdd(publisher, name);
                jobs.set(key, { state: 'done', linked: total, total });
                return;
            }
            const rows = cvCharacterId ? await appearances(cvCharacterId, publisher) : await resolveEntries(entries, publisher);
            await saveCharacterList(publisher, name, cvCharacterId ? 'ComicVine' : 'CBRO', rows);
            const linked = rows.filter(r => r.cvIssueId).length;
            jobs.set(key, { state: 'done', linked, total: rows.length });
            Logger.log(`[Characters] ${name} (${publisher}): ${linked}/${rows.length} issues linked to ComicVine`, 'info');
        } catch (e) {
            const error = e instanceof Error ? e.message : String(e);
            jobs.set(key, { state: 'error', error });
            Logger.log(`[Characters] ${name} (${publisher}): ${error}`, 'error');
        }
    })();
    return NextResponse.json({ state: 'running' }, { status: 202 });
}
