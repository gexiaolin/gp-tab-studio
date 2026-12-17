//! GP Tab Studio — Rust WebAssembly DSP Engine (SIMD128)
//!
//! Six cohesive, zero-dependency DSP & tab modules compiled into one tiny `.wasm`:
//! 1. Real-time Stereo WSOLA + PLL Soft-Lock Clock Sync + Click-Free Crossfade
//!    (runs inside `AudioWorkletProcessor` with zero heap allocations in `process()`)
//! 2. Score-Aware Physical Accompaniment Synthesizer (runs inside a background Web Worker)
//! 3. FFT-YIN pitch detector & batch transcriber (Tuner / Wait Mode / Audio-to-Tab)
//! 4. Tab engine: note segmentation + Viterbi DP fingering solver (see `tab_engine`)
//! 5. Standard MIDI File (SMF Type 0/1) multi-tempo binary parser (see `midi_parser`)
//! 6. Real-time Guitar Amp front-end (Noise Gate + 2x Oversampled Tube Preamp + IRs, see `amp_dsp`)
//! 7. Physical-Modeling Guitar & Bass SoundFont 2 (.sf2) Synthesizer (see `sf2_synth`)

#![allow(static_mut_refs)]

pub mod amp_dsp;
pub mod midi_parser;
pub mod sf2_synth;
pub mod tab_engine;

#[cfg(target_feature = "simd128")]
use core::arch::wasm32::*;
use std::f32::consts::PI;

// ============================================================================
// PART 1: REAL-TIME STEREO WSOLA + PLL SOFT-LOCK ENGINE (AudioWorklet)
// ============================================================================

const WIN_SIZE: usize = 2048;
const HOP_SIZE: usize = 1024;
const SEARCH_RADIUS: i32 = 512;
const CORR_LEN: usize = 256;
const RING_SIZE: usize = 8192;
const RING_MASK: usize = RING_SIZE - 1;
const MAX_BLOCK: usize = 512;
const XFADE_LEN: usize = 256; // ~5.8ms click-free crossfade on hard seek/loop
const PEAK_BINS: usize = 240;

struct WsolaEngine {
    left: Vec<f32>,
    right: Vec<f32>,
    mono: Vec<f32>,
    total_samples: usize,
    source_sr: f32,
    ctx_sr: f32,

    playing: bool,
    tempo_rate: f32,
    pitch_ratio: f32,
    pll_factor: f32,

    play_pos: f64,
    natural_next_pos: f64,

    hann: [f32; WIN_SIZE],
    ref_buf: [f32; CORR_LEN],

    ring_l: [f32; RING_SIZE],
    ring_r: [f32; RING_SIZE],
    ring_read: usize,
    ring_write: usize,
    ring_available: usize,

    out_l: [f32; MAX_BLOCK],
    out_r: [f32; MAX_BLOCK],

    // Click-free crossfade tail buffer for hard jumps / A-B loop wraps
    xfade_l: [f32; XFADE_LEN],
    xfade_r: [f32; XFADE_LEN],
    xfade_pos: usize,
    xfade_active: bool,

    // Smooth play/pause envelope
    fade_gain: f32,

    // Precomputed 240-bin normalized waveform peaks (computed in the same pass as mono cache!)
    peaks: [f32; PEAK_BINS],
    peaks_len: usize,
}

impl WsolaEngine {
    const fn new() -> Self {
        Self {
            left: Vec::new(),
            right: Vec::new(),
            mono: Vec::new(),
            total_samples: 0,
            source_sr: 44100.0,
            ctx_sr: 44100.0,
            playing: false,
            tempo_rate: 1.0,
            pitch_ratio: 1.0,
            pll_factor: 1.0,
            play_pos: 0.0,
            natural_next_pos: 0.0,
            hann: [0.0; WIN_SIZE],
            ref_buf: [0.0; CORR_LEN],
            ring_l: [0.0; RING_SIZE],
            ring_r: [0.0; RING_SIZE],
            ring_read: 0,
            ring_write: 0,
            ring_available: 0,
            out_l: [0.0; MAX_BLOCK],
            out_r: [0.0; MAX_BLOCK],
            xfade_l: [0.0; XFADE_LEN],
            xfade_r: [0.0; XFADE_LEN],
            xfade_pos: 0,
            xfade_active: false,
            fade_gain: 0.0,
            peaks: [0.0; PEAK_BINS],
            peaks_len: 0,
        }
    }

    fn init_hann(&mut self) {
        for i in 0..WIN_SIZE {
            self.hann[i] = 0.5 * (1.0 - ((2.0 * PI * i as f32) / WIN_SIZE as f32).cos());
        }
    }

    fn init_buffers(&mut self, total_samples: usize, source_sr: f32, ctx_sr: f32) -> *mut f32 {
        self.init_hann();
        self.left.resize(total_samples, 0.0);
        self.right.resize(total_samples, 0.0);
        self.mono.resize(total_samples, 0.0);
        self.total_samples = total_samples;
        self.source_sr = if source_sr > 1000.0 { source_sr } else { 44100.0 };
        self.ctx_sr = if ctx_sr > 1000.0 { ctx_sr } else { self.source_sr };
        self.playing = false;
        self.pll_factor = 1.0;
        self.hard_reset_internal(0.0);
        self.left.as_mut_ptr()
    }

    fn commit_audio(&mut self) {
        let n = self.total_samples;
        let l = &self.left;
        let r = &self.right;
        let m = &mut self.mono;

        #[cfg(target_feature = "simd128")]
        {
            let half = f32x4_splat(0.5);
            let mut i = 0;
            while i + 4 <= n {
                unsafe {
                    let vl = v128_load(l.as_ptr().add(i) as *const v128);
                    let vr = v128_load(r.as_ptr().add(i) as *const v128);
                    let vm = f32x4_mul(f32x4_add(vl, vr), half);
                    v128_store(m.as_mut_ptr().add(i) as *mut v128, vm);
                }
                i += 4;
            }
            while i < n {
                m[i] = 0.5 * (l[i] + r[i]);
                i += 1;
            }
        }
        #[cfg(not(target_feature = "simd128"))]
        {
            for i in 0..n {
                m[i] = 0.5 * (l[i] + r[i]);
            }
        }

        // Extract 240 normalized waveform peaks in the same cache-warm commit step
        if n == 0 {
            self.peaks_len = 0;
        } else {
            let block = (n / PEAK_BINS).max(1);
            let step = (block / 64).max(1);
            let mut max_peak = 0.001f32;
            for b in 0..PEAK_BINS {
                let start = b * block;
                let end = (start + block).min(n);
                let mut local_max = 0.0f32;
                let mut i = start;
                while i < end {
                    let a = l[i].abs().max(r[i].abs());
                    if a > local_max {
                        local_max = a;
                    }
                    i += step;
                }
                self.peaks[b] = local_max;
                if local_max > max_peak {
                    max_peak = local_max;
                }
            }
            let inv = 1.0 / max_peak;
            for b in 0..PEAK_BINS {
                self.peaks[b] *= inv;
            }
            self.peaks_len = PEAK_BINS;
        }

        self.pll_factor = 1.0;
        self.hard_reset_internal(0.0);
    }

    fn hard_reset_internal(&mut self, sample_pos: f64) {
        self.play_pos = sample_pos;
        self.natural_next_pos = sample_pos;
        self.ring_l.fill(0.0);
        self.ring_r.fill(0.0);
        self.ring_read = 0;
        self.ring_write = 0;
        self.ring_available = 0;
        self.xfade_active = false;
        self.xfade_pos = 0;
        self.fade_gain = 0.0;
    }

    /// Capture upcoming 256 samples from current playback state and crossfade smoothly into `new_pos`.
    fn crossfade_seek(&mut self, new_pos: f64) {
        if self.playing && self.total_samples > 1 {
            // Capture current continuity tail so jumping never produces an audible cutout or click
            if self.ring_available >= XFADE_LEN {
                for i in 0..XFADE_LEN {
                    let idx = (self.ring_read + i) & RING_MASK;
                    self.xfade_l[i] = self.ring_l[idx] * self.fade_gain;
                    self.xfade_r[i] = self.ring_r[idx] * self.fade_gain;
                }
            } else {
                let base = self.play_pos;
                for i in 0..XFADE_LEN {
                    let p = base + i as f64;
                    self.xfade_l[i] = Self::sample_at(&self.left, self.total_samples, p) * self.fade_gain;
                    self.xfade_r[i] = Self::sample_at(&self.right, self.total_samples, p) * self.fade_gain;
                }
            }
            self.play_pos = new_pos;
            self.natural_next_pos = new_pos;
            self.ring_l.fill(0.0);
            self.ring_r.fill(0.0);
            self.ring_read = 0;
            self.ring_write = 0;
            self.ring_available = 0;
            self.xfade_pos = 0;
            self.xfade_active = true;
            self.fade_gain = 1.0;
        } else {
            self.hard_reset_internal(new_pos);
        }
        self.pll_factor = 1.0;
    }

