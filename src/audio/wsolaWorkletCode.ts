/**
 * Self-contained AudioWorkletProcessor implementing Stereo WSOLA
 * (Waveform Similarity Overlap-Add) for pitch-preserving time-stretching
 * and independent semitone pitch shifting, with zero-overhead bit-exact
 * passthrough at 1.0x speed / 0 semitones.
 */
export const WSOLA_WORKLET_CODE = `
class WsolaBackingProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.left = null;
    this.right = null;
    this.totalSamples = 0;
    this.sourceSampleRate = sampleRate;

    this.playing = false;
    this.tempoRate = 1.0;
    this.pitchRatio = 1.0;

    // Continuous playhead in source audio samples
    this.playPos = 0;
    // Where the previous grain naturally continues (used as WSOLA reference template)
    this.naturalNextPos = 0;

    // WSOLA parameters: 2048-sample Hann window (COLA at 50% overlap = 1024 hop)
    this.winSize = 2048;
    this.hopSize = 1024;
    this.searchRadius = 512;
    this.corrLen = 256;

    this.hann = new Float32Array(this.winSize);
    for (let i = 0; i < this.winSize; i++) {
      this.hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / this.winSize));
    }

    // Ring buffer for overlap-add output
    this.ringSize = 8192;
    this.ringMask = this.ringSize - 1;
    this.ringL = new Float32Array(this.ringSize);
    this.ringR = new Float32Array(this.ringSize);
    this.ringRead = 0;
    this.ringWrite = 0;
    this.ringAvailable = 0;

    // Smooth gain ramp for play/pause/seek clicks prevention
    this.fadeGain = 0;
    this.fadeStep = 1 / 256;

    this.port.onmessage = (event) => {
      const msg = event.data;
      if (!msg || !msg.type) return;

      switch (msg.type) {
        case 'load': {
          this.left = msg.left;
          this.right = msg.right;
          this.totalSamples = msg.left ? msg.left.length : 0;
          this.sourceSampleRate = msg.sampleRate || sampleRate;
          this.resetBuffers(0);
          break;
        }
        case 'unload': {
          this.left = null;
          this.right = null;
          this.totalSamples = 0;
          this.playing = false;
          this.resetBuffers(0);
          break;
        }
        case 'play': {
          if (typeof msg.samplePos === 'number') {
            this.resetBuffers(msg.samplePos);
          }
          this.playing = true;
          break;
        }
        case 'pause': {
          this.playing = false;
          this.fadeGain = 0;
          break;
        }
        case 'seek': {
          if (typeof msg.samplePos === 'number') {
            this.resetBuffers(msg.samplePos);
          }
          break;
        }
        case 'sync': {
          if (!this.left || typeof msg.samplePos !== 'number') break;
          const expected = msg.samplePos;
          const maxDrift = (msg.maxDriftSamples || 2200);
          if (Math.abs(this.playPos - expected) > maxDrift) {
            this.resetBuffers(expected);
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
          break;
        }
      }
    };
  }

  resetBuffers(samplePos) {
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

  monoAt(pos) {
    if (pos < 0 || pos >= this.totalSamples - 1) return 0;
    const i0 = Math.floor(pos);
    const frac = pos - i0;
    const l = this.left[i0] + frac * (this.left[i0 + 1] - this.left[i0]);
    const r = this.right[i0] + frac * (this.right[i0 + 1] - this.right[i0]);
    return 0.5 * (l + r);
  }

  findBestOffset(nominalPos, refPos, stride) {
    // If outside active audio bounds, skip search
    if (nominalPos < -this.winSize || nominalPos > this.totalSamples + this.winSize) {
      return 0;
    }
    if (refPos < 0 || refPos + this.corrLen * stride >= this.totalSamples) {
      return 0;
    }

    const radius = this.searchRadius;
    const len = this.corrLen;
    let bestDelta = 0;
    let bestScore = -1e18;

    // Coarse search (step 4 samples, decimated correlation step 2)
    for (let delta = -radius; delta <= radius; delta += 4) {
      const candStart = nominalPos + delta;
      if (candStart < 0 || candStart + len * stride >= this.totalSamples) continue;

      let dot = 0;
      let energy = 1e-6;
      for (let k = 0; k < len; k += 2) {
        const refVal = this.monoAt(refPos + k * stride);
        const candVal = this.monoAt(candStart + k * stride);
        dot += refVal * candVal;
        energy += candVal * candVal;
      }
      const score = dot / Math.sqrt(energy);
      if (score > bestScore) {
        bestScore = score;
        bestDelta = delta;
      }
    }

    // Fine refinement around bestDelta (±3 samples)
    let refinedDelta = bestDelta;
    for (let delta = bestDelta - 3; delta <= bestDelta + 3; delta += 1) {
      if (delta === bestDelta || delta < -radius || delta > radius) continue;
      const candStart = nominalPos + delta;
      if (candStart < 0 || candStart + len * stride >= this.totalSamples) continue;

      let dot = 0;
      let energy = 1e-6;
      for (let k = 0; k < len; k += 2) {
        const refVal = this.monoAt(refPos + k * stride);
        const candVal = this.monoAt(candStart + k * stride);
        dot += refVal * candVal;
        energy += candVal * candVal;
      }
      const score = dot / Math.sqrt(energy);
      if (score > bestScore) {
        bestScore = score;
        refinedDelta = delta;
      }
    }

    return refinedDelta;
  }

  synthesizeGrain() {
    const srRatio = this.sourceSampleRate / sampleRate;
    const readStride = this.pitchRatio * srRatio;
    const analysisHop = this.hopSize * this.tempoRate * srRatio;

    const delta = this.findBestOffset(this.playPos, this.naturalNextPos, readStride);
    const grainStart = this.playPos + delta;

    // Overlap-add Hann-windowed grain into ring buffer starting at ringWrite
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
        // Second half initializes fresh tail slots for the next grain's overlap
        this.ringL[idx] = l;
        this.ringR[idx] = r;
      }
    }

    this.ringWrite = (this.ringWrite + this.hopSize) & this.ringMask;
    this.ringAvailable += this.hopSize;

    // Advance playhead by exact musical hop and record natural continuation
    this.naturalNextPos = grainStart + this.hopSize * readStride;
    this.playPos += analysisHop;
  }

  process(_inputs, outputs) {
    const output = outputs[0];
    if (!output || output.length === 0) return true;

    const outL = output[0];
    const outR = output[1] || output[0];
    const frameCount = outL.length;

    if (!this.playing || !this.left || this.totalSamples === 0) {
      outL.fill(0);
      if (outR !== outL) outR.fill(0);
      return true;
    }

    const srRatio = this.sourceSampleRate / sampleRate;
    const isPassthrough =
      Math.abs(this.tempoRate - 1.0) < 0.002 &&
      Math.abs(this.pitchRatio - 1.0) < 0.001 &&
      Math.abs(srRatio - 1.0) < 0.001;

    if (isPassthrough && this.ringAvailable === 0) {
      for (let i = 0; i < frameCount; i++) {
        const gain = this.fadeGain < 1 ? (this.fadeGain = Math.min(1, this.fadeGain + this.fadeStep)) : 1;
        outL[i] = this.sampleAt(this.left, this.playPos) * gain;
        if (outR !== outL) {
          outR[i] = this.sampleAt(this.right, this.playPos) * gain;
        }
        this.playPos += 1;
      }
      this.naturalNextPos = this.playPos;
      return true;
    }

    while (this.ringAvailable < frameCount) {
      this.synthesizeGrain();
    }

    for (let i = 0; i < frameCount; i++) {
      const gain = this.fadeGain < 1 ? (this.fadeGain = Math.min(1, this.fadeGain + this.fadeStep)) : 1;
      const idx = this.ringRead;
      outL[i] = this.ringL[idx] * gain;
      if (outR !== outL) {
        outR[i] = this.ringR[idx] * gain;
      }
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
