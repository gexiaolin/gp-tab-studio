import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AudioWaveform,
  FileAudio,
  Loader2,
  Music,
  Play,
  RefreshCw,
  Save,
  Sparkles,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import { useI18n } from '@/i18n/useI18n';
import { useStudioStore } from '@/store/useStudioStore';
import {
  solvedEventsToAlphaTex,
  type PositionPreference,
  type RawNoteEvent,
} from '@/utils/guitarFingeringSolver';
import { STANDARD_GUITAR_TUNING, stripFileExtension } from '@/utils/music';
import { TUNING_PRESETS } from '@/utils/pitchDetector';
import {
  generateDemoSoloAudioWav,
  parseMidiFileAsync,
  solveOptimalGuitarFingeringAsync,
  transcribeAudioBufferToEvents,
  type ParsedMidiFile,
} from '@/utils/tabTranscriber';

interface TranscribeModalProps {
  onPreviewTex: (title: string, tex: string) => void;
  onSaveTexToLibrary: (title: string, tex: string) => Promise<void>;
}

type TranscribeTab = 'audio' | 'midi' | 'refinger';

interface CachedSourceData {
  mode: TranscribeTab;
  events: RawNoteEvent[];
  title: string;
  subtitle: string;
  bpm: number;
  beatsPerBar?: number;
  parseEngine?: 'rust-wasm' | 'js';
}