    /// PLL Soft-Lock clock synchronization.
    /// - Within ±40ms deadband: relax `pll_factor` toward 1.0 (zero disturbance).
    /// - Between 40ms and `hard_jump_samples` (~400ms): smooth ±1.5% rate nudge to glide back into sync.
    /// - Above `hard_jump_samples` (seek / section jump / A-B loop wrap): click-free crossfade jump.
    fn sync_clock(&mut self, expected_sample: f64, hard_jump_samples: f64) -> i32 {
        if self.total_samples == 0 || !self.playing {
            return 0;
        }
        let sr_ratio = (self.source_sr / self.ctx_sr) as f64;
        let eff_tempo = (self.tempo_rate * self.pll_factor).clamp(0.25, 2.0) as f64;
        // Account for buffered samples sitting in the ring buffer waiting to be heard
        let heard_pos = self.play_pos - (self.ring_available as f64) * eff_tempo * sr_ratio;
        let drift = expected_sample - heard_pos;
        let abs_drift = drift.abs();

        let deadband = 0.040 * self.source_sr as f64;
        let hard_thresh = if hard_jump_samples > deadband * 2.0 {
            hard_jump_samples
        } else {
            0.40 * self.source_sr as f64
        };

        if abs_drift >= hard_thresh {
            self.crossfade_seek(expected_sample);
            return 2;
        }

        if abs_drift <= deadband {
            self.pll_factor += (1.0 - self.pll_factor) * 0.25;
            if (self.pll_factor - 1.0).abs() < 0.0002 {
                self.pll_factor = 1.0;
            }
            return 0;
        }

        // Smooth proportional rate nudge (max ±1.5% -> completely imperceptible, zero dropouts!)
        let nudge = (drift / (2.2 * self.source_sr as f64)).clamp(-0.015, 0.015) as f32;
        let target_pll = 1.0 + nudge;
        self.pll_factor = self.pll_factor * 0.65 + target_pll * 0.35;
        1
    }

    #[inline(always)]
    fn sample_at(ch: &[f32], total: usize, pos: f64) -> f32 {
        if pos < 0.0 || total < 2 {
            return 0.0;
        }
        let i0 = pos as usize;
        if i0 >= total - 1 {
            return 0.0;
        }
        let frac = (pos - i0 as f64) as f32;
        unsafe {
            let a = *ch.get_unchecked(i0);
            let b = *ch.get_unchecked(i0 + 1);
            a + frac * (b - a)
        }
    }

    #[inline(always)]
    fn corr_contig_256(ref_slice: &[f32], cand_slice: &[f32]) -> f32 {
        #[cfg(target_feature = "simd128")]
        unsafe {
            let mut dot_v = f32x4_splat(0.0);
            let mut eng_v = f32x4_splat(0.0);
            let rp = ref_slice.as_ptr();
            let cp = cand_slice.as_ptr();
            let mut k = 0usize;
            while k < CORR_LEN {
                let vr = v128_load(rp.add(k) as *const v128);
                let vc = v128_load(cp.add(k) as *const v128);
                dot_v = f32x4_add(dot_v, f32x4_mul(vr, vc));
                eng_v = f32x4_add(eng_v, f32x4_mul(vc, vc));
                k += 4;
            }
            let dot = f32x4_extract_lane::<0>(dot_v)
                + f32x4_extract_lane::<1>(dot_v)
                + f32x4_extract_lane::<2>(dot_v)
                + f32x4_extract_lane::<3>(dot_v);
            let eng = f32x4_extract_lane::<0>(eng_v)
                + f32x4_extract_lane::<1>(eng_v)
                + f32x4_extract_lane::<2>(eng_v)
                + f32x4_extract_lane::<3>(eng_v)
                + 1e-6;
            dot / eng.sqrt()
        }
        #[cfg(not(target_feature = "simd128"))]
        {
            let mut dot = 0.0f32;
            let mut eng = 1e-6f32;
            for k in 0..CORR_LEN {
                let r = ref_slice[k];
                let c = cand_slice[k];
                dot += r * c;
                eng += c * c;
            }
            dot / eng.sqrt()
        }
    }

    fn find_best_offset(&mut self, nominal_pos: f64, ref_pos: f64, stride: f64) -> i32 {
        let total = self.total_samples;
        if total < WIN_SIZE
            || nominal_pos < -(WIN_SIZE as f64)
            || nominal_pos > (total + WIN_SIZE) as f64
        {
            return 0;
        }
        let span = (CORR_LEN as f64) * stride;
        if ref_pos < 0.0 || ref_pos + span >= total as f64 {
            return 0;
        }

        let unit_stride = (stride - 1.0).abs() < 0.0005;

        if unit_stride {
            let ref_i = ref_pos as usize;
            if ref_i + CORR_LEN > total {
                return 0;
            }
            let mono = &self.mono;
            let ref_slice = &mono[ref_i..ref_i + CORR_LEN];
            let nom_i = nominal_pos as i32;
            let max_start = (total - CORR_LEN) as i32;

            let mut best_delta = 0i32;
            let mut best_score = -1.0e18f32;

            // Coarse SIMD128 pass (step 4)
            let mut delta = -SEARCH_RADIUS;
            while delta <= SEARCH_RADIUS {
                let cand_i = nom_i + delta;
                if cand_i >= 0 && cand_i <= max_start {
                    let cs = cand_i as usize;
                    let score = Self::corr_contig_256(ref_slice, &mono[cs..cs + CORR_LEN]);
                    if score > best_score {
                        best_score = score;
                        best_delta = delta;
                    }
                }
                delta += 4;
            }

            // Fine SIMD128 refinement (±3 around coarse winner)
            let mut refined = best_delta;
            for d in (best_delta - 3)..=(best_delta + 3) {
                if d == best_delta || d < -SEARCH_RADIUS || d > SEARCH_RADIUS {
                    continue;
                }
                let cand_i = nom_i + d;
                if cand_i >= 0 && cand_i <= max_start {
                    let cs = cand_i as usize;
                    let score = Self::corr_contig_256(ref_slice, &mono[cs..cs + CORR_LEN]);
                    if score > best_score {
                        best_score = score;
                        refined = d;
                    }
                }
            }
            return refined;
        }

        // Non-unit stride (pitch shifting): precompute reference template ONCE per grain
        for k in 0..CORR_LEN {
            self.ref_buf[k] = Self::sample_at(&self.mono, total, ref_pos + (k as f64) * stride);
        }

        let mut best_delta = 0i32;
        let mut best_score = -1.0e18f32;
        let max_cand = (total as f64) - span - 1.0;

        let mut delta = -SEARCH_RADIUS;
        while delta <= SEARCH_RADIUS {
            let cand_start = nominal_pos + delta as f64;
            if cand_start >= 0.0 && cand_start < max_cand {
                let mut dot = 0.0f32;
                let mut eng = 1e-6f32;
                let mut k = 0usize;
                while k < CORR_LEN {
                    let rv = self.ref_buf[k];
                    let cv = Self::sample_at(&self.mono, total, cand_start + (k as f64) * stride);
                    dot += rv * cv;
                    eng += cv * cv;
                    k += 2;
                }
                let score = dot / eng.sqrt();
                if score > best_score {
                    best_score = score;
                    best_delta = delta;
                }
            }
            delta += 4;
        }

        let mut refined = best_delta;
        for d in (best_delta - 3)..=(best_delta + 3) {
            if d == best_delta || d < -SEARCH_RADIUS || d > SEARCH_RADIUS {
                continue;
            }
            let cand_start = nominal_pos + d as f64;
            if cand_start >= 0.0 && cand_start < max_cand {
                let mut dot = 0.0f32;
                let mut eng = 1e-6f32;
                let mut k = 0usize;
                while k < CORR_LEN {
                    let rv = self.ref_buf[k];
                    let cv = Self::sample_at(&self.mono, total, cand_start + (k as f64) * stride);
                    dot += rv * cv;
                    eng += cv * cv;
                    k += 2;
                }
                let score = dot / eng.sqrt();
                if score > best_score {
                    best_score = score;
                    refined = d;
                }
            }
        }
        refined
    }

    fn synthesize_grain(&mut self) {
        let sr_ratio = (self.source_sr / self.ctx_sr) as f64;
        let read_stride = (self.pitch_ratio as f64) * sr_ratio;
        let eff_tempo = (self.tempo_rate * self.pll_factor).clamp(0.25, 2.0) as f64;
        let analysis_hop = (HOP_SIZE as f64) * eff_tempo * sr_ratio;

        let delta = self.find_best_offset(self.play_pos, self.natural_next_pos, read_stride);
        let grain_start = self.play_pos + delta as f64;

        let total = self.total_samples;
        let unit_stride = (read_stride - 1.0).abs() < 0.0005;
        let start_i = grain_start as isize;
        let fast_slice = unit_stride && start_i >= 0 && (start_i as usize) + WIN_SIZE <= total;

        if fast_slice {
            let base = start_i as usize;
            for i in 0..WIN_SIZE {
                let idx = (self.ring_write + i) & RING_MASK;
                let w = self.hann[i];
                unsafe {
                    let l = *self.left.get_unchecked(base + i) * w;
                    let r = *self.right.get_unchecked(base + i) * w;
                    if i < HOP_SIZE {
                        self.ring_l[idx] += l;
                        self.ring_r[idx] += r;
                    } else {
                        self.ring_l[idx] = l;
                        self.ring_r[idx] = r;
                    }
                }
            }
        } else {
            for i in 0..WIN_SIZE {
                let idx = (self.ring_write + i) & RING_MASK;
                let w = self.hann[i];
                let src_pos = grain_start + (i as f64) * read_stride;
                let l = Self::sample_at(&self.left, total, src_pos) * w;
                let r = Self::sample_at(&self.right, total, src_pos) * w;
                if i < HOP_SIZE {
                    self.ring_l[idx] += l;
                    self.ring_r[idx] += r;
                } else {
                    self.ring_l[idx] = l;
                    self.ring_r[idx] = r;
                }
            }
        }

        self.ring_write = (self.ring_write + HOP_SIZE) & RING_MASK;
        self.ring_available += HOP_SIZE;
        self.natural_next_pos = grain_start + (HOP_SIZE as f64) * read_stride;
        self.play_pos += analysis_hop;
    }

