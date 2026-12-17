//! PART 5: STANDARD MIDI FILE (SMF Type 0 / Type 1) BINARY PARSER
//!
//! Zero-dependency Rust parser that extracts accurate multi-tempo timing, time signature,
//! track names, and polyphonic chord-grouped note events (filtering MIDI percussion ch 10).
//!
//! ## C ABI
//! * `midi_alloc_input(len)` → allocate input buffer for raw `.mid` bytes.
//! * `midi_parse(len)` → returns track count (`>= 0`) or negative error code:
//!   `-1` too short, `-2` invalid `MThd` magic, `-3` invalid division/header.
//! * `midi_bpm()` / `midi_beats_per_bar()` / `midi_track_count()`
//! * `midi_track_meta_ptr()` → 5 `u32` per track:
//!   `[name_offset, name_len, raw_note_count, event_offset, event_count]`
//! * `midi_names_ptr()` / `midi_names_len()` → UTF-8 track names bytes
//! * `midi_events_f32_ptr()` → 2 `f32` per event: `[start_sec, duration_sec]`
//! * `midi_events_notes_meta_ptr()` → 2 `u32` per event: `[notes_offset, notes_len]`
//! * `midi_notes_ptr()` → packed `i32` MIDI pitches referenced by `events_notes_meta`
//! * `midi_release()` → frees input & output buffers.

#[derive(Clone, Debug, PartialEq)]
pub struct MidiNoteEvent {
    pub start_sec: f64,
    pub duration_sec: f64,
    pub midi_notes: Vec<i32>,
}

#[derive(Clone, Debug)]
pub struct ParsedMidiTrack {
    pub name: String,
    pub raw_note_count: usize,
    pub events: Vec<MidiNoteEvent>,
}

#[derive(Clone, Debug)]
pub struct ParsedMidi {
    pub bpm: u32,
    pub beats_per_bar: u32,
    pub tracks: Vec<ParsedMidiTrack>,
}

#[derive(Clone, Copy, Debug)]
struct TempoPoint {
    tick: u64,
    tempo_usec: u32,
    sec_at_tick: f64,
}

#[derive(Clone, Copy, Debug)]
struct RawMidiNote {
    start_tick: u64,
    end_tick: u64,
    midi: i32,
}

fn read_u16_be(data: &[u8], off: usize) -> Option<u16> {
    if off + 2 > data.len() {
        return None;
    }
    Some(u16::from_be_bytes([data[off], data[off + 1]]))
}

fn read_u32_be(data: &[u8], off: usize) -> Option<u32> {
    if off + 4 > data.len() {
        return None;
    }
    Some(u32::from_be_bytes([
        data[off],
        data[off + 1],
        data[off + 2],
        data[off + 3],
    ]))
}

fn read_var_len(data: &[u8], pos: &mut usize, end: usize) -> u32 {
    let mut value = 0u32;
    for _ in 0..4 {
        if *pos >= end {
            break;
        }
        let b = data[*pos];
        *pos += 1;
        value = (value << 7) | u32::from(b & 0x7f);
        if (b & 0x80) == 0 {
            break;
        }
    }
    value
}

fn build_tempo_map(mut raw_tempos: Vec<(u64, u32)>, ticks_per_quarter: u32) -> Vec<TempoPoint> {
    raw_tempos.sort_by_key(|&(tick, _)| tick);
    // Coalesce multiple tempo events at the same tick (last wins)
    let mut dedup: Vec<(u64, u32)> = Vec::with_capacity(raw_tempos.len() + 1);
    for (tick, usec) in raw_tempos {
        if usec == 0 {
            continue;
        }
        if let Some(last) = dedup.last_mut() {
            if last.0 == tick {
                last.1 = usec;
                continue;
            }
        }
        dedup.push((tick, usec));
    }

    if dedup.is_empty() || dedup[0].0 > 0 {
        dedup.insert(0, (0, 500_000)); // Default 120 BPM from tick 0
    }

    let tpq = ticks_per_quarter.max(1) as f64;
    let mut map = Vec::with_capacity(dedup.len());
    let mut cur_sec = 0.0f64;
    let mut prev_tick = 0u64;
    let mut prev_usec = dedup[0].1;

    for (idx, (tick, usec)) in dedup.into_iter().enumerate() {
        if idx > 0 && tick > prev_tick {
            let dt = (tick - prev_tick) as f64;
            cur_sec += dt * (prev_usec as f64 / 1_000_000.0) / tpq;
        }
        map.push(TempoPoint {
            tick,
            tempo_usec: usec,
            sec_at_tick: cur_sec,
        });
        prev_tick = tick;
        prev_usec = usec;
    }
    map
}

