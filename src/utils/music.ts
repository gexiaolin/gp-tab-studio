import type { TabFormat } from '@/types/tab';

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export const STANDARD_GUITAR_TUNING = [64, 59, 55, 50, 45, 40]; // E4 B3 G3 D3 A2 E2

export function midiToNoteName(midi: number, includeOctave = false): string {
  if (!Number.isFinite(midi)) return '';
  const pitchClass = ((midi % 12) + 12) % 12;
  const octave = Math.floor(midi / 12) - 1;
  return includeOctave ? `${NOTE_NAMES[pitchClass]}${octave}` : NOTE_NAMES[pitchClass];
}

export function formatTimeMs(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '00:00';
  const totalSeconds = Math.floor(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function detectTabFormat(fileName: string): TabFormat | null {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.gp3')) return 'gp3';
  if (lower.endsWith('.gp4')) return 'gp4';
  if (lower.endsWith('.gp5')) return 'gp5';
  if (lower.endsWith('.gpx')) return 'gpx';
  if (lower.endsWith('.gp')) return 'gp';
  if (lower.endsWith('.tex') || lower.endsWith('.alphatex')) return 'tex';
  if (lower.endsWith('.xml') || lower.endsWith('.musicxml') || lower.endsWith('.mxl')) return 'xml';
  return null;
}

export function stripFileExtension(fileName: string): string {
  return fileName.replace(/\.[^/.]+$/, '');
}

export const ACCEPTED_TAB_EXTENSIONS = '.gp,.gp3,.gp4,.gp5,.gpx,.tex,.alphatex,.xml,.musicxml,.mxl';
