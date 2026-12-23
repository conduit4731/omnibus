// Request one reading-list entry that isn't in the library: its ComicVine / Metron volume (from the linked
// series, else looked up by the entry's issue id), the issue number from the title, and a manual GetComics
// fallback request when the normal request is refused. Shared by the reading list page and the events timeline (fork).
const seriesVolumes = new Map<string, number>(); // provider|"Series (year)" -> volume id, until the page is reloaded

// Throws when the provider still doesn't answer after a pause: a request without its series is never matched.
async function lookupVolume(issueId: number | string, provider: string): Promise<{ volumeId: number, year: string | null }> {
    for (let attempt = 0; ; attempt++) {
        const res = await fetch(`/api/reading-lists/lookup-volume?issueId=${issueId}&provider=${provider}`).catch(() => null);
        if (res?.ok) return res.json();
        if (attempt === 1) throw new Error('ComicVine / Metron is not answering (rate limit?). Try again later.');
        await new Promise(resolve => setTimeout(resolve, 60_000));
    }
}

export async function requestListItem(item: any, coverUrl: string | null = null, directSource?: 'getcomics'): Promise<void> {
    let volumeId = 0;
    let year = new Date().getFullYear().toString();
    const provider = item.metadataSource || item.issue?.metadataSource || 'COMICVINE';

    if (item.issue?.series?.metadataId && provider === (item.issue.series.metadataSource || 'COMICVINE')) {
        // series already in Omnibus (issue WANTED) - no ComicVine lookup needed
        volumeId = Number(item.issue.series.metadataId) || 0;
        if (item.issue.series.year) year = String(item.issue.series.year);
    } else if (item.cvIssueId) {
        // "Ultimate Comics X-Men (2011) #24": title and start year name the series, so one lookup serves all its issues.
        // ComicVine allows about 200 lookups an hour; one per issue of a big event ran into its 420.
        const series = item.title.match(/^(.+\((\d{4})\))\s*#/);
        const seriesKey = series && `${provider}|${series[1]}`;
        const known = seriesKey && seriesVolumes.get(seriesKey);
        if (known) {
            volumeId = known;
            year = series[2];
        } else {
            const data = await lookupVolume(item.cvIssueId, provider);
            if (data.volumeId) volumeId = data.volumeId;
            if (data.year) year = data.year;
            if (seriesKey && volumeId) seriesVolumes.set(seriesKey, volumeId);
        }
    }

    const match = item.title.match(/(?:#|issue\s*#?|ch(?:apter)?\s*\.?)\s*0*(\d+(?:\.\d+)?)/i);
    const issueNumber = match ? match[1] : "1";

    const standardRes = await fetch('/api/request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'issue', cvId: volumeId, name: item.title, year, publisher: "Unknown", image: coverUrl, issueNumber, metadataSource: provider, directSource })
    });

    if (!standardRes.ok) {
        const cleanSearchTerm = item.title.split('#')[0].trim().replace(/[^a-zA-Z0-9\s]/g, "").trim().replace(/\s+/g, "+");
        const fallbackRes = await fetch('/api/reading-lists/manual-fallback', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ cvId: volumeId, name: item.title, image: coverUrl, searchLink: `https://getcomics.org/?s=${cleanSearchTerm}`, metadataSource: provider })
        });
        if (!fallbackRes.ok) throw new Error("Fallback failed");
    }
}
