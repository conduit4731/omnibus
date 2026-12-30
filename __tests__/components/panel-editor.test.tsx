// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { PanelEditor } from '@/components/panel-editor';
import { dragged } from '@/lib/panel-edit';

const steps = [{ x: 0, y: 0, w: 1, h: 0.5 }, { x: 0.1, y: 0.1, w: 0.2, h: 0.1, text: 'scene' }, { x: 0, y: 0.5, w: 1, h: 0.5, poly: [[0, 0.5], [1, 0.6], [1, 1], [0, 1]] }];
let n = 0;
const reply = (body: object, ok = true) => ({ ok, json: async () => body });

describe('PanelEditor', () => {
    let put: Mock<(url: string, init?: RequestInit) => Promise<unknown>>;
    const saved = () => JSON.parse(put.mock.calls.at(-1)![1]!.body as string).panels;
    const open = async (found: object = { steps, extra: false }) => {
        put = vi.fn().mockResolvedValue(reply({ success: true }));
        vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => init?.method === 'PUT' ? put(url, init) : Promise.resolve(reply(found))));
        const onClose = vi.fn();
        render(<PanelEditor src="/p.webp" panelsUrl={`/api/reader/panels?e=${++n}`} onClose={onClose} />);
        const img = screen.getByAltText('The page');
        Object.defineProperties(img, { naturalWidth: { value: 1000 }, naturalHeight: { value: 1000 } });
        fireEvent.load(img);
        img.parentElement!.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1000, height: 1000 }) as DOMRect;
        await waitFor(() => expect(screen.getByRole('status').textContent).not.toContain('Looking'));
        return { onClose, page: img.parentElement! };
    };
    const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));

    beforeEach(() => {
        vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
        vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1000);
        vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(1000);
    });
    afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

    it('drags a corner to where the panel ends, snaps at the edge of the page, undoes, saves', async () => {
        const { onClose, page } = await open();
        expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', true);
        fireEvent.pointerDown(screen.getByRole('button', { name: 'Panel 1' }));
        const drag = (id: string, x: number, y: number) => {
            fireEvent.pointerDown(screen.getByTestId(id), { clientX: 500, clientY: 500 });
            fireEvent.pointerMove(page, { clientX: x, clientY: y });
            expect(screen.getByTestId('loupe')).toBeTruthy();
            fireEvent.pointerUp(page);
        };
        drag('corner-2', 495, 600);
        drag('corner-3', 900, 400);
        press('Undo');
        press('Save');
        await waitFor(() => expect(onClose).toHaveBeenCalledWith(true));
        expect(saved()).toEqual([[[0, 0], [1, 0], [1, 0.6], [0, 0.5]], [[0, 0.5], [1, 0.6], [1, 1], [0, 1]]]);
    });

    it('moves a whole panel in one go, pulls a side straight, stops at the edge of the page, leaves the panel alone on a tap', async () => {
        const { page } = await open({ steps: [{ x: 0.2, y: 0.2, w: 0.4, h: 0.2 }], extra: false });
        const drag = (el: Element, x: number, y: number) => {
            fireEvent.pointerDown(el, { clientX: 300, clientY: 300 }); fireEvent.pointerMove(page, { clientX: 300 + x / 2, clientY: 300 + y / 2 });
            fireEvent.pointerMove(page, { clientX: 300 + x, clientY: 300 + y }); fireEvent.pointerUp(page);
        };
        const box = () => screen.getByRole('button', { name: 'Panel 1' }).querySelector('polygon')!.getAttribute('points')!.split(' ').map(c => c.split(',').map(v => Math.round(+v)).join()).join(' ');
        const panel = () => screen.getByRole('button', { name: 'Panel 1' });
        drag(panel(), 2, 1);
        expect(box()).toBe('200,200 600,200 600,400 200,400');
        expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', true);
        drag(panel(), 100, 50);
        expect(box()).toBe('300,250 700,250 700,450 300,450');
        drag(screen.getByTestId('side-2'), 70, 100);  // the bottom: only down, not sideways
        expect(box()).toBe('300,250 700,250 700,550 300,550');
        drag(screen.getByTestId('side-1'), 295, 0);
        expect(box()).toBe('300,250 1000,250 1000,550 300,550');
        press('Undo');
        expect(box()).toBe('300,250 700,250 700,550 300,550');
        drag(panel(), -900, 900);  // keeps its size in the corner of the page
        expect(box()).toBe('0,700 400,700 400,1000 0,1000');
    });

    it('keeps the sides next to a pulled slanted side in their direction', () => {
        const round = (poly: number[][]) => poly.map(c => c.map(v => Math.round(v * 1000) / 1000));
        const slanted = [[0.1, 0.1], [0.5, 0.1], [0.4, 0.5], [0.1, 0.5]];
        const [, b, c] = round(dragged(slanted, { kind: 'side', i: 1 }, 100, 0, 1000, 1000));
        expect([b[1], c[1]]).toEqual([0.1, 0.5]);
        expect(b[0] - c[0]).toBeCloseTo(0.1);  // still as slanted
        expect(b[0]).toBeGreaterThan(0.57);
        // a corner in the middle of a straight side: its neighbour is parallel, the end goes straight out instead of far away
        expect(round(dragged([[0.1, 0.1], [0.3, 0.1], [0.5, 0.1], [0.5, 0.5], [0.1, 0.5]], { kind: 'side', i: 0 }, 0, -50, 1000, 1000)).slice(0, 3)).toEqual([[0.1, 0.05], [0.3, 0.05], [0.5, 0.1]]);
    });

    it('is not disturbed by a second finger', async () => {
        const { page } = await open({ steps: [{ x: 0.2, y: 0.2, w: 0.4, h: 0.2 }], extra: false });
        const panel = screen.getByRole('button', { name: 'Panel 1' }), at = (type: string, pointerId: number, clientX: number) => {
            const e = new MouseEvent(type, { bubbles: true, clientX, clientY: 300 });
            Object.defineProperty(e, 'pointerId', { value: pointerId });
            fireEvent(type === 'pointerdown' ? panel : page, e);
        };
        at('pointerdown', 1, 300); at('pointerdown', 2, 500); at('pointermove', 2, 900); at('pointerup', 2, 900); at('pointermove', 1, 400); at('pointerup', 1, 400); at('pointermove', 1, 800);
        press('Save');
        await waitFor(() => expect(put).toHaveBeenCalled());
        expect(saved()[0][0][0]).toBeCloseTo(0.3);
    });

    it('adds a corner where a side is tapped, deletes a corner, adds and deletes panels', async () => {
        const { page } = await open();
        fireEvent.pointerDown(screen.getByRole('button', { name: 'Panel 1' }));
        fireEvent.pointerDown(screen.getByTestId('side-1'), { clientX: 990, clientY: 250 });
        fireEvent.pointerUp(page);
        fireEvent.pointerDown(screen.getByTestId('corner-2'), { clientX: 1000, clientY: 250 });
        fireEvent.pointerMove(page, { clientX: 900, clientY: 250 });
        fireEvent.pointerUp(page);
        fireEvent.pointerDown(screen.getByTestId('corner-0')); fireEvent.pointerUp(page);
        press('Delete Corner');
        press('Add Panel');
        fireEvent.pointerDown(screen.getByRole('button', { name: 'Panel 2' }));
        press('Delete Panel');
        press('Save');
        await waitFor(() => expect(put).toHaveBeenCalled());
        expect(saved()).toEqual([[[1, 0], [0.9, 0.25], [1, 0.5], [0, 0.5]], [[0.3, 0.4], [0.7, 0.4], [0.7, 0.6], [0.3, 0.6]]]);
    });

    it('numbers the panels in the order they are tapped', async () => {
        await open();
        press('Number');
        fireEvent.pointerDown(screen.getByRole('button', { name: 'Panel 2' }));
        fireEvent.pointerDown(screen.getByRole('button', { name: 'Panel 2' }));  // twice counts once
        fireEvent.pointerDown(screen.getByRole('button', { name: 'Panel 1' }));
        press('Save');
        await waitFor(() => expect(put).toHaveBeenCalled());
        expect(saved()[0][1]).toEqual([1, 0.6]);
    });

    it('goes back to the detected panels only where there is a correction, and says why saving failed', async () => {
        await open();
        expect(screen.queryByRole('button', { name: 'Back to Automatic' })).toBeNull();
        cleanup();
        const { onClose } = await open({ steps, extra: false, fixed: true });
        put.mockResolvedValueOnce(reply({ error: 'Only an admin can fix panels.' }, false));
        press('Back to Automatic');
        await screen.findByText('Only an admin can fix panels.');
        expect(onClose).not.toHaveBeenCalled();
        press('Back to Automatic');
        await waitFor(() => expect(onClose).toHaveBeenCalledWith(true));
        expect(saved()).toBeNull();
    });
});
