// src/app/api/reader/panels/route.ts
//
// Fork only: the steps through a page (panels and their texts in reading order), found by src/lib/panel-ai.ts when the reader's panel view asks for the
// page, and remembered as a small file per page in the cache folder.
import { NextResponse } from 'next/server';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import { getServerSession } from 'next-auth/next';
import { getAuthOptions } from '@/app/api/auth/[...nextauth]/options';
import { prisma } from '@/lib/db';
import { ENGINE_URL, engineHeaders } from '@/lib/engine';
import { canAccessPath, getAccessibleLibraryPaths } from '@/lib/library-access';
import { Logger } from '@/lib/logger';
import { findSteps, type PageSteps } from '@/lib/panel-ai';
import { deleteFix, loadFix, readPanels, saveFix } from '@/lib/panel-fixes';
import { readArchivePage } from '@/lib/utils/archive-pages';
import { getErrorMessage } from '@/lib/utils/error';
import { CACHE_DIR, isPathWithinRoots } from '@/lib/utils/paths';

// shortcut: never cleaned up (~1 KB per page read), add a cleanup when the folder gets big
const PANELS_DIR = path.join(CACHE_DIR, 'reader_panels');

async function pageImage(filePath: string, page: string, crop: boolean): Promise<Buffer | null> {
    let image: Buffer | null = null;
    try {
        const res = await fetch(ENGINE_URL + '/api/reader/page', {
            method: 'POST',
            headers: engineHeaders({ 'Content-Type': 'application/json' }),
            body: JSON.stringify({ path: filePath, entry: page, width: crop ? 1600 : 1280, quality: 80 }),
        });
        if (res.ok) image = Buffer.from(await res.arrayBuffer());
    } catch { /* engine down: read the zip here */ }
    if (!image?.length) image = /\.(cbz|epub|zip)$/i.test(filePath) ? await readArchivePage(filePath, page) : null;
    // Same margins cut as reader/image, so the panels fit the page the reader shows; a one-colour page can't be trimmed
    return image && crop ? sharp(image).trim().toBuffer().catch(() => image) : image;
}

type Asked = { filePath: string; page: string; crop: boolean; mtime: number; isAdmin: boolean };

/** The page a request is about, or the answer to give if it may not be seen. */
async function askedPage(searchParams: URLSearchParams): Promise<Asked | NextResponse> {
    const filePath = searchParams.get('path'), page = searchParams.get('page');
    if (!filePath || !page) return NextResponse.json({ error: 'Not Found' }, { status: 404 });
    const libraries = await prisma.library.findMany();
    if (!isPathWithinRoots(filePath, libraries.map(l => l.path))) return NextResponse.json({ error: 'Unauthorized path access' }, { status: 403 });
    const session = await getServerSession(await getAuthOptions());
    const accessible = await getAccessibleLibraryPaths(session?.user?.id, session?.user?.role);
    if (!canAccessPath(accessible, filePath)) return NextResponse.json({ error: "You don't have access to this library." }, { status: 403 });
    const stat = await fs.promises.stat(filePath).catch(() => null);
    if (!stat) return NextResponse.json({ error: 'Not Found' }, { status: 404 });
    return { filePath, page, crop: searchParams.get('crop') === 'true', mtime: stat.mtimeMs, isAdmin: session?.user?.role === 'ADMIN' };
}

export async function GET(request: Request) {
    const { searchParams } = new URL(request.url);
    // Where the page is in the issue: covers and ads are at its ends
    const place = { index: Number(searchParams.get('i')) || 0, count: Number(searchParams.get('n')) || 0 };
    const rtl = searchParams.get('rtl') === 'true';
    try {
        const asked = await askedPage(searchParams);
        if (asked instanceof NextResponse) return asked;
        const { filePath, page, crop, mtime, isAdmin } = asked;
        const fix = await loadFix(filePath, page, crop);
        const answer = (found: PageSteps) => NextResponse.json({ ...found, fixed: !!fix, canFix: isAdmin });

        const key = crypto.createHash('md5').update(`v4-${filePath}-${page}-${crop}-${rtl}-${place.index}-${place.count}-${mtime}-${fix?.at ?? ''}`).digest('hex');
        const cacheFile = path.join(PANELS_DIR, `${key}.json`);
        const cached = await fs.promises.readFile(cacheFile, 'utf8').then(JSON.parse).catch(() => null);
        if (cached) return answer(cached);

        const image = await pageImage(filePath, page, crop);
        if (!image) return NextResponse.json({ error: 'Page Not Found' }, { status: 404 });
        const found = await findSteps(image, rtl, place, fix?.panels);
        await fs.promises.mkdir(PANELS_DIR, { recursive: true })
            .then(() => fs.promises.writeFile(cacheFile, JSON.stringify(found)))
            .catch(e => Logger.log(`[Reader] Failed to write panel cache: ${getErrorMessage(e)}`, 'warn'));
        return answer(found);
    } catch (e) {
        Logger.log(`[Reader] Panel detection failed: ${getErrorMessage(e)}`, 'error');
        return NextResponse.json({ error: 'Panel detection failed' }, { status: 500 });
    }
}

// Panels drawn by hand, { panels: outlines in reading order }, or null to go back to the detected ones. They count for
// everyone who reads the page, so only an admin may.
export async function PUT(request: Request) {
    try {
        const asked = await askedPage(new URL(request.url).searchParams);
        if (asked instanceof NextResponse) return asked;
        if (!asked.isAdmin) return NextResponse.json({ error: 'Only an admin can fix panels.' }, { status: 403 });
        const { filePath, page, crop } = asked, body = await request.json().catch(() => null);
        if (body?.panels === null) await deleteFix(filePath, page, crop);
        else {
            const panels = readPanels(body?.panels);
            if (!panels) return NextResponse.json({ error: 'These panels cannot be saved.' }, { status: 400 });
            await saveFix({ path: filePath, page, crop, panels, at: new Date().toISOString() });
        }
        return NextResponse.json({ success: true });
    } catch (e) {
        Logger.log(`[Reader] Saving panels failed: ${getErrorMessage(e)}`, 'error');
        return NextResponse.json({ error: 'Saving failed' }, { status: 500 });
    }
}
