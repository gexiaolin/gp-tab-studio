//! PART 4: TAB ENGINE — Viterbi DP guitar fingering solver & YIN frame → note segmentation.
//!
//! Completes the offline Audio/MIDI → Tab pipeline inside Rust so the transcribe Web Worker
//! performs pitch tracking, note segmentation, BPM estimation and ergonomic fingering with
//! zero main-thread work. The algorithms are a 1:1 port of the original TypeScript reference
//! implementation (`src/utils/guitarFingeringSolver.ts`, `src/utils/noteSegmentation.ts`) so the
//! JS fallback and the WASM path produce identical tabs.
//!
//! ## Fingering ABI (all `i32`)
//! * `tab_tuning_ptr()` → write up to `MAX_STRINGS` MIDI pitches, high string first.
//! * `tab_alloc_events(len)` → write packed events `[count, midi_0 .. midi_{count-1}]*`.
//! * `tab_solve_fingering(num_events, num_strings, max_fret, preference)` → number of solved events.
//! * `tab_out_ptr()` / `tab_out_len()` → packed `[event_index, placements, (string, fret, midi)*]*`.
//!
//! ## Segmentation ABI
//! * `transcribe_segment_notes(num_frames, hop, sample_rate, total_samples, min_clarity)` reads the
//!   packed `[freq, clarity, rms]` frames produced by `transcribe_batch_yin` and writes packed
//!   `[start_sec, duration_sec, midi]` (f32) into `segment_out_ptr()`. Returns the note count.
//! * `segment_estimated_bpm()` → median-IOI tempo estimate of the last segmentation.

pub const MAX_STRINGS: usize = 8;
const MAX_CHORD_VOICINGS: usize = 64;
const KEEP_CHORD_VOICINGS: usize = 16;
const MAX_CHORD_SPAN: i32 = 5;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PositionPreference {
    Auto,
    Open,
    Mid,
    High,
}

