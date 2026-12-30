// Fork only: background sound for the reader, made in the browser from noise and a few tones: no audio files to
// license, load or loop with a gap. One sound at a time; play() has to come from a tap (browsers block sound before one).
export const SOUNDS = {
    room: 'Room', rain: 'Rain', fireplace: 'Fireplace', forest: 'Forest', sea: 'Sea', wind: 'Wind', train: 'Train', cave: 'Cave',
    thunder: 'Thunderstorm', storm: 'Storm Outside', city: 'Night City', darkness: 'Darkness',
} as const;
export type Sound = keyof typeof SOUNDS;

type Noise = 'white' | 'pink' | 'brown';
type Filter = [type: BiquadFilterType, frequency: number, q?: number];
const FADE = 0.8;  // seconds, in and out

/** Twelve seconds of noise whose end runs into its start. */
function noiseBuffer(ctx: BaseAudioContext, kind: Noise): AudioBuffer {
    const n = ctx.sampleRate * 12, seam = ctx.sampleRate, raw = new Float32Array(n + seam);
    let low = 0, a = 0, b = 0, c = 0;
    for (let i = 0; i < raw.length; i++) {
        const w = Math.random() * 2 - 1;
        if (kind === 'white') raw[i] = w * 0.5;
        else if (kind === 'brown') { low = (low + 0.02 * w) / 1.02; raw[i] = low * 3.5; }
        else { a = 0.99765 * a + w * 0.099046; b = 0.963 * b + w * 0.2965164; c = 0.57 * c + w * 1.0526913; raw[i] = (a + b + c + w * 0.1848) * 0.12; }
    }
    const buffer = ctx.createBuffer(1, n, ctx.sampleRate), out = buffer.getChannelData(0);
    for (let i = 0; i < n; i++) { const t = i / seam; out[i] = t < 1 ? raw[i] * Math.sqrt(t) + raw[n + i] * Math.sqrt(1 - t) : raw[i]; }
    return buffer;
}

class Scene {
    readonly out: GainNode;
    private timers = new Set<ReturnType<typeof setTimeout>>();
    private sources: AudioScheduledSourceNode[] = [];

    constructor(private ctx: AudioContext, private noise: (kind: Noise) => AudioBuffer, master: AudioNode) {
        this.out = ctx.createGain();
        this.out.gain.setValueAtTime(0, ctx.currentTime);
        this.out.gain.linearRampToValueAtTime(1, ctx.currentTime + FADE);
        this.out.connect(master);
    }

    private chain(filters: Filter[], gain: number) {
        const g = this.ctx.createGain();
        g.gain.value = gain;
        const fs = filters.map(([type, frequency, q = 0.7]) => { const f = this.ctx.createBiquadFilter(); f.type = type; f.frequency.value = frequency; f.Q.value = q; return f; });
        const nodes: AudioNode[] = [...fs, g];
        nodes.forEach((node, i) => { if (i) nodes[i - 1].connect(node); });
        g.connect(this.out);
        return { first: nodes[0], gain: g.gain, frequency: fs[0]?.frequency };
    }

    private lfo(target: AudioParam, rate: number, depth: number) {
        const o = this.ctx.createOscillator(), g = this.ctx.createGain();
        o.frequency.value = rate; g.gain.value = depth;
        o.connect(g).connect(target);
        o.start(); this.sources.push(o);
    }

    /** Steady noise; swell: [times per second, share of the gain], sweep: [times per second, Hz up and down]. */
    bed(kind: Noise, filters: Filter[], gain: number, { swell, sweep }: { swell?: [number, number], sweep?: [number, number] } = {}) {
        const s = this.ctx.createBufferSource(), c = this.chain(filters, gain);
        s.buffer = this.noise(kind); s.loop = true;
        s.connect(c.first); s.start(0, Math.random() * 12); this.sources.push(s);
        if (swell) this.lfo(c.gain, swell[0], swell[1] * gain);
        if (sweep && c.frequency) this.lfo(c.frequency, sweep[0], sweep[1]);
    }

