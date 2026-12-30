// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PANEL_DEFAULTS, PanelView, walkOf } from '@/components/panel-view';

const steps = [{ x: 0, y: 0, w: 1, h: 0.5 }, { x: 0, y: 0.5, w: 1, h: 0.5 }];
let n = 0;
const view = (props = {}) => {
    const cb = { onNextPage: vi.fn(), onPrevPage: vi.fn(), onToggleUI: vi.fn(), onStep: vi.fn(), onFound: vi.fn() };
    render(<PanelView src="/p.webp" panelsUrl={`/api/reader/panels?t=${++n}`} nextPanelsUrls={[`/next-${n}`]} options={PANEL_DEFAULTS} canSkip pageLabel="Page 3 / 9" rtl={false} forwardOnly={false} enterAtEnd={false} {...cb} {...props} />);
    return cb;
};
const next = () => fireEvent.click(screen.getByLabelText('Forward'));

describe('PanelView', () => {
    beforeEach(() => { vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} }); });
    afterEach(cleanup);

    it('shows the page, then each panel, then turns the page; asks for the next page ahead', async () => {
        const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ steps, extra: false }) });
        vi.stubGlobal('fetch', fetchMock);
        const cb = view();
        await screen.findByText('Page 3 / 9 · 1/3');
        expect(fetchMock).toHaveBeenCalledWith(`/next-${n}`);
        next(); expect(screen.getByText('Page 3 / 9 · 2/3')).toBeTruthy();
        next(); expect(screen.getByText('Page 3 / 9 · 3/3')).toBeTruthy();
        expect(cb.onStep).toHaveBeenCalledTimes(2);
        expect(cb.onNextPage).not.toHaveBeenCalled();
        next(); expect(cb.onNextPage).toHaveBeenCalledTimes(1);
    });

    it('walks the page as chosen: whole page first, last, both or never; with or without the texts', () => {
        const [a, b] = steps, t = { x: 0.1, y: 0.1, w: 0.1, h: 0.05, text: 'scene' as const };
        const found = { steps: [a, t, b], extra: false }, full = { x: 0, y: 0, w: 1, h: 1 };
        const walk = (o: object, f = found) => walkOf(f, { ...PANEL_DEFAULTS, ...o });
        expect(walk({})).toEqual([full, a, t, b]);
        expect(walk({ page: 'end' })).toEqual([a, t, b, full]);
        expect(walk({ page: 'both' })).toEqual([full, a, t, b, full]);
        expect(walk({ page: 'never', bubbles: false })).toEqual([a, b]);
        expect(walk({}, { steps: [full, t], extra: false })).toEqual([full, t]);                  // a splash page only once
        expect(walk({ page: 'never' }, { steps: [a, b], extra: true })).toEqual([full]);           // a cover is never cut up
        expect(walk({ page: 'never', bubbles: false }, { steps: [t], extra: false })).toEqual([full]);
    });

    it('goes past covers, ads and credits in the reading direction if asked to, but never past the first or last page', async () => {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ steps, extra: true }) }));
        const options = { ...PANEL_DEFAULTS, extras: 'skip' as const };
        const on = view({ options });
        await vi.waitFor(() => expect(on.onNextPage).toHaveBeenCalledTimes(1));
        cleanup();
        const back = view({ options, enterAtEnd: true });
        await vi.waitFor(() => expect(back.onPrevPage).toHaveBeenCalledTimes(1));
        expect(back.onNextPage).not.toHaveBeenCalled();
        cleanup();
        for (const props of [{ options, canSkip: false }, {}]) {
            const stay = view(props);
            await screen.findByText('Page 3 / 9');
            expect(stay.onNextPage).not.toHaveBeenCalled();
            next(); expect(stay.onNextPage).toHaveBeenCalledTimes(1);
            cleanup();
        }
    });

    it('waits for the panels when "next" comes first, instead of skipping the page', async () => {
        let answer!: (r: unknown) => void;
        vi.stubGlobal('fetch', vi.fn(() => new Promise(r => { answer = r; })));
        const cb = view({ nextPanelsUrls: [] });
        next();
        expect(screen.getByText('Looking for panels…')).toBeTruthy();
        await act(async () => { answer({ ok: true, json: async () => ({ steps, extra: false }) }); });
        await screen.findByText('Page 3 / 9 · 2/3');
        expect(cb.onNextPage).not.toHaveBeenCalled();
    });

    it('starts on the last panel when coming back, and still turns pages when detection fails', async () => {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ steps, extra: false }) }));
        view({ enterAtEnd: true });
        await screen.findByText('Page 3 / 9 · 3/3');
        cleanup();
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false }));
        const cb = view();
        await screen.findByText('Panel detection is not available');
        next(); expect(cb.onNextPage).toHaveBeenCalledTimes(1);
    });
});
