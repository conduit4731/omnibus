// @vitest-environment jsdom
// Fork: the status chips on /batcave filter the queue.
import { describe, it, expect, beforeEach } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { ok, stubFetchRouter } from '../helpers/fetch';
import BatcavePage from '@/app/batcave/page';

const job = (id: string, series: string, status: string, newsId: number | null = null) => ({
    id, seriesId: series, series, seriesPath: `/c/${series}`, number: '1', isAnnual: false, newsId, status, message: null, updatedAt: '2026-12-30T12:00:00.000Z',
});

describe('Batcave queue page', () => {
    beforeEach(async () => {
        stubFetchRouter([['/api/batcave/status', () => ok({
            counts: { QUEUED: 1, NOT_FOUND: 2, DONE: 1 }, workerSeen: null,
            jobs: [job('a', 'Waiting', 'QUEUED'), job('b', 'Unknown', 'NOT_FOUND'), job('c', 'Linked', 'NOT_FOUND', 77)], recent: [job('d', 'Loaded', 'DONE')],
        })]]);
        await act(async () => { render(<BatcavePage />); });
    });
    const shown = () => ['Waiting', 'Unknown', 'Linked', 'Loaded'].filter(n => screen.queryByText(new RegExp(`^${n}`)));
    const chip = (name: RegExp) => screen.getByRole('button', { name });

    it('a chip shows only its status, a second press or "Alle" shows everything again', () => {
        expect(shown()).toEqual(['Waiting', 'Unknown', 'Linked', 'Loaded']);
        fireEvent.click(chip(/^Bei Batcave nicht gefunden/));
        expect(shown()).toEqual(['Unknown', 'Linked']);
        expect(chip(/^Bei Batcave nicht gefunden/).getAttribute('aria-pressed')).toBe('true');
        fireEvent.click(chip(/^Geladen\s*\d/));
        expect(shown()).toEqual(['Loaded']);
        fireEvent.click(chip(/^Geladen\s*\d/));
        expect(shown()).toHaveLength(4);
        fireEvent.click(chip(/^Fehler/));
        expect(shown()).toEqual([]);
        expect(screen.getByText('Hier ist gerade nichts.')).toBeTruthy();
        fireEvent.click(chip(/^Alle/));
        expect(shown()).toHaveLength(4);
    });

    it('says when the series is linked and only the issue is missing there', () => {
        expect(screen.getAllByRole('link', { name: 'Serie bei Batcave' }).map(a => a.getAttribute('href'))).toEqual(['https://batcave.biz/index.php?newsid=77']);
    });
});
