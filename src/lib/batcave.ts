// src/lib/batcave.ts
//
// Fork-only: the Batcave userscript (Unraid repo, batcave/omnibus-batcave.user.js) asks which issues
// Omnibus already has and uploads the missing ones into the batcave-import.sh inbox.
// Pure helpers here; the routes live in src/app/api/batcave.

/** "New Avengers: Illuminati (2007)", "Secret Invasion Prologue (2008-)", "X (2011-2016) (New 52)" → name + start year. */
export function parseBatcaveTitle(title: string): { name: string; year: number } | null {
    const m = String(title || '').trim().match(/^(.+?)\s*\((\d{4})(?:-\d{0,4})?\)/);
    return m ? { name: m[1].trim(), year: Number(m[2]) } : null;
}

/** Comparable series name: Batcave and ComicVine differ in "The", "&"/"and", colons and dashes. */
export function normSeriesName(name: string): string {
    return String(name || '').toLowerCase().replace(/&/g, 'and').replace(/^the\s+/, '').replace(/[^a-z0-9]/g, '');
}

/** A Batcave event and an Omnibus reading list: "[DC] Knight Terrors (2023)" and "Knight Terrors Reading Order" → "knightterrors". */
export function eventKey(name: string): string {
    const key = normSeriesName(String(name || '').replace(/^\s*\[[^\]]*\]\s*/, '').replace(/[({](?:WEB-)?(?:CBRO|LoCG)\)/gi, '')
        .replace(/\(\d{4}([-–]\d{0,4})?\)/g, '').replace(/reading order\s*$/i, ''));
    return EVENT_ALIASES[key] ?? key;
}

/** Batcave's names for events the catalog calls something else. Listed, not guessed: "Spider-Man: Identity Crisis" is not "Identity Crisis". */
const EVENT_ALIASES: Record<string, string> = {
    marvelcivilwar: 'civilwar', batmanknightfallsaga: 'knightfallsaga', batmanbattleforthecowl: 'battleforthecowl',
    batmanbrucewaynemurderer: 'brucewaynemurderer', batmanbrucewaynefugitive: 'brucewaynefugitive', batmancatwomanthegothamwar: 'gothamwar',
    batmancityofbane: 'cityofbane', zerohourcrisisintime: 'zerohour', xmenbattleoftheatom: 'battleoftheatom', revolutionidw: 'revolution',
    mc2: 'marveleventsmc', marvel2099: 'marveleventsmarvel', '2099': 'marvelevents2099',
};

