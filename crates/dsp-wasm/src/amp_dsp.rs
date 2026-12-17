//! PART 6: REAL-TIME GUITAR AMP FRONT-END DSP & SYNTHETIC IR GENERATOR
//!
//! Runs inside an `AudioWorkletProcessor` with zero heap allocations in `amp_process()`:
//! 1. Hysteresis Noise Gate (fast RMS/peak follower + hold + smooth release) to tame
//!    single-coil hum & audio-interface hiss on high-gain Crunch/Lead channels.
//! 2. Tube Screamer-style Overdrive (720 Hz mid-hump biquad + 2x oversampled asymmetric
//!    soft-clip + Tone lowpass) with click-free parameter smoothing.
//! 3. 3-Channel Dual-Stage Tube Preamp (Clean / Crunch / Lead) with inter-stage bass
//!    tightening HPF, 2x oversampled asymmetric triode saturation, and auto-level gain staging.
//! 4. Synthetic Stereo Cabinet IR & Studio Hall Reverb IR generators for Web Audio ConvolverNode.

use std::f32::consts::PI;

pub const MAX_AMP_BLOCK: usize = 512;

#[derive(Clone, Copy)]
struct Biquad {
    b0: f32,
    b1: f32,
    b2: f32,
    a1: f32,
    a2: f32,
    z1: f32,
    z2: f32,
}

impl Biquad {
    const fn identity() -> Self {
        Self {
            b0: 1.0,
            b1: 0.0,
            b2: 0.0,
            a1: 0.0,
            a2: 0.0,
            z1: 0.0,
            z2: 0.0,
        }
    }

    fn reset(&mut self) {
        self.z1 = 0.0;
        self.z2 = 0.0;
    }

    fn set_peaking(&mut self, sr: f32, freq: f32, q: f32, gain_db: f32) {
        let f = freq.clamp(20.0, sr * 0.45);
        let a = 10.0f32.powf(gain_db / 40.0);
        let w0 = 2.0 * PI * f / sr;
        let cos_w0 = w0.cos();
        let alpha = w0.sin() / (2.0 * q.max(0.1));

        let b0 = 1.0 + alpha * a;
        let b1 = -2.0 * cos_w0;
        let b2 = 1.0 - alpha * a;
        let a0 = 1.0 + alpha / a;
        let a1 = -2.0 * cos_w0;
        let a2 = 1.0 - alpha / a;

        let inv = 1.0 / a0;
        self.b0 = b0 * inv;
        self.b1 = b1 * inv;
        self.b2 = b2 * inv;
        self.a1 = a1 * inv;
        self.a2 = a2 * inv;
    }

    fn set_lowpass(&mut self, sr: f32, freq: f32, q: f32) {
        let f = freq.clamp(40.0, sr * 0.45);
        let w0 = 2.0 * PI * f / sr;
        let cos_w0 = w0.cos();
        let alpha = w0.sin() / (2.0 * q.max(0.2));

        let b0 = (1.0 - cos_w0) * 0.5;
        let b1 = 1.0 - cos_w0;
        let b2 = (1.0 - cos_w0) * 0.5;
        let a0 = 1.0 + alpha;
        let a1 = -2.0 * cos_w0;
        let a2 = 1.0 - alpha;

        let inv = 1.0 / a0;
        self.b0 = b0 * inv;
        self.b1 = b1 * inv;
        self.b2 = b2 * inv;
        self.a1 = a1 * inv;
        self.a2 = a2 * inv;
    }

    #[inline]
    fn process(&mut self, x: f32) -> f32 {
        let y = self.b0 * x + self.z1;
        self.z1 = self.b1 * x - self.a1 * y + self.z2;
        self.z2 = self.b2 * x - self.a2 * y;
        y
    }
}

#[derive(Clone, Copy)]
struct OnePoleHpf {
    prev_x: f32,
    prev_y: f32,
    alpha: f32,
}

impl OnePoleHpf {
    const fn new() -> Self {
        Self {
            prev_x: 0.0,
            prev_y: 0.0,
            alpha: 0.99,
        }
    }