impl PositionPreference {
    pub fn from_id(id: i32) -> Self {
        match id {
            1 => Self::Open,
            2 => Self::Mid,
            3 => Self::High,
            _ => Self::Auto,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Placement {
    /// 1-based top-down string number (1 = highest string)
    pub string_number: i32,
    pub fret: i32,
    pub midi: i32,
}

#[derive(Clone, Debug)]
pub struct Voicing {
    pub placements: Vec<Placement>,
    pub avg_fret: f64,
    pub avg_string: f64,
    pub emission_cost: f64,
}

fn position_cost(fret: i32, pref: PositionPreference) -> f64 {
    let f = fret as f64;
    match pref {
        PositionPreference::Open => {
            if fret == 0 {
                -0.8
            } else if fret <= 5 {
                0.0
            } else {
                (f - 5.0) * 1.4
            }
        }
        PositionPreference::Mid => {
            if (5..=12).contains(&fret) {
                0.0
            } else if fret == 0 {
                1.5
            } else {
                (f - 5.0).abs().min((f - 12.0).abs()) * 1.1
            }
        }
        PositionPreference::High => {
            if (10..=19).contains(&fret) {
                0.0
            } else if fret == 0 {
                3.0
            } else {
                (f - 13.0).abs() * 0.9
            }
        }
        PositionPreference::Auto => {
            if fret == 0 {
                -0.35
            } else if fret <= 12 {
                f * 0.08
            } else {
                1.0 + (f - 12.0) * 0.35
            }
        }
    }
}

fn clamp_midi_to_range(midi: i32, min_midi: i32, max_midi: i32) -> i32 {
    let mut v = midi;
    // Bounded octave folding (guards against pathological tunings with < 1 octave range)
    for _ in 0..16 {
        if v < min_midi {
            v += 12;
        } else {
            break;
        }
    }
    for _ in 0..16 {
        if v > max_midi {
            v -= 12;
        } else {
            break;
        }
    }
    v
}

fn single_note_candidates(
    midi: i32,
    tuning: &[i32],
    max_fret: i32,
    pref: PositionPreference,
    out: &mut Vec<Voicing>,
) {
    for (s_idx, &open) in tuning.iter().enumerate() {
        let fret = midi - open;
        if fret >= 0 && fret <= max_fret {
            let string_number = s_idx as i32 + 1;
            out.push(Voicing {
                placements: vec![Placement { string_number, fret, midi }],
                avg_fret: fret as f64,
                avg_string: string_number as f64,
                emission_cost: position_cost(fret, pref),
            });
        }
    }
}

struct ChordSearch<'a> {
    per_note: &'a [Vec<Placement>],
    pref: PositionPreference,
    used_strings: u32,
    current: Vec<Placement>,
    voicings: Vec<Voicing>,
}

impl ChordSearch<'_> {
    fn dfs(&mut self, idx: usize) {
        if self.voicings.len() >= MAX_CHORD_VOICINGS {
            return;
        }
        if idx == self.per_note.len() {
            let mut min_f = i32::MAX;
            let mut max_f = i32::MIN;
            let mut fret_sum = 0i32;
            let mut fretted = 0i32;
            let mut string_sum = 0i32;
            for p in &self.current {
                string_sum += p.string_number;
                if p.fret > 0 {
                    min_f = min_f.min(p.fret);
                    max_f = max_f.max(p.fret);
                    fret_sum += p.fret;
                    fretted += 1;
                }
            }
            let span = if fretted > 0 { max_f - min_f } else { 0 };
            if span > MAX_CHORD_SPAN {
                return;
            }
            let avg_fret = if fretted > 0 {
                fret_sum as f64 / fretted as f64
            } else {
                0.0
            };
            let avg_string = string_sum as f64 / self.current.len() as f64;
            let mut cost = if span > 3 {
                (span - 3) as f64 * 3.5
            } else {
                span as f64 * 0.4
            };
            for p in &self.current {
                cost += position_cost(p.fret, self.pref);
            }
            let mut placements = self.current.clone();
            // Stable sort: low strings (higher string number) first, matching the TS output order
            placements.sort_by(|a, b| b.string_number.cmp(&a.string_number));
            self.voicings.push(Voicing {
                placements,
                avg_fret,
                avg_string,
                emission_cost: cost,
            });
            return;
        }

        for k in 0..self.per_note[idx].len() {
            let opt = self.per_note[idx][k];
            let bit = 1u32 << (opt.string_number as u32);
            if self.used_strings & bit != 0 {
                continue;
            }
            self.used_strings |= bit;
            self.current.push(opt);
            self.dfs(idx + 1);
            self.current.pop();
            self.used_strings &= !bit;
        }
    }
}

/// Generates ergonomic candidate voicings for one (possibly polyphonic) note event.
pub fn generate_candidates(
    midi_notes: &[i32],
    tuning: &[i32],
    max_fret: i32,
    pref: PositionPreference,
) -> Vec<Voicing> {
    let mut out = Vec::new();
    if tuning.is_empty() || midi_notes.is_empty() {
        return out;
    }
    let min_midi = *tuning.iter().min().unwrap();
    let max_midi = *tuning.iter().max().unwrap() + max_fret;

    let mut unique: Vec<i32> = Vec::with_capacity(midi_notes.len());
    for &m in midi_notes {
        let c = clamp_midi_to_range(m, min_midi, max_midi);
        if !unique.contains(&c) {
            unique.push(c);
        }
    }
    unique.sort_unstable();
    unique.truncate(tuning.len());

    if unique.len() == 1 {
        single_note_candidates(unique[0], tuning, max_fret, pref, &mut out);
        return out;
    }

    let per_note: Vec<Vec<Placement>> = unique
        .iter()
        .map(|&midi| {
            tuning
                .iter()
                .enumerate()
                .filter_map(|(s_idx, &open)| {
                    let fret = midi - open;
                    (fret >= 0 && fret <= max_fret).then_some(Placement {
                        string_number: s_idx as i32 + 1,
                        fret,
                        midi,
                    })
                })
                .collect()
        })
        .collect();

    let mut search = ChordSearch {
        per_note: &per_note,
        pref,
        used_strings: 0,
        current: Vec::with_capacity(unique.len()),
        voicings: Vec::new(),
    };
    search.dfs(0);

    if !search.voicings.is_empty() {
        let mut v = search.voicings;
        v.sort_by(|a, b| a.emission_cost.total_cmp(&b.emission_cost));
        v.truncate(KEEP_CHORD_VOICINGS);
        return v;
    }

    // Chord cannot fit comfortably on distinct strings: fall back to the lowest (root) note
    single_note_candidates(unique[0], tuning, max_fret, pref, &mut out);
    out
}

#[inline]
fn transition_cost(prev: &Voicing, cur: &Voicing) -> f64 {
    let hand_dist = if cur.avg_fret == 0.0 || prev.avg_fret == 0.0 {
        (cur.avg_fret - prev.avg_fret).abs() * 0.25
    } else {
        (cur.avg_fret - prev.avg_fret).abs() * 1.45
    };
    let string_skip = (cur.avg_string - prev.avg_string).abs() * 0.45;
    let huge_jump = if hand_dist > 6.0 {
        (hand_dist - 6.0) * 2.0
    } else {
        0.0
    };
    hand_dist + string_skip + huge_jump
}

/// Globally optimal fingering via Viterbi DP. Returns `(event_index, chosen voicing)` for every
/// event that has at least one playable voicing, in input order.
pub fn solve_fingering(
    events: &[Vec<i32>],
    tuning: &[i32],
    max_fret: i32,
    pref: PositionPreference,
) -> Vec<(usize, Voicing)> {
    let mut valid: Vec<(usize, Vec<Voicing>)> = Vec::with_capacity(events.len());
    for (i, notes) in events.iter().enumerate() {
        let cands = generate_candidates(notes, tuning, max_fret, pref);
        if !cands.is_empty() {
            valid.push((i, cands));
        }
    }
    if valid.is_empty() {
        return Vec::new();
    }

    let n = valid.len();
    let mut back: Vec<Vec<u16>> = Vec::with_capacity(n);
    let mut prev_costs: Vec<f64> = valid[0].1.iter().map(|c| c.emission_cost).collect();
    back.push(vec![0; prev_costs.len()]);

    for t in 1..n {
        let prev_cands = &valid[t - 1].1;
        let cur_cands = &valid[t].1;
        let mut cur_costs = vec![f64::INFINITY; cur_cands.len()];
        let mut cur_back = vec![0u16; cur_cands.len()];
        for (j, cur) in cur_cands.iter().enumerate() {
            for (i, prev) in prev_cands.iter().enumerate() {
                let total = prev_costs[i] + cur.emission_cost + transition_cost(prev, cur);
                if total < cur_costs[j] {
                    cur_costs[j] = total;
                    cur_back[j] = i as u16;
                }
            }
        }
        prev_costs = cur_costs;
        back.push(cur_back);
    }

    let mut best_last = 0usize;
    for j in 1..prev_costs.len() {
        if prev_costs[j] < prev_costs[best_last] {
            best_last = j;
        }
    }
    let mut chosen = vec![0usize; n];
    chosen[n - 1] = best_last;
    for t in (1..n).rev() {
        chosen[t - 1] = back[t][chosen[t]] as usize;
    }

    valid
        .into_iter()
        .zip(chosen)
        .map(|((idx, mut cands), c)| (idx, cands.swap_remove(c)))
        .collect()
}

// ----------------------------------------------------------------------------
// YIN frames → note events segmentation
// ----------------------------------------------------------------------------

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct NoteSegment {
    pub start_sec: f64,
    pub duration_sec: f64,
    pub midi: i32,
}

#[inline]
fn freq_to_midi(freq: f32) -> i32 {
    (69.0 + 12.0 * ((freq as f64) / 440.0).log2()).round() as i32
}

/// Converts packed `[freq, clarity, rms]` frames into monophonic note events
/// (3-frame median pitch smoothing + pitch-change / re-pluck onset splitting).
pub fn segment_frames(
    frames: &[f32],
    num_frames: usize,
    hop_size: usize,
    sample_rate: f32,
    total_samples: usize,
    min_clarity: f32,
) -> Vec<NoteSegment> {
    let num_frames = num_frames.min(frames.len() / 3);
    let frame_sec = hop_size as f64 / sample_rate as f64;
    const NONE: i32 = i32::MIN;

    let raw: Vec<i32> = (0..num_frames)
        .map(|i| {
            let f = frames[i * 3];
            let c = frames[i * 3 + 1];
            if f > 0.0 && c > min_clarity {
                freq_to_midi(f)
            } else {
                NONE
            }
        })
        .collect();

    let mut smoothed = vec![NONE; num_frames];
    let mut vals = [0i32; 3];
    for idx in 0..num_frames {
        let lo = idx.saturating_sub(1);
        let hi = (idx + 1).min(num_frames.saturating_sub(1));
        let mut cnt = 0usize;
        for &m in &raw[lo..=hi] {
            if m != NONE {
                vals[cnt] = m;
                cnt += 1;
            }
        }
        smoothed[idx] = if cnt < 2 {
            raw[idx]
        } else {
            vals[..cnt].sort_unstable();
            vals[cnt >> 1]
        };
    }

    let mut events = Vec::new();
    let mut seg_midi = NONE;
    let mut seg_start = 0.0f64;
    let mut seg_frames = 0usize;

    let mut flush = |end: f64, seg_midi: &mut i32, seg_start: f64, seg_frames: &mut usize| {
        if *seg_midi != NONE && *seg_frames >= 3 {
            events.push(NoteSegment {
                start_sec: seg_start,
                duration_sec: (end - seg_start).max(0.05),
                midi: *seg_midi,
            });
        }
        *seg_midi = NONE;
        *seg_frames = 0;
    };

    for i in 0..num_frames {
        let m = smoothed[i];
        let rms = frames[i * 3 + 2];
        let prev_rms = if i > 0 { frames[(i - 1) * 3 + 2] } else { 0.0 };
        let strong_onset = prev_rms > 0.005 && rms > prev_rms * 1.95 && rms > 0.04;
        let t_sec = i as f64 * frame_sec;

        if m == NONE {
            flush(t_sec, &mut seg_midi, seg_start, &mut seg_frames);
            continue;
        }
        if seg_midi == NONE {
            seg_midi = m;
            seg_start = t_sec;
            seg_frames = 1;
        } else if m != seg_midi || (strong_onset && seg_frames >= 4) {
            flush(t_sec, &mut seg_midi, seg_start, &mut seg_frames);
            seg_midi = m;
            seg_start = t_sec;
            seg_frames = 1;
        } else {
            seg_frames += 1;
        }
    }
    flush(
        total_samples as f64 / sample_rate as f64,
        &mut seg_midi,
        seg_start,
        &mut seg_frames,
    );
    events
}

/// Median inter-onset-interval tempo estimate folded into a musical 68..155 BPM window.
pub fn estimate_bpm(events: &[NoteSegment]) -> f64 {
    if events.len() < 4 {
        return 100.0;
    }
    let mut iois: Vec<f64> = events
        .windows(2)
        .map(|w| w[1].start_sec - w[0].start_sec)
        .filter(|dt| (0.14..=1.2).contains(dt))
        .collect();
    if iois.len() < 3 {
        return 100.0;
    }
    iois.sort_by(|a, b| a.total_cmp(b));
    let median = iois[iois.len() / 2];
    let mut bpm = 60.0 / median;
    while bpm > 155.0 {
        bpm /= 2.0;
    }
    while bpm < 68.0 {
        bpm *= 2.0;
    }
    bpm.round()
}

// ----------------------------------------------------------------------------
// C ABI
// ----------------------------------------------------------------------------

struct TabState {
    tuning: [i32; MAX_STRINGS],
    events_in: Vec<i32>,
    out: Vec<i32>,
    segments: Vec<f32>,
    est_bpm: f32,
}

static mut TAB: TabState = TabState {
    tuning: [0; MAX_STRINGS],
    events_in: Vec::new(),
    out: Vec::new(),
    segments: Vec::new(),
    est_bpm: 100.0,
};

#[no_mangle]
pub extern "C" fn tab_tuning_ptr() -> *mut i32 {
    unsafe { TAB.tuning.as_mut_ptr() }
}

#[no_mangle]
pub extern "C" fn tab_alloc_events(packed_len: u32) -> *mut i32 {
    unsafe {
        TAB.events_in.clear();
        TAB.events_in.resize(packed_len as usize, 0);
        TAB.events_in.as_mut_ptr()
    }
}

/// `preference`: 0 = auto, 1 = open (0-5), 2 = mid (5-12), 3 = high (10-19).
#[no_mangle]
pub extern "C" fn tab_solve_fingering(
    num_events: u32,
    num_strings: u32,
    max_fret: i32,
    preference: i32,
) -> u32 {
    unsafe {
        let strings = (num_strings as usize).clamp(1, MAX_STRINGS);
        let tuning = &TAB.tuning[..strings];
        let packed = &TAB.events_in;

        let mut events: Vec<Vec<i32>> = Vec::with_capacity(num_events as usize);
        let mut pos = 0usize;
        for _ in 0..num_events {
            if pos >= packed.len() {
                break;
            }
            let count = packed[pos].max(0) as usize;
            pos += 1;
            let end = (pos + count).min(packed.len());
            events.push(packed[pos..end].to_vec());
            pos = end;
        }

        let solved = solve_fingering(
            &events,
            tuning,
            max_fret.clamp(1, 36),
            PositionPreference::from_id(preference),
        );

        TAB.out.clear();
        for (idx, v) in &solved {
            TAB.out.push(*idx as i32);
            TAB.out.push(v.placements.len() as i32);
            for p in &v.placements {
                TAB.out.push(p.string_number);
                TAB.out.push(p.fret);
                TAB.out.push(p.midi);
            }
        }
        solved.len() as u32
    }
}

#[no_mangle]
pub extern "C" fn tab_out_ptr() -> *const i32 {
    unsafe { TAB.out.as_ptr() }
}

#[no_mangle]
pub extern "C" fn tab_out_len() -> u32 {
    unsafe { TAB.out.len() as u32 }
}

#[no_mangle]
pub extern "C" fn tab_release() {
    unsafe {
        TAB.events_in = Vec::new();
        TAB.out = Vec::new();
        TAB.segments = Vec::new();
    }
}

/// Segments the frames produced by the last `transcribe_batch_yin` call into note events.
#[no_mangle]
pub extern "C" fn transcribe_segment_notes(
    num_frames: u32,
    hop_size: u32,
    sample_rate: f32,
    total_samples: u32,
    min_clarity: f32,
) -> u32 {
    unsafe {
        let frames = crate::yin_frames();
        let segs = segment_frames(
            frames,
            num_frames as usize,
            (hop_size as usize).max(1),
            sample_rate.max(1.0),
            total_samples as usize,
            min_clarity,
        );
        TAB.est_bpm = estimate_bpm(&segs) as f32;
        TAB.segments.clear();
        for s in &segs {
            TAB.segments.push(s.start_sec as f32);
            TAB.segments.push(s.duration_sec as f32);
            TAB.segments.push(s.midi as f32);
        }
        segs.len() as u32
    }
}

#[no_mangle]
pub extern "C" fn segment_out_ptr() -> *const f32 {
    unsafe { TAB.segments.as_ptr() }
}

#[no_mangle]
pub extern "C" fn segment_estimated_bpm() -> f32 {
    unsafe { TAB.est_bpm }
}

#[cfg(test)]
mod tests {
    use super::*;

