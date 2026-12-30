// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { PanelEditor } from '@/components/panel-editor';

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
            fireEvent.pointerDown(screen.getByTestId(id), { clientX: 0, clientY: 0 });
            fireEvent.pointerMove(page, { clientX: x, clientY: y });
            expect(screen.getByTestId('loupe')).toBeTruthy();
            fireEvent.pointerUp(page);
        };
        drag('corner-2', 995, 600);
        drag('corner-3', 400, 400);
        press('Undo');
        press('Save');
        await waitFor(() => expect(onClose).toHaveBeenCalledWith(true));
        expect(saved()).toEqual([[[0, 0], [1, 0], [1, 0.6], [0, 0.5]], [[0, 0.5], [1, 0.6], [1, 1], [0, 1]]]);
    });

    it('bends an edge, deletes a corner, adds and deletes panels', async () => {
        const { page } = await open();
        fireEvent.pointerDown(screen.getByRole('button', { name: 'Panel 1' }));
        fireEvent.pointerDown(screen.getByTestId('edge-1'), { clientX: 1000, clientY: 250 });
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
