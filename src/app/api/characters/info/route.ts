// Fork only (see src/lib/character-info.ts): GET ?name=&publisher= → { series, events } from this server,
// with &facts=1 → { facts } from ComicVine instead, so the page need not wait for it.
import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth/next';
import { getAuthOptions } from '@/app/api/auth/[...nextauth]/options';
import { characterCollections, characterFacts, isRelatedCharacter, knownAs } from '@/lib/character-info';
import { characters } from '@/lib/character-lists';
import { getAccessibleLibraryIds } from '@/lib/library-access';
import { Logger } from '@/lib/logger';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
    const user = (await getServerSession(await getAuthOptions()))?.user;
    if (!user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const name = req.nextUrl.searchParams.get('name') || '', publisher = req.nextUrl.searchParams.get('publisher') || '';
    if (req.nextUrl.searchParams.get('facts')) {
        // Only characters that exist here or that one of them names: no free ComicVine lookups
        const all = await characters();
        if (!all.some(c => c.name === name && c.publisher === publisher) && !await isRelatedCharacter(name)) return NextResponse.json({ error: 'Unknown character' }, { status: 404 });
        try {
            const facts = await characterFacts(publisher, name);
            return NextResponse.json({ facts: facts && { ...facts, related: facts.related.map(r => ({ ...r, page: knownAs(r.name, publisher, all)?.name })) } });
        } catch (e) {
            Logger.log(`[Characters] ${name}: ${e instanceof Error ? e.message : e}`, 'warn');
            return NextResponse.json({ error: 'ComicVine is not answering right now.' }, { status: 503 });
        }
    }
    const libs = await getAccessibleLibraryIds(user.id, user.role);
    const found = await characterCollections(publisher, name, user.id, libs === 'ALL' ? {} : { OR: [{ issueId: null }, { issue: { series: { libraryId: { in: libs } } } }] });
    return found ? NextResponse.json(found) : NextResponse.json({ error: 'Unknown character' }, { status: 404 });
}