fn tick_to_sec(tick: u64, map: &[TempoPoint], ticks_per_quarter: u32) -> f64 {
    let idx = match map.binary_search_by_key(&tick, |p| p.tick) {
        Ok(i) => i,
        Err(i) => i.saturating_sub(1),
    };
    let pt = map[idx];
    let dt = tick.saturating_sub(pt.tick) as f64;
    pt.sec_at_tick + dt * (pt.tempo_usec as f64 / 1_000_000.0) / (ticks_per_quarter.max(1) as f64)
}

fn default_track_name(index_1based: usize) -> String {
    let mut s = String::from("Track ");
    let mut n = index_1based;
    let mut digits = [0u8; 10];
    let mut len = 0usize;
    if n == 0 {
        digits[0] = b'0';
        len = 1;
    } else {
        while n > 0 && len < digits.len() {
            digits[len] = b'0' + (n % 10) as u8;
            n /= 10;
            len += 1;
        }
    }
    for i in (0..len).rev() {
        s.push(digits[i] as char);
    }
    s
}

/// Parses a Standard MIDI File (SMF Type 0 / Type 1) from raw bytes.
pub fn parse_smf(data: &[u8]) -> Result<ParsedMidi, i32> {
    if data.len() < 14 {
        return Err(-1);
    }
    if &data[0..4] != b"MThd" {
        return Err(-2);
    }

    let header_len = read_u32_be(data, 4).ok_or(-1)? as usize;
    if header_len < 6 || 8 + header_len > data.len() {
        return Err(-3);
    }
    let num_tracks = read_u16_be(data, 10).ok_or(-1)? as usize;
    let division = read_u16_be(data, 12).ok_or(-1)?;
    let ticks_per_quarter = if (division & 0x8000) == 0 {
        let v = u32::from(division & 0x7fff);
        if v == 0 { 480 } else { v }
    } else {
        // SMPTE fallback
        480
    };

    let mut offset = 8 + header_len;
    let mut raw_tempos: Vec<(u64, u32)> = Vec::new();
    let mut beats_per_bar: u32 = 4;
    let mut saw_time_sig = false;

    let mut raw_tracks: Vec<(String, Vec<RawMidiNote>)> = Vec::new();

    for t in 0..num_tracks {
        if offset + 8 > data.len() {
            break;
        }
        let chunk_tag = &data[offset..offset + 4];
        let chunk_len = read_u32_be(data, offset + 4).unwrap_or(0) as usize;
        let chunk_end = (offset + 8 + chunk_len).min(data.len());
        let mut pos = offset + 8;
        offset = chunk_end;

        if chunk_tag != b"MTrk" {
            continue;
        }

        let mut tick: u64 = 0;
        let mut running_status: u8 = 0;
        let mut track_name = default_track_name(t + 1);
        // Active note start ticks indexed by [channel * 128 + note] (u64::MAX = inactive)
        let mut active = [u64::MAX; 16 * 128];
        let mut notes: Vec<RawMidiNote> = Vec::new();

        while pos < chunk_end {
            let delta = read_var_len(data, &mut pos, chunk_end);
            tick = tick.saturating_add(u64::from(delta));
            if pos >= chunk_end {
                break;
            }

            let mut status = data[pos];
            if status < 0x80 {
                status = running_status;
                if status == 0 {
                    break;
                }
            } else {
                pos += 1;
                if status < 0xf0 {
                    running_status = status;
                }
            }

            if status == 0xff {
                if pos >= chunk_end {
                    break;
                }
                let meta_type = data[pos];
                pos += 1;
                let meta_len = read_var_len(data, &mut pos, chunk_end) as usize;
                let meta_start = pos;
                let meta_end = (pos + meta_len).min(chunk_end);
                pos = meta_end;

                if meta_type == 0x03 && meta_end > meta_start {
                    let s = String::from_utf8_lossy(&data[meta_start..meta_end]);
                    let trimmed = s.trim();
                    if !trimmed.is_empty() {
                        track_name = trimmed.to_string();
                    }
                } else if meta_type == 0x51 && meta_end - meta_start >= 3 {
                    let usec = (u32::from(data[meta_start]) << 16)
                        | (u32::from(data[meta_start + 1]) << 8)
                        | u32::from(data[meta_start + 2]);
                    if usec > 0 {
                        raw_tempos.push((tick, usec));
                    }
                } else if meta_type == 0x58 && !saw_time_sig && meta_end - meta_start >= 2 {
                    let num = u32::from(data[meta_start]);
                    if (1..=16).contains(&num) {
                        beats_per_bar = num;
                        saw_time_sig = true;
                    }
                }
            } else if status == 0xf0 || status == 0xf7 {
                let sysex_len = read_var_len(data, &mut pos, chunk_end) as usize;
                pos = (pos + sysex_len).min(chunk_end);
            } else {
                let kind = status & 0xf0;
                let channel = (status & 0x0f) as usize;
                if kind == 0xc0 || kind == 0xd0 {
                    pos = (pos + 1).min(chunk_end);
                } else if kind == 0x80 || kind == 0x90 {
                    if pos + 2 > chunk_end {
                        break;
                    }
                    let note = (data[pos] & 0x7f) as usize;
                    let velocity = data[pos + 1];
                    pos += 2;
                    // Skip MIDI channel 10 (index 9) percussion
                    if channel == 9 {
                        continue;
                    }
                    let key = channel * 128 + note;
                    if kind == 0x90 && velocity > 0 {
                        // Close any still-open overlapping instance of the same pitch
                        let prev = active[key];
                        if prev != u64::MAX {
                            notes.push(RawMidiNote {
                                start_tick: prev,
                                end_tick: tick.max(prev + 1),
                                midi: note as i32,
                            });
                        }
                        active[key] = tick;
                    } else {
                        let started = active[key];
                        if started != u64::MAX {
                            notes.push(RawMidiNote {
                                start_tick: started,
                                end_tick: tick.max(started + 1),
                                midi: note as i32,
                            });
                            active[key] = u64::MAX;
                        }
                    }
                } else {
                    pos = (pos + 2).min(chunk_end);
                }
            }
        }

        // Flush any unclosed hanging notes at end of track
        for ch in 0..16 {
            if ch == 9 {
                continue;
            }
            for note in 0..128 {
                let started = active[ch * 128 + note];
                if started != u64::MAX {
                    notes.push(RawMidiNote {
                        start_tick: started,
                        end_tick: tick.max(started + u64::from(ticks_per_quarter / 2).max(1)),
                        midi: note as i32,
                    });
                }
            }
        }

        if !notes.is_empty() {
            raw_tracks.push((track_name, notes));
        }
    }

    let tempo_map = build_tempo_map(raw_tempos, ticks_per_quarter);
    let primary_usec = tempo_map[0].tempo_usec.max(1);
    let bpm = ((60_000_000.0 / primary_usec as f64).round() as u32).clamp(40, 240);

    let tracks: Vec<ParsedMidiTrack> = raw_tracks
        .into_iter()
        .map(|(name, mut raw_notes)| {
            let raw_note_count = raw_notes.len();
            raw_notes.sort_by_key(|n| (n.start_tick, n.midi));

            let mut events: Vec<MidiNoteEvent> = Vec::with_capacity(raw_note_count);
            for n in raw_notes {
                let start_sec = tick_to_sec(n.start_tick, &tempo_map, ticks_per_quarter);
                let end_sec = tick_to_sec(n.end_tick, &tempo_map, ticks_per_quarter);
                let dur_sec = (end_sec - start_sec).max(0.06);

                if let Some(last) = events.last_mut() {
                    if (last.start_sec - start_sec).abs() <= 0.03 {
                        if !last.midi_notes.contains(&n.midi) {
                            last.midi_notes.push(n.midi);
                        }
                        if dur_sec > last.duration_sec {
                            last.duration_sec = dur_sec;
                        }
                        continue;
                    }
                }
                events.push(MidiNoteEvent {
                    start_sec,
                    duration_sec: dur_sec,
                    midi_notes: vec![n.midi],
                });
            }

            ParsedMidiTrack {
                name,
                raw_note_count,
                events,
            }
        })
        .collect();

    Ok(ParsedMidi {
        bpm,
        beats_per_bar,
        tracks,
    })
}

