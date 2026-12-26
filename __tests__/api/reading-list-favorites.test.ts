import { describe, it, expect, vi, beforeEach } from 'vitest';

const store = vi.hoisted(() => new Map<string, string>());
const visible = vi.hoisted(() => new Set<string>());
const readable = vi.hoisted(() => new Set<string>());  // character lists with something owned and unread
vi.mock('next-auth/next', () => ({ getServerSession: vi.fn(async () => ({ user: { id: 'u1' } })) }));
vi.mock('@/app/api/auth/[...nextauth]/options', () => ({ getAuthOptions: vi.fn() }));
vi.mock('@/lib/db', () => ({ prisma: {
    systemSetting: {
        findUnique: vi.fn(async ({ where }: any) => store.has(where.key) ? { key: where.key, value: store.get(where.key) } : null),
        upsert: vi.fn(async ({ where, update }: any) => { store.set(where.key, update.value); }),
        deleteMany: vi.fn(async ({ where }: any) => { store.delete(where.key); }),
    },
    readingListItem: { findMany: vi.fn(async ({ where }: any) => where.listId.in.filter((id: string) => readable.has(id)).map((listId: string) => ({ listId }))) },
    readingList: {
        findMany: vi.fn(async ({ where }: any) => where.id.in.filter((id: string) => visible.has(id)).map((id: string) => ({ id, name: id, description: null, updatedAt: new Date(0) }))),
    },
} }));
// Category per list for the home screen's separate Characters shelf
vi.mock('@/lib/reading-list-meta', () => ({
    listMeta: vi.fn(async (rows: any[]) => new Map(rows.map(r => [r.id, { category: r.id.startsWith('c') ? 'Characters' : 'Events', publisher: 'DC', subject: 'Batman', from: Number(r.id.slice(1)) || 1900 }]))),
}));

import { GET, PUT } from '@/app/api/reading-lists/favorites/route';

const put = async (listId: string, favorite: boolean) =>
    PUT(new Request('http://x/api/reading-lists/favorites', { method: 'PUT', body: JSON.stringify({ listIds: listId.split(','), favorite }) }));

describe('reading list favorites (fork)', () => {
    beforeEach(() => { store.clear(); visible.clear(); readable.clear(); ['a', 'b', 'c'].forEach(id => visible.add(id)); });

    it('takes over the old single main list as the first favorite', async () => {
        store.set('reading_list_main:u1', 'a');
        expect((await (await GET()).json()).listIds).toEqual(['a']);
    });

    it('keeps several favorites in the order they were starred, removes one, and drops the old key', async () => {
        store.set('reading_list_main:u1', 'a');
        await put('b', true);
        expect((await (await put('c', true)).json()).listIds).toEqual(['a', 'b', 'c']);
        expect((await (await put('b', false)).json()).listIds).toEqual(['a', 'c']);
        expect(store.has('reading_list_main:u1')).toBe(false);
    });

    it('tells the home screen which favorites are character lists', async () => {
        await put('a', true);
        await put('c', true);
        expect((await (await GET()).json()).categories).toEqual({ a: 'Events', c: 'Characters' });
    });

    it('follows a character with all of its lists at once, the home screen gets one: the oldest with something to read', async () => {
        ['c1940', 'c1986', 'c2011'].forEach(id => visible.add(id));
        ['c1986', 'c2011'].forEach(id => readable.add(id));
        await put('a', true);
        expect((await (await put('c1940,c1986,c2011,secret', true)).json()).listIds).toEqual(['a', 'c1940', 'c1986', 'c2011']);
        expect((await (await GET()).json()).home).toEqual(['a', 'c1986']);
        expect(Object.keys((await (await GET()).json()).characters)).toEqual(['c1986']);   // the shelf names it by its character
        expect((await (await put('c1940,c1986,c2011', false)).json()).listIds).toEqual(['a']);
    });

    it('refuses a list the user cannot see', async () => {
        expect((await put('secret', true)).status).toBe(404);
    });
});