    const STD: [i32; 6] = [64, 59, 55, 50, 45, 40];

    #[test]
    fn single_note_candidates_cover_all_strings() {
        // A4 (69) on standard tuning [64, 59, 55, 50, 45, 40] within 20 frets:
        // S1=5, S2=10, S3=14, S4=19; S5=24 (>20), S6=29 (>20)
        let c = generate_candidates(&[69], &STD, 20, PositionPreference::Auto);
        let strings: Vec<i32> = c.iter().map(|v| v.placements[0].string_number).collect();
        let frets: Vec<i32> = c.iter().map(|v| v.placements[0].fret).collect();
        assert_eq!(strings, vec![1, 2, 3, 4]);
        assert_eq!(frets, vec![5, 10, 14, 19]);
    }

    #[test]
    fn impossible_chord_falls_back_to_root_note() {
        // 41 (F2) can ONLY be played at S6 fret 1; 83 (B5) can ONLY be played at S1 fret 19 -> span 18 > 5
        let chord = [41, 83];
        let solved = solve_fingering(&[chord.to_vec()], &STD, 20, PositionPreference::Auto);
        assert_eq!(solved.len(), 1);
        assert_eq!(solved[0].1.placements.len(), 1);
        assert_eq!(solved[0].1.placements[0].midi, 41);
    }

