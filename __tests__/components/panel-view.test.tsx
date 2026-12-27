// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PanelView } from '@/components/panel-view';

const panels = [{ x: 0, y: 0, w: 1, h: 0.5 }, { x: 0, y: 0.5, w: 1, h: 0.5 }];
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
        const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ panels }) });
        vi.stubGlobal('fetch', fetchMock);
        const cb = view();
        await screen.findByText('Seite · 2 Panels');
        expect(fetchMock).toHaveBeenCalledWith(`/next-${n}`);
        next(); expect(screen.getByText('1/2')).toBeTruthy();
        next(); expect(screen.getByText('2/2')).toBeTruthy();
        expect(cb.onNextPage).not.toHaveBeenCalled();
        next(); expect(cb.onNextPage).toHaveBeenCalledTimes(1);
    });

    it('waits for the panels when "next" comes first, instead of skipping the page', async () => {
        let answer!: (r: unknown) => void;
        vi.stubGlobal('fetch', vi.fn(() => new Promise(r => { answer = r; })));
        const cb = view({ nextPanelsUrls: [] });
        next();
        expect(screen.getByText('Panels werden gesucht…')).toBeTruthy();
        await act(async () => { answer({ ok: true, json: async () => ({ panels }) }); });
        await screen.findByText('1/2');
        expect(cb.onNextPage).not.toHaveBeenCalled();
    });

    it('starts on the last panel when coming back, and still turns pages when detection fails', async () => {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ panels }) }));
        view({ enterAtEnd: true });
        await screen.findByText('2/2');
        cleanup();
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false }));
        const cb = view();
        await screen.findByText('Panel-Erkennung nicht erreichbar');
        next(); expect(cb.onNextPage).toHaveBeenCalledTimes(1);
    });
});