    fn set_cutoff(&mut self, sr: f32, freq: f32) {
        let rc = 1.0 / (2.0 * PI * freq.max(10.0));
        let dt = 1.0 / sr.max(8000.0);
        self.alpha = rc / (rc + dt);
    }

    fn reset(&mut self) {
        self.prev_x = 0.0;
        self.prev_y = 0.0;
    }

    #[inline]
    fn process(&mut self, x: f32) -> f32 {
        let y = self.alpha * (self.prev_y + x - self.prev_x);
        self.prev_x = x;
        self.prev_y = y;
        y
    }
}

#[inline]
fn asym_tube_clip(x: f32, drive: f32) -> f32 {
    let k = drive.max(1.0);
    if x < 0.0 {
        (x * k * 0.82).tanh()
    } else {
        (x * k).tanh()
    }
}

struct AmpEngine {
    sr: f32,
    in_buf: [f32; MAX_AMP_BLOCK],
    out_buf: [f32; MAX_AMP_BLOCK],

    // Parameters (target)
    gate_enabled: bool,
    gate_open_thresh: f32,
    gate_close_thresh: f32,

    od_enabled: bool,
    od_drive: f32,
    od_tone_hz: f32,

    amp_enabled: bool,
    amp_channel: i32, // 0 = clean, 1 = crunch, 2 = lead
    amp_gain: f32,
    amp_master: f32,

    // Smoothed live state
    gate_env: f32,
    gate_gain: f32,
    gate_hold_rem: i32,
    gate_is_open: bool,

    od_mix_sm: f32,
    od_drive_sm: f32,
    amp_mix_sm: f32,
    amp_pre_sm: f32,
    amp_drive_sm: f32,
    amp_master_sm: f32,

    // Oversampling previous sample states
    od_prev_x: f32,
    amp_prev_x: f32,

    // Filters
    od_mid_hump: Biquad,
    od_tone_lp: Biquad,
    amp_in_hpf: OnePoleHpf,
    amp_stage_hpf: OnePoleHpf,
    dc_blocker: OnePoleHpf,

    // Metering
    last_rms: f32,

    // Reusable synthetic IR output buffers
    ir_l: Vec<f32>,
    ir_r: Vec<f32>,
}

impl AmpEngine {
    const fn new() -> Self {
        Self {
            sr: 44100.0,
            in_buf: [0.0; MAX_AMP_BLOCK],
            out_buf: [0.0; MAX_AMP_BLOCK],
            gate_enabled: true,
            gate_open_thresh: 0.004, // ~ -48 dB
            gate_close_thresh: 0.0026,
            od_enabled: false,
            od_drive: 0.45,
            od_tone_hz: 4000.0,
            amp_enabled: true,
            amp_channel: 1,
            amp_gain: 0.5,
            amp_master: 0.85,
            gate_env: 0.0,
            gate_gain: 1.0,
            gate_hold_rem: 0,
            gate_is_open: true,
            od_mix_sm: 0.0,
            od_drive_sm: 6.7,
            amp_mix_sm: 1.0,
            amp_pre_sm: 3.65,
            amp_drive_sm: 6.5,
            amp_master_sm: 0.49,
            od_prev_x: 0.0,
            amp_prev_x: 0.0,
            od_mid_hump: Biquad::identity(),
            od_tone_lp: Biquad::identity(),
            amp_in_hpf: OnePoleHpf::new(),
            amp_stage_hpf: OnePoleHpf::new(),
            dc_blocker: OnePoleHpf::new(),
            last_rms: 0.0,
            ir_l: Vec::new(),
            ir_r: Vec::new(),
        }
    }

    fn init(&mut self, sr: f32) {
        self.sr = if sr >= 8000.0 && sr <= 192000.0 {
            sr
        } else {
            44100.0
        };
        self.od_mid_hump.reset();
        self.od_tone_lp.reset();
        self.amp_in_hpf.reset();
        self.amp_stage_hpf.reset();
        self.dc_blocker.reset();

        self.od_mid_hump.set_peaking(self.sr, 720.0, 1.2, 5.5);
        self.od_tone_lp.set_lowpass(self.sr, self.od_tone_hz, 0.707);
        self.amp_in_hpf.set_cutoff(self.sr, 75.0);
        self.amp_stage_hpf.set_cutoff(self.sr, 110.0);
        self.dc_blocker.set_cutoff(self.sr, 18.0);

        self.gate_env = 0.0;
        self.gate_gain = if self.gate_enabled { 0.0 } else { 1.0 };
        self.gate_hold_rem = 0;
        self.gate_is_open = !self.gate_enabled;
        self.od_prev_x = 0.0;
        self.amp_prev_x = 0.0;
        self.last_rms = 0.0;
    }