    #[test]
    fn four_string_bass_tuning_works() {
        let bass = [43, 38, 33, 28]; // G2 D2 A1 E1
        let line: Vec<Vec<i32>> = [28, 31, 33, 35, 36].iter().map(|&m| vec![m]).collect();
        let solved = solve_fingering(&line, &bass, 20, PositionPreference::Open);
        assert_eq!(solved.len(), 5);
        assert_eq!(solved[0].1.placements[0].string_number, 4);
        assert_eq!(solved[0].1.placements[0].fret, 0);
    }

    #[test]
    fn realistic_bpm_estimation_at_120_bpm() {
        // Quarter notes at 120 BPM => 0.5s apart
        let segs: Vec<NoteSegment> = (0..6)
            .map(|i| NoteSegment {
                start_sec: i as f64 * 0.5,
                duration_sec: 0.4,
                midi: 57 + i,
            })
            .collect();
        assert_eq!(estimate_bpm(&segs), 120.0);
    }

    #[test]
    fn out_of_range_notes_fold_by_octave() {
        let c = generate_candidates(&[20], &STD, 20, PositionPreference::Auto);
        assert!(!c.is_empty());
        assert_eq!(c[0].placements[0].midi, 44);
    }

    #[test]
    fn open_e_minor_chord_prefers_open_shape_with_open_pref() {
        // E2 B2 E3 G3 B3 E4
        let chord = [40, 47, 52, 55, 59, 64];
        let solved = solve_fingering(&[chord.to_vec()], &STD, 20, PositionPreference::Open);
        assert_eq!(solved.len(), 1);
        let frets: Vec<i32> = solved[0].1.placements.iter().map(|p| p.fret).collect();
        // Ordered from string 6 down to string 1
        assert_eq!(frets, vec![0, 2, 2, 0, 0, 0]);
    }