/** Same event: same key, and no differing years when both name one ("Secret Wars (2015)" is not "Secret Wars (1984)"). */
export function sameEvent(a: string, b: string): boolean {
    const year = (n: string) => n.match(/\((\d{4})/)?.[1];
    const [ya, yb] = [year(a), year(b)];
    return !!eventKey(a) && eventKey(a) === eventKey(b) && (!ya || !yb || ya === yb);
}

/** The catalog events a guide-less list still wants: a list two events match ("Secret Wars" vs 1984 and 2015) wants neither. */
export function wantedGuides(lists: string[], events: string[]): string[] {
    return events.filter(e => lists.some(n => sameEvent(n, e) && events.filter(o => sameEvent(n, o)).length === 1));
}

/** Lists of the same event and publisher (catalog and Batcave, or two catalogs): only the one with the most issues.
 *  Batcave's own lists always stay: it lists each event once, and a longer one of ours beside it is another order (Cosmic Marvel). */
export function dropTwins<T extends { name: string; publisher: string; itemCount: number; description?: string | null }>(lists: T[]): T[] {
    const byKey = new Map<string, T[]>();
    for (const l of [...lists].sort((a, b) => b.itemCount - a.itemCount)) {
        const key = `${l.publisher}:${eventKey(l.name)}`, kept = byKey.get(key) || [];
        if (l.description?.includes('/Events/Batcave/') || !kept.some(k => sameEvent(k.name, l.name))) byKey.set(key, [...kept, l]);
    }
    const keep = new Set([...byKey.values()].flat());
    return lists.filter(l => keep.has(l));
}

/** Issue number as both sides can compare it: "001" → "1", "23.10" → "23.1", "½" stays as is. Reading lists leave "38;", "27:", "48.cbz". */
export function normIssueNumber(n: string | number): string {
    const s = String(n ?? '').trim().replace(/\.cb[rz]$/i, '').replace(/[:;,]+$/, '');
    return /^\d+(\.\d+)?$/.test(s) ? String(Number(s)) : s.toLowerCase();
}

type SeriesRow = { id: string; name: string; year: number; folderPath: string };

/**
 * Same name and the SAME start year. No ±1 tolerance: "The Flash (2010)" (vol. 3) and "The Flash (2011)"
 * (New 52) are different volumes; real year disagreements are settled once by /api/batcave/subscribe via
 * ComicVine and remembered in BATCAVE_MAP_KEY. Batcave lists some series without a year ("Avengers: The
 * Initiative"): then only an unambiguous name counts.
 */
export function pickSeries<T extends SeriesRow>(rows: T[], title: string): T | null {
    const t = parseBatcaveTitle(title);
    const key = normSeriesName(t ? t.name : title);
    if (!key) return null;
    const same = rows.filter(r => normSeriesName(r.name) === key);
    if (!t) return same.length === 1 ? same[0] : null;
    return same.find(r => r.year === t.year) || null;
}

/** SystemSetting holding { titleKey(title): seriesId } for titles resolved via ComicVine. */
export const BATCAVE_MAP_KEY = 'batcave_series_map';
export const titleKey = (title: string) => normSeriesName(title);

type CvVolume = { id: number; name: string; start_year: string | number | null; count_of_issues?: number | null; publisher?: { name?: string } | null };

/**
 * ComicVine search hits → the volume a Batcave title means: same name and exact start year, else within ±1, else (no
 * year on Batcave) any year. Several candidates: the one with the most issues — ComicVine files trade paperbacks
 * under the series name too ("JLA" 1997 is the series and a dozen TPBs). A tie stays unresolved.
 */
export function pickCvVolume(results: CvVolume[], title: string): CvVolume | null {
    const t = parseBatcaveTitle(title);
    const key = normSeriesName(t ? t.name : title);
    const same = results.filter(r => normSeriesName(r.name) === key);
    const pool = !t ? same
        : same.some(r => Number(r.start_year) === t.year) ? same.filter(r => Number(r.start_year) === t.year)
        : same.filter(r => Math.abs(Number(r.start_year) - t.year) <= 1);
    const sorted = [...pool].sort((x, y) => (y.count_of_issues || 0) - (x.count_of_issues || 0));
    if (!sorted.length || (sorted[1] && (sorted[1].count_of_issues || 0) === (sorted[0].count_of_issues || 0))) return null;
    return sorted[0];
}

/** Batcave's series id in a pasted address: "https://batcave.biz/18141-star-wars-mara-jade.html", also with "?newsid=18141".
 *  A slash in the series' name stays in the address: "/567-batman-/-superman-worlds-finest.html". */
export function batcaveNewsId(url: string): number | null {
    const m = String(url || '').trim().match(/^(?:https?:\/\/)?(?:www\.)?batcave\.biz\/(?:(\d+)-[^?#]*\.html|(?:index\.php)?\?newsid=(\d+))/i);
    return m ? Number(m[1] || m[2]) || null : null;
}

/** Upload file name batcave-import.sh understands: "<Series>_(<year>)_Issue_#7.cbz" / "…_Annual_#1.cbz". */
export function uploadFileName(seriesName: string, year: number, number: string, annual: boolean): string {
    const series = seriesName.replace(/[\\/:*?"<>|()#]/g, '').trim().replace(/\s+/g, '_');
    const num = normIssueNumber(number).replace(/[^0-9a-z.]/gi, '');
    return `${series}_(${year})_${annual ? 'Annual' : 'Issue'}_#${num}.cbz`;
}
