"use client"

import { useState, useEffect, useCallback, useRef, Suspense } from "react"
import { useSearchParams, useRouter } from "next/navigation"
import localforage from "localforage"
import {
  ChevronLeft, ChevronRight, Loader2, Maximize, Minimize, Check,
  Settings as SettingsIcon, PanelsTopLeft, WandSparkles, Volume2, VolumeX, List, SquarePen
} from "lucide-react"
import { Group, Seg, Sheet, Slider, Stepper } from "@/components/reader-controls"
import { SoundSheet, useReaderSound } from "@/components/reader-sound"
import { SOUNDS } from "@/lib/ambient"
import { PanelEditor } from "@/components/panel-editor"
import { forgetSteps, PANEL_DEFAULTS, PanelView, type PanelOptions } from "@/components/panel-view"
import { useToast } from "@/components/ui/use-toast"
import { readerHref, nextInList } from "@/lib/reading-list-nav"
import type { SeriesReply } from '@/types/api/series';

const LENS_SIZES = { s: 180, m: 240, l: 340 };
const TAP_SCROLL = 0.75; // of the screen height, per tap at the side in Scroll mode
const BAR_SHOWN = 3000;  // ms the bar stays after an issue opens
const AUTO_SCROLL = 20;  // px a second per step of the speed setting

// A top-bar tool: icon plus label (label from xl up), orange while on
function ToolBtn({ icon, label, active, className, ...rest }: { icon: React.ReactNode, label?: string, active?: boolean } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" title={label} aria-label={rest.title || label} {...rest}
      className={`flex shrink-0 items-center gap-1.5 font-medium disabled:opacity-40 hover:text-white [&_svg]:size-4 pointer-coarse:[&_svg]:size-5 pointer-coarse:min-w-9 pointer-coarse:h-9 justify-center ${active ? 'text-[#ffa332]' : 'text-[rgba(235,235,245,0.87)]'} ${className || ''}`}>
      {icon}{label && <span className="hidden xl:inline">{label}</span>}
    </button>
  );
}

