import { fetchDspWasmBytes } from '@/audio/dspWasmLoader';

export type RustSoundFontStyleId =
  | 'studio-natural'
  | 'bright-fingerstyle'
  | 'warm-vintage'
  | 'modern-rock';

export interface RustSoundFontParams {
  styleId: RustSoundFontStyleId;
  brightness: number; // 0..1
  bodyRes: number; // 0..1
  driveAmt: number; // 0..1
}

export interface RustSoundFontProfile {
  id: RustSoundFontStyleId;
  numericStyleId: number;
  nameZh: string;
  nameEn: string;
  descZh: string;
  descEn: string;
  defaults: Omit<RustSoundFontParams, 'styleId'>;
}

export const RUST_SOUNDFONT_PROFILES: RustSoundFontProfile[] = [
  {
    id: 'studio-natural',
    numericStyleId: 0,
    nameZh: '标准全能',
    nameEn: 'Studio Natural',
    descZh: '均衡木吉他 + 清亮/过载电吉他 + 贝斯',
    descEn: 'Balanced acoustic, clean/OD electric & bass',
    defaults: { brightness: 0.55, bodyRes: 0.62, driveAmt: 0.55 },
  },
  {
    id: 'bright-fingerstyle',
    numericStyleId: 1,
    nameZh: '清亮指弹',
    nameEn: 'Bright Fingerstyle',
    descZh: '高亮磷铜钢弦 + 饱满箱体共鸣',
    descEn: 'Crisp phosphor-bronze strings & rich acoustic body',
    defaults: { brightness: 0.84, bodyRes: 0.85, driveAmt: 0.4 },
  },
  {
    id: 'warm-vintage',
    numericStyleId: 2,
    nameZh: '温暖蓝调',
    nameEn: 'Warm Vintage',
    descZh: '圆润爵士琴颈拾音器 + 复古微破音',
    descEn: 'Mellow neck pickup & warm vintage breakup',
    defaults: { brightness: 0.3, bodyRes: 0.72, driveAmt: 0.44 },
  },
  {
    id: 'modern-rock',
    numericStyleId: 3,
    nameZh: '现代摇滚',
    nameEn: 'Modern Rock',
    descZh: '紧致拨片起音 + 高增益双级失真延音',
    descEn: 'Tight pick attack & singing high-gain sustain',
    defaults: { brightness: 0.78, bodyRes: 0.5, driveAmt: 0.9 },
  },
];

export const RUST_SF2_STORAGE_KEY = 'gp-tab-studio:rust-sf2-config';

export function getStyleNumericId(id: RustSoundFontStyleId): number {
  return RUST_SOUNDFONT_PROFILES.find((p) => p.id === id)?.numericStyleId ?? 0;
}

export function loadSavedRustSf2Params(): RustSoundFontParams {
  const fallback: RustSoundFontParams = {
    styleId: 'studio-natural',
    ...RUST_SOUNDFONT_PROFILES[0].defaults,
  };
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(RUST_SF2_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<RustSoundFontParams>;
    if (!parsed || typeof parsed !== 'object') return fallback;
    return {
      styleId:
        RUST_SOUNDFONT_PROFILES.some((p) => p.id === parsed.styleId) && parsed.styleId
          ? parsed.styleId
          : fallback.styleId,
      brightness:
        typeof parsed.brightness === 'number'
          ? Math.max(0, Math.min(1, parsed.brightness))
          : fallback.brightness,
      bodyRes:
        typeof parsed.bodyRes === 'number'
          ? Math.max(0, Math.min(1, parsed.bodyRes))
          : fallback.bodyRes,
      driveAmt:
        typeof parsed.driveAmt === 'number'
          ? Math.max(0, Math.min(1, parsed.driveAmt))
          : fallback.driveAmt,
    };
  } catch {
    return fallback;
  }
}

export function saveRustSf2Params(params: RustSoundFontParams): void {
  try {
    window.localStorage.setItem(RUST_SF2_STORAGE_KEY, JSON.stringify(params));
  } catch {
    // Ignore storage errors
  }
}

let sharedSf2Worker: Worker | null = null;
let workerWasmLoaded = false;
let sf2ReqSeq = 0;

// Tiny in-memory cache of last few generated SF2 buffers keyed by parameter signature
const generatedCache = new Map<string, { sf2: ArrayBuffer; elapsedMs: number }>();

function cacheKeyFor(params: RustSoundFontParams): string {
  return `${params.styleId}:${params.brightness.toFixed(2)}:${params.bodyRes.toFixed(2)}:${params.driveAmt.toFixed(2)}`;
}

export interface GeneratedRustSf2Result {
  sf2: ArrayBuffer;
  size: number;
  elapsedMs: number;
  fromCache: boolean;
}

/**
 * Generates a complete SoundFont 2.01 (.sf2) guitar & bass soundbank (GM Programs 24–39)
 * completely offline using Rust WASM physical string + body + tube amp modeling inside a Web Worker.
 */
