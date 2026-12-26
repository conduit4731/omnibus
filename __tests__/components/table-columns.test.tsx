// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { readFileSync } from 'fs';
import { ColumnChips, useHiddenColumns } from '@/components/table-columns';

function Demo() {
    const columns = useHiddenColumns('demo');
    return <><ColumnChips {...columns} cols={[['year', 'Year'], ['era', 'Era']]} /><div data-testid="t" data-hide={columns.hidden.join(' ')} /></>;
}

describe('table columns (fork)', () => {
    beforeEach(() => { localStorage.clear(); cleanup(); });
    it('a chip hides its column, brings it back, and the choice survives a reload', () => {
        const { unmount } = render(<Demo />);
        fireEvent.click(screen.getByRole('button', { name: 'Era' }));
        expect(screen.getByTestId('t').dataset.hide).toBe('era');
        unmount(); render(<Demo />);
        expect(screen.getByTestId('t').dataset.hide).toBe('era');
        fireEvent.click(screen.getByRole('button', { name: 'Era' }));
        expect(screen.getByTestId('t').dataset.hide).toBe('');
    });
    it('every column a chip names has its rule in globals.css', () => {
        const css = readFileSync('src/app/globals.css', 'utf8');
        for (const f of ['src/app/library/page.tsx', 'src/app/library/series/page.tsx', 'src/components/event-timeline.tsx'])
            for (const cols of readFileSync(f, 'utf8').match(/cols=\{\[\[.*?\]\]\}/g)!)
                for (const [, col] of cols.matchAll(/\["(\w+)", "/g)) expect(css, `${f}: ${col}`).toContain(`[data-hide~="${col}"] [data-col="${col}"]`);
    });
});
