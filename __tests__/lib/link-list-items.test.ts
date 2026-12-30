import { describe, it, expect, vi, beforeEach, beforeAll, afterAll } from 'vitest';
import { execFileSync } from 'child_process';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { PrismaClient } from '@prisma/client';

// A real database: the point of this code is its SQL
const dir = mkdtempSync(path.join(tmpdir(), 'omnibus-link-'));
const url = `file:${path.join(dir, 'test.db')}`;
const db = vi.hoisted(() => ({ prisma: null as unknown as PrismaClient }));
vi.mock('@/lib/db', () => db);
vi.mock('@/lib/logger', () => ({ Logger: { log: vi.fn() } }));

import { linkListItems } from '@/lib/link-list-items';

const issue = (id: string, seriesId: string, number: string, more: object = {}) =>
    db.prisma.issue.create({ data: { id, seriesId, number, ...more } });
const item = (id: string, title: string, cvIssueId: number | null, listId = 'l1') =>
    db.prisma.readingListItem.create({ data: { id, listId, title, cvIssueId, order: 1 } });
const links = async () => Object.fromEntries((await db.prisma.readingListItem.findMany()).map(i => [i.id, i.issueId]));

describe('linkListItems (fork)', () => {
    beforeAll(async () => {
        execFileSync('node', ['node_modules/prisma/build/index.js', 'db', 'push', '--skip-generate', '--schema=prisma/schema.prisma'], { env: { ...process.env, DATABASE_URL: url }, stdio: 'ignore' });
        db.prisma = new PrismaClient({ datasources: { db: { url: `${url}?connection_limit=1` } } });
    }, 60_000);
    afterAll(async () => { await db.prisma.$disconnect(); rmSync(dir, { recursive: true, force: true }); });
    beforeEach(async () => {
        await db.prisma.readingList.deleteMany(); await db.prisma.series.deleteMany();
        for (const id of ['l1', 'l2']) await db.prisma.readingList.create({ data: { id, name: id } });
        await db.prisma.series.create({ data: { id: 'cv', name: 'Batman', year: 2011, publisher: 'DC', folderPath: '/cv', metadataId: '1', metadataSource: 'COMICVINE' } });
        await db.prisma.series.create({ data: { id: 'me', name: 'Superman', year: 2025, publisher: 'DC', folderPath: '/me', metadataId: '2', metadataSource: 'METRON' } });
    });

    it('links the entries of every list, by ComicVine id and, for Metron issues, by title', async () => {
        await issue('i1', 'cv', '1', { metadataId: '100', filePath: '/a.cbz' });
        await issue('i2', 'me', '7', { metadataId: '555', metadataSource: 'METRON', filePath: '/b.cbz' });
        await item('a', 'whatever the list calls it', 100); await item('b', 'whatever', 100, 'l2');
        await item('c', 'Superman (2025) #7', 200); await item('d', 'Superman (2025) #8', 201);
        await item('e', 'Batman (2011) #2', 555);   // a Metron id that equals an unrelated ComicVine id
        expect(await linkListItems()).toBe(3);
        expect(await links()).toEqual({ a: 'i1', b: 'i1', c: 'i2', d: null, e: null });
        expect(await linkListItems()).toBe(0);
    });

    it('prefers the copy with a file, keeps existing links, and does not guess by title against another ComicVine id or an annual', async () => {
        await issue('empty', 'cv', '1', { metadataId: '100' });
        await issue('file', 'cv', '1', { metadataId: '100', filePath: '/a.cbz' });
        await issue('other', 'cv', '3', { metadataId: '300', filePath: '/c.cbz' });
        await issue('annual', 'me', '1', { metadataId: '9', metadataSource: 'METRON', isAnnual: true });
        await item('a', 'x', 100); await item('kept', 'x', 100); await item('b', 'Batman (2011) #3', 301); await item('c', 'Superman (2025) #1', 302);
        await db.prisma.readingListItem.update({ where: { id: 'kept' }, data: { issueId: 'other' } });
        await linkListItems();
        expect(await links()).toEqual({ a: 'file', kept: 'other', b: null, c: null });
    });

    it('keeps the entry in its reading order when the comic is deleted, and links it again when it returns', async () => {
        await issue('i1', 'cv', '1', { metadataId: '100', filePath: '/a.cbz' });
        await item('a', 'Batman (2011) #1', 100);
        await linkListItems();
        await db.prisma.series.delete({ where: { id: 'cv' } });
        expect(await links()).toEqual({ a: null });
        await db.prisma.series.create({ data: { id: 'cv2', name: 'Batman', year: 2011, publisher: 'DC', folderPath: '/cv2', metadataId: '1', metadataSource: 'COMICVINE' } });
        await issue('i9', 'cv2', '1', { metadataId: '100' });
        await linkListItems();
        expect(await links()).toEqual({ a: 'i9' });
    });

    it('links an entry again that points at an issue which no longer exists', async () => {
        await issue('i1', 'cv', '1', { metadataId: '100' });
        await item('a', 'x', 100);
        await db.prisma.$executeRawUnsafe('PRAGMA foreign_keys = OFF');
        await db.prisma.$executeRawUnsafe(`UPDATE "ReadingListItem" SET "issueId" = 'gone'`);
        await db.prisma.$executeRawUnsafe('PRAGMA foreign_keys = ON');
        await linkListItems();
        expect(await links()).toEqual({ a: 'i1' });
    });

    it('does not throw when the database is unavailable', async () => {
        const real = db.prisma;
        db.prisma = { $queryRawUnsafe: vi.fn().mockRejectedValue(new Error('locked')) } as unknown as PrismaClient;
        expect(await linkListItems()).toBe(0);
        db.prisma = real;
    });
});
