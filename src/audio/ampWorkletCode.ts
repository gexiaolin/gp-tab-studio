/**
 * Self-contained AudioWorkletProcessor for GP Tab Studio's Guitar Amp front-end,
 * powered by Rust WebAssembly (`crates/dsp-wasm/src/amp_dsp.rs`):
 *  - Hysteresis Noise Gate (silences single-coil hum & audio-interface hiss)
 *  - 2x Oversampled Asymmetric Tube Overdrive (720Hz mid-hump + Tone lowpass)
 *  - Dual-Stage 3-Channel Tube Preamp (Clean / Crunch / Lead) with click-free smoothing
 */
export const AMP_WORKLET_CODE = `
class GuitarAmpFrontEndProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.wasm = null;
    this.wasmMemBuf = null;
    this.inView = null;
    this.outView = null;
    this.inPtr = 0;
    this.outPtr = 0;
    this.useWasm = false;
    this.meterCounter = 0;
    this.pendingParams = null;

    this.port.onmessage = (event) => {
      const msg = event.data;
      if (!msg || !msg.type) return;
      if (msg.type === 'init-wasm') {
        this.initWasm(msg.wasmBytes);
      } else if (msg.type === 'params') {
        this.pendingParams = msg;
        this.applyParams(msg);
      }
    };
  }

  async initWasm(wasmBytes) {
    if (!wasmBytes || typeof WebAssembly === 'undefined') {
      this.useWasm = false;
      this.port.postMessage({ type: 'wasm-ready', engine: 'js' });
      return;
    }
    try {
      const { instance } = await WebAssembly.instantiate(wasmBytes, {});
      const ex = instance.exports;
      if (typeof ex.amp_process !== 'function' || typeof ex.amp_init !== 'function') {
        throw new Error('amp exports missing');
      }
      ex.amp_init(sampleRate);
      this.wasm = ex;
      this.inPtr = ex.amp_in_ptr();
      this.outPtr = ex.amp_out_ptr();
      this.refreshViews();
      this.useWasm = true;
      if (this.pendingParams) {
        this.applyParams(this.pendingParams);
      }
      this.port.postMessage({ type: 'wasm-ready', engine: 'rust-wasm' });
    } catch {
      this.useWasm = false;
      this.port.postMessage({ type: 'wasm-ready', engine: 'js' });
    }
  }

  refreshViews() {
    if (!this.wasm) return;
    if (this.wasmMemBuf !== this.wasm.memory.buffer) {
      this.wasmMemBuf = this.wasm.memory.buffer;
      this.inView = new Float32Array(this.wasmMemBuf, this.inPtr, 512);
      this.outView = new Float32Array(this.wasmMemBuf, this.outPtr, 512);
    }
  }

  applyParams(p) {
    if (!this.useWasm || !this.wasm) return;
    this.wasm.amp_set_params(
      p.gateEnabled ? 1 : 0,
      typeof p.gateThresholdDb === 'number' ? p.gateThresholdDb : -48,
      p.overdriveEnabled ? 1 : 0,
      typeof p.overdriveDrive === 'number' ? p.overdriveDrive : 0.45,
      typeof p.overdriveTone === 'number' ? p.overdriveTone : 0.55,
      p.ampEnabled ? 1 : 0,
      typeof p.ampChannelId === 'number' ? p.ampChannelId : 1,
      typeof p.ampGain === 'number' ? p.ampGain : 0.5,
      typeof p.ampMaster === 'number' ? p.ampMaster : 0.85
    );
  }

  process(inputs, outputs) {
    const input = inputs[0];
    const output = outputs[0];
    if (!output || output.length === 0) return true;
    const outCh = output[0];
    const inCh = input && input.length > 0 ? input[0] : null;
    const n = outCh.length;

    if (!inCh) {
      outCh.fill(0);
      return true;
    }

    if (this.useWasm && this.wasm && n <= 512) {
      this.refreshViews();
      this.inView.set(inCh, 0);
      this.wasm.amp_process(n);
      outCh.set(this.outView.subarray(0, n), 0);

      // Post gate & RMS status at ~20 Hz (zero allocation cadence)
      this.meterCounter += n;
      if (this.meterCounter >= 2048) {
        this.meterCounter = 0;
        this.port.postMessage({
          type: 'status',
          gateOpen: this.wasm.amp_gate_open() !== 0,
          rms: this.wasm.amp_meter_rms(),
        });
      }
      return true;
    }

    // Transparent pass-through when WASM not active
    outCh.set(inCh);
    return true;
  }
}

registerProcessor('guitar-amp-frontend-processor', GuitarAmpFrontEndProcessor);
`;