// ----------------------------------------------------------------------------
// C ABI
// ----------------------------------------------------------------------------

struct MidiParserState {
    input: Vec<u8>,
    bpm: u32,
    beats_per_bar: u32,
    track_count: u32,
    /// 5 u32s per track: [name_off, name_len, raw_note_count, event_off, event_count]
    track_meta: Vec<u32>,
    names: Vec<u8>,
    /// 2 f32s per event: [start_sec, duration_sec]
    events_f32: Vec<f32>,
    /// 2 u32s per event: [notes_off, notes_len]
    events_notes_meta: Vec<u32>,
    notes: Vec<i32>,
}

static mut MIDI_STATE: MidiParserState = MidiParserState {
    input: Vec::new(),
    bpm: 120,
    beats_per_bar: 4,
    track_count: 0,
    track_meta: Vec::new(),
    names: Vec::new(),
    events_f32: Vec::new(),
    events_notes_meta: Vec::new(),
    notes: Vec::new(),
};

#[no_mangle]
pub extern "C" fn midi_alloc_input(len: u32) -> *mut u8 {
    unsafe {
        MIDI_STATE.input.clear();
        MIDI_STATE.input.resize(len as usize, 0);
        MIDI_STATE.input.as_mut_ptr()
    }
}

#[no_mangle]
pub extern "C" fn midi_parse(len: u32) -> i32 {
    unsafe {
        let slice_len = (len as usize).min(MIDI_STATE.input.len());
        let parsed = match parse_smf(&MIDI_STATE.input[..slice_len]) {
            Ok(p) => p,
            Err(code) => return code,
        };

        MIDI_STATE.bpm = parsed.bpm;
        MIDI_STATE.beats_per_bar = parsed.beats_per_bar;
        MIDI_STATE.track_count = parsed.tracks.len() as u32;
        MIDI_STATE.track_meta.clear();
        MIDI_STATE.names.clear();
        MIDI_STATE.events_f32.clear();
        MIDI_STATE.events_notes_meta.clear();
        MIDI_STATE.notes.clear();

        for tr in &parsed.tracks {
            let name_off = MIDI_STATE.names.len() as u32;
            let name_bytes = tr.name.as_bytes();
            MIDI_STATE.names.extend_from_slice(name_bytes);
            let name_len = name_bytes.len() as u32;

            let event_off = (MIDI_STATE.events_f32.len() / 2) as u32;
            let event_count = tr.events.len() as u32;

            MIDI_STATE.track_meta.push(name_off);
            MIDI_STATE.track_meta.push(name_len);
            MIDI_STATE.track_meta.push(tr.raw_note_count as u32);
            MIDI_STATE.track_meta.push(event_off);
            MIDI_STATE.track_meta.push(event_count);

            for ev in &tr.events {
                MIDI_STATE.events_f32.push(ev.start_sec as f32);
                MIDI_STATE.events_f32.push(ev.duration_sec as f32);
                let notes_off = MIDI_STATE.notes.len() as u32;
                let notes_len = ev.midi_notes.len() as u32;
                MIDI_STATE.events_notes_meta.push(notes_off);
                MIDI_STATE.events_notes_meta.push(notes_len);
                MIDI_STATE.notes.extend_from_slice(&ev.midi_notes);
            }
        }

        parsed.tracks.len() as i32
    }
}