    fn process(&mut self, frame_count: usize) -> i32 {
        let n = frame_count.min(MAX_BLOCK);
        if !self.playing || self.total_samples == 0 {
            for i in 0..n {
                self.out_l[i] = 0.0;
                self.out_r[i] = 0.0;
            }
            return 0;
        }

        let sr_ratio = (self.source_sr / self.ctx_sr) as f64;
        let eff_tempo = (self.tempo_rate * self.pll_factor).clamp(0.25, 2.0) as f64;
        let is_passthrough = (eff_tempo - 1.0).abs() < 0.0005
            && (self.pitch_ratio - 1.0).abs() < 0.0005
            && (sr_ratio - 1.0).abs() < 0.0005
            && self.ring_available == 0;

        const FADE_STEP: f32 = 1.0 / 256.0;

        if is_passthrough {
            let total = self.total_samples;
            for i in 0..n {
                if self.fade_gain < 1.0 {
                    self.fade_gain = (self.fade_gain + FADE_STEP).min(1.0);
                }
                let mut l = Self::sample_at(&self.left, total, self.play_pos) * self.fade_gain;
                let mut r = Self::sample_at(&self.right, total, self.play_pos) * self.fade_gain;
                if self.xfade_active {
                    let t = self.xfade_pos as f32 / XFADE_LEN as f32;
                    l = self.xfade_l[self.xfade_pos] * (1.0 - t) + l * t;
                    r = self.xfade_r[self.xfade_pos] * (1.0 - t) + r * t;
                    self.xfade_pos += 1;
                    if self.xfade_pos >= XFADE_LEN {
                        self.xfade_active = false;
                    }
                }
                self.out_l[i] = l;
                self.out_r[i] = r;
                self.play_pos += 1.0;
            }
            self.natural_next_pos = self.play_pos;
            return 1;
        }

        while self.ring_available < n {
            self.synthesize_grain();
        }

        for i in 0..n {
            if self.fade_gain < 1.0 {
                self.fade_gain = (self.fade_gain + FADE_STEP).min(1.0);
            }
            let idx = self.ring_read;
            let mut l = self.ring_l[idx] * self.fade_gain;
            let mut r = self.ring_r[idx] * self.fade_gain;
            self.ring_l[idx] = 0.0;
            self.ring_r[idx] = 0.0;
            self.ring_read = (idx + 1) & RING_MASK;
            self.ring_available -= 1;

            if self.xfade_active {
                let t = self.xfade_pos as f32 / XFADE_LEN as f32;
                l = self.xfade_l[self.xfade_pos] * (1.0 - t) + l * t;
                r = self.xfade_r[self.xfade_pos] * (1.0 - t) + r * t;
                self.xfade_pos += 1;
                if self.xfade_pos >= XFADE_LEN {
                    self.xfade_active = false;
                }
            }

            self.out_l[i] = l;
            self.out_r[i] = r;
        }

        2
    }
}

static mut WSOLA: WsolaEngine = WsolaEngine::new();

#[no_mangle]
pub extern "C" fn wsola_init(total_samples: u32, source_sr: f32, ctx_sr: f32) -> *mut f32 {
    unsafe { WSOLA.init_buffers(total_samples as usize, source_sr, ctx_sr) }
}

#[no_mangle]
pub extern "C" fn wsola_right_ptr() -> *mut f32 {
    unsafe { WSOLA.right.as_mut_ptr() }
}

#[no_mangle]
pub extern "C" fn wsola_commit_audio() {
    unsafe { WSOLA.commit_audio() }
}

#[no_mangle]
pub extern "C" fn wsola_unload() {
    unsafe {
        WSOLA.playing = false;
        WSOLA.total_samples = 0;
        WSOLA.left.clear();
        WSOLA.right.clear();
        WSOLA.mono.clear();
        WSOLA.hard_reset_internal(0.0);
    }
}

#[no_mangle]
pub extern "C" fn wsola_set_params(tempo_rate: f32, pitch_ratio: f32) {
    unsafe {
        WSOLA.tempo_rate = tempo_rate.clamp(0.25, 2.0);
        WSOLA.pitch_ratio = pitch_ratio.clamp(0.5, 2.0);
    }
}

#[no_mangle]
pub extern "C" fn wsola_play(sample_pos: f64) {
    unsafe {
        if sample_pos >= 0.0 {
            WSOLA.hard_reset_internal(sample_pos);
        }
        WSOLA.pll_factor = 1.0;
        WSOLA.playing = true;
    }
}

#[no_mangle]
pub extern "C" fn wsola_pause() {
    unsafe {
        WSOLA.playing = false;
        WSOLA.fade_gain = 0.0;
        WSOLA.pll_factor = 1.0;
    }
}

#[no_mangle]
pub extern "C" fn wsola_seek(sample_pos: f64) {
    unsafe {
        WSOLA.crossfade_seek(sample_pos.max(0.0));
    }
}

#[no_mangle]
pub extern "C" fn wsola_sync(expected_sample: f64, hard_jump_samples: f64) -> i32 {
    unsafe { WSOLA.sync_clock(expected_sample.max(0.0), hard_jump_samples) }
}

#[no_mangle]
pub extern "C" fn wsola_process(frame_count: u32) -> i32 {
    unsafe { WSOLA.process(frame_count as usize) }
}

#[no_mangle]
pub extern "C" fn wsola_out_l_ptr() -> *const f32 {
    unsafe { WSOLA.out_l.as_ptr() }
}

#[no_mangle]
pub extern "C" fn wsola_out_r_ptr() -> *const f32 {
    unsafe { WSOLA.out_r.as_ptr() }
}

#[no_mangle]
pub extern "C" fn wsola_peaks_ptr() -> *const f32 {
    unsafe { WSOLA.peaks.as_ptr() }
}

#[no_mangle]
pub extern "C" fn wsola_peaks_len() -> u32 {
    unsafe { WSOLA.peaks_len as u32 }
}

// ============================================================================
// PART 2: SCORE-AWARE PHYSICAL ACCOMPANIMENT SYNTHESIZER (Web Worker)
// ============================================================================
// Bar plan layout (20 floats per bar):
// [0]  start_sec
// [1]  end_sec
// [2]  num_beats
// [3]  is_silent_or_pickup (0/1)
// [4]  section_role (0=intro, 1=verse, 2=chorus, 3=outro)
// [5]  energy
// [6]  is_final_bar (0/1)
// [7]  is_phrase_end (0/1)
// [8]  chord_count (1/2)
// [9]  c0_start_frac
// [10] c0_dur_frac
// [11] c0_bass_midi
// [12] c0_quality (0=open, 1=major, 2=minor)
// [13] c1_start_frac
// [14] c1_dur_frac
// [15] c1_bass_midi
// [16] c1_quality
// [17..19] reserved

const BAR_STRIDE: usize = 20;
const SIN_LUT_SIZE: usize = 4096;
const SIN_LUT_MASK: usize = SIN_LUT_SIZE - 1;

static mut SIN_LUT: [f32; SIN_LUT_SIZE] = [0.0; SIN_LUT_SIZE];
static mut SIN_LUT_READY: bool = false;

fn ensure_sin_lut() {
    unsafe {
        if !SIN_LUT_READY {
            for i in 0..SIN_LUT_SIZE {
                SIN_LUT[i] = ((2.0 * PI * i as f32) / SIN_LUT_SIZE as f32).sin();
            }
            SIN_LUT_READY = true;
        }
    }
}

/// Ultra-fast u32 fixed-point phase sine lookup (`phase` in `0..=u32::MAX` = 1 cycle).
/// Zero float->int conversions, zero wrap branches, ~0.002% THD with linear interpolation!
#[inline(always)]
fn fast_sin_u32(phase: u32) -> f32 {
    let i0 = (phase >> 20) as usize; // top 12 bits -> 0..4095
    let i1 = (i0 + 1) & SIN_LUT_MASK;
    let frac = ((phase >> 8) & 0xFFF) as f32 * (1.0 / 4096.0);
    unsafe {
        let a = *SIN_LUT.get_unchecked(i0);
        let b = *SIN_LUT.get_unchecked(i1);
        a + frac * (b - a)
    }
}

/// Fast LUT sine for float LUT-unit phases (`[0, 4096)` = 1 cycle).
#[inline(always)]
fn fast_sin_lut(phase_lut: f32) -> f32 {
    let p_u = (phase_lut * 1048576.0) as u32;
    fast_sin_u32(p_u)
}

#[inline(always)]
fn fast_tanh(x: f32) -> f32 {
    if x >= 3.0 {
        return 1.0;
    }
    if x <= -3.0 {
        return -1.0;
    }
    let x2 = x * x;
    x * (27.0 + x2) / (27.0 + 9.0 * x2)
}

struct BackingSynthState {
    plan_buf: Vec<f32>,
    wav_buf: Vec<u8>,
}

impl BackingSynthState {
    const fn new() -> Self {
        Self {
            plan_buf: Vec::new(),
            wav_buf: Vec::new(),
        }
    }
}

static mut SYNTH: BackingSynthState = BackingSynthState::new();

#[inline]
fn midi_to_freq(m: f32) -> f32 {
    440.0 * 2.0f32.powf((m - 69.0) / 12.0)
}

struct Rng(u32);
impl Rng {
    #[inline(always)]
    fn next_f32(&mut self) -> f32 {
        self.0 = self.0.wrapping_mul(1664525).wrapping_add(1013904223);
        (self.0 as f32 / 4294967295.0) * 2.0 - 1.0
    }
}

#[no_mangle]
pub extern "C" fn synth_alloc_plan(num_bars: u32) -> *mut f32 {
    unsafe {
        SYNTH.plan_buf.resize((num_bars as usize) * BAR_STRIDE, 0.0);
        SYNTH.plan_buf.as_mut_ptr()
    }
}