    /** One short piece of noise: a drop, a crackle, thunder. */
    burst(kind: Noise, filters: Filter[], gain: number, length: number, { attack = 0.002, delay = 0 } = {}) {
        const t = this.ctx.currentTime + delay, s = this.ctx.createBufferSource(), c = this.chain(filters, 0);
        s.buffer = this.noise(kind); s.loop = true;
        c.gain.setValueAtTime(0.0001, t);
        c.gain.exponentialRampToValueAtTime(gain, t + attack);
        c.gain.exponentialRampToValueAtTime(0.0001, t + attack + length);
        s.connect(c.first); s.start(t, Math.random() * 11); s.stop(t + attack + length + 0.05);
    }

    tone(from: number, to: number, gain: number, length: number, delay = 0) {
        const t = this.ctx.currentTime + delay, o = this.ctx.createOscillator(), c = this.chain([], 0);
        o.frequency.setValueAtTime(from, t); o.frequency.exponentialRampToValueAtTime(to, t + length);
        c.gain.setValueAtTime(0.0001, t); c.gain.exponentialRampToValueAtTime(gain, t + length * 0.2); c.gain.exponentialRampToValueAtTime(0.0001, t + length);
        o.connect(c.first); o.start(t); o.stop(t + length + 0.05);
    }

    drone(frequency: number, gain: number, swell: number) {
        const o = this.ctx.createOscillator(), c = this.chain([], gain);
        o.frequency.value = frequency; o.connect(c.first); o.start(); this.sources.push(o);
        this.lfo(c.gain, swell, gain * 0.6);
    }

    /** Again and again, min to max seconds apart. Not while the reader is in the background: nothing plays then. */
    every(min: number, max: number, make: () => void) {
        const again = () => {
            const t = setTimeout(() => { this.timers.delete(t); if (this.ctx.state === 'running') make(); again(); }, between(min, max) * 1000);
            this.timers.add(t);
        };
        again();
    }

    stop() {
        this.timers.forEach(clearTimeout); this.timers.clear();
        const { gain } = this.out, t = this.ctx.currentTime;
        gain.cancelScheduledValues(t); gain.setValueAtTime(gain.value, t); gain.linearRampToValueAtTime(0, t + FADE);
        this.sources.forEach(s => s.stop(t + FADE));
        setTimeout(() => this.out.disconnect(), FADE * 1000 + 200);
    }
}
const between = (min: number, max: number) => min + Math.random() * (max - min);

const rain = (s: Scene, muffled: boolean) => {
    s.bed('pink', muffled ? [['lowpass', 650]] : [['highpass', 700], ['lowpass', 7000]], muffled ? 0.55 : 0.7, { swell: [0.05, 0.15] });
    s.every(0.02, 0.12, () => s.burst('white', [['bandpass', muffled ? between(300, 800) : between(1500, 5000), 3]], between(0.06, 0.25), 0.03));
};
const thunder = (s: Scene, gain: number, tone: number) => {
    const strike = () => { s.burst('brown', [['lowpass', tone]], gain, between(3, 6), { attack: between(0.05, 0.5) }); s.burst('brown', [['lowpass', tone * 0.6]], gain * 0.8, 5, { attack: 0.8, delay: between(0.4, 1.4) }); };
    strike(); s.every(12, 32, strike);
};
const wind = (s: Scene, gain: number) => {
    s.bed('pink', [['bandpass', 420, 1.2]], gain, { swell: [0.09, 0.55], sweep: [0.06, 220] });
    s.bed('pink', [['bandpass', 900, 4]], gain * 0.35, { swell: [0.13, 0.9], sweep: [0.11, 300] });
};

