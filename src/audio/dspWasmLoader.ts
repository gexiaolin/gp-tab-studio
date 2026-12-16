let cachedWasmPromise: Promise<ArrayBuffer | null> | null = null;

export function getDspWasmUrl(): string {
  const base = import.meta.env.BASE_URL || '/';
  return `${base.endsWith('/') ? base : `${base}/`}wasm/gp_dsp.wasm`;
}

/**
 * Fetches and caches the compiled Rust SIMD128 DSP WebAssembly binary once.
 * Returns a fresh transferable slice for each consumer (AudioWorklet / Web Worker),
 * or `null` if unavailable so callers fall back cleanly to JS.
 */
export async function fetchDspWasmBytes(): Promise<ArrayBuffer | null> {
  if (!cachedWasmPromise) {
    cachedWasmPromise = (async () => {
      try {
        const res = await fetch(getDspWasmUrl());
        if (!res.ok) return null;
        return await res.arrayBuffer();
      } catch {
        return null;
      }
    })();
  }
  const buf = await cachedWasmPromise;
  return buf ? buf.slice(0) : null;
}
