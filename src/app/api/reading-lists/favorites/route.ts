// Fork only: the lists, events and characters the user follows (starred; the home screen shows them, one list per character).
// Stored as a SystemSetting per user (JSON array of list ids) so it follows the user across devices without a schema
// change. Replaces the single "main list" (reading_list_main:<user>), which becomes the first favorite.
import { NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { getServerSession } from 'next-auth/next';
import { getAuthOptions } from '@/app/api/auth/[...nextauth]/options';
import { getErrorMessage } from '@/lib/utils/error';
import { listMeta } from '@/lib/reading-list-meta';
import { linkListItems } from '@/lib/link-list-items';

export const dynamic = 'force-dynamic';

const keyFor = (userId: string) => `reading_list_favorites:${userId}`;

async function currentUserId() {
    const session = await getServerSession(await getAuthOptions());
    return (session?.user as any)?.id as string | undefined;
}

async function load(userId: string): Promise<string[]> {
    const setting = await prisma.systemSetting.findUnique({ where: { key: keyFor(userId) } });
    if (setting) { try { const ids = JSON.parse(setting.value); if (Array.isArray(ids)) return ids.map(String); } catch { /* rewrite below */ } }
    const main = await prisma.systemSetting.findUnique({ where: { key: `reading_list_main:${userId}` } });
    return main?.value ? [main.value] : [];
}

// categories: list id → category ("Characters", "Events", …), so the home screen can give character lists their own shelf
export async function GET() {
    const userId = await currentUserId();
    if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    await linkListItems();
    const listIds = await load(userId);
    const rows = await prisma.readingList.findMany({ where: { id: { in: listIds } }, select: { id: true, name: true, description: true, updatedAt: true } });
    const meta = await listMeta(rows);
    // home: every followed list, but one per character — the oldest with something owned and unread. A character is followed
    // with all of its lists; loading Batman's 24 at once blocked the home screen.
    const isCharacter = (id: string) => meta.get(id)?.category === 'Characters';
    const readable = new Set((await prisma.readingListItem.findMany({
        where: { listId: { in: listIds.filter(isCharacter) }, issue: { filePath: { not: null }, readProgresses: { none: { userId, isCompleted: true } } } },
        distinct: ['listId'], select: { listId: true },
    })).map(i => i.listId));
    const perCharacter = new Map<string, string>();
    for (const id of listIds.filter(isCharacter).sort((a, b) => Number(readable.has(b)) - Number(readable.has(a)) || (meta.get(a)!.from ?? 9999) - (meta.get(b)!.from ?? 9999))) {
        const key = `${meta.get(id)!.publisher}:${meta.get(id)!.subject}`;
        if (!perCharacter.has(key)) perCharacter.set(key, id);
    }
    const home = [...listIds.filter(id => meta.has(id) && !isCharacter(id)), ...perCharacter.values()];
    // characters: list id → the character it belongs to; the home screen shows that name instead of "Hulk no events"
    const characters = Object.fromEntries([...perCharacter].map(([key, id]) => [id, { key, name: meta.get(id)!.subject }]));
    return NextResponse.json({ listIds, home, characters, categories: Object.fromEntries(rows.map(r => [r.id, meta.get(r.id)?.category || 'Lists'])) });
}

// { listIds, favorite: true | false } — a character is followed with all of its lists
export async function PUT(request: Request) {
    try {
        const userId = await currentUserId();
        if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        const { listIds, favorite } = await request.json();
        if (!Array.isArray(listIds) || !listIds.length) return NextResponse.json({ error: "Missing listIds" }, { status: 400 });
        const wanted = new Set(listIds.map(String));
        let ids = (await load(userId)).filter(id => !wanted.has(id));
        if (favorite) {
            const visible = await prisma.readingList.findMany({
                where: { id: { in: [...wanted] }, OR: [{ userId }, { isGlobal: true }, { userId: null }] }, select: { id: true }
            });
            if (!visible.length) return NextResponse.json({ error: "Not found" }, { status: 404 });
            ids = [...ids, ...visible.map(v => v.id)];
        }
        const value = JSON.stringify(ids);
        await prisma.systemSetting.upsert({ where: { key: keyFor(userId) }, update: { value }, create: { key: keyFor(userId), value } });
        await prisma.systemSetting.deleteMany({ where: { key: `reading_list_main:${userId}` } });
        return NextResponse.json({ listIds: ids });
    } catch (error: unknown) {
        return NextResponse.json({ error: getErrorMessage(error) }, { status: 500 });
    }
}
