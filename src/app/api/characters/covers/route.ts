// Fork only: GET ?ids=1,2,… (up to 100 ComicVine issue ids) → { id: cover URL }, for the "Main character in" covers of
// series the library lacks. One ComicVine call per request.
import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth/next';
import { getAuthOptions } from '@/app/api/auth/[...nextauth]/options';
import { cv } from '@/lib/character-lists';

export const dynamic = 'force-dynamic';

// shortcut: in memory, asked for again after a restart; store them if ComicVine's limit gets tight
const covers = new Map<number, string>();

export async function GET(req: NextRequest) {
    if (!(await getServerSession(await getAuthOptions()))?.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const ids = [...new Set((req.nextUrl.searchParams.get('ids') || '').split(',').map(Number))].filter(n => Number.isInteger(n) && n > 0).slice(0, 100);
    const open = ids.filter(id => !covers.has(id));
    if (open.length) try {
        for (const r of (await cv('issues', { filter: `id:${open.join('|')}`, field_list: 'id,image', limit: 100 })).results || []) {
            const url = r.image?.medium_url || r.image?.small_url;
            if (url) covers.set(Number(r.id), url);
        }
    } catch { /* rate limited or offline: the tiles show their title instead */ }
    return NextResponse.json(Object.fromEntries(ids.flatMap(id => covers.has(id) ? [[id, covers.get(id)]] : [])));
}