/// style_id: 0 = ballad-cajon, 1 = folk-rimshot, 2 = pop-rock, 3 = ambient-strings
#[no_mangle]
pub extern "C" fn synth_render_wav(
    num_bars: u32,
    style_id: u32,
    has_builtin_bass: u32,
    total_duration_sec: f32,
) -> u32 {
    ensure_sin_lut();
    const SR: f32 = 44100.0;
    const SR_U: usize = 44100;
    const LUT_PER_HZ: f32 = (SIN_LUT_SIZE as f32) / SR;

    let bars_n = num_bars as usize;
    let total_sec = (total_duration_sec + 2.4).clamp(2.0, 485.0);
    let total_samples = (total_sec * SR) as usize;

    let mut left = vec![0.0f32; total_samples];
    let mut right = vec![0.0f32; total_samples];
    let mut verb_l = vec![0.0f32; total_samples];
    let mut verb_r = vec![0.0f32; total_samples];
    let mut rng = Rng(42079);

    let add_cajon_bass = |start: isize,
                          vel: f32,
                          rng: &mut Rng,
                          l: &mut [f32],
                          r: &mut [f32],
                          vl: &mut [f32],
                          vr: &mut [f32]| {
        let len = (0.24 * SR) as usize;
        let mut p1 = 0.0f32;
        let mut p2 = 0.0f32;
        let mut lp = 0.0f32;
        let mut e_f1 = 1.0f32;
        let mut e_f2 = 1.0f32;
        let mut e_b = 1.0f32;
        let mut e_w = 1.0f32;
        let mut e_p = 1.0f32;
        let m_f1 = (-38.0 / SR).exp();
        let m_f2 = (-45.0 / SR).exp();
        let m_b = (-14.0 / SR).exp();
        let m_w = (-28.0 / SR).exp();
        let m_p = (-70.0 / SR).exp();
        let atk_step = 1.0 / (0.004 * SR);
        let mut attack = 0.0f32;

        for i in 0..len {
            let idx = start + i as isize;
            if idx >= 0 {
                let u = idx as usize;
                if u >= total_samples {
                    break;
                }
                p1 += (66.0 + 48.0 * e_f1) * LUT_PER_HZ;
                p2 += (175.0 + 40.0 * e_f2) * LUT_PER_HZ;
                attack = (attack + atk_step).min(1.0);
                let body = fast_sin_lut(p1) * e_b * 0.42;
                let wood = fast_sin_lut(p2) * e_w * 0.14;
                lp = lp * 0.88 + rng.next_f32() * 0.12;
                let palm = lp * e_p * 0.16;
                let v = (body + wood + palm) * attack * vel;
                l[u] += v * 0.98;
                r[u] += v * 1.02;
                vl[u] += v * 0.14;
                vr[u] += v * 0.14;
            }
            e_f1 *= m_f1;
            e_f2 *= m_f2;
            e_b *= m_b;
            e_w *= m_w;
            e_p *= m_p;
        }
    };

    let add_wood_rim = |start: isize,
                        vel: f32,
                        is_rimshot: bool,
                        rng: &mut Rng,
                        l: &mut [f32],
                        r: &mut [f32],
                        vl: &mut [f32],
                        vr: &mut [f32]| {
        let len = ((if is_rimshot { 0.095 } else { 0.12 }) * SR) as usize;
        let mut p1 = 0.0f32;
        let mut p2 = 0.0f32;
        let mut bp1 = 0.0f32;
        let mut bp2 = 0.0f32;
        let d1 = (if is_rimshot { 520.0 } else { 340.0 }) * LUT_PER_HZ;
        let d2 = (if is_rimshot { 1480.0 } else { 920.0 }) * LUT_PER_HZ;
        let mut e_t = 1.0f32;
        let mut e_2 = 1.0f32;
        let mut e_s = 1.0f32;
        let m_t = (-(if is_rimshot { 48.0 } else { 34.0 }) / SR).exp();
        let m_2 = (-75.0 / SR).exp();
        let m_s = (-(if is_rimshot { 65.0 } else { 38.0 }) / SR).exp();
        let snap_g = if is_rimshot { 0.14 } else { 0.22 };

        for i in 0..len {
            let idx = start + i as isize;
            if idx >= 0 {
                let u = idx as usize;
                if u >= total_samples {
                    break;
                }
                p1 += d1;
                p2 += d2;
                let raw = rng.next_f32();
                let hp = raw - bp1 * 0.72;
                bp1 = raw;
                bp2 = bp2 * 0.45 + hp * 0.55;
                let v = (fast_sin_lut(p1) * 0.22 * e_t
                    + fast_sin_lut(p2) * 0.11 * e_2
                    + bp2 * snap_g * e_s)
                    * vel;
                l[u] += v * 0.92;
                r[u] += v * 1.08;
                vl[u] += v * 0.28;
                vr[u] += v * 0.34;
            }
            e_t *= m_t;
            e_2 *= m_2;
            e_s *= m_s;
        }
    };

    let add_shaker = |start: isize,
                      vel: f32,
                      dur_sec: f32,
                      rng: &mut Rng,
                      l: &mut [f32],
                      r: &mut [f32],
                      vl: &mut [f32],
                      vr: &mut [f32]| {
        let len = (dur_sec * SR) as usize;
        if len == 0 {
            return;
        }
        let mut hp = 0.0f32;
        let mut lp = 0.0f32;
        let mut prev = 0.0f32;
        let inv_len = 1.0 / len as f32;
        let half_lut_step = (SIN_LUT_SIZE as f32 * 0.5) * inv_len;
        let mut env_p = 0.0f32;
        for i in 0..len {
            let idx = start + i as isize;
            if idx >= 0 {
                let u = idx as usize;
                if u >= total_samples {
                    break;
                }
                let rem = 1.0 - (i as f32) * inv_len;
                let n = rng.next_f32();
                hp = 0.62 * (hp + n - prev);
                prev = n;
                lp = lp * 0.32 + hp * 0.68;
                let env = fast_sin_lut(env_p) * rem;
                let v = lp * env * 0.11 * vel;
                l[u] += v * 0.85;
                r[u] += v * 1.15;
                vl[u] += v * 0.22;
                vr[u] += v * 0.26;
            }
            env_p += half_lut_step;
        }
    };

    let add_kick = |start: isize,
                    vel: f32,
                    rng: &mut Rng,
                    l: &mut [f32],
                    r: &mut [f32],
                    vl: &mut [f32],
                    vr: &mut [f32]| {
        let len = (0.24 * SR) as usize;
        let mut phase = 0.0f32;
        let mut lp = 0.0f32;
        let mut e_f = 1.0f32;
        let mut e_b = 1.0f32;
        let mut e_c = 1.0f32;
        let m_f = (-42.0 / SR).exp();
        let m_b = (-14.5 / SR).exp();
        let m_c = (-140.0 / SR).exp();

        for i in 0..len {
            let idx = start + i as isize;
            if idx >= 0 {
                let u = idx as usize;
                if u >= total_samples {
                    break;
                }
                phase += (48.0 + 92.0 * e_f) * LUT_PER_HZ;
                let body = fast_sin_lut(phase) * e_b * 0.54;
                lp = lp * 0.65 + rng.next_f32() * 0.35;
                let beater = lp * e_c * 0.12;
                let v = (body + beater) * vel;
                l[u] += v;
                r[u] += v;
                vl[u] += v * 0.10;
                vr[u] += v * 0.10;
            }
            e_f *= m_f;
            e_b *= m_b;
            e_c *= m_c;
        }
    };

    let add_snare = |start: isize,
                     vel: f32,
                     rng: &mut Rng,
                     l: &mut [f32],
                     r: &mut [f32],
                     vl: &mut [f32],
                     vr: &mut [f32]| {
        let len = (0.19 * SR) as usize;
        let mut p1 = 0.0f32;
        let mut p2 = 0.0f32;
        let mut hp = 0.0f32;
        let mut prev = 0.0f32;
        let mut lp = 0.0f32;
        let mut e_f = 1.0f32;
        let mut e_sh = 1.0f32;
        let mut e_w = 1.0f32;
        let m_f = (-45.0 / SR).exp();
        let m_sh = (-24.0 / SR).exp();
        let m_w = (-18.0 / SR).exp();
        let d2 = 335.0 * LUT_PER_HZ;

        for i in 0..len {
            let idx = start + i as isize;
            if idx >= 0 {
                let u = idx as usize;
                if u >= total_samples {
                    break;
                }
                p1 += (182.0 + 28.0 * e_f) * LUT_PER_HZ;
                p2 += d2;
                let n = rng.next_f32();
                hp = 0.78 * (hp + n - prev);
                prev = n;
                lp = lp * 0.38 + hp * 0.62;
                let shell = (fast_sin_lut(p1) * 0.24 + fast_sin_lut(p2) * 0.08) * e_sh;
                let wires = lp * e_w * 0.28;
                let v = (shell + wires) * vel;
                l[u] += v * 0.96;
                r[u] += v * 1.04;
                vl[u] += v * 0.38;
                vr[u] += v * 0.42;
            }
            e_f *= m_f;
            e_sh *= m_sh;
            e_w *= m_w;
        }
    };

    let add_cymbal = |start: isize,
                      vel: f32,
                      dur_sec: f32,
                      rng: &mut Rng,
                      l: &mut [f32],
                      r: &mut [f32],
                      vl: &mut [f32],
                      vr: &mut [f32]| {
        let len = (dur_sec * SR) as usize;
        let mut hp = 0.0f32;
        let mut prev = 0.0f32;
        let mut lp = 0.0f32;
        let mut env_d = 1.0f32;
        let m_d = (-2.4 / SR).exp();
        let atk_step = 1.0 / (0.018 * SR);
        let mut atk = 0.0f32;
        for i in 0..len {
            let idx = start + i as isize;
            if idx >= 0 {
                let u = idx as usize;
                if u >= total_samples {
                    break;
                }
                let n = rng.next_f32();
                hp = 0.82 * (hp + n - prev);
                prev = n;
                lp = lp * 0.25 + hp * 0.75;
                atk = (atk + atk_step).min(1.0);
                let v = lp * atk * env_d * 0.085 * vel;
                l[u] += v * 1.12;
                r[u] += v * 0.88;
                vl[u] += v * 0.45;
                vr[u] += v * 0.50;
            }
            env_d *= m_d;
        }
    };

    let add_bass = |start: usize, dur_sec: f32, bass_midi: f32, vel: f32, l: &mut [f32], r: &mut [f32]| {
        let f0 = midi_to_freq(bass_midi);
        let len = ((dur_sec + 0.12).min(4.5) * SR) as usize;
        let dur_samples = (dur_sec * SR) as usize;
        let rel_inv = 1.0 / (0.12 * SR);
        let atk_step = 1.0 / (0.018 * SR);
        const PHASE_PER_HZ: f64 = 4294967296.0 / 44100.0;
        let d1 = (f0 as f64 * PHASE_PER_HZ) as u32;
        let d2 = d1.wrapping_mul(2);
        let d3 = d1.wrapping_mul(3);
        let mut p1 = 0u32;
        let mut p2 = 0u32;
        let mut p3 = 0u32;
        let mut e1 = 1.0f32;
        let mut e2 = 1.0f32;
        let mut e3 = 1.0f32;
        let m1 = (-1.15 / SR).exp();
        let m2 = (-3.4 / SR).exp();
        let m3 = (-6.0 / SR).exp();
        let mut atk = 0.0f32;

        let max_i = len.min(total_samples.saturating_sub(start));
        for i in 0..max_i {
            let u = start + i;
            p1 = p1.wrapping_add(d1);
            p2 = p2.wrapping_add(d2);
            p3 = p3.wrapping_add(d3);
            atk = (atk + atk_step).min(1.0);
            let release = if i > dur_samples {
                (1.0 - (i - dur_samples) as f32 * rel_inv).max(0.0)
            } else {
                1.0
            };
            let sig = (fast_sin_u32(p1) * 0.30 * e1
                + fast_sin_u32(p2) * 0.11 * e2
                + fast_sin_u32(p3) * 0.035 * e3)
                * atk
                * release
                * vel;
            l[u] += sig;
            r[u] += sig;
            e1 *= m1;
            e2 *= m2;
            e3 *= m3;
        }
    };

    let add_pad = |start: usize,
                   dur_sec: f32,
                   bass_midi: f32,
                   qual: u32,
                   vel: f32,
                   l: &mut [f32],
                   r: &mut [f32],
                   vl: &mut [f32],
                   vr: &mut [f32]| {
        let root_mid = bass_midi + 12.0;
        let (intervals, count): ([f32; 4], usize) = match qual {
            2 => ([0.0, 3.0, 7.0, 12.0], 4),
            1 => ([0.0, 4.0, 7.0, 12.0], 4),
            _ => ([0.0, 7.0, 12.0, 0.0], 3),
        };
        const PHASE_PER_HZ: f64 = 4294967296.0 / 44100.0;
        let mut d_l = [0u32; 4];
        let mut d_r = [0u32; 4];
        for k in 0..count {
            let f = midi_to_freq(root_mid + intervals[k]) as f64;
            d_l[k] = (f * 0.9983 * PHASE_PER_HZ) as u32;
            d_r[k] = (f * 1.0017 * PHASE_PER_HZ) as u32;
        }
        let mut p_l = [0u32; 4];
        let mut p_r = [0u32; 4];

        let attack_sec = (dur_sec * 0.28).min(0.24).max(0.02);
        let release_sec = (dur_sec * 0.35).min(0.38).max(0.03);
        let dur_samples = (dur_sec * SR) as usize;
        let total_len = ((dur_sec + release_sec) * SR) as usize;
        let atk_step = 1.0 / (attack_sec * SR);
        let rel_inv = 1.0 / (release_sec * SR);
        let mut env_in = 0.0f32;
        let base_scale = vel * 0.09;

        let max_i = total_len.min(total_samples.saturating_sub(start));
        for i in 0..max_i {
            let u = start + i;
            env_in = (env_in + atk_step).min(1.0);
            let env_out = if i > dur_samples {
                (1.0 - (i - dur_samples) as f32 * rel_inv).max(0.0)
            } else {
                1.0
            };
            let env = env_in * env_out * base_scale;
            let mut sl = 0.0f32;
            let mut sr_v = 0.0f32;
            for k in 0..count {
                p_l[k] = p_l[k].wrapping_add(d_l[k]);
                p_r[k] = p_r[k].wrapping_add(d_r[k]);
                let w = if k == 0 { 0.34 } else { 0.24 };
                sl += (fast_sin_u32(p_l[k]) + 0.14 * fast_sin_u32(p_l[k].wrapping_mul(2))) * w;
                sr_v += (fast_sin_u32(p_r[k]) + 0.14 * fast_sin_u32(p_r[k].wrapping_mul(2))) * w;
            }
            let ol = sl * env;
            let or_v = sr_v * env;
            l[u] += ol;
            r[u] += or_v;
            vl[u] += ol * 0.55;
            vr[u] += or_v * 0.55;
        }
    };

    // Walk every playback bar in plan_buf
    let plan = unsafe { &SYNTH.plan_buf };
    for b_idx in 0..bars_n {
        let base = b_idx * BAR_STRIDE;
        if base + BAR_STRIDE > plan.len() {
            break;
        }
        let start_sec = plan[base];
        let end_sec = plan[base + 1];
        let num_beats = (plan[base + 2] as usize).max(2);
        let is_silent = plan[base + 3] > 0.5;
        let role = plan[base + 4] as u32; // 0=intro, 1=verse, 2=chorus, 3=outro
        let energy = plan[base + 5];
        let is_final = plan[base + 6] > 0.5;
        let is_phrase_end = plan[base + 7] > 0.5;
        let chord_count = (plan[base + 8] as usize).clamp(1, 2);

        if is_silent {
            continue;
        }

        let bar_dur = (end_sec - start_sec).max(0.4);
        let beat_dur = bar_dur / num_beats as f32;
        let is_intro = role == 0;
        let is_chorus = role == 2;
        let is_outro = role == 3;

        // 1. Bass + String Pad
        for c_idx in 0..chord_count {
            let co = base + 9 + c_idx * 4;
            let c_start_frac = plan[co];
            let c_dur_frac = plan[co + 1];
            let c_bass_midi = plan[co + 2];
            let c_qual = plan[co + 3] as u32;

            let c_start_sec = start_sec + c_start_frac * bar_dur;
            let c_dur_sec = (c_dur_frac * bar_dur).max(0.25);
            let c_start_sample = (c_start_sec * SR) as usize;

            let bass_gain = if has_builtin_bass != 0 {
                0.22
            } else if is_intro {
                0.62
            } else if is_chorus {
                0.88
            } else {
                0.75
            };

            let pad_gain = match style_id {
                3 => {
                    if is_chorus {
                        0.95
                    } else {
                        0.78
                    }
                }
                0 => {
                    if is_chorus {
                        0.75
                    } else {
                        0.56
                    }
                }
                _ => {
                    if is_chorus {
                        0.55
                    } else {
                        0.38
                    }
                }
            };

            if is_final {
                add_bass(c_start_sample, c_dur_sec + 1.1, c_bass_midi, bass_gain * 0.85, &mut left, &mut right);
                add_pad(
                    c_start_sample,
                    c_dur_sec + 1.2,
                    c_bass_midi,
                    c_qual,
                    pad_gain * 0.9,
                    &mut left,
                    &mut right,
                    &mut verb_l,
                    &mut verb_r,
                );
            } else {
                add_bass(c_start_sample, c_dur_sec * 0.94, c_bass_midi, bass_gain, &mut left, &mut right);
                if style_id == 2 && c_dur_frac >= 0.9 && num_beats == 4 {
                    let s1 = ((c_start_sec + beat_dur * 2.5) * SR) as usize;
                    add_bass(s1, beat_dur * 0.7, c_bass_midi, bass_gain * 0.65, &mut left, &mut right);
                    let s2 = ((c_start_sec + beat_dur * 3.5) * SR) as usize;
                    add_bass(s2, beat_dur * 0.45, c_bass_midi + 7.0, bass_gain * 0.55, &mut left, &mut right);
                }
                add_pad(
                    c_start_sample,
                    c_dur_sec * 0.96,
                    c_bass_midi,
                    c_qual,
                    pad_gain,
                    &mut left,
                    &mut right,
                    &mut verb_l,
                    &mut verb_r,
                );
            }
        }

        // 2. Style-Specific Percussion
        if style_id == 3 {
            continue;
        }

        let jitter = |rng: &mut Rng| -> isize { (rng.next_f32() * 0.004 * SR) as isize };

        if is_final {
            let s0 = (start_sec * SR) as isize;
            if style_id == 2 {
                add_kick(s0, 0.75, &mut rng, &mut left, &mut right, &mut verb_l, &mut verb_r);
            } else {
                add_cajon_bass(s0, 0.65, &mut rng, &mut left, &mut right, &mut verb_l, &mut verb_r);
            }
            add_cymbal(s0, 0.70, 1.8, &mut rng, &mut left, &mut right, &mut verb_l, &mut verb_r);
            continue;
        }

        if is_intro && style_id != 2 {
            if is_phrase_end {
                for b in 0..num_beats {
                    let s = ((start_sec + b as f32 * beat_dur) * SR) as isize + jitter(&mut rng);
                    add_shaker(s, 0.35 + b as f32 * 0.08, 0.065, &mut rng, &mut left, &mut right, &mut verb_l, &mut verb_r);
                }
            }
            continue;
        }

        let drum_scale = if is_outro {
            0.52
        } else if is_chorus {
            0.95
        } else {
            0.74
        };

        if style_id == 0 {
            // Ballad Cajon
            if num_beats == 3 {
                add_cajon_bass((start_sec * SR) as isize, 0.78 * drum_scale, &mut rng, &mut left, &mut right, &mut verb_l, &mut verb_r);
                let j1 = jitter(&mut rng);
                add_shaker(((start_sec + beat_dur) * SR) as isize + j1, 0.55 * drum_scale, 0.055, &mut rng, &mut left, &mut right, &mut verb_l, &mut verb_r);
                let j2 = jitter(&mut rng);
                add_shaker(((start_sec + beat_dur * 2.0) * SR) as isize + j2, 0.45 * drum_scale, 0.055, &mut rng, &mut left, &mut right, &mut verb_l, &mut verb_r);
                if is_chorus {
                    let j3 = jitter(&mut rng);
                    add_wood_rim(((start_sec + beat_dur * 2.0) * SR) as isize + j3, 0.32 * drum_scale, true, &mut rng, &mut left, &mut right, &mut verb_l, &mut verb_r);
                }
            } else {
                add_cajon_bass((start_sec * SR) as isize, 0.82 * drum_scale, &mut rng, &mut left, &mut right, &mut verb_l, &mut verb_r);
                if !is_outro {
                    let j = jitter(&mut rng);
                    add_wood_rim(
                        ((start_sec + beat_dur) * SR) as isize + j,
                        (if is_chorus { 0.48 } else { 0.28 }) * drum_scale,
                        true,
                        &mut rng,
                        &mut left,
                        &mut right,
                        &mut verb_l,
                        &mut verb_r,
                    );
                }
                let j_b3 = jitter(&mut rng);
                if is_chorus {
                    add_cajon_bass(((start_sec + beat_dur * 2.5) * SR) as isize + j_b3, 0.52 * drum_scale, &mut rng, &mut left, &mut right, &mut verb_l, &mut verb_r);
                } else {
                    add_cajon_bass(((start_sec + beat_dur * 2.0) * SR) as isize + j_b3, 0.46 * drum_scale, &mut rng, &mut left, &mut right, &mut verb_l, &mut verb_r);
                }
                let j_b4 = jitter(&mut rng);
                add_wood_rim(
                    ((start_sec + beat_dur * 3.0) * SR) as isize + j_b4,
                    (if is_chorus { 0.52 } else { 0.34 }) * drum_scale,
                    !is_chorus,
                    &mut rng,
                    &mut left,
                    &mut right,
                    &mut verb_l,
                    &mut verb_r,
                );
                for b in 0..num_beats {
                    let j_on = jitter(&mut rng);
                    let j_off = jitter(&mut rng);
                    let on_s = ((start_sec + b as f32 * beat_dur) * SR) as isize + j_on;
                    let off_s = ((start_sec + (b as f32 + 0.5) * beat_dur) * SR) as isize + j_off;
                    let on_vel = (if b == 0 || b == 2 { 0.58 } else { 0.42 }) * drum_scale;
                    add_shaker(on_s, on_vel, 0.055, &mut rng, &mut left, &mut right, &mut verb_l, &mut verb_r);
                    add_shaker(off_s, 0.28 * drum_scale, 0.042, &mut rng, &mut left, &mut right, &mut verb_l, &mut verb_r);
                }
                if is_phrase_end && !is_outro {
                    add_cajon_bass(((start_sec + beat_dur * 3.75) * SR) as isize, 0.42 * drum_scale, &mut rng, &mut left, &mut right, &mut verb_l, &mut verb_r);
                }
            }
        } else if style_id == 1 {
            // Folk Rimshot
            add_kick((start_sec * SR) as isize, 0.72 * drum_scale, &mut rng, &mut left, &mut right, &mut verb_l, &mut verb_r);
            if num_beats == 3 {
                let j1 = jitter(&mut rng);
                let j2 = jitter(&mut rng);
                add_wood_rim(((start_sec + beat_dur) * SR) as isize + j1, 0.45 * drum_scale, true, &mut rng, &mut left, &mut right, &mut verb_l, &mut verb_r);
                add_wood_rim(((start_sec + beat_dur * 2.0) * SR) as isize + j2, 0.36 * drum_scale, true, &mut rng, &mut left, &mut right, &mut verb_l, &mut verb_r);
            } else {
                let j1 = jitter(&mut rng);
                let j2 = jitter(&mut rng);
                let j3 = jitter(&mut rng);
                add_wood_rim(((start_sec + beat_dur) * SR) as isize + j1, 0.52 * drum_scale, true, &mut rng, &mut left, &mut right, &mut verb_l, &mut verb_r);
                add_kick(((start_sec + beat_dur * 2.5) * SR) as isize + j2, 0.55 * drum_scale, &mut rng, &mut left, &mut right, &mut verb_l, &mut verb_r);
                add_wood_rim(((start_sec + beat_dur * 3.0) * SR) as isize + j3, 0.58 * drum_scale, true, &mut rng, &mut left, &mut right, &mut verb_l, &mut verb_r);
            }
            for b in 0..num_beats {
                let j1 = jitter(&mut rng);
                let j2 = jitter(&mut rng);
                add_shaker(((start_sec + b as f32 * beat_dur) * SR) as isize + j1, 0.62 * drum_scale, 0.045, &mut rng, &mut left, &mut right, &mut verb_l, &mut verb_r);
                add_shaker(((start_sec + (b as f32 + 0.5) * beat_dur) * SR) as isize + j2, 0.34 * drum_scale, 0.038, &mut rng, &mut left, &mut right, &mut verb_l, &mut verb_r);
            }
            if is_phrase_end && is_chorus {
                add_cymbal((start_sec * SR) as isize, 0.45, 0.9, &mut rng, &mut left, &mut right, &mut verb_l, &mut verb_r);
            }
        } else {
            // Pop / Rock Kit
            let rock_scale = energy * 0.9;
            add_kick((start_sec * SR) as isize, 0.92 * rock_scale, &mut rng, &mut left, &mut right, &mut verb_l, &mut verb_r);
            if num_beats == 3 {
                let j = jitter(&mut rng);
                add_snare(((start_sec + beat_dur * 2.0) * SR) as isize + j, 0.75 * rock_scale, &mut rng, &mut left, &mut right, &mut verb_l, &mut verb_r);
            } else {
                let j1 = jitter(&mut rng);
                let j2 = jitter(&mut rng);
                let j3 = jitter(&mut rng);
                add_snare(((start_sec + beat_dur) * SR) as isize + j1, 0.82 * rock_scale, &mut rng, &mut left, &mut right, &mut verb_l, &mut verb_r);
                add_kick(((start_sec + beat_dur * 2.0) * SR) as isize + j2, 0.80 * rock_scale, &mut rng, &mut left, &mut right, &mut verb_l, &mut verb_r);
                if is_chorus {
                    let j25 = jitter(&mut rng);
                    add_kick(((start_sec + beat_dur * 2.5) * SR) as isize + j25, 0.62 * rock_scale, &mut rng, &mut left, &mut right, &mut verb_l, &mut verb_r);
                }
                add_snare(((start_sec + beat_dur * 3.0) * SR) as isize + j3, 0.86 * rock_scale, &mut rng, &mut left, &mut right, &mut verb_l, &mut verb_r);
                if is_phrase_end && !is_outro {
                    add_snare(((start_sec + beat_dur * 3.5) * SR) as isize, 0.55 * rock_scale, &mut rng, &mut left, &mut right, &mut verb_l, &mut verb_r);
                    add_snare(((start_sec + beat_dur * 3.75) * SR) as isize, 0.68 * rock_scale, &mut rng, &mut left, &mut right, &mut verb_l, &mut verb_r);
                }
            }
            for b in 0..num_beats {
                let j1 = jitter(&mut rng);
                let j2 = jitter(&mut rng);
                add_shaker(((start_sec + b as f32 * beat_dur) * SR) as isize + j1, 0.85 * rock_scale, 0.036, &mut rng, &mut left, &mut right, &mut verb_l, &mut verb_r);
                add_shaker(((start_sec + (b as f32 + 0.5) * beat_dur) * SR) as isize + j2, 0.50 * rock_scale, 0.030, &mut rng, &mut left, &mut right, &mut verb_l, &mut verb_r);
            }
            if is_chorus && b_idx % 4 == 0 {
                add_cymbal((start_sec * SR) as isize, 0.62, 1.2, &mut rng, &mut left, &mut right, &mut verb_l, &mut verb_r);
            }
        }
    }

    // Single-pass 4-tap low-passed stereo room reverb (4x less memory traffic!) + peak tracking
    let mut bl0 = [0.0f32; 751];
    let mut bl1 = [0.0f32; 1087];
    let mut bl2 = [0.0f32; 1489];
    let mut bl3 = [0.0f32; 2027];
    let mut br0 = [0.0f32; 823];
    let mut br1 = [0.0f32; 1171];
    let mut br2 = [0.0f32; 1579];
    let mut br3 = [0.0f32; 2141];
    let mut lpl = [0.0f32; 4];
    let mut lpr = [0.0f32; 4];
    let mut pl = [0usize; 4];
    let mut pr = [0usize; 4];

    let mut peak = 0.001f32;
    for i in 0..total_samples {
        let in_l = verb_l[i];
        let in_r = verb_r[i];

        lpl[0] = lpl[0] * 0.45 + bl0[pl[0]] * 0.55;
        bl0[pl[0]] = in_l + lpl[0] * 0.42;
        pl[0] += 1; if pl[0] == 751 { pl[0] = 0; }

        lpl[1] = lpl[1] * 0.45 + bl1[pl[1]] * 0.55;
        bl1[pl[1]] = in_l + lpl[1] * 0.42;
        pl[1] += 1; if pl[1] == 1087 { pl[1] = 0; }

        lpl[2] = lpl[2] * 0.45 + bl2[pl[2]] * 0.55;
        bl2[pl[2]] = in_l + lpl[2] * 0.42;
        pl[2] += 1; if pl[2] == 1489 { pl[2] = 0; }

        lpl[3] = lpl[3] * 0.45 + bl3[pl[3]] * 0.55;
        bl3[pl[3]] = in_l + lpl[3] * 0.42;
        pl[3] += 1; if pl[3] == 2027 { pl[3] = 0; }

        lpr[0] = lpr[0] * 0.45 + br0[pr[0]] * 0.55;
        br0[pr[0]] = in_r + lpr[0] * 0.42;
        pr[0] += 1; if pr[0] == 823 { pr[0] = 0; }

        lpr[1] = lpr[1] * 0.45 + br1[pr[1]] * 0.55;
        br1[pr[1]] = in_r + lpr[1] * 0.42;
        pr[1] += 1; if pr[1] == 1171 { pr[1] = 0; }

        lpr[2] = lpr[2] * 0.45 + br2[pr[2]] * 0.55;
        br2[pr[2]] = in_r + lpr[2] * 0.42;
        pr[2] += 1; if pr[2] == 1579 { pr[2] = 0; }

        lpr[3] = lpr[3] * 0.45 + br3[pr[3]] * 0.55;
        br3[pr[3]] = in_r + lpr[3] * 0.42;
        pr[3] += 1; if pr[3] == 2141 { pr[3] = 0; }

        let nl = left[i] + lpl[0] * 0.22 + lpl[1] * 0.16 + lpl[2] * 0.12 + lpl[3] * 0.09;
        let nr = right[i] + lpr[0] * 0.22 + lpr[1] * 0.16 + lpr[2] * 0.12 + lpr[3] * 0.09;
        left[i] = nl;
        right[i] = nr;
        let a = nl.abs().max(nr.abs());
        if a > peak {
            peak = a;
        }
    }
    let norm = (0.82 / peak).min(1.05);

    let data_bytes = total_samples * 4;
    let total_wav_bytes = 44 + data_bytes;
    let wav = unsafe {
        SYNTH.wav_buf.resize(total_wav_bytes, 0);
        &mut SYNTH.wav_buf
    };

    wav[0..4].copy_from_slice(b"RIFF");
    wav[4..8].copy_from_slice(&((36 + data_bytes) as u32).to_le_bytes());
    wav[8..12].copy_from_slice(b"WAVE");
    wav[12..16].copy_from_slice(b"fmt ");
    wav[16..20].copy_from_slice(&16u32.to_le_bytes());
    wav[20..22].copy_from_slice(&1u16.to_le_bytes());
    wav[22..24].copy_from_slice(&2u16.to_le_bytes());
    wav[24..28].copy_from_slice(&(SR_U as u32).to_le_bytes());
    wav[28..32].copy_from_slice(&((SR_U * 4) as u32).to_le_bytes());
    wav[32..34].copy_from_slice(&4u16.to_le_bytes());
    wav[34..36].copy_from_slice(&16u16.to_le_bytes());
    wav[36..40].copy_from_slice(b"data");
    wav[40..44].copy_from_slice(&(data_bytes as u32).to_le_bytes());

    let mut pos = 44;
    for i in 0..total_samples {
        let sl = (fast_tanh(left[i] * norm) * 32767.0).round() as i16;
        let sr_s = (fast_tanh(right[i] * norm) * 32767.0).round() as i16;
        let bl = sl.to_le_bytes();
        let br = sr_s.to_le_bytes();
        wav[pos] = bl[0];
        wav[pos + 1] = bl[1];
        wav[pos + 2] = br[0];
        wav[pos + 3] = br[1];
        pos += 4;
    }

    total_wav_bytes as u32
}

