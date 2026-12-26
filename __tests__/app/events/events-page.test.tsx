// @vitest-environment jsdom
import '@testing-library/jest-dom';
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

vi.mock('@/components/list-cards', async orig => ({ ...await orig() as object, ListCard: ({ list }: any) => <div>{list.name} {list.itemCount}</div> }));
vi.mock('@/components/event-timeline', () => ({ EventTimeline: () => null }));
vi.mock('@/components/follow', () => ({ FollowStar: () => null }));

import EventsPage from '@/app/events/page';

it('shows New & Ongoing, keeps lines behind their own chip and lists an event once (fork)', async () => {
    const l = (name: string, itemCount: number) => ({ id: `${name}${itemCount}`, name, itemCount, publisher: 'DC', category: 'Events', era: 'All In', eraStart: 2024 });
    global.fetch = vi.fn(async (url: any) => ({ ok: true, json: async () => String(url).includes('batcave')
        ? { fresh: ['Absolute Universe', 'DC K.O.', 'Not here yet'], lines: ['Absolute Universe'] }
        : [l('Absolute Universe (2024–2026)', 100), l('Absolute Universe', 148), l('DC K.O.', 40), l('Flashpoint', 66)] })) as any;
    render(<EventsPage />);
    const row = (await screen.findByText('New & Ongoing')).closest('section')!;
    expect(within(row).getAllByText(/\d+$/).map(e => e.textContent)).toEqual(['Absolute Universe 148', 'DC K.O. 40']);
    expect(screen.queryByText(/2024–2026/)).not.toBeInTheDocument();
    expect(screen.getAllByText('Absolute Universe 148')).toHaveLength(1);  // only in the row, not among the crossovers
    fireEvent.click(screen.getByRole('button', { name: /Lines & Universes/ }));
    expect(screen.queryByText('Flashpoint 66')).not.toBeInTheDocument();
    expect(screen.getByText('Absolute Universe 148')).toBeInTheDocument();
});
