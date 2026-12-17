interface Sf2WorkerRequest {
  id: number;
  styleId: number;
  brightness: number;
  bodyRes: number;
  driveAmt: number;
  wasmBytes: ArrayBuffer | null;
}

interface Sf2WorkerResponse {
  id: number;
  sf2?: ArrayBuffer;
  elapsedMs?: number;
  error?: string;
}

interface Sf2WasmExports {
  memory: WebAssembly.Memory;
  sf2_generate_guitar_pack: (
    styleId: number,
    brightness: number,
    bodyRes: number,
    driveAmt: number
  ) => number;
  sf2_out_ptr: () => number;
  sf2_release: () => void;
}

let cachedWasm: Sf2WasmExports | null = null;

async function ensureSf2Wasm(wasmBytes: ArrayBuffer | null): Promise<Sf2WasmExports> {
  if (cachedWasm) return cachedWasm;
  if (!wasmBytes) {
    throw new Error('Rust WASM binary unavailable for SF2 generation');
  }
  const { instance } = await WebAssembly.instantiate(wasmBytes, {});
  const ex = instance.exports as unknown as Sf2WasmExports;
  if (
    typeof ex.sf2_generate_guitar_pack !== 'function' ||
    typeof ex.sf2_out_ptr !== 'function'
  ) {
    throw new Error('SF2 synthesizer exports not found in WASM');
  }
  cachedWasm = ex;
  return ex;
}

self.onmessage = async (event: MessageEvent<Sf2WorkerRequest>) => {
  const { id, styleId, brightness, bodyRes, driveAmt, wasmBytes } = event.data;
  try {
    const t0 = performance.now();
    const ex = await ensureSf2Wasm(wasmBytes);
    const byteLen = ex.sf2_generate_guitar_pack(styleId, brightness, bodyRes, driveAmt);
    const outPtr = ex.sf2_out_ptr();
    const copy = new Uint8Array(byteLen);
    copy.set(new Uint8Array(ex.memory.buffer, outPtr, byteLen));
    ex.sf2_release();
    const elapsedMs = Number((performance.now() - t0).toFixed(1));

    const resp: Sf2WorkerResponse = {
      id,
      sf2: copy.buffer,
      elapsedMs,
    };
    (self as unknown as Worker).postMessage(resp, [copy.buffer]);
  } catch (err) {
    const resp: Sf2WorkerResponse = {
      id,
      error: err instanceof Error ? err.message : 'Rust SF2 generation failed',
    };
    (self as unknown as Worker).postMessage(resp);
  }
};
