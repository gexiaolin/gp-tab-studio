# GP Tab Studio

[![License: MIT](https://img.shields.io/badge/License-MIT-amber.svg)](./LICENSE)
[![Tauri 2](https://img.shields.io/badge/Desktop-Tauri%202-24C8DB.svg)](https://v2.tauri.app/)
[![React 19](https://img.shields.io/badge/React-19-61DAFB.svg)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178C6.svg)](https://www.typescriptlang.org/)

[简体中文](./README.md) | **English**

> **Local-first, open-source Guitar Pro (`.gp3` / `.gp4` / `.gp5` / `.gpx` / `.gp`), MusicXML, and AlphaTex tablature viewer, player, and all-in-one guitar practice studio — runs as both a zero-server Web PWA and a lightweight ~6 MB native Tauri 2 desktop app.**

🌐 **Live Demo**: https://gexiaolin.github.io/gp-tab-studio/  
📦 **Desktop Releases (macOS / Windows / Linux)**: https://github.com/gexiaolin/gp-tab-studio/releases

---

## ✨ Highlights

### ⚡ Rust WASM (SIMD128 + FFT) Full-Stack Audio DSP & Tab Engine (`v1.0.1 – v1.1.0`)
- **Rust WASM Offline Physical-Modeling Guitar SoundFont 2 (`.sf2`) Studio (`v1.1.0`)**: Synthesizes a complete, copyright-free SoundFont 2.01 `.sf2` covering all **16 GM Guitar & Bass presets (Programs 24–39)** offline inside a Web Worker using extended Karplus-Strong waveguides (cubic Hermite fractional delay), acoustic wooden body resonances, and 2x oversampled tube/cabinet modeling; includes 4 curated presets (*Studio Natural, Bright Fingerstyle, Warm Vintage, Modern Rock*), custom *Brightness / Body / Drive* sliders, layered loading over the GM base bank (preserving drums & other instruments), and **1-click `.sf2` export**;
- **Rust WASM End-to-End Tab & Multi-Tempo MIDI Pipeline (`v1.1.0`)**: Moves YIN frame-to-note segmentation, IOI tempo estimation, a **multi-tempo Standard MIDI File (SMF Type 0/1) binary parser**, and the **Viterbi DP ergonomic fingering solver** into Rust WASM inside the background Web Worker; Transcribe Studio now supports drag-and-drop audio/MIDI files and **sub-millisecond live re-solving** when switching position preference or target tuning;
- **Rust WASM Real-Time Guitar Amp Front-End & Hysteresis Noise Gate (`v1.1.0`)**: Runs a zero-allocation **Hysteresis Noise Gate + 2x oversampled asymmetric Tube Overdrive & dual-stage Tube Preamp** inside a dedicated `AudioWorklet` alongside Rust-generated Cabinet & Studio Hall Reverb IRs, with persistent tone storage, active preset indicators, and seamless custom `.wav` IR switching;
- **Zero-GC Rust WASM SIMD128 WSOLA + PLL Soft-Lock Sync**: Moves real-time WSOLA cross-correlation, Hann overlap-add, and waveform peak extraction inside `AudioWorklet` into a zero-dependency Rust WebAssembly crate (`crates/dsp-wasm` with `simd128` vectorization, ~`0.01 ms` avg per 128-sample quantum), replacing hard buffer resets with **imperceptible PLL rate-nudging + click-free crossfade jumps**;
- **Rust WASM FFT $O(N \log N)$ YIN Pitch Engine + Full-Song Transcribe Worker (`v1.0.2`)**: Upgrades live Tuner and Wait Mode pitch detection to Hermitian-packed radix-2 FFT YIN (**16.3× faster** on 4096-sample frames, `< 0.01 Hz` error across bass/guitar range, zero GC), supporting up to **4-minute full songs** in a background Worker with zero UI freeze;
- **Off-Main-Thread Smart Accompaniment & Async Tauri I/O**: Expands repeats/endings via `alphaTab`'s timeline, detects pickup rests and Capo-adjusted harmonies, and synthesizes 4 accompaniment styles inside a background Rust WASM Worker; desktop Tauri file reads and recursive folder scans run asynchronously on `spawn_blocking`;
- **Studio UX Polish (`v1.1.0`)**: Pointer drag-scrubbing and hover timestamps on the backing waveform, **click-to-pluck live 22-fret fretboard**, jitter-free timeline scrubbing, Speed Trainer loop counter, search clear & 2-click delete safety in the library, backdrop click + fixed `Esc` / `?` modal shortcuts, and Wait Mode session logging in the 16-week Practice Heatmap.

### ⚡ Built-in Guitar Amp & BPM-Synced Pedalboard + Web MIDI Footswitch (`v1.0.0`)
- **Zero-Latency Web Audio Guitar Amp & Stompbox Chain (Shortcut `P`)**:
  - Full 5-unit modular signal chain: **Tube Drive Overdrive** (720 Hz mid-hump asymmetric soft clipping) → **Clean / Crunch / Lead Amp Head + 3-Band EQ** → **Cabinet IR Convolver** (built-in 1×12 Open Twin / 4×12 Vintage Rock / 4×12 Tight Metal, plus **custom `.wav` Cabinet IR upload**) → **BPM-Synced Stereo Delay** → **Studio Hall Reverb**;
  - **Practice Speed-Locked Delay**: Delay time automatically locks to `scoreTempo × playbackSpeed` (`1/4`, `1/8D`, `1/8`, `1/16`) — slow a solo down to 75% and your dotted-eighth delay slows down in lockstep;
  - Keeps running seamlessly in the background when you close the modal to read tabs, and ships with a built-in **Audition DI Guitar Riff** so you can dial tones even without an audio interface plugged in.
- **Web MIDI Footswitch & Bluetooth Pedal Controller**:
  - Works with USB and Bluetooth MIDI pedals (such as **M-VAVE Chocolate**) with hot-plug detection, PC / CC / Note parsing, and 140 ms mechanical switch debouncing;
  - One-click **MIDI Learn** for 8 hands-free actions (*Play/Pause, Stop & Rewind, Toggle Loop, Speed −5%, Speed +5%, Toggle Metronome, Wait Mode Next Beat, Toggle Guitar Amp*), persisted locally in `localStorage`, complete with virtual test triggers and a live MIDI signal monitor.

### 🤖 Local Audio / MIDI Transcriber + Viterbi DP Fingering Solver + Click-to-Compose & Practice Heatmap (`v0.6`)
- **Viterbi Dynamic Programming Guitar Fingering Solver**: Globally optimizes fret and string assignments for hand span, open-string ergonomics, and string-crossing cost (Auto / Open / Mid / High positions), including **1-click re-fingering of any active score**;
- **Offline MIDI (`.mid`) & Solo Audio to Guitar Tab**: Zero-dependency binary SMF MIDI parser and offline YIN pitch + onset segmentation engine (with a 1-click synthetic guitar solo demo) exporting directly into playable AlphaTex tablature;
- **Visual Click-to-Compose 15-Fret Fretboard**: Click strings and frets with real-time plucked audio preview (single-note and chord builder modes + quick open chords) to author tabs without memorizing AlphaTex syntax;
- **Smart Capo Optimizer & Interactive SVG Chord Diagrams**: Extracts chords from the active score (or custom progressions), computes the best capo fret to eliminate barre chords, and provides strum-to-hear SVG diagrams;
- **Local Practice Heatmap & Speed Tracker**: Silently tracks daily practice minutes, current streak, a 16-week GitHub-style activity heatmap, and per-song peak speed progress in IndexedDB.

### 🎯 Interactive Wait Mode + Fretboard Scale Overlay & Auto Key Detection (`v0.5`)
- **Interactive Wait Mode (Shortcut `W`)**:
  - Extracts beat-by-beat targets from the active track (or A-B loop selection) and **waits until you play the right note/chord into your microphone or audio interface** before advancing;
  - Includes Strict / Normal / Relaxed cent tolerances, smart chord matching, single-beat target audio preview (`playBeat`), manual/footswitch stepping (`Enter` or MIDI CC), streak counter, and session accuracy stats.
- **Live 22-Fret Scale Overlay & Auto Key Detection**:
  - Overlays **Minor Pentatonic, Major Pentatonic, Blues, Major, Natural Minor, and Dorian** boxes across 22 frets (green root highlights + blue scale degrees);
  - Built-in Krumhansl-Schmuckler pitch-profile analyzer detects the song's key in 1 click.

### 🎧 Local Backing Track Sync + Stereo WSOLA AudioWorklet (`v0.4`)
- **Bind Real Backing Audio**: Attach local `MP3 / WAV / FLAC / OGG / M4A` backing tracks to any tab (or generate a built-in drums + bass demo groove), persisted locally in IndexedDB;
- **Custom Stereo WSOLA AudioWorklet Engine**:
  - Bit-exact **zero-artifact passthrough** at `1.0x` speed with `0` semitone shift;
  - 2048-sample Hann-window cross-correlated **WSOLA pitch-preserving time-stretching** across `0.25x–2.0x`;
  - Independent **±6 semitone pitch shifting** so you can jam along to Eb or D-standard songs without retuning;
- **Precision Sync & Mix**: Interactive waveform canvas with live playhead, millisecond offset nudging (`±10ms / ±50ms`), fine sync ratio (`0.85x–1.15x`), and 1-click **Backing Only (mute MIDI)** vs. **Backing + MIDI Blend**.

### 🎸 Score-Aware Chromatic Tuner (`v0.3`)
- **Auto-Synced to Active Score Tuning (Shortcut `T`)**: Automatically switches target strings when opening Drop D, Eb Standard, DADGAD, Open G, or 4-string bass scores;
- **Real-Time YIN Pitch Detection**: Median-filtered needle gauge (±5 cents green in-tune indicator) with `432 / 440 / 442 / 444 Hz` A4 calibration;
- **Plucked Reference Tones**: Click any string to audition a warm synthesized reference tone; macOS desktop bundle includes native microphone permission configuration.

### 🎼 Core Practice Workflow (`v0.1 – v0.3`)
- **All Formats Parsed Locally**: Drag & drop or open `.gp` / `.gp5` / `.gpx` / `.gp4` / `.gp3` / `.tex` / `.musicxml` completely offline;
- **Section Markers & Practice Bookmarks**: Auto-extracts score sections (`Intro / Chorus / Solo`) for instant jump or 1-click section looping; save any dragged A-B bar range + playback speed as a persistent bookmark;
- **Per-Tab Memory**: IndexedDB automatically restores your last speed, zoom, selected tracks, and mixer state per song;
- **Progressive Speed Trainer**: Automatically ramps tempo up by your chosen step after completing N loops;
- **Live Interactive Fretboard**: Adapts to 6-string guitar, 4-string bass, and capo settings in real time;
- **Multi-Track Mixer & Custom SoundFonts**: Multi-track rendering, Solo/Mute, per-track volume & transpose, built-in lightweight `sonivox.sf2`, plus local `.sf2/.sf3` SoundFont import;
- **AlphaTex Editor & Bilingual UI**: Live AlphaTex editor, warm paper & dark studio score themes, Screen Wake Lock, MIDI & PDF export, and instant **English / 简体中文** switching.

### 💻 Lightweight Tauri 2 Desktop App (`v0.2`)
- **Tiny Footprint**: macOS `.dmg` installer is only **~6.2 MB**;
- **Native OS File Associations**: Double-click `.gp / .gp3 / .gp4 / .gp5 / .gpx / .tex / .musicxml` directly from Finder or File Explorer;
- **Local Tab Folder Browser**: Link any local folder on disk for fast Rust-powered recursive tab scanning.

---

## 🛠 Tech Stack

- **Frontend**: React 19 + TypeScript 5.8 + Vite 6 + Tailwind CSS v4 + Zustand + Dexie.js (IndexedDB)
- **Score Rendering & Synth**: [`@coderline/alphatab`](https://alphatab.net/) + `@coderline/alphatab-vite` (MPL-2.0)
- **Real-Time Audio & MIDI DSP**: Rust WebAssembly (`wasm32-unknown-unknown` + `SIMD128`) WSOLA Time-Stretcher & PLL Clock Sync inside `AudioWorklet`, Web Worker Score-Aware Accompaniment Synth, Guitar Amp + Cabinet IR Convolver + BPM-Synced Delay Pedalboard, YIN Pitch Detector, and Web MIDI API Controller
- **Desktop Shell**: Tauri 2 (Rust + `@tauri-apps/plugin-dialog`)
- **Offline PWA**: `vite-plugin-pwa` (auto-disabled during Tauri desktop bundling)

---

## 🚀 Quick Start

### Web / PWA Development

```bash
npm install
npm run dev          # Start local dev server
npm run typecheck    # Run TypeScript type check
npm run build        # Production build (Web + PWA)
```

### Tauri 2 Desktop Development & Bundling

Prerequisites: [Rust toolchain](https://rustup.rs/) and native OS build tools (Xcode Command Line Tools on macOS).

```bash
npm run tauri:dev            # Launch hot-reloading native desktop window
npm run tauri:build          # Build native installer for current platform

# On macOS, pass CI=true if Finder AppleScript DMG styling times out:
CI=true npm run tauri:build
```

Cross-platform CI releases: pushing a `v*` tag triggers [`.github/workflows/release-desktop.yml`](.github/workflows/release-desktop.yml) to build and publish installers for macOS (Apple Silicon & Intel), Windows, and Linux.

---

## ⌨️ Keyboard Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `Space` | Play / Pause |
| `Esc` | Close active modal, clear A-B selection, or stop playback |
| `←` / `→` | Seek backward / forward 5 seconds |
| `-` / `+` | Decrease / increase speed by 5% |
| `L` | Toggle loop |
| `M` | Toggle metronome |
| `C` | Toggle count-in |
| `F` | Toggle live fretboard |
| `T` | Toggle score-aware chromatic tuner |
| `B` | Toggle backing track sync panel |
| `W` | Toggle interactive Wait Mode |
| `P` | Toggle Guitar Amp & BPM-Synced Pedalboard |
| `?` | Toggle keyboard shortcuts help |

---

## ⚖️ Copyright & Legal Notice

- This repository contains **zero copyrighted third-party commercial tablatures or audio**. All 4 built-in demo scores are original copyright-free (CC0) practice pieces, and the demo backing groove & DI guitar test riff are synthesized locally in code (CC0).
- All user-imported `.gp` / `.gtp` / `.sf2` / backing audio / `.wav` Cabinet IR files are processed and cached strictly locally on your device and are never uploaded to any server.
- **Trademark**: `Guitar Pro` is a registered trademark of Arobas Music. GP Tab Studio is an independent open-source community project and is not affiliated with or endorsed by Arobas Music.
- **License**: Source code is licensed under the [MIT License](./LICENSE). Score parsing and rendering are powered by `@coderline/alphatab` (MPL-2.0).
