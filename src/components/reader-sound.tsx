// Fork only: the reader's background sound. The last sound and the volume are remembered per browser; it never starts by itself.
"use client"

import { useEffect, useState } from "react"
import { Sheet, Slider } from "@/components/reader-controls"
import { playSound, setSoundVolume, SOUNDS, stopSound, type Sound } from "@/lib/ambient"

const KEY = 'omnibus-reader-sound'

export function useReaderSound() {
  const [playing, setPlaying] = useState<Sound | null>(null);
  const [kept, setKept] = useState<{ sound: Sound, volume: number }>({ sound: 'rain', volume: 50 });
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(KEY) || '{}');
      setKept(k => ({ sound: saved.sound in SOUNDS ? saved.sound : k.sound, volume: saved.volume >= 0 && saved.volume <= 100 ? saved.volume : k.volume }));
    } catch { /* private mode, or something else wrote there */ }
    return stopSound;  // leaving the reader; the next issue opens in the same one and keeps the sound
  }, []);
  const keep = (next: typeof kept) => { setKept(next); try { localStorage.setItem(KEY, JSON.stringify(next)) } catch { /* private mode */ } };
  return {
    playing, last: kept.sound, volume: kept.volume,
    play: (sound: Sound) => { playSound(sound, kept.volume); setPlaying(sound); keep({ ...kept, sound }); },
    stop: () => { stopSound(); setPlaying(null); },
    setVolume: (volume: number) => { setSoundVolume(volume); keep({ ...kept, volume }); },
  };
}

export function SoundSheet({ sound, onClose }: { sound: ReturnType<typeof useReaderSound>, onClose: () => void }) {
  const tile = (on: boolean) => `h-14 px-1 rounded-[10px] border transition-colors ${on ? 'border-[#ffa332] bg-[#ffa332]/20 text-[#ffa332]' : 'border-white/15 bg-white/5 hover:bg-white/10'}`;
  return (
    <Sheet title="Background Sound" onClose={onClose}>
      <div className="p-4 space-y-4">
        <div role="radiogroup" aria-label="Background Sound" className="grid grid-cols-3 gap-2.5">
          <button type="button" role="radio" aria-checked={!sound.playing} className={tile(!sound.playing)} onClick={sound.stop}>Off</button>
          {Object.entries(SOUNDS).map(([id, name]) => (
            <button key={id} type="button" role="radio" aria-checked={sound.playing === id} className={tile(sound.playing === id)} onClick={() => sound.play(id as Sound)}>{name}</button>
          ))}
        </div>
        <Slider label="Volume" min={0} max={100} step={5} value={sound.volume} onChange={sound.setVolume} />
      </div>
    </Sheet>
  );
}