export function TranscribeModal({ onPreviewTex, onSaveTexToLibrary }: TranscribeModalProps) {
  const { locale } = useI18n();
  const isZh = locale === 'zh';

  const open = useStudioStore((s) => s.showTranscribeModal);
  const setOpen = useStudioStore((s) => s.setShowTranscribeModal);
  const practiceBeats = useStudioStore((s) => s.practiceBeats);
  const scoreTitle = useStudioStore((s) => s.scoreTitle);
  const scoreTempo = useStudioStore((s) => s.scoreTempo);

  const audioInputRef = useRef<HTMLInputElement>(null);
  const midiInputRef = useRef<HTMLInputElement>(null);
  const solveSeqRef = useRef(0);

  const [activeMode, setActiveMode] = useState<TranscribeTab>('audio');
  const [positionPref, setPositionPref] = useState<PositionPreference>('auto');
  const [tuningId, setTuningId] = useState<string>('standard-e');
  const [isProcessing, setIsProcessing] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Parsed MIDI state
  const [parsedMidi, setParsedMidi] = useState<ParsedMidiFile | null>(null);
  const [midiFileName, setMidiFileName] = useState('');
  const [midiParseEngine, setMidiParseEngine] = useState<'rust-wasm' | 'js' | undefined>(undefined);
  const [selectedMidiTrack, setSelectedMidiTrack] = useState(0);

  // Cached source events for instant live re-solving when Position or Tuning changes
  const [cachedSource, setCachedSource] = useState<CachedSourceData | null>(null);

  // Generated AlphaTex output
  const [resultTitle, setResultTitle] = useState('');
  const [resultTex, setResultTex] = useState('');
  const [resultSummary, setResultSummary] = useState('');
  const [resultEngine, setResultEngine] = useState<'rust-wasm' | 'js' | null>(null);
  const [resultSolveMs, setResultSolveMs] = useState<number | null>(null);

  const selectedTuning =
    TUNING_PRESETS.find((p) => p.id === tuningId)?.tuning ?? STANDARD_GUITAR_TUNING;

  const runDpSolveAndFormat = useCallback(
    async (
      source: CachedSourceData,
      tuning: number[],
      pref: PositionPreference
    ) => {
      const seq = ++solveSeqRef.current;
      const { solved, engine, elapsedMs } = await solveOptimalGuitarFingeringAsync(source.events, {
        tuning,
        preference: pref,
      });
      if (seq !== solveSeqRef.current) return;

      const prefLabel =
        pref === 'open'
          ? 'Open 0-5'
          : pref === 'mid'
            ? 'Mid 5-12'
            : pref === 'high'
              ? 'High 10-19'
              : 'Auto Optimal';

      const finalTitle =
        source.mode === 'refinger' ? `${source.title} (${prefLabel})` : source.title;
      const finalSubtitle =
        source.mode === 'refinger' ? `Re-fingered via Viterbi DP (${prefLabel})` : source.subtitle;

      const tex = solvedEventsToAlphaTex(solved, {
        title: finalTitle,
        subtitle: finalSubtitle,
        bpm: source.bpm,
        beatsPerBar: source.beatsPerBar ?? 4,
        tuning,
      });

      const usedRust = engine === 'rust-wasm' || source.parseEngine === 'rust-wasm';
      setResultTitle(finalTitle);
      setResultTex(tex);
      setResultEngine(usedRust ? 'rust-wasm' : 'js');
      setResultSolveMs(elapsedMs);
      setResultSummary(
        isZh
          ? `已求解 ${solved.length} 个音符事件 · ${source.bpm} BPM · Viterbi DP 最优指法`
          : `Solved ${solved.length} note events · ${source.bpm} BPM via Viterbi DP`
      );
    },
    [isZh]
  );

  // Live re-solve whenever user changes Position Preference or Target Tuning after transcribing!
  useEffect(() => {
    if (!open || !cachedSource) return;
    void runDpSolveAndFormat(cachedSource, selectedTuning, positionPref);
  }, [open, cachedSource, selectedTuning, positionPref, runDpSolveAndFormat]);

  if (!open) return null;

  const handleAudioBuffer = async (fileName: string, buffer: ArrayBuffer, knownBpm?: number) => {
    setErrorMsg(null);
    setIsProcessing(true);
    try {
      const res = await transcribeAudioBufferToEvents(buffer);
      if (res.events.length === 0) {
        setErrorMsg(
          isZh
            ? '未从音频中检测到清晰单音旋律，请尝试清晰度更高的吉他 Solo / 干声片段。'
            : 'No clear melodic pitch detected. Try a cleaner solo guitar recording.'
        );
        return;
      }
      const bpm = knownBpm ?? res.estimatedBpm;
      const baseTitle = stripFileExtension(fileName);
      const source: CachedSourceData = {
        mode: 'audio',
        events: res.events,
        title: `${baseTitle} (Tab)`,
        subtitle: 'Audio-to-Tab (Rust WASM FFT-YIN + Viterbi DP)',
        bpm,
        parseEngine: res.engine,
      };
      setCachedSource(source);
      await runDpSolveAndFormat(source, selectedTuning, positionPref);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : isZh ? '音频解析失败' : 'Audio transcription failed'
      );
    } finally {
      setIsProcessing(false);
    }
  };

  const handleDemoSoloAudio = async () => {
    const demo = generateDemoSoloAudioWav();
    await handleAudioBuffer(demo.fileName, demo.wav, demo.bpm);
  };

  const handleMidiFile = async (file: File) => {
    setErrorMsg(null);
    setIsProcessing(true);
    try {
      const buf = await file.arrayBuffer();
      const parsed = await parseMidiFileAsync(buf);
      if (parsed.tracks.length === 0) {
        setErrorMsg(isZh ? '该 MIDI 文件中未找到可用音高音轨。' : 'No pitched tracks found in MIDI.');
        return;
      }
      setParsedMidi(parsed);
      setMidiFileName(file.name);
      setMidiParseEngine(parsed.engine);

      let bestIdx = 0;
      for (let i = 1; i < parsed.tracks.length; i += 1) {
        if (parsed.tracks[i].noteCount > parsed.tracks[bestIdx].noteCount) bestIdx = i;
      }
      setSelectedMidiTrack(bestIdx);
      const track = parsed.tracks[bestIdx];
      const source: CachedSourceData = {
        mode: 'midi',
        events: track.events,
        title: `${stripFileExtension(file.name)} - ${track.name}`,
        subtitle: 'MIDI-to-Tab (Rust WASM Multi-Tempo SMF + Viterbi DP)',
        bpm: parsed.bpm,
        beatsPerBar: parsed.beatsPerBar,
        parseEngine: parsed.engine,
      };
      setCachedSource(source);
      await runDpSolveAndFormat(source, selectedTuning, positionPref);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : isZh ? 'MIDI 解析失败' : 'MIDI parse failed');
    } finally {
      setIsProcessing(false);
    }
  };

  const handleSolveMidiTrack = (trackIndex: number) => {
    if (!parsedMidi) return;
    setSelectedMidiTrack(trackIndex);
    const track = parsedMidi.tracks[trackIndex];
    if (!track) return;
    const source: CachedSourceData = {
      mode: 'midi',
      events: track.events,
      title: `${stripFileExtension(midiFileName)} - ${track.name}`,
      subtitle: 'MIDI-to-Tab (Rust WASM Multi-Tempo SMF + Viterbi DP)',
      bpm: parsedMidi.bpm,
      beatsPerBar: parsedMidi.beatsPerBar,
      parseEngine: midiParseEngine,
    };
    setCachedSource(source);
  };

  const handleRefingerActiveScore = () => {
    setErrorMsg(null);
    if (practiceBeats.length === 0) {
      setErrorMsg(
        isZh
          ? '当前曲谱无可重排的弦乐音符，请先打开一份吉他或贝斯曲谱。'
          : 'No stringed notes found on active score to re-finger.'
      );
      return;
    }

    const bpm = scoreTempo || 100;
    const secPerTick = 60 / bpm / 960;

    const events: RawNoteEvent[] = practiceBeats.map((beat, idx) => {
      const nextTick =
        idx + 1 < practiceBeats.length ? practiceBeats[idx + 1].tick : beat.tick + 480;
      const durTicks = Math.max(240, Math.min(3840, nextTick - beat.tick));
      return {
        startSec: beat.tick * secPerTick,
        durationSec: durTicks * secPerTick,
        midiNotes: beat.notes.map((n) => n.midiValue),
      };
    });

    const source: CachedSourceData = {
      mode: 'refinger',
      events,
      title: scoreTitle || 'Score',
      subtitle: 'Re-fingered via Viterbi DP',
      bpm,
    };
    setCachedSource(source);
  };

  const handleDroppedFile = (file: File) => {
    const lower = file.name.toLowerCase();
    if (lower.endsWith('.mid') || lower.endsWith('.midi')) {
      setActiveMode('midi');
      void handleMidiFile(file);
      return;
    }
    if (/\.(mp3|wav|ogg|m4a|flac|aac|webm)$/i.test(lower) || file.type.startsWith('audio/')) {
      setActiveMode('audio');
      void file.arrayBuffer().then((buf) => handleAudioBuffer(file.name, buf));
      return;
    }
    setErrorMsg(
      isZh
        ? `暂不支持该文件格式：${file.name}（请拖入 .mp3/.wav/.flac 或 .mid 文件）`
        : `Unsupported file: ${file.name} (drop .mp3/.wav/.flac audio or .mid files)`
    );
  };

  return (
    <div
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setOpen(false);
      }}
      onDragOver={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      onDrop={(e) => {
        e.preventDefault();
        e.stopPropagation();
        setIsDragOver(false);
        const file = e.dataTransfer.files?.[0];
        if (file) handleDroppedFile(file);
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
    >
      <div className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-white/15 bg-[#141925] shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-3.5">
          <div>
            <div className="flex items-center gap-2">
              <Wand2 className="h-4 w-4 text-amber-400" />
              <h2 className="text-sm font-semibold text-zinc-100">
                {isZh
                  ? '本地扒谱 & Viterbi DP 最优吉他指法工作台'
                  : 'Local Audio / MIDI to Guitar Tab & Viterbi DP Solver'}
              </h2>
              {resultEngine === 'rust-wasm' && (
                <span className="hidden items-center gap-1 rounded-full border border-orange-500/40 bg-orange-500/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-orange-300 sm:inline-flex">
                  ⚡ Rust WASM
                  {resultSolveMs !== null ? ` · ${resultSolveMs}ms` : ''}
                </span>
              )}
            </div>
            <p className="mt-0.5 text-[11px] text-zinc-400">
              {isZh
                ? '100% 离线 Rust WASM 后台线程 · 切换把位或调弦时实时重算最优品位'
                : '100% offline Rust WASM Worker · Changing position or tuning re-solves frets live'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-zinc-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Mode Tabs & Global Solver Settings */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-[#10141f] px-5 py-2.5">
          <div className="flex items-center gap-1.5">
            {(
              [
                {
                  id: 'audio',
                  icon: FileAudio,
                  label: isZh ? 'Solo 音频转谱' : 'Audio to Tab',
                },
                {
                  id: 'midi',
                  icon: Music,
                  label: isZh ? 'MIDI (.mid) 转谱' : 'MIDI to Tab',
                },
                {
                  id: 'refinger',
                  icon: RefreshCw,
                  label: isZh ? '重排当前谱把位' : 'Re-Finger Score',
                },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              const active = activeMode === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setActiveMode(tab.id);
                    setErrorMsg(null);
                  }}
                  className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                    active
                      ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                      : 'border-white/10 bg-white/5 text-zinc-400 hover:bg-white/10 hover:text-zinc-200'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {tab.label}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <select
              aria-label={isZh ? '目标把位偏好' : 'Position preference'}
              value={positionPref}
              onChange={(e) => setPositionPref(e.target.value as PositionPreference)}
              className="h-8 rounded-lg border border-white/10 bg-[#0d1018] px-2 text-xs text-zinc-200 outline-none focus:border-amber-500/50"
            >
              <option value="auto">{isZh ? '把位: 自动最优' : 'Pos: Auto Optimal'}</option>
              <option value="open">{isZh ? '把位: 开放低把位 (0-5品)' : 'Pos: Open (0-5)'}</option>
              <option value="mid">{isZh ? '把位: 中把位 Solo (5-12品)' : 'Pos: Mid (5-12)'}</option>
              <option value="high">{isZh ? '把位: 高把位 (10-19品)' : 'Pos: High (10-19)'}</option>
            </select>

            <select
              aria-label={isZh ? '目标调弦' : 'Target tuning'}
              value={tuningId}
              onChange={(e) => setTuningId(e.target.value)}
              className="h-8 rounded-lg border border-white/10 bg-[#0d1018] px-2 text-xs text-zinc-200 outline-none focus:border-amber-500/50"
            >
              {TUNING_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {isZh ? p.nameZh : p.nameEn}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {/* Hidden File Inputs */}
          <input
            ref={audioInputRef}
            type="file"
            accept="audio/*,.mp3,.wav,.ogg,.m4a,.flac"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) {
                void f.arrayBuffer().then((buf) => handleAudioBuffer(f.name, buf));
                e.target.value = '';
              }
            }}
          />
          <input
            ref={midiInputRef}
            type="file"
            accept=".mid,.midi"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) {
                void handleMidiFile(f);
                e.target.value = '';
              }
            }}
          />

          {/* Mode-Specific Action Area */}
          {activeMode === 'audio' && (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                e.stopPropagation();
                if (!isDragOver) setIsDragOver(true);
              }}
              onDragLeave={() => setIsDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setIsDragOver(false);
                const f = e.dataTransfer.files?.[0];
                if (f) handleDroppedFile(f);
              }}
              className={`rounded-xl border border-dashed p-5 text-center transition ${
                isDragOver
                  ? 'border-sky-400 bg-sky-500/15'
                  : 'border-white/15 bg-white/[0.02]'
              }`}
            >
              <AudioWaveform className="mx-auto mb-2 h-8 w-8 text-sky-400" />
              <div className="text-sm font-semibold text-zinc-100">
                {isZh
                  ? '拖入或选择本地吉他 Solo / 单音旋律音频（MP3 / WAV / OGG / FLAC）'
                  : 'Drop or choose a local guitar solo or melody audio file (MP3 / WAV / OGG / FLAC)'}
              </div>
              <p className="mt-1 text-xs text-zinc-400">
                {isZh
                  ? '后台 Rust WASM FFT-YIN 基频追踪 + 拨弦起音切分 + 自动估算 BPM（支持最长 4 分钟整曲，零卡顿）'
                  : 'Runs Rust WASM FFT-YIN pitch tracking + note segmentation + BPM estimation in a Worker (up to 4 min songs)'}
              </p>
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
                <button
                  type="button"
                  disabled={isProcessing}
                  onClick={() => audioInputRef.current?.click()}
                  className="flex items-center gap-1.5 rounded-lg bg-sky-500 px-4 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-sky-400 disabled:opacity-50"
                >
                  <Upload className="h-3.5 w-3.5" />
                  {isZh ? '选择本地音频文件' : 'Choose Audio File'}
                </button>
                <button
                  type="button"
                  disabled={isProcessing}
                  onClick={() => void handleDemoSoloAudio()}
                  className="flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 px-4 py-2 text-xs font-semibold text-amber-200 transition hover:bg-amber-500/25 disabled:opacity-50"
                >
                  <Sparkles className="h-3.5 w-3.5 text-amber-400" />
                  {isZh ? '试玩示例 Solo 音频扒谱' : 'Try Demo Solo Audio'}
                </button>
              </div>
            </div>
          )}

          {activeMode === 'midi' && (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                e.stopPropagation();
                if (!isDragOver) setIsDragOver(true);
              }}
              onDragLeave={() => setIsDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setIsDragOver(false);
                const f = e.dataTransfer.files?.[0];
                if (f) handleDroppedFile(f);
              }}
              className={`space-y-3 rounded-xl border border-dashed p-5 text-center transition ${
                isDragOver
                  ? 'border-amber-400 bg-amber-500/15'
                  : 'border-white/15 bg-white/[0.02]'
              }`}
            >
              <Music className="mx-auto h-8 w-8 text-amber-400" />
              <div className="text-sm font-semibold text-zinc-100">
                {isZh
                  ? '拖入或选择标准 MIDI (.mid) 文件 → 智能转为最顺手吉他六线谱'
                  : 'Drop or choose a Standard MIDI (.mid) file → Ergonomic Guitar Tab'}
              </div>
              <p className="text-xs text-zinc-400">
                {isZh
                  ? 'Rust WASM 多变速 SMF 解析器自动过滤鼓轨、合并和弦，并通过 Viterbi DP 消除品位乱跳'
                  : 'Rust WASM multi-tempo SMF parser filters drums, groups chords, and runs Viterbi DP fingering'}
              </p>
              <div>
                <button
                  type="button"
                  disabled={isProcessing}
                  onClick={() => midiInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-amber-400"
                >
                  <Upload className="h-3.5 w-3.5" />
                  {isZh ? '选择 .mid 文件' : 'Choose .mid File'}
                </button>
              </div>

              {parsedMidi && parsedMidi.tracks.length > 0 && (
                <div className="mt-3 rounded-lg border border-white/10 bg-[#0d1018] p-3 text-left">
                  <div className="mb-2 text-xs font-medium text-zinc-300">
                    {isZh ? '选择要转换的 MIDI 音轨：' : 'Select MIDI track to transcribe:'}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {parsedMidi.tracks.map((tr) => (
                      <button
                        key={tr.index}
                        type="button"
                        onClick={() => handleSolveMidiTrack(tr.index)}
                        className={`rounded-md border px-2.5 py-1 text-xs transition ${
                          selectedMidiTrack === tr.index
                            ? 'border-amber-500/50 bg-amber-500/20 text-amber-200'
                            : 'border-white/10 bg-white/5 text-zinc-400 hover:text-zinc-200'
                        }`}
                      >
                        {tr.name} ({tr.noteCount})
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {activeMode === 'refinger' && (
            <div className="rounded-xl border border-white/10 bg-white/[0.02] p-5 text-center">
              <RefreshCw className="mx-auto mb-2 h-7 w-7 text-emerald-400" />
              <div className="text-sm font-semibold text-zinc-100">
                {isZh
                  ? `一键重排当前曲谱把位：${scoreTitle}`
                  : `Re-Finger Active Score: ${scoreTitle}`}
              </div>
              <p className="mt-1 text-xs text-zinc-400">
                {isZh
                  ? '保留原曲所有音高不变，使用上方选择的「把位偏好」与「目标调弦」通过 Rust WASM Viterbi DP 实时求解'
                  : 'Keeps exact original pitches while re-solving optimal frets via Rust WASM Viterbi DP'}
              </p>
              <button
                type="button"
                onClick={handleRefingerActiveScore}
                className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-emerald-400"
              >
                <Wand2 className="h-3.5 w-3.5" />
                {isZh ? '运行 Viterbi DP 求解新指法' : 'Run Viterbi DP Re-Fingering'}
              </button>
            </div>
          )}

          {isProcessing && (
            <div className="flex items-center justify-center gap-2 rounded-xl border border-sky-500/30 bg-sky-500/10 py-3 text-xs text-sky-200">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>
                {isZh
                  ? '正在 Rust WASM 后台线程分析音高并求解最优吉他把位...'
                  : 'Analyzing pitch & solving optimal guitar fingering in Rust WASM Worker...'}
              </span>
            </div>
          )}

          {errorMsg && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200">
              {errorMsg}
            </div>
          )}

          {/* Generated AlphaTex Preview */}
          {resultTex && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-emerald-300">{resultSummary}</span>
                <input
                  type="text"
                  value={resultTitle}
                  onChange={(e) => setResultTitle(e.target.value)}
                  className="h-7 rounded-md border border-white/10 bg-[#0d1018] px-2 text-xs text-zinc-100 outline-none focus:border-amber-500/60"
                />
              </div>
              <textarea
                value={resultTex}
                onChange={(e) => setResultTex(e.target.value)}
                spellCheck={false}
                rows={8}
                className="w-full resize-none rounded-xl border border-white/10 bg-[#0b0e15] p-3 font-mono text-xs leading-relaxed text-zinc-200 outline-none focus:border-amber-500/60"
              />
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 border-t border-white/10 bg-[#10141f] px-5 py-3">
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="rounded-lg border border-white/10 bg-white/5 px-3.5 py-2 text-xs font-medium text-zinc-300 hover:bg-white/10"
          >
            {isZh ? '关闭' : 'Close'}
          </button>
          <button
            type="button"
            disabled={!resultTex}
            onClick={() => {
              onPreviewTex(resultTitle.trim() || 'Transcribed Tab', resultTex);
              setOpen(false);
            }}
            className="flex items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/15 px-3.5 py-2 text-xs font-semibold text-sky-300 transition hover:bg-sky-500/25 disabled:opacity-40"
          >
            <Play className="h-3.5 w-3.5" />
            {isZh ? '立即渲染预览' : 'Preview Tab'}
          </button>
          <button
            type="button"
            disabled={!resultTex}
            onClick={async () => {
              await onSaveTexToLibrary(resultTitle.trim() || 'Transcribed Tab', resultTex);
              setOpen(false);
            }}
            className="flex items-center gap-1.5 rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-amber-400 disabled:opacity-40"
          >
            <Save className="h-3.5 w-3.5" />
            {isZh ? '保存到本地谱夹并打开' : 'Save to Library & Open'}
          </button>
        </div>
      </div>
    </div>
  );
}