    #[allow(clippy::too_many_arguments)]
    fn set_params(
        &mut self,
        gate_enabled: i32,
        gate_thresh_db: f32,
        od_enabled: i32,
        od_drive: f32,
        od_tone: f32,
        amp_enabled: i32,
        amp_channel: i32,
        amp_gain: f32,
        amp_master: f32,
    ) {
        self.gate_enabled = gate_enabled != 0;
        let db = gate_thresh_db.clamp(-72.0, -12.0);
        self.gate_open_thresh = 10.0f32.powf(db / 20.0);
        self.gate_close_thresh = self.gate_open_thresh * 0.65;

        self.od_enabled = od_enabled != 0;
        self.od_drive = od_drive.clamp(0.0, 1.0);
        let new_tone_hz = 1600.0 + od_tone.clamp(0.0, 1.0) * 4400.0;
        if (new_tone_hz - self.od_tone_hz).abs() > 15.0 {
            self.od_tone_hz = new_tone_hz;
            self.od_tone_lp.set_lowpass(self.sr, new_tone_hz, 0.707);
        }

        self.amp_enabled = amp_enabled != 0;
        self.amp_channel = amp_channel.clamp(0, 2);
        self.amp_gain = amp_gain.clamp(0.0, 1.0);
        self.amp_master = amp_master.clamp(0.0, 1.5);
    }