#[no_mangle]
pub extern "C" fn midi_bpm() -> u32 {
    unsafe { MIDI_STATE.bpm }
}

#[no_mangle]
pub extern "C" fn midi_beats_per_bar() -> u32 {
    unsafe { MIDI_STATE.beats_per_bar }
}

#[no_mangle]
pub extern "C" fn midi_track_count() -> u32 {
    unsafe { MIDI_STATE.track_count }
}

#[no_mangle]
pub extern "C" fn midi_track_meta_ptr() -> *const u32 {
    unsafe { MIDI_STATE.track_meta.as_ptr() }
}

#[no_mangle]
pub extern "C" fn midi_names_ptr() -> *const u8 {
    unsafe { MIDI_STATE.names.as_ptr() }
}

#[no_mangle]
pub extern "C" fn midi_names_len() -> u32 {
    unsafe { MIDI_STATE.names.len() as u32 }
}

#[no_mangle]
pub extern "C" fn midi_events_f32_ptr() -> *const f32 {
    unsafe { MIDI_STATE.events_f32.as_ptr() }
}

#[no_mangle]
pub extern "C" fn midi_events_notes_meta_ptr() -> *const u32 {
    unsafe { MIDI_STATE.events_notes_meta.as_ptr() }
}

#[no_mangle]
pub extern "C" fn midi_notes_ptr() -> *const i32 {
    unsafe { MIDI_STATE.notes.as_ptr() }
}

