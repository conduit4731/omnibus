// @vitest-environment jsdom
import '@testing-library/jest-dom';
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { it, expect, vi } from 'vitest';

const toast = vi.hoisted(() => vi.fn());
vi.mock('@/components/ui/use-toast', () => ({ useToast: () => ({ toast }) }));
import { FollowStar } from '@/components/follow';

it('keeps both of two quick stars, and says so when one could not be saved', async () => {
    let stored: string[] = [];
    let fail = false;
    // like the server: read, wait, write the whole list
    global.fetch = vi.fn(async (_url: string, init?: RequestInit) => {
        if (!init) return { ok: true, json: async () => ({ listIds: stored }) };
        if (fail) return { ok: false };
        const { listIds, favorite } = JSON.parse(String(init.body));
        const before = stored;
        await new Promise(r => setTimeout(r, 10));
        stored = [...before.filter(id => !listIds.includes(id)), ...(favorite ? listIds : [])];
        return { ok: true, json: async () => ({ listIds: stored }) };
    }) as unknown as typeof fetch;
    render(<><FollowStar listIds={['a']} name="A" /><FollowStar listIds={['b']} name="B" /></>);
    const a = await screen.findByLabelText('Follow A');
    const b = screen.getByLabelText('Follow B');
    fireEvent.click(a);
    fireEvent.click(b);
    await waitFor(() => expect(b).toHaveAttribute('aria-pressed', 'true'));
    expect(stored).toEqual(['a', 'b']);
    expect(toast).not.toHaveBeenCalled();

    fail = true;
    await waitFor(() => expect(a).toBeEnabled());
    fireEvent.click(a);
    await waitFor(() => expect(toast).toHaveBeenCalledOnce());
    expect(a).toHaveAttribute('aria-pressed', 'true');
});