#[no_mangle]
pub extern "C" fn synth_wav_ptr() -> *const u8 {
    unsafe { SYNTH.wav_buf.as_ptr() }
}

#[no_mangle]
pub extern "C" fn synth_release() {
    unsafe {
        SYNTH.plan_buf.clear();
        SYNTH.plan_buf.shrink_to_fit();
        SYNTH.wav_buf.clear();
        SYNTH.wav_buf.shrink_to_fit();
    }
}

// ============================================================================
// PART 3: FFT-ACCELERATED O(N log N) YIN PITCH DETECTOR & BATCH TRANSCRIBER
// ============================================================================
// Computes exact YIN difference function:
//   d(tau) = sum_{j=0}^{W-1} (x[j] - x[j+tau])^2
//          = E0 + E(tau) - 2 * IFFT(FFT(x[0..2W]) * conj(FFT(x[0..W] || 0)))[tau]
// Using Hermitian packing of two real signals into ONE forward complex FFT + ONE IFFT.
// Zero heap allocations per frame during real-time Tuner / Wait Mode execution!

const MAX_YIN_N: usize = 4096;

struct YinFftEngine {
    input: Vec<f32>,
    z_re: Vec<f32>,
    z_im: Vec<f32>,
    c_re: Vec<f32>,
    c_im: Vec<f32>,
    prefix_sq: Vec<f64>,
    cmndf: Vec<f32>,