#[no_mangle]
pub extern "C" fn midi_release() {
    unsafe {
        MIDI_STATE.input = Vec::new();
        MIDI_STATE.track_meta = Vec::new();
        MIDI_STATE.names = Vec::new();
        MIDI_STATE.events_f32 = Vec::new();
        MIDI_STATE.events_notes_meta = Vec::new();
        MIDI_STATE.notes = Vec::new();
        MIDI_STATE.track_count = 0;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn push_vlq(out: &mut Vec<u8>, mut val: u32) {
        let mut buf = [0u8; 4];
        let mut n = 0usize;
        buf[n] = (val & 0x7f) as u8;
        n += 1;
        val >>= 7;
        while val > 0 {
            buf[n] = ((val & 0x7f) as u8) | 0x80;
            n += 1;
            val >>= 7;
        }
        for i in (0..n).rev() {
            out.push(buf[i]);
        }
    }

    fn make_track(events: &[u8]) -> Vec<u8> {
        let mut t = Vec::new();
        t.extend_from_slice(b"MTrk");
        t.extend_from_slice(&(events.len() as u32).to_be_bytes());
        t.extend_from_slice(events);
        t
    }

    fn build_demo_smf() -> Vec<u8> {
        let mut smf = Vec::new();
        // MThd: format 1, 2 tracks, 480 tpq
        smf.extend_from_slice(b"MThd");
        smf.extend_from_slice(&6u32.to_be_bytes());
        smf.extend_from_slice(&1u16.to_be_bytes());
        smf.extend_from_slice(&2u16.to_be_bytes());
        smf.extend_from_slice(&480u16.to_be_bytes());

        // Track 0: tempo 120 BPM (500000 us) at tick 0, 3/4 time sig, then tempo 60 BPM (1_000_000 us) at tick 960
        let mut t0 = Vec::new();
        t0.extend_from_slice(&[0x00, 0xff, 0x51, 0x03, 0x07, 0xa1, 0x20]); // 500_000
        t0.extend_from_slice(&[0x00, 0xff, 0x58, 0x04, 0x03, 0x02, 0x18, 0x08]); // 3/4
        push_vlq(&mut t0, 960);
        t0.extend_from_slice(&[0xff, 0x51, 0x03, 0x0f, 0x42, 0x40]); // 1_000_000
        t0.extend_from_slice(&[0x00, 0xff, 0x2f, 0x00]);
        smf.extend_from_slice(&make_track(&t0));

        // Track 1: Name "Lead Guitar", chord E2+B2 at tick 0 (480 ticks long), drum ch10 ignored, note A3 at tick 960 (480 ticks = 1.0s at 60 BPM!)
        let mut t1 = Vec::new();
        let name = b"Lead Guitar";
        t1.extend_from_slice(&[0x00, 0xff, 0x03, name.len() as u8]);
        t1.extend_from_slice(name);
        // Note on ch 0: E2 (40) + B2 (47) simultaneously
        t1.extend_from_slice(&[0x00, 0x90, 40, 100]);
        t1.extend_from_slice(&[0x00, 0x90, 47, 100]);
        // Drum note on ch 10 (0x99) -> must be skipped
        t1.extend_from_slice(&[0x00, 0x99, 36, 120]);
        push_vlq(&mut t1, 480);
        t1.extend_from_slice(&[0x80, 40, 0]);
        t1.extend_from_slice(&[0x00, 0x80, 47, 0]);
        t1.extend_from_slice(&[0x00, 0x89, 36, 0]);
        // Advance 480 ticks to tick 960 (start of 60 BPM section)
        push_vlq(&mut t1, 480);
        t1.extend_from_slice(&[0x90, 57, 96]);
        push_vlq(&mut t1, 480);
        t1.extend_from_slice(&[0x80, 57, 0]);
        t1.extend_from_slice(&[0x00, 0xff, 0x2f, 0x00]);
        smf.extend_from_slice(&make_track(&t1));

        smf
    }

    #[test]
    fn parses_multi_tempo_chords_and_filters_drums() {
        let data = build_demo_smf();
        let parsed = parse_smf(&data).expect("valid SMF");
        assert_eq!(parsed.bpm, 120);
        assert_eq!(parsed.beats_per_bar, 3);
        assert_eq!(parsed.tracks.len(), 1);
        let tr = &parsed.tracks[0];
        assert_eq!(tr.name, "Lead Guitar");
        assert_eq!(tr.raw_note_count, 3);
        assert_eq!(tr.events.len(), 2);
        // Event 0: chord [40, 47] at t=0s, dur=0.5s (120 BPM)
        assert_eq!(tr.events[0].midi_notes, vec![40, 47]);
        assert!((tr.events[0].start_sec - 0.0).abs() < 1e-4);
        assert!((tr.events[0].duration_sec - 0.5).abs() < 1e-4);
        // Event 1: note [57] at tick 960 = 1.0s, dur = 480 ticks @ 60 BPM = 1.0s!
        assert_eq!(tr.events[1].midi_notes, vec![57]);
        assert!((tr.events[1].start_sec - 1.0).abs() < 1e-4);
        assert!((tr.events[1].duration_sec - 1.0).abs() < 1e-4);
    }

    #[test]
    fn rejects_invalid_header() {
        assert_eq!(parse_smf(b"short").unwrap_err(), -1);
        assert_eq!(parse_smf(b"RIFF12345678901234").unwrap_err(), -2);
    }

    #[test]
    fn midi_abi_round_trip() {
        let data = build_demo_smf();
        unsafe {
            let ptr = midi_alloc_input(data.len() as u32);
            std::ptr::copy_nonoverlapping(data.as_ptr(), ptr, data.len());
            let count = midi_parse(data.len() as u32);
            assert_eq!(count, 1);
            assert_eq!(midi_bpm(), 120);
            assert_eq!(midi_beats_per_bar(), 3);
            let meta = std::slice::from_raw_parts(midi_track_meta_ptr(), 5);
            let names = std::slice::from_raw_parts(midi_names_ptr(), midi_names_len() as usize);
            let name = std::str::from_utf8(&names[meta[0] as usize..(meta[0] + meta[1]) as usize])
                .unwrap();
            assert_eq!(name, "Lead Guitar");
            assert_eq!(meta[2], 3); // raw notes
            assert_eq!(meta[4], 2); // grouped events
            midi_release();
        }
    }
}
