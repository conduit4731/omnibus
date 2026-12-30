// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { playSound, setSoundVolume, SOUNDS, stopSound, type Sound } from '@/lib/ambient';

const param = () => ({ value: 1, setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn(), cancelScheduledValues: vi.fn() });
const live = new Set<object>();
const node = () => {
    const n: any = { gain: param(), frequency: param(), Q: param(), disconnect: vi.fn(), connect: vi.fn((to: any) => to), start: vi.fn(() => live.add(n)), stop: vi.fn(() => live.delete(n)) };
    return n;
};
const contexts: any[] = [];
class FakeContext {
    sampleRate = 200; currentTime = 0; state = 'running'; destination = {}; gains: any[] = [];
    constructor() { contexts.push(this); }
    createGain() { const g = node(); this.gains.push(g); return g; }
    createBiquadFilter = node; createBufferSource = node; createOscillator = node;
    createBuffer(_c: number, n: number) { const d = new Float32Array(n); return { getChannelData: () => d }; }
    resume = vi.fn(() => { this.state = 'running'; return Promise.resolve(); });
    suspend = vi.fn(() => { this.state = 'suspended'; return Promise.resolve(); });
}

describe('background sound', () => {
    beforeEach(() => { vi.useFakeTimers(); vi.stubGlobal('AudioContext', FakeContext); });
    afterEach(() => { stopSound(); vi.advanceTimersByTime(2000); vi.useRealTimers(); });

    it('every sound plays, and leaves nothing running once stopped', () => {
        for (const sound of Object.keys(SOUNDS) as Sound[]) {
            playSound(sound, 50);
            expect(live.size, sound).toBeGreaterThan(0);
            vi.advanceTimersByTime(40_000);
            stopSound();
            expect(live.size, sound).toBe(0);
            vi.advanceTimersByTime(2000);
            expect(vi.getTimerCount(), sound).toBe(0);
        }
        expect(contexts).toHaveLength(1);
    });

    it('a new sound replaces the one before; the volume reaches the master', () => {
        playSound('sea', 50); playSound('wind', 100);
        const master = contexts[0].gains[0];
        expect(master.gain.value).toBe(1);
        setSoundVolume(0); expect(master.gain.value).toBe(0);
        stopSound();
        expect(live.size).toBe(0);
    });

    it('is silent while the reader is in the background', () => {
        playSound('rain', 50);
        const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
        document.dispatchEvent(new Event('visibilitychange'));
        expect(contexts[0].state).toBe('suspended');
        hidden.mockReturnValue(false);
        document.dispatchEvent(new Event('visibilitychange'));
        expect(contexts[0].state).toBe('running');
        hidden.mockRestore();
    });
});