function ReaderContent() {
  if (typeof document !== 'undefined') {
    document.title = "Omnibus - Reader";
  }

  const searchParams = useSearchParams();
  const router = useRouter();
  const filePath = searchParams.get('path');
  const seriesPath = searchParams.get('series');
  const pageParam = searchParams.get('page'); // Support linking directly to a bookmarked page
  // #270: opened from a Reading List - the list and the entry, so "next" follows the list.
  const listId = searchParams.get('list');
  const listItemId = searchParams.get('item');
  const { toast } = useToast();

  const [pages, setPages] = useState<string[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const currentIndexRef = useRef(0);
  currentIndexRef.current = currentIndex;
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isMarkedRead, setIsMarkedRead] = useState(false);
  
  const [isReadyToSync, setIsReadyToSync] = useState(false);
  
  // Pages saved for offline reading before the fork dropped that button still open from the device
  const [pageUrls, setPageUrls] = useState<Record<string, string>>({});

  // UI States
  // Fork: the bar shows when an issue opens, then only when asked for: a tap in the middle or at the top edge, the
  // mouse at the top edge, scrolling up. Reading on puts it away.
  const [showUI, setShowUI] = useState(true);
  useEffect(() => { if (loading) return; const t = setTimeout(() => setShowUI(false), BAR_SHOWN); return () => clearTimeout(t); }, [loading]);
  const [hoverTop, setHoverTop] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  // New Reader Features State
  const [zoomLevel, setZoomLevel] = useState(100);
  const [pageLoadError, setPageLoadError] = useState(false);

  // Mouse Panning State
  const scrollRef = useRef<HTMLDivElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [dragStart, setDragStart] = useState({ x: 0, y: 0, scrollLeft: 0, scrollTop: 0 });

  // TOUCH/SWIPE STATE
  const touchStartX = useRef(0);
  const touchStartY = useRef(0);
  const touchEndX = useRef(0);
  const touchEndY = useRef(0);

  // PINCH-ZOOM STATE — a two-finger gesture drives zoomLevel; multiTouchRef suppresses the swipe
  // page-turn so a pinch can't flip the page. zoomRef mirrors zoomLevel for the native listener.
  const pinchRef = useRef({ active: false, startDist: 0, startZoom: 100 });
  const multiTouchRef = useRef(false);
  const zoomRef = useRef(100);

  // Transient Page Indicator State
  const [showPageToast, setShowPageToast] = useState(false);
  const hideToastTimeout = useRef<NodeJS.Timeout | null>(null);

  // Mouse Idle State (for cursor hiding)
  const [isIdle, setIsIdle] = useState(false);
  const idleTimeout = useRef<NodeJS.Timeout | null>(null);

  // Settings (fork: Batcave's reader settings), saved per series. readingMode/pageLayout keep upstream's names
  const [settings, setSettings] = useState({
      readingMode: 'ltr',
      pageLayout: 'single',
      infinite: false,
      magnifier: false,
      lensZoom: '2.5' as '1.5' | '2' | '2.5' | '3' | '4',
      lensSize: 'm' as keyof typeof LENS_SIZES,
      lensShape: 'circle' as 'circle' | 'rect',
      scrollSpeed: 3,
      sharpness: 'auto' as 'auto' | 'on' | 'off',
      clickNav: 'both' as 'both' | 'forward',
      autoMarkRead: true,
      autoBookmark: true,
      imageWidth: 'auto' as 'auto' | 'manual' | 'at-least' | 'fit-height',
      widthPx: 900,
      brightness: 100,
      cropMargins: false
  });
  const [tocOpen, setTocOpen] = useState(false);
  const [panelView, setPanelView] = useState(false);  // panel by panel, remembered per browser
  const [openGroup, setOpenGroup] = useState<string | null>(null);  // in the settings
  const [soundOpen, setSoundOpen] = useState(false);
  const sound = useReaderSound();
  const [autoScroll, setAutoScroll] = useState<'off' | 'on' | 'paused'>('off');
  const sharpen = settings.sharpness === 'on' || (settings.sharpness === 'auto' && panelView && settings.readingMode !== 'webtoon');  // Auto: where the page is enlarged
  const lastScrollY = useRef(0);
  const zHeld = useRef(false);
  const [lens, setLens] = useState<{ x: number, y: number, src: string, w: number, h: number, bx: number, by: number } | null>(null);

  // Where "next" goes: the series' next issue, or (#270) the list's next entry - `list` names the list
  // for the button and the toast, `skipped` the entries passed over that aren't in the library.
  const [nextIssue, setNextIssue] = useState<{ href: string, name: string, list?: { name: string, skipped: number } } | null>(null);

  // #270: the page last written to /api/progress (or the one the issue opened at), so Close can write
  // a page turn the 1.5 s debounce hadn't sent yet - and only that.
  const syncedPageRef = useRef<number | null>(null);

  // The issue was finished when it opened. It opens at page 1, and the progress API counts page 1 as
  // not finished, so the sync below writes nothing until a page is turned (a re-read) - opening a
  // finished issue just to look used to mark it unread about two seconds later.
  const openedFinishedRef = useRef(false);

  const [prevIssue, setPrevIssue] = useState<{ path: string, name: string, series: string } | null>(null);
  const nextIssueHref = (n: { path: string, series: string }) =>
    `/reader?path=${encodeURIComponent(n.path)}&series=${encodeURIComponent(n.series)}${listId ? `&list=${encodeURIComponent(listId)}` : ''}`;

  // Fork: panel view; fromEnd = came back from the next page
  const [panelsFromEnd, setPanelsFromEnd] = useState(false);
  const [canFix, setCanFix] = useState(false);    // may this user correct the panels of a page?
  const [editing, setEditing] = useState(false);
  useEffect(() => { try { setPanelView(localStorage.getItem('omnibus-panels') === '1') } catch { /* private mode */ } }, []);
  const togglePanelView = () => { const on = !panelView; setPanelsFromEnd(false); setPanelView(on); try { localStorage.setItem('omnibus-panels', on ? '1' : '0') } catch { /* private mode */ } };

  const [panelOptions, setPanelOptions] = useState<PanelOptions>(PANEL_DEFAULTS);
  useEffect(() => { try { setPanelOptions(o => ({ ...o, ...JSON.parse(localStorage.getItem('omnibus-panel-options') || '{}') })) } catch { /* private mode */ } }, []);
  const setPanelOption = <K extends keyof PanelOptions>(k: K, v: PanelOptions[K]) => { const o = { ...panelOptions, [k]: v }; setPanelOptions(o); try { localStorage.setItem('omnibus-panel-options', JSON.stringify(o)) } catch { /* private mode */ } };

  // Per-series reader preferences: seriesId identifies the series; prefsLoaded gates saving until the
  // saved prefs have been fetched + merged, so we never overwrite them with defaults on first load.
  const [seriesId, setSeriesId] = useState<string | null>(null);
  const [prefsLoaded, setPrefsLoaded] = useState(false);

  const issueName = filePath ? filePath.split(/[\\/]/).pop()?.replace(/\.[^/.]+$/, "") : "Loading...";
  const seriesName = seriesPath ? seriesPath.split(/[\\/]/).pop() : "Comic Reader";

  const getAuthHeaders = useCallback(() => {
    return { 'Content-Type': 'application/json' };
  }, []);

  // #270: the debounced progress sync is cancelled when the reader unmounts, so a page turned just
  // before Close used to be lost - and a Reading List's Continue point came back one issue behind.
  // Writes the page on screen if it isn't the one last written (or opened at); nothing otherwise, so
  // opening a finished issue and closing it again leaves it finished.
  const flushProgress = useCallback(async () => {
    if (!isReadyToSync || !filePath || pages.length === 0 || syncedPageRef.current === currentIndex) return;
    syncedPageRef.current = currentIndex;
    await fetch('/api/progress', {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ filePath, currentPage: currentIndex, totalPages: pages.length })
    }).catch(() => {});
  }, [isReadyToSync, filePath, pages.length, currentIndex, getAuthHeaders]);

  // Close writes the page you're on first (#270). useCallback so the Escape handler always calls the current version.
  const handleReaderClose = useCallback(async () => {
    await flushProgress();
    router.back();
  }, [flushProgress, router]);

  // Fetch Pages, Context, & Exact Progress
  useEffect(() => {
    if (!filePath) return;
    setLoading(true);
    // Progress syncing starts half a second after the issue loads. That timer belongs to this load: it
    // is cancelled when the reader closes or moves to another issue, and a load that settles after that
    // starts none. Until beta.043 neither held - the Jobs page's twin fired after a test file's jsdom
    // teardown and failed a whole CI run.
    let alive = true;
    let readyTimer: ReturnType<typeof setTimeout> | undefined;

    // Reset reader state immediately when navigating to a new issue
    setCurrentIndex(0);
    setIsReadyToSync(false);
    setPrefsLoaded(false);
    setPages([]);
    syncedPageRef.current = null;
    openedFinishedRef.current = false;

    Promise.all([
      fetch(`/api/reader/pages?path=${encodeURIComponent(filePath)}`).then(res => res.json()),
      fetch(`/api/progress?path=${encodeURIComponent(filePath)}`, { headers: getAuthHeaders() }).then(res => res.json()),
      seriesPath ? fetch(`/api/library/series?path=${encodeURIComponent(seriesPath)}`, { headers: getAuthHeaders() }).then((res): Promise<SeriesReply> => res.json()) : Promise.resolve(null),
      // #270: the Reading List it was opened from - its items in reading order, only what this user
      // may see. A list that is gone or no longer visible just means the series decides "next".
      listId ? fetch(`/api/reading-lists?id=${encodeURIComponent(listId)}`).then(res => res.ok ? res.json() : null).catch(() => null) : Promise.resolve(null)
    ])
      .then(([pageData, progressData, seriesData, listData]) => {
        if (pageData.error) throw new Error(pageData.error);
        setPages(pageData.pages);

        if (seriesData && seriesData.downloadedIssues && seriesData.isManga) setSettings(s => ({ ...s, readingMode: 'rtl' }));

        // #270: opened from a list that still holds this file → the list decides what's next, from any
        // series, and its last entry you have a file for is the end even when the series goes on.
        type ListEntry = { id: string, issue: { filePath: string | null, number: string, series: { name: string, folderPath: string | null } | null } | null };
        const inList = listId && listData && Array.isArray(listData.items)
            ? nextInList(listData.items as ListEntry[], { itemId: listItemId, filePath })
            : null;
        if (listId && inList?.found) {
            const next = inList.next;
            setNextIssue(next?.issue?.filePath ? {
                href: readerHref(next.issue.filePath, next.issue.series?.folderPath, { listId, itemId: next.id }),
                name: `${next.issue.series?.name ?? 'Issue'} #${next.issue.number}`,
                list: { name: String(listData.name || 'the list'), skipped: inList.skipped },
            } : null);
        } else if (seriesPath && seriesData && seriesData.downloadedIssues) {
            // #203: annuals read AFTER the main run — same order as the series page and OPDS, so
            // "next issue" from the run's finale is Annual #1, not a mid-run jump.
            const sortedIssues = [...seriesData.downloadedIssues].sort((a, b) =>
                ((a.isAnnual ? 1 : 0) - (b.isAnnual ? 1 : 0)) || ((a.parsedNum ?? 0) - (b.parsedNum ?? 0)));
            const currentIdx = sortedIssues.findIndex((issue) => issue.fullPath === filePath);
            if (currentIdx > -1 && currentIdx < sortedIssues.length - 1) {
                const next = sortedIssues[currentIdx + 1];
                setNextIssue({ href: readerHref(next.fullPath, seriesPath), name: next.name });
            } else {
                setNextIssue(null); // Ensure we clear it if it's the last issue
            }
            setPrevIssue(currentIdx > 0 ? { path: sortedIssues[currentIdx - 1].fullPath, name: sortedIssues[currentIdx - 1].name, series: seriesPath! } : null);
        } else {
            setNextIssue(null);
            setPrevIssue(null);
        }
        // Fork: "previous issue" follows the reading list too ("next" is upstream's #270 above)
        const listItems: any[] = listData?.items || [];
        const listIdx = listItems.findIndex(i => i.issue?.filePath === filePath);
        if (listIdx > -1) {
            const prev = listItems.slice(0, listIdx).reverse().find(i => i.issue?.filePath && i.issue.series?.folderPath);
            setPrevIssue(prev ? { path: prev.issue.filePath, name: `${prev.issue.series.name} #${prev.issue.number}`, series: prev.issue.series.folderPath } : null);
        }

        // Load this user's saved reader preferences for the series (overriding the isManga RTL default
        // applied above). prefsLoaded gates the save effect so first load can't clobber saved prefs.
        const sid: string | null = seriesData?.id ?? null;
        setSeriesId(sid);
        if (sid) {
            fetch(`/api/reader/preferences?seriesId=${encodeURIComponent(sid)}`)
                .then(r => r.ok ? r.json() : { settings: null })
                .then(d => { if (d?.settings && typeof d.settings === 'object') setSettings(s => ({ ...s, ...d.settings })); })
                .catch(() => {})
                .finally(() => setPrefsLoaded(true));
        } else {
            setPrefsLoaded(true);
        }

        // Apply progress or URL query param for the specific issue
        let startPage = 0; // Explicitly start at 0 if no progress exists
        if (pageParam && !isNaN(parseInt(pageParam))) {
            startPage = Math.min(parseInt(pageParam), pageData.pages.length - 1);
        } else if (progressData && progressData.currentPage > 0 && !progressData.isCompleted) {
            startPage = Math.min(progressData.currentPage, pageData.pages.length - 1);
        }
        setCurrentIndex(startPage);
        syncedPageRef.current = startPage; // #270: closing on this page has nothing new to write
        openedFinishedRef.current = !!progressData?.isCompleted;

        setIsMarkedRead(progressData?.isCompleted || false);
        if (alive) readyTimer = setTimeout(() => setIsReadyToSync(true), 500);
      })
      .catch(err => setError(err.message))
      .finally(() => setLoading(false));
    return () => {
      alive = false;
      if (readyTimer) clearTimeout(readyTimer);
    };
  }, [filePath, seriesPath, pageParam, listId, listItemId, getAuthHeaders]);

  // Sync Progress
  const unmarkedAtPage = useRef<number | null>(null);
  useEffect(() => {
    if (loading || !isReadyToSync || pages.length === 0) return;
    if (unmarkedAtPage.current !== currentIndex) unmarkedAtPage.current = null; // a page turn ends the unmark
    // A finished issue stays finished while it's still on the page it opened at (see openedFinishedRef).
    if (openedFinishedRef.current && currentIndex === syncedPageRef.current) return;

    // Automatic bookmark off: no resume position; the last page still finishes the issue when auto-read is on
    if (!settings.autoBookmark && !(settings.autoMarkRead && currentIndex >= pages.length - 2)) return;
    const timer = setTimeout(() => {
        if (unmarkedAtPage.current === currentIndex) return; // unmarked while this save was pending: stays unread
        syncedPageRef.current = currentIndex;
        fetch('/api/progress', {
            method: 'POST',
            headers: getAuthHeaders(),
            body: JSON.stringify({ filePath, currentPage: currentIndex, totalPages: pages.length, keepCompleted: true, noComplete: !settings.autoMarkRead })
        });
    }, 1500);

    return () => clearTimeout(timer);
  }, [currentIndex, pages.length, filePath, loading, isReadyToSync, getAuthHeaders, settings.autoBookmark, settings.autoMarkRead]);

  // Persist reader settings per series (debounced). Gated on prefsLoaded so the defaults/merge on
  // first load don't overwrite the user's saved prefs before they've been fetched.
  useEffect(() => {
    if (!prefsLoaded || !seriesId) return;
    const t = setTimeout(() => {
        fetch('/api/reader/preferences', {
            method: 'POST',
            headers: getAuthHeaders(),
            body: JSON.stringify({ seriesId, settings })
        }).catch(() => {});
    }, 1000);
    return () => clearTimeout(t);
  }, [settings, prefsLoaded, seriesId, getAuthHeaders]);

  const getStep = useCallback(() => {
    if (settings.pageLayout === 'single' || settings.readingMode === 'webtoon') return 1;
    if (settings.pageLayout === 'double') return 2;
    if (settings.pageLayout === 'double-no-cover') return currentIndex === 0 ? 1 : 2;
    return 1;
  }, [settings.pageLayout, settings.readingMode, currentIndex]);

  // PWA Offline Caching & Local URL resolution
  const loadCachedPage = useCallback(async (pageName: string) => {
    if (!pageName || pageUrls[pageName]) return;
    const cacheKey = `omnibus_cache_${filePath}_${pageName}`;
    try {
        const cachedBlob = await localforage.getItem<Blob>(cacheKey);
        if (cachedBlob) {
            setPageUrls(prev => ({ ...prev, [pageName]: URL.createObjectURL(cachedBlob) }));
        }
    } catch (e) {}
  }, [filePath, pageUrls]);

  const getPageUrl = useCallback((pageName: string) => {
    if (!pageName) return "";
    if (pageUrls[pageName]) return pageUrls[pageName];
    // Dynamic fallback to the API route with cropping setting
    return `/api/reader/image?path=${encodeURIComponent(filePath!)}&page=${encodeURIComponent(pageName)}&crop=${settings.cropMargins}${sharpen ? '&sharp=true' : ''}`;
  }, [pageUrls, filePath, settings.cropMargins, sharpen]);
  const hideBar = useCallback(() => setShowUI(false), []);
  const getPanelsUrl = (pageName: string, index: number) => `/api/reader/panels?path=${encodeURIComponent(filePath!)}&page=${encodeURIComponent(pageName)}&crop=${settings.cropMargins}&rtl=${settings.readingMode === 'rtl'}&i=${index}&n=${pages.length}`;

  useEffect(() => {
      if (!pages.length || !filePath) return;
      
      const preloadImage = (index: number) => {
          if (index >= pages.length) return;
          const pageName = pages[index];
          
          loadCachedPage(pageName).then(() => {
              // Preload into browser memory whether cached or live; decode ahead so the page swap is instant.
              const img = new Image();
              img.src = getPageUrl(pageName);
              if ('decode' in img) img.decode().catch(() => {});
          });
      };

      const step = getStep();
      for (let i = 1; i <= 3; i++) {
          preloadImage(currentIndex + (step * i));
          if (settings.pageLayout.includes('double')) preloadImage(currentIndex + (step * i) + 1);
      }
  }, [currentIndex, pages, filePath, getStep, settings.pageLayout, loadCachedPage, getPageUrl]);

  // lastScrollY: a new page starting at the top is not "scrolled up"
  useEffect(() => { if (settings.readingMode !== 'webtoon' && scrollRef.current) { lastScrollY.current = 0; scrollRef.current.scrollTop = 0; } }, [currentIndex, settings.readingMode]);

  // Clear the page-load error overlay whenever the page changes or the pages reload.
  useEffect(() => { setPageLoadError(false); }, [currentIndex, pages]);

  // Cleanup object URLs on unmount
  useEffect(() => {
      return () => {
          Object.values(pageUrls).forEach(url => {
              if (url.startsWith('blob:')) URL.revokeObjectURL(url);
          });
      };
  }, [pageUrls]);

  useEffect(() => {
    const handleMouseMove = () => {
        setIsIdle(false);
        if (idleTimeout.current) clearTimeout(idleTimeout.current);
        idleTimeout.current = setTimeout(() => setIsIdle(true), 2500); 
    };
    idleTimeout.current = setTimeout(() => setIsIdle(true), 2500);
    window.addEventListener('mousemove', handleMouseMove);
    return () => {
        window.removeEventListener('mousemove', handleMouseMove);
        if (idleTimeout.current) clearTimeout(idleTimeout.current);
    };
  }, []);

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) document.documentElement.requestFullscreen().catch(() => {});
    else document.exitFullscreen().catch(() => {});
  };

  useEffect(() => {
      const handleFullscreenChange = () => setIsFullscreen(!!document.fullscreenElement);
      document.addEventListener('fullscreenchange', handleFullscreenChange);
      return () => document.removeEventListener('fullscreenchange', handleFullscreenChange);
  }, []);

  const triggerPageToast = useCallback(() => {
      setShowPageToast(true);
      if (hideToastTimeout.current) clearTimeout(hideToastTimeout.current);
      hideToastTimeout.current = setTimeout(() => setShowPageToast(false), 1500);
  }, []);

  const nextPage = useCallback(() => {
    setShowUI(false);
    const step = getStep();
    if (currentIndex < pages.length - step) {
        setCurrentIndex(prev => prev + step);
        triggerPageToast();
    } else if (currentIndex < pages.length - 1) {
        setCurrentIndex(pages.length - 1);
        triggerPageToast();
    } else if (nextIssue) {
        // Force sync the current issue as 100% complete before moving on
        if (settings.autoMarkRead) fetch('/api/progress', {
            method: 'POST',
            headers: getAuthHeaders(),
            body: JSON.stringify({
                filePath,
                currentPage: pages.length,
                totalPages: pages.length
            })
        }).catch(() => {});

        const skipped = nextIssue.list?.skipped ?? 0;
        toast(nextIssue.list
            ? { title: `Next in ${nextIssue.list.name}`, description: `${nextIssue.name}${skipped > 0 ? ` (skipped ${skipped} not in your library)` : ''}` }
            : { title: "Loading Next Issue...", description: nextIssue.name });
        // replace, not push: Close still goes Back to wherever the reading started (a series page, or the list).
        router.replace(nextIssue.href);
    }
  }, [currentIndex, pages.length, nextIssue, router, toast, getStep, triggerPageToast, filePath, getAuthHeaders, settings.autoMarkRead]);

  const prevPage = useCallback(() => {
    setShowUI(false);
    if (currentIndex > 0) {
        let step = (settings.pageLayout === 'double') ? 2 : (settings.pageLayout === 'double-no-cover' && currentIndex === 1) ? 1 : 2;
        if (settings.pageLayout === 'single') step = 1;
        setCurrentIndex(prev => Math.max(0, prev - step));
        triggerPageToast();
    }
  }, [currentIndex, settings.pageLayout, triggerPageToast]);

  const toggleReadStatus = async () => {
      const newStatus = !isMarkedRead;
      setIsMarkedRead(newStatus);
      // Fork: unmarked on (or near) the last page — the page sync would mark it read again 1.5 s later
      unmarkedAtPage.current = newStatus ? null : currentIndex;
      syncedPageRef.current = currentIndex; // #270: Close mustn't overwrite the mark with the page on screen
      await fetch('/api/progress', {
          method: 'POST',
          headers: getAuthHeaders(),
          body: JSON.stringify({ filePath, currentPage: newStatus ? pages.length : 0, totalPages: pages.length })
      });
      toast({ title: newStatus ? "Marked as Read" : "Marked as Unread" });
  };

  // Fork: webtoon mode never moved currentIndex, so nothing was saved (resume page, read status, reading
  // time). The page reaching the top third of the screen is now the current page. On open, jump to the
  // saved page first and only then start watching, or page 1 at the top would overwrite the progress.
  const webtoonRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
      const root = webtoonRef.current;
      if (settings.readingMode !== 'webtoon' || !root || loading || !isReadyToSync || pages.length === 0) return;
      root.querySelector(`[data-page="${currentIndexRef.current}"]`)?.scrollIntoView({ block: 'start' });
      let obs: IntersectionObserver | null = null;
      const t = setTimeout(() => {
          obs = new IntersectionObserver(entries => {
              for (const e of entries) {
                  // an image not loaded yet has no height: never count it (they all sit at the top)
                  if (e.isIntersecting && e.boundingClientRect.height > 100) setCurrentIndex(Number((e.target as HTMLElement).dataset.page));
              }
          }, { root, rootMargin: '0px 0px -66% 0px' });
          root.querySelectorAll('[data-page]').forEach(el => obs!.observe(el));
      }, 400);
      return () => { clearTimeout(t); obs?.disconnect(); };
      // eslint-disable-next-line react-hooks/exhaustive-deps -- once per opened issue / mode, not per page turn
  }, [settings.readingMode, loading, isReadyToSync, pages]);

  // Fork: end-of-issue buttons (webtoon): mark read, then the next issue or back to the series
  const finishIssue = async (goNext: boolean) => {
      if (!isMarkedRead) {
          setIsMarkedRead(true);
          await fetch('/api/progress', { method: 'POST', headers: getAuthHeaders(), body: JSON.stringify({ filePath, currentPage: pages.length, totalPages: pages.length }) });
      }
      if (goNext && nextIssue) router.replace(nextIssue.href);
      else handleReaderClose();
  };

  // Fork (Batcave "Infinite"): reaching the end of the issue opens the next one
  const endRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
      const el = endRef.current;
      if (!el || !settings.infinite || settings.readingMode !== 'webtoon' || !nextIssue || loading) return;
      const obs = new IntersectionObserver(([e]) => {
          if (!e.isIntersecting) return;
          obs.disconnect();
          if (settings.autoMarkRead) finishIssue(true); else router.replace(nextIssue.href);
      });
      const t = setTimeout(() => obs.observe(el), 1500);  // not while the pages are still loading in at the top
      return () => { clearTimeout(t); obs.disconnect(); };
      // eslint-disable-next-line react-hooks/exhaustive-deps -- finishIssue/nextIssueHref read current state
  }, [settings.infinite, settings.readingMode, settings.autoMarkRead, nextIssue, loading]);

  // NATIVE TOUCH GESTURE LOGIC
  const handleTouchStart = (e: React.TouchEvent) => {
      if (e.touches.length > 1) return; // multi-touch is a pinch (handled natively), not a swipe
      touchStartX.current = e.changedTouches[0].screenX;
      touchStartY.current = e.changedTouches[0].screenY;
      touchEndX.current = e.changedTouches[0].screenX;
      touchEndY.current = e.changedTouches[0].screenY;
  };

  const handleTouchMove = (e: React.TouchEvent) => {
      touchEndX.current = e.changedTouches[0].screenX;
      touchEndY.current = e.changedTouches[0].screenY;
  };

  const handleTouchEnd = () => {
      if (multiTouchRef.current) return; // a pinch just ended — don't treat it as a swipe
      if (zoomLevel !== 100 || settings.readingMode === 'webtoon') return;

      const deltaX = touchEndX.current - touchStartX.current;
      const deltaY = touchEndY.current - touchStartY.current;

      if (Math.abs(deltaX) > 50 && Math.abs(deltaX) > Math.abs(deltaY) * 1.5) {
          if (deltaX > 0) {
              if (settings.readingMode === 'rtl') nextPage(); else prevPage();
          } else {
              if (settings.readingMode === 'rtl') prevPage(); else nextPage();
          }
      }
  };

  // Keep a ref copy of the zoom level so the native pinch listener reads the latest value without re-binding.
  useEffect(() => { zoomRef.current = zoomLevel; }, [zoomLevel]);

  // Two-finger pinch-to-zoom on touch devices. Uses native non-passive listeners so preventDefault can
  // stop the container scrolling/native-gesturing mid-pinch (the app disables browser pinch globally via
  // the viewport meta, so the reader supplies its own). Single-finger pan/scroll + swipe are untouched.
  useEffect(() => {
      const el = scrollRef.current;
      if (!el || loading || settings.readingMode === 'webtoon') return;

      const distance = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);

      const onStart = (e: TouchEvent) => {
          if (e.touches.length === 2) {
              multiTouchRef.current = true;
              pinchRef.current = { active: true, startDist: distance(e.touches) || 1, startZoom: zoomRef.current };
          }
      };
      const onMove = (e: TouchEvent) => {
          if (pinchRef.current.active && e.touches.length === 2) {
              e.preventDefault();
              const ratio = distance(e.touches) / pinchRef.current.startDist;
              setZoomLevel(Math.min(300, Math.max(50, Math.round(pinchRef.current.startZoom * ratio))));
          }
      };
      const onEnd = (e: TouchEvent) => {
          if (e.touches.length < 2) pinchRef.current.active = false;
          // Reset the multi-touch flag only after the event settles, so the React touchend handler
          // (swipe detection) still sees it was a pinch and skips the page turn.
          if (e.touches.length === 0) setTimeout(() => { multiTouchRef.current = false; }, 0);
      };

      el.addEventListener('touchstart', onStart, { passive: false });
      el.addEventListener('touchmove', onMove, { passive: false });
      el.addEventListener('touchend', onEnd);
      el.addEventListener('touchcancel', onEnd);
      return () => {
          el.removeEventListener('touchstart', onStart);
          el.removeEventListener('touchmove', onMove);
          el.removeEventListener('touchend', onEnd);
          el.removeEventListener('touchcancel', onEnd);
      };
  }, [loading, settings.readingMode]);


  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (editing) return;
      if (panelView && settings.readingMode !== 'webtoon' && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) return;  // PanelView turns
      if (e.key === 'ArrowRight') { if (settings.readingMode === 'rtl') prevPage(); else nextPage(); }
      if (e.key === 'ArrowLeft') { if (settings.readingMode === 'rtl') nextPage(); else prevPage(); }
      if ((e.key === 'a' || e.key === 'A') && !e.metaKey && !e.ctrlKey && settings.readingMode === 'webtoon') setAutoScroll(v => v === 'off' ? 'on' : 'off');
      if (e.key === ' ' && autoScroll !== 'off') { e.preventDefault(); setAutoScroll(v => v === 'on' ? 'paused' : 'on'); }
      if (e.key === 'Escape') { if (soundOpen) { setSoundOpen(false); return; } if (autoScroll !== 'off' && !settingsOpen) { setAutoScroll('off'); return; } if (settingsOpen) { setSettingsOpen(false); return; } if (tocOpen) { setTocOpen(false); return; } if (isFullscreen) document.exitFullscreen(); else handleReaderClose(); }
      if (e.key === '=' || e.key === '+') setZoomLevel(z => Math.min(z + 10, 300));
      if (e.key === '-') setZoomLevel(z => Math.max(z - 10, 50));
      if (e.key === 'z' || e.key === 'Z') zHeld.current = true;
    };
    const handleKeyUp = (e: KeyboardEvent) => { if (e.key === 'z' || e.key === 'Z') { zHeld.current = false; setLens(null); } };
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    return () => { window.removeEventListener('keydown', handleKeyDown); window.removeEventListener('keyup', handleKeyUp); };
  }, [nextPage, prevPage, router, settings.readingMode, isFullscreen, handleReaderClose, panelView, settingsOpen, tocOpen, soundOpen, autoScroll, editing]);

  const handleMouseDown = (e: React.MouseEvent) => {
      if (zoomLevel === 100) return;
      setIsDragging(true);
      if (scrollRef.current) {
          setDragStart({ x: e.pageX, y: e.pageY, scrollLeft: scrollRef.current.scrollLeft, scrollTop: scrollRef.current.scrollTop });
      }
  };

  const handleMouseMove = (e: React.MouseEvent) => {
      if (!isDragging || !scrollRef.current) return;
      e.preventDefault(); 
      const dx = e.pageX - dragStart.x;
      const dy = e.pageY - dragStart.y;
      scrollRef.current.scrollLeft = dragStart.scrollLeft - dx;
      scrollRef.current.scrollTop = dragStart.scrollTop - dy;
  };

  const handleMouseUp = () => setIsDragging(false);

  // Fork: the same three tap zones in every mode: left back, middle shows or hides the bar, right forward (mirrored
  // for RTL). "Forward only" turns forward on both sides. A zoomed page pans, so there a tap anywhere is the bar.
  const zoneOf = (e: React.MouseEvent) => e.clientX < window.innerWidth * 0.3 ? 'left' : e.clientX > window.innerWidth * 0.7 ? 'right' : 'middle';
  const handleClickCanvas = (e: React.MouseEvent) => {
      const zone = zoneOf(e);
      if (zoomLevel !== 100) { if (Math.hypot(e.pageX - dragStart.x, e.pageY - dragStart.y) < 6) setShowUI(v => !v); return; }
      if (zone === 'middle') setShowUI(v => !v);
      else if (settings.clickNav === 'both' && (zone === 'left') !== (settings.readingMode === 'rtl')) prevPage();
      else nextPage();
  };

  // Scrolling down puts the bar away, scrolling up brings it back
  const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
      const y = e.currentTarget.scrollTop, before = lastScrollY.current;
      if (Math.abs(y - before) < 8) return;
      lastScrollY.current = y;
      setShowUI(y < before);
  };

  // Scroll mode: a tap at the side scrolls most of a screen
  const handleWebTap = (e: React.MouseEvent<HTMLDivElement>) => {
      if ((e.target as HTMLElement).closest('button')) return;
      if (autoScroll !== 'off') { setAutoScroll(autoScroll === 'on' ? 'paused' : 'on'); setShowUI(autoScroll === 'on'); return; }
      const zone = zoneOf(e), el = e.currentTarget;
      if (zone === 'middle') return setShowUI(v => !v);
      el.scrollBy({ top: el.clientHeight * TAP_SCROLL * (zone === 'left' && settings.clickNav === 'both' ? -1 : 1), behavior: 'smooth' });
  };

  // Magnifier: follows the mouse while it is on, or while Z is held
  const handleLens = (e: React.PointerEvent) => {
      if (e.pointerType !== 'mouse' || !(settings.magnifier || zHeld.current)) return;
      const img = (e.target as HTMLElement).closest('img');
      if (!img) { setLens(null); return; }
      const r = img.getBoundingClientRect(), zoom = Number(settings.lensZoom), size = LENS_SIZES[settings.lensSize];
      const w = settings.lensShape === 'rect' ? size * 1.6 : size;
      setLens({ x: e.clientX, y: e.clientY, src: img.currentSrc || img.src, w: r.width * zoom, h: r.height * zoom,
          bx: w / 2 - (e.clientX - r.left) * zoom, by: size / 2 - (e.clientY - r.top) * zoom });
  };

  // Auto-scroll (Scroll mode): a tap or Space pauses it and goes on, Escape ends it
  const scrolling = autoScroll === 'on' && settings.readingMode === 'webtoon' && !settingsOpen && !soundOpen && !tocOpen;
  useEffect(() => {
      const el = webtoonRef.current;
      if (!scrolling || !el) return;
      let y = el.scrollTop, last = performance.now(), frame = 0;
      const step = (now: number) => {
          if (Math.abs(el.scrollTop - y) > 2) y = el.scrollTop;  // scrolled by hand in between
          y += settings.scrollSpeed * AUTO_SCROLL * Math.min(now - last, 100) / 1000;  // a hidden tab gets no frames: do not jump
          last = now;
          el.scrollTop = y;
          frame = requestAnimationFrame(step);
      };
      frame = requestAnimationFrame(step);
      return () => cancelAnimationFrame(frame);
  }, [scrolling, settings.scrollSpeed, loading]);

  if (error) return <div className="p-10 text-center text-red-500 font-bold">Error: {error}</div>;
  if (loading) return <div className="flex h-screen w-screen items-center justify-center bg-black"><Loader2 className="w-10 h-10 animate-spin text-white" /></div>;

  const isWeb = settings.readingMode === 'webtoon';
  const mode = isWeb ? 'scroll' : panelView ? 'panels' : settings.pageLayout === 'single' ? 'paginated' : 'spread';
  const setMode = (m: string) => {
      if ((m === 'panels') !== panelView) togglePanelView();
      setSettings(s => ({ ...s,
          readingMode: m === 'scroll' ? 'webtoon' : s.readingMode === 'webtoon' ? 'ltr' : s.readingMode,
          pageLayout: m === 'spread' ? 'double-no-cover' : m === 'paginated' ? 'single' : s.pageLayout }));
      setAutoScroll('off');
  };
  const set = <K extends keyof typeof settings>(k: K, v: (typeof settings)[K]) => setSettings(s => ({ ...s, [k]: v }));
  const fixPanels = () => { setSettingsOpen(false); setShowUI(false); setHoverTop(false); setEditing(true); };
  const barVisible = !editing && (settingsOpen || soundOpen || tocOpen || hoverTop || showUI);
  const hideCursor = isIdle && !barVisible;
  const isZoomed = zoomLevel !== 100;
  const isDouble = !isWeb && (settings.pageLayout === 'double' || (settings.pageLayout === 'double-no-cover' && currentIndex !== 0));
  const filter = settings.brightness !== 100 ? `brightness(${settings.brightness}%)` : undefined;

  // Image width (Batcave): Auto = the page up to the screen width, Manual = exactly N px, At Least = N px or
  // wider up to the screen, Fit Height = the whole page on screen. Zoom (pinch, +/-) scales on top.
  const widthStyle = (share: number): React.CSSProperties => {
      if (settings.imageWidth === 'manual') return { width: settings.widthPx * zoomLevel / 100 / share, maxWidth: 'none' };
      if (isZoomed) return { width: `${zoomLevel / share}vw`, maxWidth: 'none' };
      if (settings.imageWidth === 'at-least') return { minWidth: `min(${settings.widthPx / share}px, ${100 / share}%)`, maxWidth: `${100 / share}%` };
      if (settings.imageWidth === 'fit-height') return { height: '100dvh', width: 'auto', maxWidth: `${100 / share}%`, objectFit: 'contain' };
      return { maxWidth: `${100 / share}%` };
  };
  const pageStyle = { ...widthStyle(isDouble ? 2 : 1), filter };
  const wide = isZoomed || settings.imageWidth === 'manual';  // may be wider than the screen: scroll sideways
  const jumpTo = (i: number) => {
      setTocOpen(false);
      if (isWeb) webtoonRef.current?.querySelector(`[data-page="${i}"]`)?.scrollIntoView();
      else setCurrentIndex(i);
  };

  return (
    <div className={`relative h-screen w-screen bg-black overflow-hidden flex flex-col items-center justify-center select-none ${hideCursor ? 'cursor-none' : ''}`}>

      {/* The mouse at the top edge, or a tap there, brings the bar back. Touch only taps: the hover a tap leaves behind would hold the bar open */}
      <div data-testid="bar-edge" className="absolute top-0 left-0 w-full h-5 pointer-coarse:h-14 z-40" onPointerEnter={e => { if (e.pointerType === 'mouse') setHoverTop(true); }} onPointerLeave={() => setHoverTop(false)} onClick={() => setShowUI(true)} />

      {/* TOP BAR (Batcave): back + series · table of contents · tools */}
      <header
        className={`fixed top-0 inset-x-0 z-50 h-[54px] flex items-center gap-3 px-4 text-[13px] font-bold text-[#f2f2f7] bg-[rgba(30,30,30,0.72)] backdrop-blur-[12px] backdrop-saturate-[1.6] transition-transform duration-300 ${barVisible ? 'translate-y-0' : '-translate-y-full'}`}
        onPointerEnter={e => { if (e.pointerType === 'mouse') setHoverTop(true); }}
        onPointerLeave={() => setHoverTop(false)}
      >
        <button type="button" aria-label="Close" onClick={handleReaderClose} className="flex sm:flex-1 h-full items-center gap-2 min-w-0 text-left hover:opacity-80">
            <ChevronLeft className="w-5 h-5 shrink-0 text-[#ffa332]" strokeWidth={3} />
            <span className="truncate text-[15px] hidden sm:inline">{seriesName}</span>
        </button>

        <div className="flex flex-1 sm:flex-initial min-w-0 justify-between items-center h-[38px] sm:max-w-[34vw] rounded-[10px] bg-[rgba(118,118,128,0.24)] px-1">
            <button type="button" aria-label="Previous issue" title={prevIssue?.name} disabled={!prevIssue} onClick={() => prevIssue && router.replace(nextIssueHref(prevIssue))} className="p-1.5 text-[#ffa332] disabled:opacity-30">
                <ChevronLeft className="w-4 h-4" strokeWidth={3} />
            </button>
            <button type="button" onClick={() => setTocOpen(o => !o)} className="flex flex-col items-center min-w-0 px-2 leading-tight">
                <span className="text-[9px] font-semibold uppercase tracking-[0.77px] whitespace-nowrap text-[rgba(235,235,245,0.4)]">Table of contents</span>
                <span className="truncate max-w-full">{issueName}</span>
            </button>
            <button type="button" aria-label="Next issue" title={nextIssue?.name} disabled={!nextIssue} onClick={() => nextIssue && router.replace(nextIssue.href)} className="p-1.5 text-[#ffa332] disabled:opacity-30">
                <ChevronRight className="w-4 h-4" strokeWidth={3} />
            </button>
        </div>

        <nav className="flex sm:flex-1 items-center justify-end gap-3 xl:gap-5 min-w-0">
            <ToolBtn icon={<Check strokeWidth={3} />} label="Read" active={isMarkedRead} onClick={toggleReadStatus} />
            <ToolBtn icon={<PanelsTopLeft />} label="Panels" active={mode === 'panels'} onClick={() => mode === 'panels' ? togglePanelView() : setMode('panels')} title={mode === 'panels' ? "Read whole pages" : "Read panel by panel"} />
            {mode === 'panels' && canFix && <ToolBtn icon={<SquarePen />} label="Fix Panels" onClick={fixPanels} className="hidden sm:flex" />}
            <ToolBtn icon={<WandSparkles />} label="Sharpness" active={sharpen} onClick={() => set('sharpness', sharpen ? 'off' : 'on')} title={sharpen ? "Sharpness off" : "Sharpness on"} className="hidden sm:flex" />
            <ToolBtn icon={sound.playing ? <Volume2 /> : <VolumeX />} label="Sound" active={!!sound.playing} onClick={() => setSoundOpen(true)} title="Background sound" className="hidden sm:flex" />
            <ToolBtn icon={isFullscreen ? <Minimize /> : <Maximize />} onClick={toggleFullscreen} title="Fullscreen" className="hidden sm:flex" />
            <ToolBtn icon={<SettingsIcon />} label="Settings" onClick={() => setSettingsOpen(true)} />
        </nav>
      </header>

      {/* TABLE OF CONTENTS: the issue's pages (outside the header — its backdrop blur would trap position:fixed) */}
      {tocOpen && (
          <>
              <div className="fixed inset-0 z-[55]" onClick={() => setTocOpen(false)} />
              <div className="fixed top-[58px] left-1/2 -translate-x-1/2 z-[56] w-64 max-h-[60vh] overflow-y-auto rounded-xl p-1 bg-[rgba(28,28,30,0.95)] backdrop-blur-[16px] shadow-2xl">
                  {pages.map((_, i) => (
                      <button key={i} type="button" onClick={() => jumpTo(i)}
                          className={`w-full flex justify-between px-3 py-2 rounded-lg text-[13px] text-left ${i === currentIndex ? 'bg-[#ffa332] text-black font-semibold' : 'text-[rgba(235,235,245,0.87)] font-medium hover:bg-white/10'}`}>
                          <span>Page {i + 1} / {pages.length}</span>
                      </button>
                  ))}
              </div>
          </>
      )}

      {/* CANVAS */}
      {isWeb ? (
          <div ref={webtoonRef} onScroll={handleScroll} onClick={handleWebTap} onPointerMove={handleLens} onMouseLeave={() => setLens(null)}
              className={`absolute inset-0 z-10 overflow-auto touch-manipulation flex flex-col ${wide ? 'items-start' : 'items-center'}`}>
              {pages.map((p, i) => (
                  <img
                      key={p}
                      data-page={i}
                      src={getPageUrl(p)}
                      style={settings.imageWidth === 'auto' && !isZoomed ? { filter } : { ...widthStyle(1), filter }}
                      className={`${settings.imageWidth === 'auto' && !isZoomed ? 'w-full max-w-4xl' : ''} h-auto block m-0 p-0 [aspect-ratio:auto_2/3] ${wide ? 'mx-auto' : ''}`}
                      loading="lazy"
                      alt={`Page ${i + 1}`}
                  />
              ))}
              {pages.length > 0 && (
                  <div ref={endRef} className="w-full max-w-4xl mx-auto px-6 py-16 flex flex-col items-center gap-4 text-white">
                      <p className="text-sm uppercase tracking-widest text-white/60 font-bold">End of {issueName || 'issue'}</p>
                      {nextIssue && (
                          <button type="button" className="w-full max-w-md h-14 rounded-[10px] text-base font-semibold bg-[#ffa332] text-black shadow-[0_2px_8px_rgba(255,163,50,0.35)]" onClick={() => finishIssue(true)}>
                              {settings.infinite ? 'Loading next: ' : 'Finished · Next: '}{nextIssue.name}
                          </button>
                      )}
                      <button type="button" className="w-full max-w-md h-14 rounded-[10px] text-base font-semibold bg-[rgba(118,118,128,0.24)] text-[#f2f2f7]" onClick={() => finishIssue(false)}>
                          {isMarkedRead ? 'Back to series' : 'Mark as read & back to series'}
                      </button>
                      {isMarkedRead && (
                          <button type="button" className="h-12 text-white/70 hover:text-white" onClick={toggleReadStatus}>Mark as unread</button>
                      )}
                  </div>
              )}
          </div>
      ) : panelView && editing ? (
          <PanelEditor
              src={getPageUrl(pages[currentIndex])}
              panelsUrl={getPanelsUrl(pages[currentIndex], currentIndex)}
              onClose={saved => { if (saved) forgetSteps(getPanelsUrl(pages[currentIndex], currentIndex)); setPanelsFromEnd(false); setEditing(false); }}
          />
      ) : panelView ? (
          <PanelView
              key={getPanelsUrl(pages[currentIndex], currentIndex)}  // fresh state per page
              src={getPageUrl(pages[currentIndex])}
              panelsUrl={getPanelsUrl(pages[currentIndex], currentIndex)}
              nextPanelsUrls={pages.slice(currentIndex + 1, currentIndex + 3).map((p, k) => getPanelsUrl(p, currentIndex + 1 + k))}
              options={panelOptions}
              canSkip={currentIndex > 0 && currentIndex < pages.length - 1}
              pageLabel={`Page ${currentIndex + 1} / ${pages.length}`}
              rtl={settings.readingMode === 'rtl'}
              forwardOnly={settings.clickNav === 'forward'}
              enterAtEnd={panelsFromEnd}
              imgStyle={filter ? { filter } : undefined}
              onToggleUI={() => setShowUI(v => !v)}
              onStep={hideBar}
              onFound={found => setCanFix(!!found?.canFix)}
              // one page per step, also in double-page layout; past the last page nextPage() opens the next issue
              onNextPage={() => { hideBar(); setPanelsFromEnd(false); if (currentIndex < pages.length - 1) setCurrentIndex(currentIndex + 1); else nextPage(); }}
              onPrevPage={() => { hideBar(); if (currentIndex > 0) { setPanelsFromEnd(true); setCurrentIndex(currentIndex - 1); } }}
          />
      ) : (
          <div
              ref={scrollRef}
              onScroll={handleScroll}
              className={`absolute inset-0 z-10 overflow-auto ${isZoomed ? 'cursor-grab active:cursor-grabbing' : ''}`}
              onMouseDown={isZoomed ? handleMouseDown : undefined}
              onMouseMove={isZoomed ? handleMouseMove : undefined}
              onPointerMove={handleLens}
              onMouseUp={isZoomed ? handleMouseUp : undefined}
              onMouseLeave={() => { handleMouseUp(); setLens(null); }}
              onTouchStart={handleTouchStart}
              onTouchMove={handleTouchMove}
              onTouchEnd={handleTouchEnd}
          >
              <div
                  className={`flex min-h-full ${settings.readingMode === 'rtl' ? 'flex-row-reverse' : 'flex-row'} justify-center ${settings.imageWidth === 'fit-height' ? 'items-center' : 'items-start'} ${wide ? 'w-max min-w-full' : 'w-full'}`}
                  onClick={handleClickCanvas}
              >
                  <img
                      key={`p1-${currentIndex}`}
                      src={getPageUrl(pages[currentIndex])}
                      style={pageStyle}
                      className="block h-auto"
                      alt={`Page ${currentIndex + 1}`}
                      draggable={false}
                      onLoad={() => setPageLoadError(false)}
                      onError={() => setPageLoadError(true)}
                  />
                  {isDouble && currentIndex + 1 < pages.length && (
                      <img
                          key={`p2-${currentIndex + 1}`}
                          src={getPageUrl(pages[currentIndex + 1])}
                          style={pageStyle}
                          className="block h-auto"
                          alt={`Page ${currentIndex + 2}`}
                          draggable={false}
                      />
                  )}
              </div>

              {/* PAGE LOAD ERROR OVERLAY */}
              {pageLoadError && (
                  <div className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-4 bg-black/70 text-white p-6 text-center">
                      <p className="font-bold text-sm max-w-sm">This page couldn&apos;t be loaded — it may be missing or corrupt in the archive.</p>
                      {currentIndex < pages.length - 1 && (
                          <button type="button" className="h-10 px-4 rounded-[10px] bg-[#ffa332] text-black font-semibold" onClick={() => nextPage()}>Skip Page</button>
                      )}
                  </div>
              )}
          </div>
      )}

      {/* MAGNIFIER */}
      {lens && (() => {
          const height = LENS_SIZES[settings.lensSize], rect = settings.lensShape === 'rect', width = rect ? height * 1.6 : height;
          return <div className={`fixed z-[45] pointer-events-none border-2 border-white/80 shadow-2xl bg-no-repeat ${rect ? 'rounded-2xl' : 'rounded-full'}`}
              style={{ left: lens.x - width / 2, top: lens.y - height / 2, width, height, filter,
                  backgroundImage: `url("${lens.src}")`, backgroundSize: `${lens.w}px ${lens.h}px`, backgroundPosition: `${lens.bx}px ${lens.by}px` }} />;
      })()}

      {/* PAGE INDICATOR: with the bar, and briefly after each page turn */}
      {!isWeb && !panelView && (
          <div className={`fixed bottom-4 right-4 z-40 px-3 py-1.5 rounded-lg bg-[rgba(28,28,30,0.85)] backdrop-blur-[16px] text-[13px] font-bold text-[#f2f2f7] pointer-events-none transition-opacity duration-300 ${barVisible || showPageToast ? 'opacity-100' : 'opacity-0'}`}>
              Page {currentIndex + 1} / {pages.length}
          </div>
      )}

      {soundOpen && <SoundSheet sound={sound} onClose={() => setSoundOpen(false)} />}

      {/* SETTINGS (Batcave): the page at the top, the rest folded away with what is set in it */}
      {settingsOpen && (
          <Sheet title="Settings" onClose={() => setSettingsOpen(false)}
              footer={<button type="button" onClick={() => { setSettingsOpen(false); setTocOpen(true); }} className="flex-1 h-11 rounded-[10px] bg-white/[0.08] hover:bg-white/15 flex items-center justify-center gap-2"><List className="w-4 h-4" /> Table of Contents</button>}>
              <div className="p-4 space-y-3.5">
                  <Seg label="Reading Mode" value={mode} onChange={setMode} options={[['paginated', 'Page'], ['spread', 'Two Pages'], ['scroll', 'Scroll'], ['panels', 'Panels']]} />
                  {mode !== 'paginated' && (
                      <div className="rounded-[10px] bg-[#ffa332]/15 px-3 py-2 space-y-2">
                          {mode === 'spread' && <Seg inline label="Cover on Its Own" value={settings.pageLayout} onChange={v => set('pageLayout', v)} options={[['double-no-cover', 'Yes'], ['double', 'No']]} />}
                          {mode === 'scroll' && <Seg inline label="After the Last Page" value={settings.infinite ? 'next' : 'stop'} onChange={v => set('infinite', v === 'next')} options={[['stop', 'Stop'], ['next', 'Next Issue']]} />}
                          {mode === 'panels' && (
                              <>
                                  <Seg label="Zoom Into" value={panelOptions.bubbles ? 'bubbles' : 'panels'} onChange={v => setPanelOption('bubbles', v === 'bubbles')} options={[['bubbles', 'Panels and Bubbles'], ['panels', 'Panels Only']]} />
                                  <Seg label="Large Panels" value={panelOptions.big} onChange={v => setPanelOption('big', v)} options={[['fit', 'Whole'], ['large', 'Larger'], ['width', 'Full Width']]} />
                                  <Seg label="Show the Whole Page" value={panelOptions.page} onChange={v => setPanelOption('page', v)} options={[['start', 'First'], ['end', 'Last'], ['both', 'Both'], ['never', 'Never']]} />
                                  <Seg label="Covers, Ads and Credits" value={panelOptions.extras} onChange={v => setPanelOption('extras', v)} options={[['show', 'Show Once'], ['skip', 'Skip']]} />
                                  {canFix && <button type="button" onClick={fixPanels} className="w-full h-11 rounded-[10px] bg-white/[0.08] hover:bg-white/15 flex items-center justify-center gap-2"><SquarePen className="w-4 h-4" /> Fix Panels on This Page</button>}
                              </>
                          )}
                      </div>
                  )}
                  {mode !== 'panels' && <Seg label="Image Width" value={settings.imageWidth} onChange={v => set('imageWidth', v)} options={[['auto', 'Auto'], ['manual', 'Manual'], ['at-least', 'At Least'], ['fit-height', 'Fit Height']]} />}
                  {mode !== 'panels' && (settings.imageWidth === 'manual' || settings.imageWidth === 'at-least') && (
                      <Stepper label={`${settings.widthPx}px`} less="Narrower" more="Wider" onLess={() => set('widthPx', Math.max(300, settings.widthPx - 50))} onMore={() => set('widthPx', Math.min(4000, settings.widthPx + 50))} />
                  )}
                  <Slider label="Brightness" min={30} max={100} step={5} value={Math.min(settings.brightness, 100)} onChange={v => set('brightness', v)} />
                  <Seg label="Page Sharpness" value={settings.sharpness} onChange={v => set('sharpness', v)} options={[['auto', 'Auto'], ['on', 'On'], ['off', 'Off']]} />
              </div>

              <Group title="Reading Tools" open={openGroup === 'tools'} onToggle={() => setOpenGroup(g => g === 'tools' ? null : 'tools')}
                  summary={[`Sound ${sound.playing ? SOUNDS[sound.playing] : 'Off'}`, ...(isWeb ? [`Auto-Scroll ${autoScroll === 'off' ? 'Off' : 'On'}`] : []), `Crop ${settings.cropMargins ? 'On' : 'Off'}`].join(' · ')}>
                  <Seg inline label="Sound" value={sound.playing ? 'on' : 'off'} onChange={v => { if (v === 'off') sound.stop(); else if (v === 'on') sound.play(sound.last); else { setSettingsOpen(false); setSoundOpen(true); } }} options={[['off', 'Off'], ['on', 'On'], ['choose', 'Choose…']]} />
                  {isWeb && (
                      <>
                          <Seg inline label="Auto-Scroll" hint="A" value={autoScroll === 'off' ? 'off' : 'on'} onChange={v => { setAutoScroll(v === 'on' ? 'on' : 'off'); if (v === 'on') { setSettingsOpen(false); setShowUI(false); } }} options={[['on', 'On'], ['off', 'Off']]} />
                          <Stepper label={`Speed ${settings.scrollSpeed} / 10`} less="Slower" more="Faster" onLess={() => set('scrollSpeed', Math.max(1, settings.scrollSpeed - 1))} onMore={() => set('scrollSpeed', Math.min(10, settings.scrollSpeed + 1))} />
                      </>
                  )}
                  <Seg inline label="Crop White Margins" value={settings.cropMargins ? 'on' : 'off'} onChange={v => set('cropMargins', v === 'on')} options={[['on', 'On'], ['off', 'Off']]} />
                  {/* follows the mouse, so there is nothing to offer on a touch screen */}
                  {mode !== 'panels' && (
                      <div className="space-y-2 pointer-coarse:hidden">
                          <Seg inline label="Magnifier" hint="hold Z" value={settings.magnifier ? 'on' : 'off'} onChange={v => { set('magnifier', v === 'on'); setLens(null); }} options={[['on', 'On'], ['off', 'Off']]} />
                          {settings.magnifier && (
                              <>
                                  <Seg label="Zoom" value={settings.lensZoom} onChange={v => set('lensZoom', v)} options={[['1.5', '1.5×'], ['2', '2×'], ['2.5', '2.5×'], ['3', '3×'], ['4', '4×']]} />
                                  <Seg inline label="Size" value={settings.lensSize} onChange={v => set('lensSize', v)} options={[['s', 'S'], ['m', 'M'], ['l', 'L']]} />
                                  <Seg inline label="Shape" value={settings.lensShape} onChange={v => set('lensShape', v)} options={[['circle', 'Circle'], ['rect', 'Rectangle']]} />
                              </>
                          )}
                      </div>
                  )}
              </Group>

              <Group title="Navigation & Progress" open={openGroup === 'nav'} onToggle={() => setOpenGroup(g => g === 'nav' ? null : 'nav')}
                  summary={[settings.clickNav === 'both' ? 'Tap Both' : 'Tap Forward', settings.autoMarkRead && 'Auto-Read', settings.autoBookmark && 'Auto-Bookmark'].filter(Boolean).join(' · ')}>
                  <Seg inline label="Tap at the Side" value={settings.clickNav} onChange={v => set('clickNav', v)} options={[['both', 'Both Ways'], ['forward', 'Forward']]} />
                  {!isWeb && <Seg inline label="Direction" value={settings.readingMode} onChange={v => set('readingMode', v)} options={[['ltr', 'Left to Right'], ['rtl', 'Manga']]} />}
                  <Seg inline label="Mark as Read at the End" value={settings.autoMarkRead ? 'yes' : 'no'} onChange={v => set('autoMarkRead', v === 'yes')} options={[['yes', 'Yes'], ['no', 'No']]} />
                  <Seg inline label="Remember My Page" value={settings.autoBookmark ? 'yes' : 'no'} onChange={v => set('autoBookmark', v === 'yes')} options={[['yes', 'Yes'], ['no', 'No']]} />
              </Group>
          </Sheet>
      )}

    </div>
  )
}

export default function ReaderPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-black flex items-center justify-center text-white">Loading Reader...</div>}>
      <ReaderContent />
    </Suspense>
  )
}