    fn process(&mut self, frames: usize) {
        let n = frames.min(MAX_AMP_BLOCK);
        if n == 0 {
            return;
        }

        // Compute target parameters
        let target_od_mix = if self.od_enabled { 1.0 } else { 0.0 };
        let target_od_drive = 2.2 + self.od_drive * 10.0;

        let target_amp_mix = if self.amp_enabled { 1.0 } else { 0.0 };
        let (target_pre, target_drive, target_comp) = match self.amp_channel {
            0 => (0.8 + self.amp_gain * 1.4, 1.5 * (0.5 + self.amp_gain), 0.95),
            1 => (1.4 + self.amp_gain * 4.5, 6.0 * (0.5 + self.amp_gain), 0.56),
            _ => (2.4 + self.amp_gain * 8.0, 13.5 * (0.5 + self.amp_gain), 0.42),
        };
        let target_master = self.amp_master * target_comp;

        let smooth_coeff = 1.0 - (-1.0 / (0.008 * self.sr)).exp();
        let env_atk = 1.0 - (-1.0 / (0.0015 * self.sr)).exp();
        let env_rel = 1.0 - (-1.0 / (0.045 * self.sr)).exp();
        let gate_open_coeff = 1.0 - (-1.0 / (0.002 * self.sr)).exp();
        let gate_close_coeff = 1.0 - (-1.0 / (0.090 * self.sr)).exp();
        let hold_samples = (0.045 * self.sr) as i32;

        let mut sum_sq = 0.0f32;

        for i in 0..n {
            let raw = self.in_buf[i];
            let x_in = if raw.is_finite() { raw } else { 0.0 };

            // 1. Hysteresis Noise Gate
            let abs_x = x_in.abs();
            let env_c = if abs_x > self.gate_env {
                env_atk
            } else {
                env_rel
            };
            self.gate_env += env_c * (abs_x - self.gate_env);

            let gated = if !self.gate_enabled {
                self.gate_is_open = true;
                self.gate_gain += gate_open_coeff * (1.0 - self.gate_gain);
                x_in * self.gate_gain
            } else {
                if self.gate_env >= self.gate_open_thresh {
                    self.gate_is_open = true;
                    self.gate_hold_rem = hold_samples;
                } else if self.gate_env < self.gate_close_thresh {
                    if self.gate_hold_rem > 0 {
                        self.gate_hold_rem -= 1;
                    } else {
                        self.gate_is_open = false;
                    }
                }
                let tgt = if self.gate_is_open { 1.0 } else { 0.0 };
                let g_coeff = if tgt > self.gate_gain {
                    gate_open_coeff
                } else {
                    gate_close_coeff
                };
                self.gate_gain += g_coeff * (tgt - self.gate_gain);
                x_in * self.gate_gain
            };

            // Parameter smoothing
            self.od_mix_sm += smooth_coeff * (target_od_mix - self.od_mix_sm);
            self.od_drive_sm += smooth_coeff * (target_od_drive - self.od_drive_sm);
            self.amp_mix_sm += smooth_coeff * (target_amp_mix - self.amp_mix_sm);
            self.amp_pre_sm += smooth_coeff * (target_pre - self.amp_pre_sm);
            self.amp_drive_sm += smooth_coeff * (target_drive - self.amp_drive_sm);
            self.amp_master_sm += smooth_coeff * (target_master - self.amp_master_sm);

            // 2. Tube Overdrive (720Hz mid-hump + 2x oversampled soft clip + Tone LP)
            let od_hump = self.od_mid_hump.process(gated);
            let od_mid = 0.5 * (self.od_prev_x + od_hump);
            self.od_prev_x = od_hump;
            let od_c1 = asym_tube_clip(od_mid, self.od_drive_sm);
            let od_c2 = asym_tube_clip(od_hump, self.od_drive_sm);
            let od_wet = self.od_tone_lp.process(0.5 * (od_c1 + od_c2)) * 0.95;
            let after_od = gated * (1.0 - self.od_mix_sm) + od_wet * self.od_mix_sm;

            // 3. Dual-Stage Tube Amp Preamp (2x oversampled asymmetric saturation)
            let amp_in = self.amp_in_hpf.process(after_od) * self.amp_pre_sm;
            let amp_mid = 0.5 * (self.amp_prev_x + amp_in);
            self.amp_prev_x = amp_in;

            let s1_a = asym_tube_clip(amp_mid, self.amp_drive_sm);
            let s1_b = asym_tube_clip(amp_in, self.amp_drive_sm);
            let stage1 = 0.5 * (s1_a + s1_b);

            let stage_out = if self.amp_channel == 2 {
                // Lead channel adds a tight second triode saturation stage for singing sustain
                let coupled = self.amp_stage_hpf.process(stage1);
                asym_tube_clip(coupled * 1.45, 2.2)
            } else {
                stage1
            };

            let amp_wet = self.dc_blocker.process(stage_out) * self.amp_master_sm;
            let y = after_od * (1.0 - self.amp_mix_sm) + amp_wet * self.amp_mix_sm;

            self.out_buf[i] = y;
            sum_sq += y * y;
        }

        self.last_rms = (sum_sq / n as f32).sqrt();
    }

    fn gen_cab_ir(&mut self, preset_id: i32, sample_rate: f32) -> usize {
        let sr = if sample_rate >= 8000.0 && sample_rate <= 192000.0 {
            sample_rate
        } else {
            44100.0
        };
        let len = (sr * 0.028) as usize;
        self.ir_l.clear();
        self.ir_r.clear();
        self.ir_l.resize(len, 0.0);
        self.ir_r.resize(len, 0.0);

        // 0 = twin-1x12, 1 = vintage-4x12, 2 = metal-4x12
        let (res_freq, mid_bump, damping, lp_alpha) = match preset_id {
            0 => (140.0f32, 2400.0f32, 165.0f32, 0.42f32),
            2 => (98.0f32, 2800.0f32, 220.0f32, 0.38f32),
            _ => (115.0f32, 1700.0f32, 190.0f32, 0.34f32),
        };

        let refl_l_idx = (sr * 0.0021) as usize;
        let refl_r_idx = (sr * 0.0028) as usize;
        let mut lp_l = 0.0f32;
        let mut lp_r = 0.0f32;

        for i in 0..len {
            let t = i as f32 / sr;
            let env = (-t * damping).exp();
            let dirac = if i == 0 {
                0.65
            } else if i == 1 {
                -0.18
            } else {
                0.0
            };
            let body = (2.0 * PI * res_freq * t).sin() * 0.24 * env
                + (2.0 * PI * mid_bump * t).sin() * 0.16 * (-t * damping * 1.8).exp()
                + (2.0 * PI * res_freq * 3.1 * t).sin() * 0.09 * env;

            let refl_l = if i == refl_l_idx { 0.16 } else { 0.0 };
            let refl_r = if i == refl_r_idx { -0.15 } else { 0.0 };

            let raw_l = dirac + body + refl_l;
            let raw_r = dirac + body * 0.96 + refl_r;

            lp_l += lp_alpha * (raw_l - lp_l);
            lp_r += lp_alpha * (raw_r - lp_r);

            self.ir_l[i] = lp_l;
            self.ir_r[i] = lp_r;
        }
        len
    }

