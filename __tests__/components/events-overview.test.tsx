// @vitest-environment jsdom
import '@testing-library/jest-dom';
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

vi.mock('@/components/list-cards', async orig => ({ ...await orig() as object, ListCard: ({ list }: any) => <div>{list.name} {list.itemCount}</div> }));
vi.mock('@/components/event-timeline', () => ({ EventTimeline: () => null }));
vi.mock('@/components/follow', () => ({ FollowStar: () => null, useFollowed: () => ['mine'] }));

import { EventsOverview } from '@/components/events-overview';

it('shows New & Ongoing, keeps lines behind their own chip and lists an event once (fork)', async () => {
    const l = (name: string, itemCount: number) => ({ id: `${name}${itemCount}`, name, itemCount, publisher: 'DC', category: 'Events', era: 'All In', eraStart: 2024 });
    global.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ fresh: ['Absolute Universe', 'DC K.O.', 'Not here yet'], lines: ['Absolute Universe'] }) })) as any;
    const lists = [l('Absolute Universe (2024–2026)', 100), l('Absolute Universe', 148), l('DC K.O.', 40), l('Flashpoint', 66),
        { ...l('Teen Titans', 12), id: 'mine', category: 'Teams' }, { ...l('My Favorites', 3), category: 'Lists' }, { ...l('Batman no events', 900), category: 'Characters' }] as any[];
    render(<EventsOverview lists={lists} action={<button>New</button>} />);
    const row = (await screen.findByText('New & Ongoing')).closest('section')!;
    expect(within(row).getAllByText(/\d+$/).map(e => e.textContent)).toEqual(['Absolute Universe 148', 'DC K.O. 40']);
    expect(screen.queryByText(/2024–2026/)).not.toBeInTheDocument();
    expect(screen.getAllByText('Absolute Universe 148')).toHaveLength(1);  // only in the row, not among the crossovers
    fireEvent.click(screen.getByRole('button', { name: /Lines & Universes/ }));
    expect(screen.queryByText('Flashpoint 66')).not.toBeInTheDocument();
    expect(screen.getByText('Absolute Universe 148')).toBeInTheDocument();

    // Every other list is on this page too: a followed one on top, the rest behind a chip, all of them in the search
    fireEvent.click(screen.getByRole('button', { name: /Lines & Universes/ }));
    const following = screen.getByText('Following').closest('section')!;
    expect(within(following).getByText('Teen Titans 12')).toBeInTheDocument();
    expect(screen.queryByText('My Favorites 3')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Other Lists/ }));
    expect(screen.getByText('My Favorites 3')).toBeInTheDocument();
    expect(screen.queryByText(/Batman no events/)).not.toBeInTheDocument();  // has its own page
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'flash' } });
    expect(screen.getByText('Flashpoint 66')).toBeInTheDocument();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'favor' } });
    expect(screen.getByText('My Favorites 3')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'New' })).toBeInTheDocument();
});
