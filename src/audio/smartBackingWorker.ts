import {
  recommendBackingStyle,
  renderSmartAccompanimentWav,
  type ResolvedBackingStyle,
  type ScoreAccompanimentBlueprint,
} from '@/audio/smartBackingSynthJs';
import type { BackingStyleId } from '@/types/tab';

interface WorkerRequest {
  id: number;
  blueprint: ScoreAccompanimentBlueprint;
  requestedStyle: BackingStyleId;
  wasmBytes: ArrayBuffer | null;
}

interface WorkerResponse {
  id: number;
  wav?: ArrayBuffer;
  resolvedStyle?: ResolvedBackingStyle;
  engine?: 'rust-wasm' | 'js';
  error?: string;
}

interface SynthWasmExports {
  memory: WebAssembly.Memory;
  synth_alloc_plan: (numBars: number) => number;
  synth_render_wav: (
    numBars: number,
    styleId: number,
    hasBuiltinBass: number,
    totalDurationSec: number
  ) => number;
  synth_wav_ptr: () => number;
  synth_release: () => void;
}

const STYLE_TO_ID: Record<ResolvedBackingStyle, number> = {
  'ballad-cajon': 0,
  'folk-rimshot': 1,
  'pop-rock': 2,
  'ambient-strings': 3,
};

const ROLE_TO_ID = {
  intro: 0,
  verse: 1,
  chorus: 2,
  outro: 3,
} as const;

const QUAL_TO_ID = {
  open: 0,
  major: 1,
  minor: 2,
} as const;

let cachedInstance: SynthWasmExports | null = null;
let wasmInitFailed = false;

async function ensureSynthWasm(wasmBytes: ArrayBuffer | null): Promise<SynthWasmExports | null> {
  if (cachedInstance) return cachedInstance;
  if (wasmInitFailed || !wasmBytes) return null;
  try {
    const { instance } = await WebAssembly.instantiate(wasmBytes, {});
    const ex = instance.exports as unknown as SynthWasmExports;
    if (typeof ex.synth_render_wav === 'function') {
      cachedInstance = ex;
      return ex;
    }
    wasmInitFailed = true;
    return null;
  } catch {
    wasmInitFailed = true;
    return null;
  }
}

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const { id, blueprint, requestedStyle, wasmBytes } = event.data;
  try {
    const resolvedStyle: ResolvedBackingStyle =
      requestedStyle === 'auto' ? recommendBackingStyle(blueprint) : requestedStyle;

    const ex = await ensureSynthWasm(wasmBytes);
    if (ex) {
      const bars = blueprint.bars;
      const planPtr = ex.synth_alloc_plan(bars.length);
      const plan = new Float32Array(ex.memory.buffer, planPtr, bars.length * 20);

      for (let i = 0; i < bars.length; i += 1) {
        const b = bars[i];
        const o = i * 20;
        plan[o] = b.startSec;
        plan[o + 1] = b.endSec;
        plan[o + 2] = b.timeSigNumerator;
        plan[o + 3] = b.isSilentOrPickup ? 1 : 0;
        plan[o + 4] = ROLE_TO_ID[b.sectionRole];
        plan[o + 5] = b.energy;
        plan[o + 6] = b.isFinalBar ? 1 : 0;
        plan[o + 7] = b.isPhraseEnd ? 1 : 0;
        const cCount = Math.min(2, Math.max(1, b.chords.length));
        plan[o + 8] = cCount;
        for (let c = 0; c < cCount; c += 1) {
          const ch = b.chords[c];
          const co = o + 9 + c * 4;
          plan[co] = ch.startFrac;
          plan[co + 1] = ch.durFrac;
          plan[co + 2] = ch.bassMidi;
          plan[co + 3] = QUAL_TO_ID[ch.quality];
        }
      }

      const byteLen = ex.synth_render_wav(
        bars.length,
        STYLE_TO_ID[resolvedStyle],
        blueprint.hasBuiltInBass ? 1 : 0,
        blueprint.totalDurationSec
      );
      const wavPtr = ex.synth_wav_ptr();
      const wavCopy = new Uint8Array(byteLen);
      wavCopy.set(new Uint8Array(ex.memory.buffer, wavPtr, byteLen));
      ex.synth_release();

      const resp: WorkerResponse = {
        id,
        wav: wavCopy.buffer,
        resolvedStyle,
        engine: 'rust-wasm',
      };
      (self as unknown as Worker).postMessage(resp, [wavCopy.buffer]);
      return;
    }

    // Automatic JS fallback if WASM unavailable
    const { wav } = renderSmartAccompanimentWav(blueprint, resolvedStyle);
    const resp: WorkerResponse = {
      id,
      wav,
      resolvedStyle,
      engine: 'js',
    };
    (self as unknown as Worker).postMessage(resp, [wav]);
  } catch (err) {
    const resp: WorkerResponse = {
      id,
      error: err instanceof Error ? err.message : 'Smart backing worker error',
    };
    (self as unknown as Worker).postMessage(resp);
  }
};
