// @vitest-environment jsdom
// __tests__/app/reader/reader-ui.test.tsx
import '@testing-library/jest-dom';
import React from 'react';
import { render, screen, waitFor, fireEvent, cleanup } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import ReaderPage from '@/app/reader/page';
import { playSound, setSoundVolume, stopSound } from '@/lib/ambient';

// Mock hooks and routing
const backMock = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({
    useSearchParams: () => new URLSearchParams('?path=/comics/batman-001.cbz'),
    useRouter: () => ({ back: backMock, replace: vi.fn(), push: vi.fn() })
}));

vi.mock('@/components/ui/use-toast', () => ({
    useToast: () => ({ toast: vi.fn() })
}));

vi.mock('@/lib/ambient', async original => ({ ...await original<object>(), playSound: vi.fn(), stopSound: vi.fn(), setSoundVolume: vi.fn() }));

// Mock localforage to prevent indexedDB crash in JSDOM
vi.mock('localforage', () => ({
    default: { getItem: vi.fn(), setItem: vi.fn() }
}));

global.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as any;
window.HTMLElement.prototype.scrollIntoView = vi.fn();
window.HTMLElement.prototype.hasPointerCapture = vi.fn();
window.HTMLElement.prototype.releasePointerCapture = vi.fn();

describe('Component: Reader UI', () => {
    beforeEach(() => {

        // Mock API responses for pages and progress
        global.fetch = vi.fn().mockImplementation((url: string) => {
            if (url.includes('/api/reader/pages')) {
                return Promise.resolve({ ok: true, json: async () => ({ pages: ['page1.jpg', 'page2.jpg', 'page3.jpg'] }) });
            }
            if (url.includes('/api/progress')) {
                return Promise.resolve({ ok: true, json: async () => ({ currentPage: 0, isCompleted: false, bookmarks: [], issueId: 'issue-1' }) });
            }
            if (url.includes('/api/library/series')) {
                return Promise.resolve({ json: async () => ({ isManga: false, downloadedIssues: [] }) });
            }
            return Promise.resolve({ json: async () => ({}) });
        });
    });

    it('should render loading state initially', async () => {
        const { container } = render(<ReaderPage />);
        
        // Look for the loading spinner class
        expect(container.querySelector('.animate-spin')).toBeInTheDocument();

        // Wait for the component to finish loading to prevent act(...) warnings from background state updates
        await waitFor(() => {
            expect(screen.getByAltText(/^Page \d+$/)).toBeInTheDocument();
        });
    });

    it('should navigate pages on arrow key press and respect bounds', async () => {
        render(<ReaderPage />);

        // Wait for pages to load and the image to render
        await waitFor(() => {
            expect(screen.getByAltText(/^Page \d+$/)).toBeInTheDocument();
        });

        // Ensure we start on Page 1 (Using getAllByText because it exists in the toast AND scrubber)
        expect(screen.getAllByText(/Page 1/i).length).toBeGreaterThan(0);

        // Press Right Arrow to go to Page 2
        fireEvent.keyDown(window, { key: 'ArrowRight', code: 'ArrowRight' });
        await waitFor(() => {
            expect(screen.getAllByText(/Page 2/i).length).toBeGreaterThan(0);
        });

        // Press Left Arrow to go back to Page 1
        fireEvent.keyDown(window, { key: 'ArrowLeft', code: 'ArrowLeft' });
        await waitFor(() => {
            expect(screen.getAllByText(/Page 1/i).length).toBeGreaterThan(0);
        });

        // Press Left Arrow again (should NOT go out of bounds/negative)
        fireEvent.keyDown(window, { key: 'ArrowLeft', code: 'ArrowLeft' });
        await waitFor(() => {
            expect(screen.getAllByText(/Page 1/i).length).toBeGreaterThan(0);
        });
        
        // Press Right Arrow multiple times to hit the end (Page 3)
        fireEvent.keyDown(window, { key: 'ArrowRight', code: 'ArrowRight' });
        fireEvent.keyDown(window, { key: 'ArrowRight', code: 'ArrowRight' });

        await waitFor(() => {
            expect(screen.getAllByText(/Page 3/i).length).toBeGreaterThan(0);
        });
    });

    it('offers no bookmark, report, tags or offline buttons (fork)', async () => {
        render(<ReaderPage />);
        await waitFor(() => expect(screen.getByAltText(/^Page \d+$/)).toBeInTheDocument());
        for (const name of [/bookmark/i, /report|flag/i, /tags?\b/i, /offline/i]) expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: /^Close$/ }));
        await waitFor(() => expect(backMock).toHaveBeenCalled());
    });

    describe('top bar (fork)', () => {
        const shown = () => document.querySelector('.fixed.top-0.inset-x-0')!.className.includes('translate-y-0');
        const tap = (el: Element, x: number) => fireEvent.click(el, { clientX: x });
        const open = async () => {
            render(<ReaderPage />);
            const page = await screen.findByAltText(/^Page \d+$/);
            expect(shown()).toBe(true);                       // opening an issue shows what there is
            return page;
        };

        it('comes and goes with a tap in the middle; turning a page puts it away', async () => {
            const page = await open(), middle = window.innerWidth / 2;
            tap(page, middle); expect(shown()).toBe(false);
            tap(page, middle); expect(shown()).toBe(true);
            tap(page, window.innerWidth - 5);
            await screen.findByAltText('Page 2');
            expect(shown()).toBe(false);
        });

        it('a tap at the top edge brings it back; the hover a tap leaves behind does not hold it open', async () => {
            const page = await open(), edge = screen.getByTestId('bar-edge');
            tap(page, window.innerWidth / 2);
            fireEvent.pointerEnter(edge, { pointerType: 'touch' });
            expect(shown()).toBe(false);
            fireEvent.click(edge); expect(shown()).toBe(true);
            tap(page, window.innerWidth / 2); expect(shown()).toBe(false);
        });

        it('goes away on its own shortly after opening', async () => {
            await open();
            await waitFor(() => expect(shown()).toBe(false), { timeout: 4500 });
        });
    });

    describe('settings (fork)', () => {
        const open = async () => {
            localStorage.clear();
            render(<ReaderPage />);
            await screen.findByAltText(/^Page \d+$/);
            fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
        };
        const radio = (group: string, name: string) => screen.getByRole('radiogroup', { name: group }).querySelectorAll('button').values().find(b => b.textContent === name)!;
        const src = () => screen.getByAltText(/^Page \d+$/).getAttribute('src');

        it('offers under each reading mode only what belongs to it', async () => {
            await open();
            const shown = (name: string) => screen.queryByRole('radiogroup', { name }) !== null;
            const at = () => ['Cover on Its Own', 'After the Last Page', 'Zoom Into', 'Image Width'].filter(shown);
            expect(at()).toEqual(['Image Width']);
            fireEvent.click(radio('Reading Mode', 'Two Pages')); expect(at()).toEqual(['Cover on Its Own', 'Image Width']);
            fireEvent.click(radio('Reading Mode', 'Scroll')); expect(at()).toEqual(['After the Last Page', 'Image Width']);
            fireEvent.click(radio('Reading Mode', 'Panels')); expect(at()).toEqual(['Zoom Into']);
            expect(localStorage.getItem('omnibus-panels')).toBe('1');
            fireEvent.click(radio('Reading Mode', 'Page')); expect(at()).toEqual(['Image Width']);
            expect(localStorage.getItem('omnibus-panels')).toBe('0');
        });

        it('sharpness: automatic only where pages are enlarged (Panels), else as chosen', async () => {
            await open();
            expect(src()).not.toContain('sharp=');
            fireEvent.click(radio('Page Sharpness', 'On')); expect(src()).toContain('&sharp=true');
            fireEvent.click(radio('Page Sharpness', 'Auto')); expect(src()).not.toContain('sharp=');
            fireEvent.click(radio('Reading Mode', 'Panels'));
            expect(document.querySelector('img[src*="reader/image"]')!.getAttribute('src')).toContain('&sharp=true');
            fireEvent.click(radio('Reading Mode', 'Page'));
        });

        it('sound: picked by name, resumed with On, its volume kept; leaving the reader ends it', async () => {
            await open();
            fireEvent.click(screen.getByRole('button', { name: /Reading Tools/ }));
            fireEvent.click(radio('Sound', 'Choose…'));
            fireEvent.click(screen.getByRole('radio', { name: 'Sea' }));
            expect(playSound).toHaveBeenLastCalledWith('sea', 50);
            fireEvent.change(screen.getByLabelText('Volume'), { target: { value: '80' } });
            expect(setSoundVolume).toHaveBeenLastCalledWith(80);
            fireEvent.click(screen.getByRole('radio', { name: 'Off' }));
            fireEvent.click(screen.getByRole('button', { name: 'Done' }));
            fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
            fireEvent.click(radio('Sound', 'On'));
            expect(playSound).toHaveBeenLastCalledWith('sea', 80);
            expect(JSON.parse(localStorage.getItem('omnibus-reader-sound')!)).toEqual({ sound: 'sea', volume: 80 });
            vi.mocked(stopSound).mockClear();
            cleanup();
            expect(stopSound).toHaveBeenCalled();
        });
    });
});