    // Cached twiddle factors for the active FFT size (2048 or 4096)
    twiddle_n: usize,
    cos_lut: Vec<f32>,
    sin_lut: Vec<f32>,
    bit_rev: Vec<u16>,

    last_freq: f32,
    last_clarity: f32,

    // Batch audio transcriber buffers (allocated once per audio file, released immediately after)
    mono_buf: Vec<f32>,
    out_frames: Vec<f32>, // packed [freq, clarity, rms] per frame
}

impl YinFftEngine {
    const fn new() -> Self {
        Self {
            input: Vec::new(),
            z_re: Vec::new(),
            z_im: Vec::new(),
            c_re: Vec::new(),
            c_im: Vec::new(),
            prefix_sq: Vec::new(),
            cmndf: Vec::new(),
            twiddle_n: 0,
            cos_lut: Vec::new(),
            sin_lut: Vec::new(),
            bit_rev: Vec::new(),
            last_freq: 0.0,
            last_clarity: 0.0,
            mono_buf: Vec::new(),
            out_frames: Vec::new(),
        }
    }

    fn ensure_tables(&mut self, n: usize) {
        if self.z_re.len() < n {
            self.z_re.resize(n, 0.0);
            self.z_im.resize(n, 0.0);
            self.c_re.resize(n, 0.0);
            self.c_im.resize(n, 0.0);
            self.prefix_sq.resize(n + 1, 0.0);
            self.cmndf.resize(n / 2 + 2, 0.0);
        }
        if self.twiddle_n == n {
            return;
        }
        let half = n >> 1;
        self.cos_lut.resize(half, 0.0);
        self.sin_lut.resize(half, 0.0);
        self.bit_rev.resize(n, 0);
        let step = 2.0 * PI / (n as f32);
        for k in 0..half {
            let ang = step * (k as f32);
            self.cos_lut[k] = ang.cos();
            self.sin_lut[k] = ang.sin();
        }
        let bits = n.trailing_zeros();
        for i in 0..n {
            let mut r = 0usize;
            let mut v = i;
            for _ in 0..bits {
                r = (r << 1) | (v & 1);
                v >>= 1;
            }
            self.bit_rev[i] = r as u16;
        }
        self.twiddle_n = n;
    }