export async function generateRustGuitarSf2(
  params: RustSoundFontParams
): Promise<GeneratedRustSf2Result> {
  const key = cacheKeyFor(params);
  const hit = generatedCache.get(key);
  if (hit) {
    return {
      sf2: hit.sf2.slice(0),
      size: hit.sf2.byteLength,
      elapsedMs: hit.elapsedMs,
      fromCache: true,
    };
  }

  const numericStyleId = getStyleNumericId(params.styleId);

  if (typeof Worker !== 'undefined') {
    if (!sharedSf2Worker) {
      sharedSf2Worker = new Worker(
        new URL('./rustSoundFontWorker.ts', import.meta.url),
        { type: 'module' }
      );
      workerWasmLoaded = false;
    }
    const worker = sharedSf2Worker;
    const reqId = ++sf2ReqSeq;
    let wasmBytes: ArrayBuffer | null = null;
    if (!workerWasmLoaded) {
      wasmBytes = await fetchDspWasmBytes();
      if (wasmBytes) workerWasmLoaded = true;
    }

    const result = await new Promise<{ sf2: ArrayBuffer; elapsedMs: number }>((resolve, reject) => {
      const onMsg = (
        evt: MessageEvent<{ id: number; sf2?: ArrayBuffer; elapsedMs?: number; error?: string }>
      ) => {
        if (evt.data?.id !== reqId) return;
        worker.removeEventListener('message', onMsg);
        worker.removeEventListener('error', onErr);
        if (evt.data.sf2) {
          resolve({ sf2: evt.data.sf2, elapsedMs: evt.data.elapsedMs ?? 0 });
        } else {
          reject(new Error(evt.data.error || 'Rust SF2 worker failed'));
        }
      };
      const onErr = (err: ErrorEvent) => {
        worker.removeEventListener('message', onMsg);
        worker.removeEventListener('error', onErr);
        reject(new Error(err.message || 'Rust SF2 worker runtime error'));
      };
      worker.addEventListener('message', onMsg);
      worker.addEventListener('error', onErr);
      const transfers: Transferable[] = wasmBytes ? [wasmBytes] : [];
      worker.postMessage(
        {
          id: reqId,
          styleId: numericStyleId,
          brightness: params.brightness,
          bodyRes: params.bodyRes,
          driveAmt: params.driveAmt,
          wasmBytes,
        },
        transfers
      );
    });

    // Keep at most 4 generated variants in memory (~25 MB max)
    if (generatedCache.size >= 4) {
      const oldest = generatedCache.keys().next().value;
      if (oldest) generatedCache.delete(oldest);
    }
    generatedCache.set(key, { sf2: result.sf2.slice(0), elapsedMs: result.elapsedMs });

    return {
      sf2: result.sf2,
      size: result.sf2.byteLength,
      elapsedMs: result.elapsedMs,
      fromCache: false,
    };
  }

  // Main-thread WASM fallback (if Worker unavailable)
  const wasmBytes = await fetchDspWasmBytes();
  if (!wasmBytes) {
    throw new Error('Rust WASM binary unavailable');
  }
  const t0 = performance.now();
  const { instance } = await WebAssembly.instantiate(wasmBytes, {});
  const ex = instance.exports as unknown as {
    memory: WebAssembly.Memory;
    sf2_generate_guitar_pack: (s: number, b: number, r: number, d: number) => number;
    sf2_out_ptr: () => number;
    sf2_release: () => void;
  };
  const byteLen = ex.sf2_generate_guitar_pack(
    numericStyleId,
    params.brightness,
    params.bodyRes,
    params.driveAmt
  );
  const copy = new Uint8Array(byteLen);
  copy.set(new Uint8Array(ex.memory.buffer, ex.sf2_out_ptr(), byteLen));
  ex.sf2_release();
  const elapsedMs = Number((performance.now() - t0).toFixed(1));
  return { sf2: copy.buffer, size: byteLen, elapsedMs, fromCache: false };
}

let cachedBuiltinSf2Promise: Promise<ArrayBuffer | null> | null = null;

/**
 * Fetches & caches the built-in Sonivox GM base SoundFont so Rust Physical Guitars
 * can layer cleanly on top (overriding GM 24–39 while preserving Drums, Piano, Strings & Metronome).
 */
export async function fetchBuiltinBaseSoundFont(): Promise<ArrayBuffer | null> {
  if (!cachedBuiltinSf2Promise) {
    cachedBuiltinSf2Promise = (async () => {
      try {
        const base = import.meta.env.BASE_URL || '/';
        const url = `${base.endsWith('/') ? base : `${base}/`}soundfont/sonivox.sf2`;
        const res = await fetch(url);
        if (!res.ok) return null;
        return await res.arrayBuffer();
      } catch {
        return null;
      }
    })();
  }
  const buf = await cachedBuiltinSf2Promise;
  return buf ? buf.slice(0) : null;
}

export function downloadSf2Blob(sf2: ArrayBuffer, fileName: string): void {
  const blob = new Blob([sf2], { type: 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName.endsWith('.sf2') ? fileName : `${fileName}.sf2`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