const SCENES: Record<Sound, (s: Scene) => void> = {
    room: s => { s.bed('brown', [['lowpass', 320]], 0.7); let n = 0; s.every(1, 1, () => s.burst('white', [['bandpass', n++ % 2 ? 2100 : 2600, 6]], 0.6, 0.03)); },
    rain: s => rain(s, false),
    fireplace: s => {
        s.bed('brown', [['lowpass', 260]], 0.6, { swell: [0.25, 0.3] });
        s.every(0.03, 0.35, () => s.burst('white', [['bandpass', between(1200, 6000), 2]], between(0.03, 0.35) ** 1.4, between(0.008, 0.03)));
        s.every(1.5, 6, () => s.burst('white', [['bandpass', between(500, 1100), 1.5]], 0.5, 0.06));
    },
    forest: s => {
        s.bed('pink', [['lowpass', 900]], 0.4, { swell: [0.08, 0.6] });
        s.every(1.5, 6, () => { const f = between(2300, 4600), n = 1 + Math.floor(Math.random() * 5), g = between(0.05, 0.16); for (let i = 0; i < n; i++) s.tone(f * between(0.92, 1.08), f * between(0.8, 1.3), g, between(0.06, 0.16), i * between(0.12, 0.2)); });
    },
    sea: s => { s.bed('pink', [['lowpass', 800]], 0.5, { swell: [0.09, 0.75] }); s.bed('pink', [['highpass', 1800]], 0.13, { swell: [0.09, 0.95] }); s.bed('brown', [['lowpass', 180]], 0.35); },
    wind: s => wind(s, 1),
    train: s => {
        s.bed('brown', [['lowpass', 280]], 0.8, { swell: [0.7, 0.15] });
        s.every(1.35, 1.45, () => { for (const d of [0, 0.17]) { s.burst('brown', [['bandpass', 170, 1.5]], 1.6, 0.13, { delay: d }); s.burst('white', [['bandpass', 1100, 3]], 0.12, 0.05, { delay: d }); } });
    },
    cave: s => {
        s.bed('brown', [['lowpass', 170]], 0.45, { swell: [0.05, 0.4] });
        s.every(1, 4.5, () => { const f = between(700, 1500), g = between(0.06, 0.2); for (let i = 0; i < 5; i++) s.tone(f, f * 1.5, g * 0.5 ** i, 0.07, i * 0.27); });
    },
    thunder: s => { rain(s, false); thunder(s, 1.7, 190); },
    storm: s => { rain(s, true); wind(s, 0.35); thunder(s, 1.5, 95); },
    city: s => {
        s.bed('brown', [['lowpass', 330]], 0.4, { swell: [0.04, 0.3] });
        s.every(4, 13, () => s.burst('pink', [['bandpass', between(350, 800), 0.8]], between(0.2, 0.5), between(2.5, 5), { attack: between(1.5, 3) }));
    },
    darkness: s => { s.bed('brown', [['lowpass', 110]], 0.6, { swell: [0.04, 0.5] }); s.drone(55, 0.12, 0.05); s.drone(58.3, 0.1, 0.07); s.drone(82.4, 0.05, 0.03); },
};

let ctx: AudioContext | null = null, master: GainNode | null = null, scene: Scene | null = null;
const buffers = new Map<Noise, AudioBuffer>();
const onVisibility = () => { if (ctx && scene) void (document.hidden ? ctx.suspend() : ctx.resume()); };

export function playSound(sound: Sound, volume: number) {
    if (!ctx || !master) {
        ctx = new AudioContext();
        master = ctx.createGain();
        master.connect(ctx.destination);
        document.addEventListener('visibilitychange', onVisibility);
    }
    const c = ctx;
    void c.resume();
    scene?.stop();
    setSoundVolume(volume);
    scene = new Scene(c, kind => { let b = buffers.get(kind); if (!b) buffers.set(kind, b = noiseBuffer(c, kind)); return b; }, master);
    SCENES[sound](scene);
}

/** 0 to 100. Squared: the ear hears the lower half of a straight slider as almost no change. */
export function setSoundVolume(volume: number) { if (master) master.gain.value = (volume / 100) ** 2; }

export function stopSound() { scene?.stop(); scene = null; }