    #[test]
    fn viterbi_keeps_hand_position_stable() {
        // A minor pentatonic run around the 5th fret box
        let run: Vec<Vec<i32>> = [57, 60, 62, 64, 67, 69, 72].iter().map(|&m| vec![m]).collect();
        let solved = solve_fingering(&run, &STD, 20, PositionPreference::Mid);
        assert_eq!(solved.len(), run.len());
        for (_, v) in &solved {
            let f = v.placements[0].fret;
            assert!((5..=10).contains(&f), "fret {f} escaped the 5th position box");
        }
    }

    #[test]
    fn segmentation_and_bpm_estimate() {
        // 4 notes, each 10 frames long, separated by 2 silent frames, hop = 512 @ 44.1k
        let mut frames = Vec::new();
        let notes = [110.0f32, 130.81, 146.83, 164.81, 196.0];
        for &f in &notes {
            for _ in 0..10 {
                frames.extend_from_slice(&[f, 0.95, 0.2]);
            }
            for _ in 0..2 {
                frames.extend_from_slice(&[0.0, 0.0, 0.001]);
            }
        }
        let n = frames.len() / 3;
        let segs = segment_frames(&frames, n, 512, 44100.0, n * 512, 0.68);
        let midis: Vec<i32> = segs.iter().map(|s| s.midi).collect();
        assert_eq!(midis, vec![45, 48, 50, 52, 55]);
        let ioi = 12.0 * 512.0 / 44100.0; // ~0.139s -> below 0.14 filter
        assert!(ioi < 0.14);
        assert_eq!(estimate_bpm(&segs), 100.0);
    }

    #[test]
    fn abi_round_trip() {
        unsafe {
            let t = tab_tuning_ptr();
            for (i, m) in STD.iter().enumerate() {
                *t.add(i) = *m;
            }
            // events: [1, 64], [2, 45, 52], [0]
            let packed = [1, 64, 2, 45, 52, 0];
            let p = tab_alloc_events(packed.len() as u32);
            for (i, v) in packed.iter().enumerate() {
                *p.add(i) = *v;
            }
            let n = tab_solve_fingering(3, 6, 20, 0);
            assert_eq!(n, 2);
            let out = std::slice::from_raw_parts(tab_out_ptr(), tab_out_len() as usize);
            assert_eq!(out[0], 0); // event index
            assert_eq!(out[1], 1); // one placement
            assert_eq!(&out[2..5], &[1, 0, 64]); // open high E
            assert_eq!(out[5], 1); // second event index
            assert_eq!(out[6], 2);
            tab_release();
        }
    }
}