    fn gen_reverb_ir(&mut self, sample_rate: f32) -> usize {
        let sr = if sample_rate >= 8000.0 && sample_rate <= 192000.0 {
            sample_rate
        } else {
            44100.0
        };
        let len = (sr * 1.9) as usize;
        self.ir_l.clear();
        self.ir_r.clear();
        self.ir_l.resize(len, 0.0);
        self.ir_r.resize(len, 0.0);

        let mut seed: u32 = 424242;
        let mut next_rand = || -> f32 {
            seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
            (seed as f32 / u32::MAX as f32) * 2.0 - 1.0
        };

        // Early stereo studio room reflections
        let early_taps_l: [(f32, f32); 4] = [
            (0.011, 0.26),
            (0.023, -0.19),
            (0.037, 0.15),
            (0.054, -0.11),
        ];
        let early_taps_r: [(f32, f32); 4] = [
            (0.014, -0.24),
            (0.027, 0.18),
            (0.041, -0.14),
            (0.059, 0.10),
        ];

        for ch in 0..2 {
            let buf = if ch == 0 {
                &mut self.ir_l
            } else {
                &mut self.ir_r
            };
            let mut lp = 0.0f32;
            let inv_len = 1.0 / (len.max(1) as f32);
            for (i, slot) in buf.iter_mut().enumerate() {
                let t = i as f32 / sr;
                let progress = 1.0 - i as f32 * inv_len;
                let env = progress * progress * progress.sqrt() * (-t * 1.7).exp();
                let n = next_rand() * env;
                // Progressive high-frequency air absorption over the decay tail
                let alpha = (0.30 - t * 0.09).clamp(0.10, 0.30);
                lp += alpha * (n - lp);
                *slot = lp * 0.55;
            }
            let taps = if ch == 0 {
                &early_taps_l
            } else {
                &early_taps_r
            };
            for &(sec, gain) in taps {
                let idx = (sec * sr) as usize;
                if idx < buf.len() {
                    buf[idx] += gain;
                }
            }
        }
        len
    }
}

static mut AMP: AmpEngine = AmpEngine::new();

#[no_mangle]
pub extern "C" fn amp_init(sample_rate: f32) {
    unsafe { AMP.init(sample_rate) }
}

#[no_mangle]
pub extern "C" fn amp_in_ptr() -> *mut f32 {
    unsafe { AMP.in_buf.as_mut_ptr() }
}

#[no_mangle]
pub extern "C" fn amp_out_ptr() -> *const f32 {
    unsafe { AMP.out_buf.as_ptr() }
}

#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub extern "C" fn amp_set_params(
    gate_enabled: i32,
    gate_thresh_db: f32,
    od_enabled: i32,
    od_drive: f32,
    od_tone: f32,
    amp_enabled: i32,
    amp_channel: i32,
    amp_gain: f32,
    amp_master: f32,
) {
    unsafe {
        AMP.set_params(
            gate_enabled,
            gate_thresh_db,
            od_enabled,
            od_drive,
            od_tone,
            amp_enabled,
            amp_channel,
            amp_gain,
            amp_master,
        );
    }
}

#[no_mangle]
pub extern "C" fn amp_process(frames: u32) {
    unsafe { AMP.process(frames as usize) }
}

#[no_mangle]
pub extern "C" fn amp_meter_rms() -> f32 {
    unsafe { AMP.last_rms }
}

