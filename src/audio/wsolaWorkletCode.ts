/**
 * Self-contained AudioWorkletProcessor powered by Rust WebAssembly (SIMD128)
 * with PLL soft-lock clock sync and click-free crossfade jumping, plus an
 * automatic zero-config JS fallback if WASM cannot be instantiated.
 */
export const WSOLA_WORKLET_CODE = `
class WsolaBackingProcessor extends AudioWorkletProcessor {
  constructor() {
    super();

    // Rust WASM DSP state (zero heap allocations inside process())
    this.wasm = null;
    this.wasmMemBuf = null;
    this.wasmOutL = null;
    this.wasmOutR = null;
    this.wasmOutLPtr = 0;
    this.wasmOutRPtr = 0;
    this.useWasm = false;

    // Fallback JS WSOLA + PLL state
    this.left = null;
    this.right = null;
    this.mono = null;
    this.totalSamples = 0;
    this.sourceSampleRate = sampleRate;

    this.playing = false;
    this.tempoRate = 1.0;
    this.pitchRatio = 1.0;
    this.pllFactor = 1.0;

    this.playPos = 0;
    this.naturalNextPos = 0;

    this.winSize = 2048;
    this.hopSize = 1024;
    this.searchRadius = 512;
    this.corrLen = 256;

    this.hann = new Float32Array(this.winSize);
    for (let i = 0; i < this.winSize; i++) {
      this.hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / this.winSize));
    }

    this.ringSize = 8192;
    this.ringMask = this.ringSize - 1;
    this.ringL = new Float32Array(this.ringSize);
    this.ringR = new Float32Array(this.ringSize);
    this.ringRead = 0;
    this.ringWrite = 0;
    this.ringAvailable = 0;

    this.fadeGain = 0;
    this.fadeStep = 1 / 256;

    this.port.onmessage = (event) => {
      const msg = event.data;
      if (!msg || !msg.type) return;

      switch (msg.type) {
        case 'init-wasm': {
          this.initWasm(msg.wasmBytes);
          break;
        }
        case 'load': {
          const peaks = this.loadAudio(msg.left, msg.right, msg.sampleRate || sampleRate);
          if (typeof msg.loadId === 'number') {
            this.port.postMessage({ type: 'loaded', loadId: msg.loadId, peaks });
          }
          break;
        }
        case 'unload': {
          this.playing = false;
          if (this.useWasm && this.wasm) {
            this.wasm.wsola_unload();
          }
          this.left = null;
          this.right = null;
          this.mono = null;
          this.totalSamples = 0;
          this.resetJsBuffers(0);
          break;
        }
        case 'play': {
          const pos = typeof msg.samplePos === 'number' ? msg.samplePos : -1;
          this.playing = true;
          if (this.useWasm && this.wasm) {
            this.wasm.wsola_play(pos);
          } else {
            if (pos >= 0) this.resetJsBuffers(pos);
            this.pllFactor = 1.0;
          }
          break;
        }
        case 'pause': {
          this.playing = false;
          if (this.useWasm && this.wasm) {
            this.wasm.wsola_pause();
          } else {
            this.fadeGain = 0;
            this.pllFactor = 1.0;
          }
          break;
        }
        case 'seek': {
          if (typeof msg.samplePos === 'number') {
            if (this.useWasm && this.wasm) {
              this.wasm.wsola_seek(msg.samplePos);
            } else {
              this.resetJsBuffers(msg.samplePos);
            }
          }
          break;
        }
        case 'sync': {
          if (typeof msg.samplePos !== 'number') break;
          const expected = msg.samplePos;
          const hardJump = msg.hardJumpSamples || (0.4 * this.sourceSampleRate);
          if (this.useWasm && this.wasm) {
            this.wasm.wsola_sync(expected, hardJump);
          } else if (this.left && this.playing) {
            const srRatio = this.sourceSampleRate / sampleRate;
            const effTempo = Math.max(0.25, Math.min(2.0, this.tempoRate * this.pllFactor));
            const heardPos = this.playPos - this.ringAvailable * effTempo * srRatio;
            const drift = expected - heardPos;
            const absDrift = Math.abs(drift);
            const deadband = 0.04 * this.sourceSampleRate;
            if (absDrift >= hardJump) {
              this.resetJsBuffers(expected);
              this.pllFactor = 1.0;
            } else if (absDrift <= deadband) {
              this.pllFactor += (1.0 - this.pllFactor) * 0.25;
              if (Math.abs(this.pllFactor - 1.0) < 0.0002) this.pllFactor = 1.0;
            } else {
              const nudge = Math.max(-0.015, Math.min(0.015, drift / (2.2 * this.sourceSampleRate)));
              this.pllFactor = this.pllFactor * 0.65 + (1.0 + nudge) * 0.35;
            }
          }
          break;
        }
        case 'params': {
          if (typeof msg.tempoRate === 'number') {
            this.tempoRate = Math.max(0.25, Math.min(2.0, msg.tempoRate));
          }
          if (typeof msg.pitchRatio === 'number') {
            this.pitchRatio = Math.max(0.5, Math.min(2.0, msg.pitchRatio));
          }
          if (this.useWasm && this.wasm) {
            this.wasm.wsola_set_params(this.tempoRate, this.pitchRatio);
          }
          break;
        }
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
      if (typeof ex.wsola_process === 'function' && ex.memory) {
        this.wasm = ex;
        this.wasmOutLPtr = ex.wsola_out_l_ptr();
        this.wasmOutRPtr = ex.wsola_out_r_ptr();
        this.refreshWasmViews();
        this.useWasm = true;
        ex.wsola_set_params(this.tempoRate, this.pitchRatio);
        this.port.postMessage({ type: 'wasm-ready', engine: 'rust-wasm' });
        return;
      }
    } catch {
      // Fallback cleanly to JS WSOLA
    }
    this.useWasm = false;
    this.port.postMessage({ type: 'wasm-ready', engine: 'js' });
  }

  refreshWasmViews() {
    if (!this.wasm) return;
    const buf = this.wasm.memory.buffer;
    if (this.wasmMemBuf !== buf) {
      this.wasmMemBuf = buf;
      this.wasmOutL = new Float32Array(buf, this.wasmOutLPtr, 512);
      this.wasmOutR = new Float32Array(buf, this.wasmOutRPtr, 512);
    }
  }

  loadAudio(left, right, srcSr) {
    this.sourceSampleRate = srcSr || sampleRate;
    const len = left ? left.length : 0;
    this.totalSamples = len;

    if (this.useWasm && this.wasm && len > 0) {
      const ex = this.wasm;
      const leftPtr = ex.wsola_init(len, this.sourceSampleRate, sampleRate);
      const rightPtr = ex.wsola_right_ptr();
      // Memory may have grown during wsola_init -> read fresh buffer
      const buf = ex.memory.buffer;
      new Float32Array(buf, leftPtr, len).set(left);
      new Float32Array(buf, rightPtr, len).set(right || left);
      ex.wsola_commit_audio();
      ex.wsola_set_params(this.tempoRate, this.pitchRatio);

      // Read 240 normalized waveform peaks precomputed inside Rust WASM
      let peaks = [];
      if (typeof ex.wsola_peaks_ptr === 'function' && typeof ex.wsola_peaks_len === 'function') {
        const pLen = ex.wsola_peaks_len();
        const pPtr = ex.wsola_peaks_ptr();
        const view = new Float32Array(ex.memory.buffer, pPtr, pLen);
        peaks = Array.from(view, (v) => Number(v.toFixed(3)));
      }

      this.wasmMemBuf = null;
      this.refreshWasmViews();
      // Release JS copies so we don't double-hold PCM memory
      this.left = null;
      this.right = null;
      this.mono = null;
      return peaks;
    }

    this.left = left;
    this.right = right || left;
    this.mono = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      this.mono[i] = 0.5 * (this.left[i] + this.right[i]);
    }
    this.resetJsBuffers(0);

    // Off-main-thread peak extraction fallback in JS mode
    if (len === 0) return [];
    const bins = 240;
    const block = Math.max(1, Math.floor(len / bins));
    const step = Math.max(1, Math.floor(block / 64));
    const raw = new Float32Array(bins);
    let maxP = 0.001;
    for (let b = 0; b < bins; b++) {
      const s = b * block;
      const e = Math.min(len, s + block);
      let lm = 0;
      for (let i = s; i < e; i += step) {
        const a = Math.max(Math.abs(this.left[i]), Math.abs(this.right[i]));
        if (a > lm) lm = a;
      }
      raw[b] = lm;
      if (lm > maxP) maxP = lm;
    }
    return Array.from(raw, (v) => Number((v / maxP).toFixed(3)));
  }

  resetJsBuffers(samplePos) {
    this.playPos = samplePos;
    this.naturalNextPos = samplePos;
    this.ringL.fill(0);
    this.ringR.fill(0);
    this.ringRead = 0;
    this.ringWrite = 0;
    this.ringAvailable = 0;
    this.fadeGain = 0;
  }

  sampleAt(channel, pos) {
    if (pos < 0 || pos >= this.totalSamples - 1) return 0;
    const i0 = Math.floor(pos);
    const frac = pos - i0;
    return channel[i0] + frac * (channel[i0 + 1] - channel[i0]);
  }

  findBestOffsetJs(nominalPos, refPos, stride) {
    if (!this.mono || nominalPos < -this.winSize || nominalPos > this.totalSamples + this.winSize) return 0;
    if (refPos < 0 || refPos + this.corrLen * stride >= this.totalSamples) return 0;
    const radius = this.searchRadius;
    const len = this.corrLen;
    let bestDelta = 0;
    let bestScore = -1e18;
    const mono = this.mono;

    for (let delta = -radius; delta <= radius; delta += 4) {
      const candStart = nominalPos + delta;
      if (candStart < 0 || candStart + len * stride >= this.totalSamples) continue;
      let dot = 0;
      let energy = 1e-6;
      for (let k = 0; k < len; k += 2) {
        const refVal = this.sampleAt(mono, refPos + k * stride);
        const candVal = this.sampleAt(mono, candStart + k * stride);
        dot += refVal * candVal;
        energy += candVal * candVal;
      }
      const score = dot / Math.sqrt(energy);
      if (score > bestScore) {
        bestScore = score;
        bestDelta = delta;
      }
    }
    return bestDelta;
  }

  synthesizeGrainJs() {
    const srRatio = this.sourceSampleRate / sampleRate;
    const readStride = this.pitchRatio * srRatio;
    const effTempo = Math.max(0.25, Math.min(2.0, this.tempoRate * this.pllFactor));
    const analysisHop = this.hopSize * effTempo * srRatio;

    const delta = this.findBestOffsetJs(this.playPos, this.naturalNextPos, readStride);
    const grainStart = this.playPos + delta;

    for (let i = 0; i < this.winSize; i++) {
      const idx = (this.ringWrite + i) & this.ringMask;
      const w = this.hann[i];
      const srcPos = grainStart + i * readStride;
      const l = this.sampleAt(this.left, srcPos) * w;
      const r = this.sampleAt(this.right, srcPos) * w;
      if (i < this.hopSize) {
        this.ringL[idx] += l;
        this.ringR[idx] += r;
      } else {
        this.ringL[idx] = l;
        this.ringR[idx] = r;
      }
    }

    this.ringWrite = (this.ringWrite + this.hopSize) & this.ringMask;
    this.ringAvailable += this.hopSize;
    this.naturalNextPos = grainStart + this.hopSize * readStride;
    this.playPos += analysisHop;
  }

  process(_inputs, outputs) {
    const output = outputs[0];
    if (!output || output.length === 0) return true;

    const outL = output[0];
    const outR = output[1] || output[0];
    const frameCount = outL.length;

    // Fast path: Rust WASM SIMD128 engine (zero heap allocations!)
    if (this.useWasm && this.wasm) {
      if (!this.playing || this.totalSamples === 0) {
        outL.fill(0);
        if (outR !== outL) outR.fill(0);
        return true;
      }
      this.wasm.wsola_process(frameCount);
      this.refreshWasmViews();
      const wl = this.wasmOutL;
      const wr = this.wasmOutR;
      for (let i = 0; i < frameCount; i++) {
        outL[i] = wl[i];
        if (outR !== outL) outR[i] = wr[i];
      }
      return true;
    }

    // Fallback JS WSOLA + PLL path
    if (!this.playing || !this.left || this.totalSamples === 0) {
      outL.fill(0);
      if (outR !== outL) outR.fill(0);
      return true;
    }

    const srRatio = this.sourceSampleRate / sampleRate;
    const effTempo = Math.max(0.25, Math.min(2.0, this.tempoRate * this.pllFactor));
    const isPassthrough =
      Math.abs(effTempo - 1.0) < 0.0005 &&
      Math.abs(this.pitchRatio - 1.0) < 0.0005 &&
      Math.abs(srRatio - 1.0) < 0.0005 &&
      this.ringAvailable === 0;

    if (isPassthrough) {
      for (let i = 0; i < frameCount; i++) {
        const gain = this.fadeGain < 1 ? (this.fadeGain = Math.min(1, this.fadeGain + this.fadeStep)) : 1;
        outL[i] = this.sampleAt(this.left, this.playPos) * gain;
        if (outR !== outL) outR[i] = this.sampleAt(this.right, this.playPos) * gain;
        this.playPos += 1;
      }
      this.naturalNextPos = this.playPos;
      return true;
    }

    while (this.ringAvailable < frameCount) {
      this.synthesizeGrainJs();
    }

    for (let i = 0; i < frameCount; i++) {
      const gain = this.fadeGain < 1 ? (this.fadeGain = Math.min(1, this.fadeGain + this.fadeStep)) : 1;
      const idx = this.ringRead;
      outL[i] = this.ringL[idx] * gain;
      if (outR !== outL) outR[i] = this.ringR[idx] * gain;
      this.ringL[idx] = 0;
      this.ringR[idx] = 0;
      this.ringRead = (idx + 1) & this.ringMask;
      this.ringAvailable -= 1;
    }

    return true;
  }
}

registerProcessor('wsola-backing-processor', WsolaBackingProcessor);
`;
