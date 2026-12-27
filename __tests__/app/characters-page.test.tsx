// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

const nav = vi.hoisted(() => ({ c: '' }));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams({ c: nav.c }), useRouter: () => ({ push: vi.fn() }), usePathname: () => '/characters' }));
vi.mock('next-auth/react', () => ({ useSession: () => ({ data: { user: { role: 'ADMIN' } } }) }));
import CharactersPage from '@/app/characters/page';

afterEach(cleanup);
it('every related character is a link, and one without reading orders has a page of its own', async () => {
    vi.stubGlobal('IntersectionObserver', class { observe() {} disconnect() {} });
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
        if (url.includes('facts=1')) return { ok: true, json: async () => ({ facts: { realName: 'Alfred', aliases: [], deck: 'The butler.', description: '', firstAppearance: null, appearances: 5, powers: [], teams: [], creators: [],
            related: [{ name: 'Dick Grayson', image: null, page: 'Nightwing' }, { name: 'Lucius Fox', image: null }] } }) };
        return url.includes('/api/characters/info') ? { ok: false, json: async () => ({}) } : { ok: true, json: async () => [] };
    }));
    nav.c = 'DC:Alfred Pennyworth';
    render(<CharactersPage />);
    expect((await screen.findByRole('heading', { level: 1 })).textContent).toBe('Alfred Pennyworth');
    expect((await screen.findByText('Dick Grayson')).closest('a')?.getAttribute('href')).toBe('/characters?c=DC%3ANightwing');
    expect(screen.getByText('Lucius Fox').closest('a')?.getAttribute('href')).toBe('/characters?c=DC%3ALucius%20Fox');
    expect(screen.getByText('The butler.')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Add reading order/ })).toBeTruthy();
    expect(screen.queryByText('Reading orders')).toBeNull();
});