#[no_mangle]
pub extern "C" fn amp_gate_open() -> i32 {
    unsafe { i32::from(AMP.gate_is_open) }
}

#[no_mangle]
pub extern "C" fn amp_gen_cab_ir(preset_id: i32, sample_rate: f32) -> u32 {
    unsafe { AMP.gen_cab_ir(preset_id, sample_rate) as u32 }
}

#[no_mangle]
pub extern "C" fn amp_gen_reverb_ir(sample_rate: f32) -> u32 {
    unsafe { AMP.gen_reverb_ir(sample_rate) as u32 }
}

#[no_mangle]
pub extern "C" fn amp_ir_l_ptr() -> *const f32 {
    unsafe { AMP.ir_l.as_ptr() }
}

#[no_mangle]
pub extern "C" fn amp_ir_r_ptr() -> *const f32 {
    unsafe { AMP.ir_r.as_ptr() }
}

#[no_mangle]
pub extern "C" fn amp_release_ir() {
    unsafe {
        AMP.ir_l = Vec::new();
        AMP.ir_r = Vec::new();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn noise_gate_mutes_hiss_and_opens_on_guitar_signal() {
        let mut eng = AmpEngine::new();
        eng.init(44100.0);
        eng.set_params(1, -36.0, 0, 0.5, 0.5, 1, 2, 0.85, 0.9);

        // Feed very low hiss (-60 dB ~ 0.001) for ~120ms -> gate should stay closed
        for _ in 0..45 {
            for i in 0..128 {
                eng.in_buf[i] = 0.0008 * ((i as f32) * 0.3).sin();
            }
            eng.process(128);
        }
        assert!(!eng.gate_is_open);
        assert!(eng.last_rms < 0.001, "expected muted hiss, got {}", eng.last_rms);

        // Now pluck a guitar note (0.25 amplitude sine at 220 Hz) -> gate opens immediately
        for b in 0..10 {
            for i in 0..128 {
                let t = (b * 128 + i) as f32 / 44100.0;
                eng.in_buf[i] = 0.25 * (2.0 * PI * 220.0 * t).sin();
            }
            eng.process(128);
        }
        assert!(eng.gate_is_open);
        assert!(eng.last_rms > 0.05, "expected strong signal, got {}", eng.last_rms);
    }

    #[test]
    fn all_amp_channels_and_overdrive_stay_bounded_and_finite() {
        let mut eng = AmpEngine::new();
        eng.init(48000.0);
        for channel in 0..=2 {
            eng.set_params(0, -48.0, 1, 0.8, 0.6, 1, channel, 0.9, 1.2);
            for b in 0..16 {
                for i in 0..128 {
                    let t = (b * 128 + i) as f32 / 48000.0;
                    eng.in_buf[i] = 0.5 * (2.0 * PI * 110.0 * t).sin();
                }
                eng.process(128);
                for &v in &eng.out_buf[..128] {
                    assert!(v.is_finite(), "non-finite sample on channel {channel}");
                    assert!(v.abs() < 4.0, "runaway sample {v} on channel {channel}");
                }
            }
        }
    }

    #[test]
    fn synthetic_cab_and_reverb_irs_are_valid() {
        let mut eng = AmpEngine::new();
        for preset in 0..=2 {
            let n = eng.gen_cab_ir(preset, 44100.0);
            assert!(n > 500);
            assert!(eng.ir_l.iter().all(|v| v.is_finite()));
            assert!(eng.ir_r.iter().all(|v| v.is_finite()));
            assert!(eng.ir_l.iter().any(|v| v.abs() > 0.1));
        }

        let rev_n = eng.gen_reverb_ir(44100.0);
        assert!(rev_n > 70_000);
        assert!(eng.ir_l.iter().all(|v| v.is_finite()));
        assert!(eng.ir_r.iter().all(|v| v.is_finite()));
        // Tail decays near zero
        let tail_peak = eng.ir_l[rev_n - 500..]
            .iter()
            .fold(0.0f32, |m, &v| m.max(v.abs()));
        assert!(tail_peak < 0.05, "reverb tail did not decay: {tail_peak}");
    }
}