    /// In-place radix-2 Cooley-Tukey FFT (`inverse == false` -> forward, `true` -> inverse normalized by 1/N).
    fn fft_inplace(
        re: &mut [f32],
        im: &mut [f32],
        n: usize,
        inverse: bool,
        cos_lut: &[f32],
        sin_lut: &[f32],
        bit_rev: &[u16],
    ) {
        // Bit-reversal permutation
        for i in 0..n {
            let j = bit_rev[i] as usize;
            if i < j {
                re.swap(i, j);
                im.swap(i, j);
            }
        }

        let mut size = 2usize;
        while size <= n {
            let half = size >> 1;
            let stride = n / size;
            let mut start = 0usize;
            while start < n {
                for j in 0..half {
                    let tw_idx = j * stride;
                    let wr = unsafe { *cos_lut.get_unchecked(tw_idx) };
                    let wi_raw = unsafe { *sin_lut.get_unchecked(tw_idx) };
                    let wi = if inverse { wi_raw } else { -wi_raw };

                    let i0 = start + j;
                    let i1 = i0 + half;
                    unsafe {
                        let r1 = *re.get_unchecked(i1);
                        let m1 = *im.get_unchecked(i1);
                        let tr = wr * r1 - wi * m1;
                        let ti = wr * m1 + wi * r1;
                        let r0 = *re.get_unchecked(i0);
                        let m0 = *im.get_unchecked(i0);
                        *re.get_unchecked_mut(i0) = r0 + tr;
                        *im.get_unchecked_mut(i0) = m0 + ti;
                        *re.get_unchecked_mut(i1) = r0 - tr;
                        *im.get_unchecked_mut(i1) = m0 - ti;
                    }
                }
                start += size;
            }
            size <<= 1;
        }

        if inverse {
            let inv_n = 1.0 / (n as f32);
            #[cfg(target_feature = "simd128")]
            unsafe {
                let sv = f32x4_splat(inv_n);
                let mut i = 0;
                while i + 4 <= n {
                    let vr = f32x4_mul(v128_load(re.as_ptr().add(i) as *const v128), sv);
                    let vi = f32x4_mul(v128_load(im.as_ptr().add(i) as *const v128), sv);
                    v128_store(re.as_mut_ptr().add(i) as *mut v128, vr);
                    v128_store(im.as_mut_ptr().add(i) as *mut v128, vi);
                    i += 4;
                }
            }
            #[cfg(not(target_feature = "simd128"))]
            {
                for i in 0..n {
                    re[i] *= inv_n;
                    im[i] *= inv_n;
                }
            }
        }
    }

