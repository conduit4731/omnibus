// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useAutoRefresh } from '@/hooks/use-auto-refresh';

let state = 'visible';
beforeEach(() => { vi.useFakeTimers(); state = 'visible'; vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => state as DocumentVisibilityState); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

it('refreshes once a minute and once on returning, never in the background or after leaving (fork)', () => {
    const fn = vi.fn();
    const { unmount } = renderHook(() => useAutoRefresh(fn));
    vi.advanceTimersByTime(60_000);
    expect(fn).toHaveBeenCalledTimes(1);
    state = 'hidden';
    vi.advanceTimersByTime(180_000);
    expect(fn).toHaveBeenCalledTimes(1);
    state = 'visible';
    document.dispatchEvent(new Event('visibilitychange')); window.dispatchEvent(new Event('focus'));  // browsers send both
    expect(fn).toHaveBeenCalledTimes(2);
    unmount();
    vi.advanceTimersByTime(120_000);
    expect(fn).toHaveBeenCalledTimes(2);
});
