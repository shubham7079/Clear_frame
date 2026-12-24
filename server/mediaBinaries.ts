import { spawnSync } from 'child_process';
import fs from 'fs';
import ffmpegStatic from 'ffmpeg-static';
import ffprobeStatic from 'ffprobe-static';

let cachedFfmpegPath: string | null = null;
let cachedFfprobePath: string | null = null;
let cachedDrawtextSupport: boolean | null = null;

function ensureExecutable(filePath: string): boolean {
  if (!filePath || !fs.existsSync(filePath)) return false;
  try {
    fs.accessSync(filePath, fs.constants.X_OK);
    return true;
  } catch {
    try {
      fs.chmodSync(filePath, 0o755);
      fs.accessSync(filePath, fs.constants.X_OK);
      return true;
    } catch {
      return false;
    }
  }
}

function canExecute(candidate: string): boolean {
  try {
    const res = spawnSync(candidate, ['-version'], {
      shell: false,
      stdio: 'ignore',
      timeout: 5000,
    });
    return !res.error && res.status === 0;
  } catch {
    return false;
  }
}

function getBundledFfmpegPath(): string | null {
  const raw = ffmpegStatic as unknown;
  if (typeof raw === 'string' && raw.length > 0) return raw;
  if (raw && typeof raw === 'object' && 'default' in raw && typeof (raw as { default?: unknown }).default === 'string') {
    return (raw as { default: string }).default;
  }
  return null;
}

function getBundledFfprobePath(): string | null {
  const raw = ffprobeStatic as unknown;
  if (typeof raw === 'string' && raw.length > 0) return raw;
  if (raw && typeof raw === 'object' && 'path' in raw && typeof (raw as { path?: unknown }).path === 'string') {
    return (raw as { path: string }).path;
  }
  if (
    raw &&
    typeof raw === 'object' &&
    'default' in raw &&
    (raw as { default?: { path?: unknown } }).default &&
    typeof (raw as { default: { path?: unknown } }).default.path === 'string'
  ) {
    return (raw as { default: { path: string } }).default.path;
  }
  return null;
}

export function getFfmpegPath(): string {
  if (cachedFfmpegPath) return cachedFfmpegPath;

  const envPath = process.env.FFMPEG_PATH?.trim();
  if (envPath && ensureExecutable(envPath) && canExecute(envPath)) {
    cachedFfmpegPath = envPath;
    return envPath;
  }

  // Prefer system binary when available (e.g., dev container with drawtext/fontconfig),
  // otherwise use bundled static binary (e.g., minimal Cloud Run production container).
  if (canExecute('ffmpeg')) {
    cachedFfmpegPath = 'ffmpeg';
    return cachedFfmpegPath;
  }

  const bundled = getBundledFfmpegPath();
  if (bundled && ensureExecutable(bundled) && canExecute(bundled)) {
    cachedFfmpegPath = bundled;
    return bundled;
  }

  return 'ffmpeg';
}

export function getFfprobePath(): string {
  if (cachedFfprobePath) return cachedFfprobePath;

  const envPath = process.env.FFPROBE_PATH?.trim();
  if (envPath && ensureExecutable(envPath) && canExecute(envPath)) {
    cachedFfprobePath = envPath;
    return envPath;
  }

  if (canExecute('ffprobe')) {
    cachedFfprobePath = 'ffprobe';
    return cachedFfprobePath;
  }

  const bundled = getBundledFfprobePath();
  if (bundled && ensureExecutable(bundled) && canExecute(bundled)) {
    cachedFfprobePath = bundled;
    return bundled;
  }

  return 'ffprobe';
}

export function ffmpegSupportsDrawtext(): boolean {
  if (cachedDrawtextSupport !== null) return cachedDrawtextSupport;
  try {
    const res = spawnSync(getFfmpegPath(), ['-hide_banner', '-filters'], {
      shell: false,
      encoding: 'utf-8',
      timeout: 5000,
    });
    cachedDrawtextSupport = res.status === 0 && /\bdrawtext\b/.test(res.stdout || '');
  } catch {
    cachedDrawtextSupport = false;
  }
  return cachedDrawtextSupport;
}