    /// Runs FFT-accelerated YIN on `x[0..n]` (`n` power of 2 in 512..=4096).
    /// Returns `(found, freq, clarity, rms)`.
    fn detect_slice(
        &mut self,
        x_ptr: *const f32,
        n: usize,
        sample_rate: f32,
        min_freq: f32,
        max_freq: f32,
        threshold: f32,
        min_rms: f32,
    ) -> (bool, f32, f32, f32) {
        if n < 512 || n > MAX_YIN_N || !n.is_power_of_two() {
            return (false, 0.0, 0.0, 0.0);
        }
        self.ensure_tables(n);
        let half = n >> 1;

        // 1. Prefix sum of squares + RMS noise gate
        let mut sum_sq = 0.0f64;
        self.prefix_sq[0] = 0.0;
        for i in 0..n {
            let v = unsafe { *x_ptr.add(i) };
            sum_sq += (v as f64) * (v as f64);
            self.prefix_sq[i + 1] = sum_sq;
        }
        let rms = (sum_sq / (n as f64)).sqrt() as f32;
        if rms < min_rms {
            return (false, 0.0, 0.0, rms);
        }

        let min_tau = ((sample_rate / max_freq.max(20.0)) as usize).max(2);
        let max_tau = ((sample_rate / min_freq.max(15.0)) as usize).min(half.saturating_sub(2));
        if max_tau <= min_tau {
            return (false, 0.0, 0.0, rms);
        }

        // 2. Pack real signals A = x[0..half] || 0 and B = x[0..n] into Z = A + i*B
        for i in 0..half {
            let v = unsafe { *x_ptr.add(i) };
            self.z_re[i] = v;
            self.z_im[i] = v;
        }
        for i in half..n {
            let v = unsafe { *x_ptr.add(i) };
            self.z_re[i] = 0.0;
            self.z_im[i] = v;
        }

        Self::fft_inplace(
            &mut self.z_re[..n],
            &mut self.z_im[..n],
            n,
            false,
            &self.cos_lut,
            &self.sin_lut,
            &self.bit_rev,
        );

        // 3. Unpack A[k] and B[k] via Hermitian symmetry & compute C[k] = B[k] * conj(A[k])
        {
            // k = 0 (DC): A[0] = z_re[0], B[0] = z_im[0]
            self.c_re[0] = self.z_im[0] * self.z_re[0];
            self.c_im[0] = 0.0;
            // k = N/2 (Nyquist)
            self.c_re[half] = self.z_im[half] * self.z_re[half];
            self.c_im[half] = 0.0;

            for k in 1..half {
                let nk = n - k;
                let zr_k = self.z_re[k];
                let zi_k = self.z_im[k];
                let zr_nk = self.z_re[nk];
                let zi_nk = self.z_im[nk];

                let a_re = 0.5 * (zr_k + zr_nk);
                let a_im = 0.5 * (zi_k - zi_nk);
                let b_re = 0.5 * (zi_k + zi_nk);
                let b_im = 0.5 * (zr_nk - zr_k);

                // C[k] = B[k] * conj(A[k])
                let cr = b_re * a_re + b_im * a_im;
                let ci = b_im * a_re - b_re * a_im;
                self.c_re[k] = cr;
                self.c_im[k] = ci;
                // Hermitian conjugate at N - k
                self.c_re[nk] = cr;
                self.c_im[nk] = -ci;
            }
        }

        // 4. Inverse FFT -> c_re[tau] == sum_{j=0}^{half-1} x[j] * x[j + tau]
        Self::fft_inplace(
            &mut self.c_re[..n],
            &mut self.c_im[..n],
            n,
            true,
            &self.cos_lut,
            &self.sin_lut,
            &self.bit_rev,
        );

        // 5. Difference function d(tau) & Cumulative Mean Normalized Difference d'(tau)
        let e0 = self.prefix_sq[half];
        self.cmndf[0] = 1.0;
        let mut running_sum = 0.0f64;
        for tau in 1..=(max_tau + 1) {
            let e_tau = self.prefix_sq[tau + half] - self.prefix_sq[tau];
            let d = (e0 + e_tau - 2.0 * (self.c_re[tau] as f64)).max(0.0);
            running_sum += d;
            if running_sum > 1e-12 {
                self.cmndf[tau] = ((d * (tau as f64)) / running_sum) as f32;
            } else {
                self.cmndf[tau] = 1.0;
            }
        }

        // 6. First local minimum below threshold (fallback to global minimum < 0.35)
        let mut tau_est: isize = -1;
        let mut t = min_tau;
        while t <= max_tau {
            if self.cmndf[t] < threshold {
                while t + 1 <= max_tau && self.cmndf[t + 1] < self.cmndf[t] {
                    t += 1;
                }
                tau_est = t as isize;
                break;
            }
            t += 1;
        }

        if tau_est < 0 {
            let mut min_val = 1.0f32;
            let mut best_t = min_tau;
            for k in min_tau..=max_tau {
                if self.cmndf[k] < min_val {
                    min_val = self.cmndf[k];
                    best_t = k;
                }
            }
            if min_val >= 0.35 {
                return (false, 0.0, 0.0, rms);
            }
            tau_est = best_t as isize;
        }

        let ti = tau_est as usize;
        // 7. Parabolic interpolation around local minimum
        let s0 = self.cmndf[ti - 1];
        let s1 = self.cmndf[ti];
        let s2 = self.cmndf[ti + 1];
        let denom = 2.0 * (2.0 * s1 - s2 - s0);
        let better_tau = if denom.abs() > 1e-9 {
            (ti as f32) + (s2 - s0) / denom
        } else {
            ti as f32
        };

        if better_tau <= 0.0 {
            return (false, 0.0, 0.0, rms);
        }
        let freq = sample_rate / better_tau;
        if freq < min_freq || freq > max_freq {
            return (false, 0.0, 0.0, rms);
        }
        let clarity = (1.0 - s1).clamp(0.0, 1.0);
        (true, freq, clarity, rms)
    }
}

static mut YIN: YinFftEngine = YinFftEngine::new();

#[no_mangle]
pub extern "C" fn yin_input_ptr() -> *mut f32 {
    unsafe {
        if YIN.input.len() < MAX_YIN_N {
            YIN.input.resize(MAX_YIN_N, 0.0);
        }
        YIN.input.as_mut_ptr()
    }
}

#[no_mangle]
pub extern "C" fn yin_detect(
    len: u32,
    sample_rate: f32,
    min_freq: f32,
    max_freq: f32,
    threshold: f32,
    min_rms: f32,
) -> i32 {
    unsafe {
        let ptr = YIN.input.as_ptr();
        let (ok, freq, clarity, _rms) = YIN.detect_slice(
            ptr,
            len as usize,
            sample_rate,
            min_freq,
            max_freq,
            threshold,
            min_rms,
        );
        if ok {
            YIN.last_freq = freq;
            YIN.last_clarity = clarity;
            1
        } else {
            YIN.last_freq = 0.0;
            YIN.last_clarity = 0.0;
            0
        }
    }
}

#[no_mangle]
pub extern "C" fn yin_result_freq() -> f32 {
    unsafe { YIN.last_freq }
}

#[no_mangle]
pub extern "C" fn yin_result_clarity() -> f32 {
    unsafe { YIN.last_clarity }
}

#[no_mangle]
pub extern "C" fn transcribe_alloc_mono(len: u32) -> *mut f32 {
    unsafe {
        YIN.mono_buf.resize(len as usize, 0.0);
        YIN.mono_buf.as_mut_ptr()
    }
}

/// Runs batch FFT-YIN across an entire mono audio track in ONE WASM call.
/// Writes packed `[freq, clarity, rms]` (3 floats) per frame into `transcribe_out_ptr()`.
/// Returns total number of frames processed.
#[no_mangle]
pub extern "C" fn transcribe_batch_yin(
    len: u32,
    sample_rate: f32,
    win_size: u32,
    hop_size: u32,
    min_freq: f32,
    max_freq: f32,
    threshold: f32,
    min_rms: f32,
) -> u32 {
    let n = len as usize;
    let win = (win_size as usize).clamp(512, MAX_YIN_N);
    let hop = (hop_size as usize).max(128);
    if n < win || !win.is_power_of_two() {
        return 0;
    }

    let num_frames = (n - win) / hop + 1;
    unsafe {
        YIN.out_frames.resize(num_frames * 3, 0.0);
        let mono_ptr = YIN.mono_buf.as_ptr();
        for f in 0..num_frames {
            let start = f * hop;
            let (ok, freq, clarity, rms) = YIN.detect_slice(
                mono_ptr.add(start),
                win,
                sample_rate,
                min_freq,
                max_freq,
                threshold,
                min_rms,
            );
            let o = f * 3;
            YIN.out_frames[o] = if ok { freq } else { 0.0 };
            YIN.out_frames[o + 1] = if ok { clarity } else { 0.0 };
            YIN.out_frames[o + 2] = rms;
        }
    }
    num_frames as u32
}

/// Packed `[freq, clarity, rms]` frames from the last `transcribe_batch_yin` call.
pub(crate) fn yin_frames() -> &'static [f32] {
    unsafe { YIN.out_frames.as_slice() }
}

#[no_mangle]
pub extern "C" fn transcribe_out_ptr() -> *const f32 {
    unsafe { YIN.out_frames.as_ptr() }
}

#[no_mangle]
pub extern "C" fn transcribe_release() {
    unsafe {
        YIN.mono_buf.clear();
        YIN.mono_buf.shrink_to_fit();
        YIN.out_frames.clear();
        YIN.out_frames.shrink_to_fit();
    }
}
