// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PanelView } from '@/components/panel-view';

const steps = [{ x: 0, y: 0, w: 1, h: 0.5 }, { x: 0, y: 0.5, w: 1, h: 0.5 }];
let n = 0;
const view = (props = {}) => {
    const cb = { onNextPage: vi.fn(), onPrevPage: vi.fn(), onToggleUI: vi.fn() };
    render(<PanelView src="/p.webp" panelsUrl={`/api/reader/panels?t=${++n}`} nextPanelsUrls={[`/next-${n}`]} rtl={false} enterAtEnd={false} {...cb} {...props} />);
    return cb;
};
const next = () => fireEvent.click(screen.getByLabelText('Weiter'));

describe('PanelView', () => {
    beforeEach(() => { vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} }); });
    afterEach(cleanup);

    it('shows the page, then each panel, then turns the page; asks for the next page ahead', async () => {
        const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ steps }) });
        vi.stubGlobal('fetch', fetchMock);
        const cb = view();
        await screen.findByText('Seite · 2 Schritte');
        expect(fetchMock).toHaveBeenCalledWith(`/next-${n}`);
        next(); expect(screen.getByText('1/2')).toBeTruthy();
        next(); expect(screen.getByText('2/2')).toBeTruthy();
        expect(cb.onNextPage).not.toHaveBeenCalled();
        next(); expect(cb.onNextPage).toHaveBeenCalledTimes(1);
    });

    it('zooms into the texts of a scene only while the scene alone leaves them too small; loose texts always', async () => {
        // A phone, 390 × 800, and a page of 1000 × 1500: the wide scene shows it 556 px tall, the narrow one 1389 px
        vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(390);
        vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(800);
        const text = (kind: string) => ({ x: 0.1, y: 0.1, w: 0.1, h: 0.05, text: kind });
        const page = [{ x: 0, y: 0, w: 1, h: 0.5 }, text('scene'), { x: 0, y: 0.5, w: 0.4, h: 0.3 }, text('scene'), text('loose')];
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ steps: page }) }));
        const cb = view();
        const img = document.querySelector('img')!;
        Object.defineProperties(img, { naturalWidth: { value: 1000 }, naturalHeight: { value: 1500 } });
        fireEvent.load(img);
        await screen.findByText('Seite · 4 Schritte');
        for (const label of ['1/4', '2/4', '3/4', '4/4']) { next(); expect(screen.getByText(label)).toBeTruthy(); }
        next(); expect(cb.onNextPage).toHaveBeenCalledTimes(1);
        vi.restoreAllMocks();
    });

    it('waits for the panels when "next" comes first, instead of skipping the page', async () => {
        let answer!: (r: unknown) => void;
        vi.stubGlobal('fetch', vi.fn(() => new Promise(r => { answer = r; })));
        const cb = view({ nextPanelsUrls: [] });
        next();
        expect(screen.getByText('Panels werden gesucht…')).toBeTruthy();
        await act(async () => { answer({ ok: true, json: async () => ({ steps }) }); });
        await screen.findByText('1/2');
        expect(cb.onNextPage).not.toHaveBeenCalled();
    });

    it('starts on the last panel when coming back, and still turns pages when detection fails', async () => {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ steps }) }));
        view({ enterAtEnd: true });
        await screen.findByText('2/2');
        cleanup();
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false }));
        const cb = view();
        await screen.findByText('Panel-Erkennung nicht erreichbar');
        next(); expect(cb.onNextPage).toHaveBeenCalledTimes(1);
    });
});
