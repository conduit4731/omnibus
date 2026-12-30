// @vitest-environment jsdom
import '@testing-library/jest-dom';
import React from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('@/components/list-cards', async orig => ({ ...await orig() as object, ListCard: ({ list }: any) => <div>{list.name} {list.itemCount}</div> }));
vi.mock('@/components/event-timeline', () => ({ EventTimeline: () => null }));
vi.mock('@/components/follow', () => ({ FollowStar: () => null, useFollowed: () => ['mine'] }));

import { EventsOverview } from '@/components/events-overview';

const l = (name: string, itemCount: number, more: object = {}) => ({ id: `${name}${itemCount}`, name, itemCount, publisher: 'DC', category: 'Events', era: 'All In', eraStart: 2024, ...more });
const open = (lists: object[], catalog = { fresh: [] as string[], lines: [] as string[] }) => {
    global.fetch = vi.fn(async () => ({ ok: true, json: async () => catalog })) as any;
    render(<EventsOverview lists={lists as any[]} action={<button>New</button>} />);
};
const menu = (name: string) => screen.getByRole('combobox', { name }) as HTMLSelectElement;
const options = (name: string) => [...menu(name).options].map(o => o.textContent);
const pick = (name: string, value: string) => fireEvent.change(menu(name), { target: { value } });
const search = (value: string) => fireEvent.change(screen.getByRole('searchbox'), { target: { value } });
const cards = () => screen.queryAllByRole('region').flatMap(r => within(r).getAllByText(/ \d+$/).map(e => e.textContent)).filter(t => !/^(Crossovers|Lines|Other)/.test(t!));
afterEach(cleanup);

it('shows every list from the start, by kind, an event once, characters not (fork)', async () => {
    open([l('Absolute Universe (2024–2026)', 100), l('Absolute Universe', 148), l('DC K.O.', 40), l('Flashpoint', 66),
        l('Teen Titans', 12, { id: 'mine', category: 'Teams' }), l('My Favorites', 3, { category: 'Lists' }), l('Batman no events', 900, { category: 'Characters' })],
        { fresh: ['Absolute Universe', 'DC K.O.', 'Not here yet'], lines: ['Absolute Universe'] });
    const row = (await screen.findByText('New & Ongoing')).closest('section')!;
    expect(within(row).getAllByText(/\d+$/).map(e => e.textContent)).toEqual(['Absolute Universe 148', 'DC K.O. 40']);
    expect(within(screen.getByText('Following').closest('section')!).getByText('Teen Titans 12')).toBeInTheDocument();
    expect(cards()).toEqual(['Flashpoint 66', 'DC K.O. 40', 'Absolute Universe 148', 'Teen Titans 12', 'My Favorites 3']);
    expect(screen.getByRole('status')).toHaveTextContent('5 lists');
    expect(options('Kind')).toEqual(['All kinds (5)', 'Crossovers (2)', 'Lines & Universes (1)', 'Other Lists (2)']);
    pick('Kind', 'Other Lists');
    expect(screen.queryByText('New & Ongoing')).not.toBeInTheDocument();
    expect(cards()).toEqual(['Teen Titans 12', 'My Favorites 3']);
    expect(screen.getByRole('button', { name: 'New' })).toBeInTheDocument();
});

it('finds the same lists by menu and by search, and every number follows the other filters (fork)', async () => {
    const sw = { publisher: 'Star Wars', era: 'Canon (Marvel)', eraStart: 2015 };
    open([l('Star Wars (Marvel)', 810, sw), l('Star Wars (Dark Horse)', 824, { ...sw, era: 'Legends (Dark Horse)', eraStart: 1991 }), l('Dark Droids', 29, sw), l('Starjammers', 9, { publisher: 'Marvel', era: 'Secret Wars' }), l('Flashpoint', 66), l('Trinity', 5)],
        { fresh: [], lines: ['Star Wars (Marvel)', 'Star Wars (Dark Horse)'] });
    await screen.findByRole('region', { name: 'Lines & Universes' });
    pick('Publisher', 'Star Wars');
    const byMenu = cards();
    expect(byMenu).toHaveLength(3);
    expect(options('Kind')).toEqual(['All kinds (3)', 'Crossovers (1)', 'Lines & Universes (2)']);
    expect(options('Era')).toEqual(['All eras (3)', 'Legends (Dark Horse) (1)', 'Canon (Marvel) (2)']);
    expect(options('Length')).toEqual(['Any length (3)', 'A few nights (1)', 'The big ones (2)']);
    expect(options('Publisher')).toEqual(['All publishers (6)', 'Star Wars (3)', 'DC (2)', 'Marvel (1)']);  // a menu does not count itself
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(screen.queryByRole('button', { name: 'Clear filters' })).not.toBeInTheDocument();
    search('star wars');
    expect(cards()).toEqual(byMenu);
    expect(options('Publisher')).toEqual(['All publishers (3)', 'Star Wars (3)']);
    search('wars canon');
    expect(screen.getByRole('status')).toHaveTextContent('2 lists');
    pick('Length', 'The big ones');
    expect(screen.getByRole('status')).toHaveTextContent('1 list');
    search('nothing like it');
    expect(screen.getByText('Nothing matches.')).toBeInTheDocument();
    expect(options('Length')).toEqual(['Any length (0)', 'The big ones (0)']);  // the picked one stays visible
});
