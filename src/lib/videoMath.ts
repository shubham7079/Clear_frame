import type {
  DetectionDensity,
  OutputFormat,
  QualityPreset,
  RawGeminiDetection,
  RemovalMethod,
  SupportedFormatInfo,
  WatermarkCategory,
  WatermarkRegion,
} from './types';

export const SUPPORTED_FORMATS: SupportedFormatInfo[] = [
  { extension: '.mp4', containerName: 'MPEG-4 Part 14', commonUse: 'Web, mobile, social media', previewMode: 'Direct Playback', outputSupported: true },
  { extension: '.mov', containerName: 'QuickTime Movie', commonUse: 'iPhone, macOS, editing suites', previewMode: 'Direct Playback', outputSupported: true },
  { extension: '.webm', containerName: 'WebM (VP8/VP9/AV1)', commonUse: 'Browser recordings, streaming', previewMode: 'Direct Playback', outputSupported: true },
  { extension: '.m4v', containerName: 'MPEG-4 Video', commonUse: 'Apple devices & downloads', previewMode: 'Direct Playback', outputSupported: true },
  { extension: '.mkv', containerName: 'Matroska Video', commonUse: 'High-bitrate archives, OBS captures', previewMode: 'Auto Proxy', outputSupported: true },
  { extension: '.avi', containerName: 'Audio Video Interleave', commonUse: 'Legacy cameras, screen grabs', previewMode: 'Auto Proxy', outputSupported: true },
  { extension: '.flv', containerName: 'Flash Video', commonUse: 'Archived web broadcasts', previewMode: 'Auto Proxy', outputSupported: false },
  { extension: '.wmv', containerName: 'Windows Media Video', commonUse: 'Windows recordings, presentations', previewMode: 'Auto Proxy', outputSupported: false },
  { extension: '.ts', containerName: 'MPEG Transport Stream', commonUse: 'Broadcast, IPTV, DVR clips', previewMode: 'Auto Proxy', outputSupported: false },
  { extension: '.mts', containerName: 'AVCHD Transport Stream', commonUse: 'Camcorders (Sony/Panasonic)', previewMode: 'Auto Proxy', outputSupported: false },
  { extension: '.m2ts', containerName: 'Blu-ray BDAV Stream', commonUse: 'High-definition camcorder files', previewMode: 'Auto Proxy', outputSupported: false },
  { extension: '.mpg', containerName: 'MPEG-1/2 Program Stream', commonUse: 'DVD & archival footage', previewMode: 'Auto Proxy', outputSupported: false },
  { extension: '.mpeg', containerName: 'MPEG Video Stream', commonUse: 'Broadcast & legacy media', previewMode: 'Auto Proxy', outputSupported: false },
  { extension: '.3gp', containerName: '3GPP Multimedia', commonUse: 'Compact mobile recordings', previewMode: 'Auto Proxy', outputSupported: false },
  { extension: '.ogv', containerName: 'Ogg Video (Theora)', commonUse: 'Open-source web video', previewMode: 'Direct Playback', outputSupported: false },
  { extension: '.vob', containerName: 'DVD Video Object', commonUse: 'Disc rips & home movies', previewMode: 'Auto Proxy', outputSupported: false },
  { extension: '.asf', containerName: 'Advanced Systems Format', commonUse: 'Windows streaming archives', previewMode: 'Auto Proxy', outputSupported: false },
  { extension: '.f4v', containerName: 'Flash MP4 Video', commonUse: 'Legacy streaming platforms', previewMode: 'Auto Proxy', outputSupported: false },
  { extension: '.divx', containerName: 'DivX Media Format', commonUse: 'Compressed legacy cinema', previewMode: 'Auto Proxy', outputSupported: false },
  { extension: '.rmvb', containerName: 'RealMedia Variable Bitrate', commonUse: 'Archived video collections', previewMode: 'Auto Proxy', outputSupported: false },
  { extension: '.mxf', containerName: 'Material Exchange Format', commonUse: 'Broadcast & cinema masters', previewMode: 'Auto Proxy', outputSupported: false },
  { extension: '.3g2', containerName: '3GPP2 Multimedia', commonUse: 'Legacy mobile handsets', previewMode: 'Auto Proxy', outputSupported: false },
  { extension: '.hevc', containerName: 'Raw H.265 Bitstream', commonUse: 'Camera & encoder outputs', previewMode: 'Auto Proxy', outputSupported: false },
  { extension: '.yuv', containerName: 'Uncompressed YUV', commonUse: 'Research & mastering clips', previewMode: 'Auto Proxy', outputSupported: false },
];

export const ACCEPTED_VIDEO_EXTENSIONS = SUPPORTED_FORMATS.map((f) => f.extension);

export const BROWSER_NATIVE_EXTENSIONS = new Set(['.mp4', '.webm', '.m4v', '.mov', '.ogv']);

export function getFileExtension(filename: string): string {
  const dot = filename.lastIndexOf('.');
  if (dot < 0 || dot === filename.length - 1) return '';
  return filename.slice(dot).toLowerCase();
}

export function isSupportedVideoExtension(filename: string, mimeType?: string): boolean {
  if (mimeType && mimeType.toLowerCase().startsWith('video/')) return true;
  const ext = getFileExtension(filename);
  if (!ext) return false;
  // Accept known video extensions plus arbitrary extensions that FFmpeg can probe
  if (ACCEPTED_VIDEO_EXTENSIONS.includes(ext)) return true;
  // Reject clearly non-video static web/code/document formats
  const blocked = new Set([
    '.txt', '.md', '.json', '.js', '.ts', '.tsx', '.html', '.css', '.pdf',
    '.doc', '.docx', '.xls', '.xlsx', '.zip', '.tar', '.gz', '.exe', '.sh',
    '.png', '.jpg', '.jpeg', '.webp', '.svg', '.gif',
  ]);
  return !blocked.has(ext);
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00';
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const mm = String(mins).padStart(2, '0');
  const ss = String(secs).padStart(2, '0');
  if (hrs > 0) return `${hrs}:${mm}:${ss}`;
  return `${mm}:${ss}`;
}

export function formatTimestampPrecise(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00.0';
  const whole = Math.floor(seconds);
  const tenths = Math.floor((seconds - whole) * 10);
  return `${formatDuration(whole)}.${tenths}`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const exp = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const val = bytes / Math.pow(1024, exp);
  return `${val >= 100 || exp === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[exp]}`;
}

export function clamp(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.max(min, Math.min(max, val));
}

export interface NormalizedRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Clamp normalized box (0..1) inside video bounds with minimum width/height
 */
export function clampNormalizedRect(rect: NormalizedRect, minSize = 0.015): NormalizedRect {
  const x = clamp(rect.x, 0, 1 - minSize);
  const y = clamp(rect.y, 0, 1 - minSize);
  const w = clamp(rect.w, minSize, 1 - x);
  const h = clamp(rect.h, minSize, 1 - y);
  return {
    x: Number(x.toFixed(5)),
    y: Number(y.toFixed(5)),
    w: Number(w.toFixed(5)),
    h: Number(h.toFixed(5)),
  };
}

/**
 * Convert Gemini [ymin, xmin, ymax, xmax] (0..1000) to normalized 0..1 rect
 * with optional slight padding so watermark edges are fully interpolated.
 */
export function geminiBoxToNormalizedRect(
  box2d: [number, number, number, number],
  paddingRatio = 0.008
): NormalizedRect | null {
  if (!Array.isArray(box2d) || box2d.length !== 4) return null;
  const [ymin, xmin, ymax, xmax] = box2d.map((n) => Number(n));
  if ([ymin, xmin, ymax, xmax].some((n) => !Number.isFinite(n))) return null;

  const y0 = clamp(Math.min(ymin, ymax) / 1000, 0, 1);
  const x0 = clamp(Math.min(xmin, xmax) / 1000, 0, 1);
  const y1 = clamp(Math.max(ymin, ymax) / 1000, 0, 1);
  const x1 = clamp(Math.max(xmin, xmax) / 1000, 0, 1);

  if (x1 - x0 < 0.008 || y1 - y0 < 0.008) return null;
  // Ignore absurd full-frame detections that are almost certainly scene backgrounds
  if ((x1 - x0) * (y1 - y0) > 0.65) return null;

  const px = Math.max(0, x0 - paddingRatio);
  const py = Math.max(0, y0 - paddingRatio);
  const pw = Math.min(1 - px, x1 - x0 + paddingRatio * 2);
  const ph = Math.min(1 - py, y1 - y0 + paddingRatio * 2);

  return clampNormalizedRect({ x: px, y: py, w: pw, h: ph });
}

export function computeIoU(a: NormalizedRect, b: NormalizedRect): number {
  const ix0 = Math.max(a.x, b.x);
  const iy0 = Math.max(a.y, b.y);
  const ix1 = Math.min(a.x + a.w, b.x + b.w);
  const iy1 = Math.min(a.y + a.h, b.y + b.h);
  const iw = Math.max(0, ix1 - ix0);
  const ih = Math.max(0, iy1 - iy0);
  const inter = iw * ih;
  if (inter <= 0) return 0;
  const union = a.w * a.h + b.w * b.h - inter;
  return union > 0 ? clamp(inter / union, 0, 1) : 0;
}

export interface FrameDetectionBatch {
  timestamp: number;
  detections: RawGeminiDetection[];
}

/**
 * Merge AI watermark detections across sampled video frames into unified,
 * deduplicated regions with smart time windows (persistent vs intermittent).
 */
export function mergeDetectedRegions(
  batches: FrameDetectionBatch[],
  totalDuration: number,
  iouThreshold = 0.25
): WatermarkRegion[] {
  const safeDuration = Math.max(0.1, totalDuration);
  const sampleCount = Math.max(1, batches.length);

  interface Cluster {
    label: string;
    category: WatermarkCategory;
    rects: NormalizedRect[];
    timestamps: number[];
    confidences: number[];
  }

  const clusters: Cluster[] = [];

  for (const batch of batches) {
    for (const det of batch.detections) {
      const rect = geminiBoxToNormalizedRect(det.box_2d);
      if (!rect) continue;

      let bestCluster: Cluster | null = null;
      let bestIoU = iouThreshold;

      for (const cluster of clusters) {
        const refRect = unionRects(cluster.rects);
        const score = computeIoU(refRect, rect);
        if (score >= bestIoU) {
          bestIoU = score;
          bestCluster = cluster;
        }
      }

      if (bestCluster) {
        bestCluster.rects.push(rect);
        bestCluster.timestamps.push(batch.timestamp);
        bestCluster.confidences.push(clamp(det.confidence ?? 0.8, 0, 1));
        if (det.label && det.label.length > bestCluster.label.length && bestCluster.label === 'Watermark') {
          bestCluster.label = det.label;
        }
      } else {
        clusters.push({
          label: det.label?.trim() || 'Watermark',
          category: det.category || 'logo',
          rects: [rect],
          timestamps: [batch.timestamp],
          confidences: [clamp(det.confidence ?? 0.8, 0, 1)],
        });
      }
    }
  }

  const stepInterval = sampleCount > 1 ? safeDuration / (sampleCount - 1) : safeDuration;

  return clusters
    .map((cluster, idx) => {
      const merged = clampNormalizedRect(unionRects(cluster.rects));
      const uniqueTs = Array.from(new Set(cluster.timestamps)).sort((a, b) => a - b);
      const persistence = uniqueTs.length / sampleCount;
      // Treat as full-duration watermark if visible in >= 60% of sampled frames
      const fullDuration = sampleCount <= 2 || persistence >= 0.6;
      const startTime = fullDuration ? 0 : Math.max(0, uniqueTs[0] - stepInterval * 0.45);
      const endTime = fullDuration
        ? safeDuration
        : Math.min(safeDuration, uniqueTs[uniqueTs.length - 1] + stepInterval * 0.45);
      const avgConf =
        cluster.confidences.reduce((sum, c) => sum + c, 0) / cluster.confidences.length;

      return {
        id: `ai_${idx + 1}_${Math.round(merged.x * 1000)}_${Math.round(merged.y * 1000)}`,
        label: cluster.label.slice(0, 48),
        category: cluster.category,
        x: merged.x,
        y: merged.y,
        w: merged.w,
        h: merged.h,
        startTime: Number(startTime.toFixed(2)),
        endTime: Number(endTime.toFixed(2)),
        fullDuration,
        enabled: true,
        source: 'ai' as const,
        confidence: Number(avgConf.toFixed(2)),
        occurrences: uniqueTs.length,
      };
    })
    .sort((a, b) => (b.confidence ?? 0) - (a.confidence ?? 0));
}

function unionRects(rects: NormalizedRect[]): NormalizedRect {
  const x0 = Math.min(...rects.map((r) => r.x));
  const y0 = Math.min(...rects.map((r) => r.y));
  const x1 = Math.max(...rects.map((r) => r.x + r.w));
  const y1 = Math.max(...rects.map((r) => r.y + r.h));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/**
 * FFmpeg delogo strictly requires 1px interior margin from every video border
 * so boundary interpolation pixels exist (x >= 1, y >= 1, x+w <= W-1, y+h <= H-1).
 */
export function toFfmpegDelogoRect(
  rect: NormalizedRect,
  frameWidth: number,
  frameHeight: number
): { x: number; y: number; w: number; h: number } {
  const W = Math.max(16, Math.floor(frameWidth));
  const H = Math.max(16, Math.floor(frameHeight));

  let x = Math.round(rect.x * W);
  let y = Math.round(rect.y * H);
  let w = Math.round(rect.w * W);
  let h = Math.round(rect.h * H);

  // Clamp strictly inside 1px margin required by FFmpeg delogo
  x = clamp(x, 1, W - 4);
  y = clamp(y, 1, H - 4);
  w = clamp(w, 2, W - 1 - x);
  h = clamp(h, 2, H - 1 - y);

  return { x, y, w, h };
}

export interface SegmentPlan {
  index: number;
  startTime: number;
  endTime: number;
  duration: number;
}

/**
 * Splits long videos into manageable, keyframe-friendly segments so processing
 * stays fast, memory-safe, and skips filter evaluation on segments without watermarks.
 */
export function planSegments(totalDuration: number, chunkSeconds = 60): SegmentPlan[] {
  const safeTotal = Math.max(0.1, totalDuration);
  const safeChunk = Math.max(10, chunkSeconds);

  if (safeTotal <= safeChunk * 1.15) {
    return [
      {
        index: 0,
        startTime: 0,
        endTime: Number(safeTotal.toFixed(3)),
        duration: Number(safeTotal.toFixed(3)),
      },
    ];
  }

  const segments: SegmentPlan[] = [];
  let cursor = 0;
  let index = 0;

  while (cursor < safeTotal) {
    const remaining = safeTotal - cursor;
    // Merge very short final tails (< 10s) into the previous segment
    if (remaining <= safeChunk * 1.15) {
      segments.push({
        index,
        startTime: Number(cursor.toFixed(3)),
        endTime: Number(safeTotal.toFixed(3)),
        duration: Number(remaining.toFixed(3)),
      });
      break;
    }

    const end = cursor + safeChunk;
    segments.push({
      index,
      startTime: Number(cursor.toFixed(3)),
      endTime: Number(end.toFixed(3)),
      duration: Number(safeChunk.toFixed(3)),
    });
    cursor = end;
    index += 1;
  }

  return segments;
}

/**
 * Sample evenly spaced timestamps across any video length (never hitting exact EOF).
 */
export function computeSampleTimestamps(
  totalDuration: number,
  density: DetectionDensity
): number[] {
  const countMap: Record<DetectionDensity, number> = {
    quick: 4,
    standard: 6,
    thorough: 10,
  };
  const desired = countMap[density] ?? 6;
  const safeDuration = Math.max(0.5, totalDuration);
  const count = safeDuration < 3 ? Math.min(3, desired) : desired;

  const startOffset = Math.min(0.4, safeDuration * 0.04);
  const endLimit = Math.max(startOffset + 0.1, safeDuration - Math.min(0.4, safeDuration * 0.04));

  if (count === 1) return [Number((safeDuration / 2).toFixed(2))];

  const timestamps: number[] = [];
  for (let i = 0; i < count; i++) {
    const ratio = i / (count - 1);
    const ts = startOffset + ratio * (endLimit - startOffset);
    timestamps.push(Number(clamp(ts, 0, safeDuration - 0.05).toFixed(2)));
  }
  return timestamps;
}

/**
 * Filter regions that overlap a specific segment time window, adjusting timestamps
 * to be segment-local.
 */
export function getSegmentLocalRegions(
  regions: WatermarkRegion[],
  segmentStart: number,
  segmentEnd: number
): WatermarkRegion[] {
  const segDur = Math.max(0.01, segmentEnd - segmentStart);
  return regions
    .filter((r) => r.enabled)
    .filter((r) => r.fullDuration || (r.endTime > segmentStart && r.startTime < segmentEnd))
    .map((r) => {
      if (r.fullDuration) {
        return { ...r, startTime: 0, endTime: segDur };
      }
      const localStart = Math.max(0, r.startTime - segmentStart);
      const localEnd = Math.min(segDur, r.endTime - segmentStart);
      const coversWholeSeg = localStart <= 0.05 && localEnd >= segDur - 0.05;
      return {
        ...r,
        startTime: Number(localStart.toFixed(3)),
        endTime: Number(localEnd.toFixed(3)),
        fullDuration: coversWholeSeg,
      };
    });
}

/**
 * Build a safe FFmpeg filter_complex or -vf string for delogo, blur, pixelate, or crop.
 * Every numeric value is strictly validated/clamped before interpolation.
 */
export function buildFfmpegFilterGraph(
  regions: WatermarkRegion[],
  frameWidth: number,
  frameHeight: number,
  mode: RemovalMethod,
  segmentDuration: number
): { args: string[]; isComplex: boolean } {
  const active = regions.filter((r) => r.enabled);
  const W = Math.max(16, Math.floor(frameWidth));
  const H = Math.max(16, Math.floor(frameHeight));

  if (active.length === 0) {
    return { args: [], isComplex: false };
  }

  if (mode === 'crop') {
    // Compute largest clean rectangle removing the smallest edge margin covering watermarks
    let topCut = 0;
    let bottomCut = 0;
    let leftCut = 0;
    let rightCut = 0;

    for (const r of active) {
      const distTop = r.y + r.h;
      const distBottom = 1 - r.y;
      const distLeft = r.x + r.w;
      const distRight = 1 - r.x;
      const minCut = Math.min(distTop, distBottom, distLeft, distRight);
      if (minCut === distTop) topCut = Math.max(topCut, distTop);
      else if (minCut === distBottom) bottomCut = Math.max(bottomCut, distBottom);
      else if (minCut === distLeft) leftCut = Math.max(leftCut, distLeft);
      else rightCut = Math.max(rightCut, distRight);
    }

    // Clamp max total crop so we never emit degenerate 0px video
    if (topCut + bottomCut > 0.45) {
      topCut = Math.min(topCut, 0.22);
      bottomCut = Math.min(bottomCut, 0.22);
    }
    if (leftCut + rightCut > 0.45) {
      leftCut = Math.min(leftCut, 0.22);
      rightCut = Math.min(rightCut, 0.22);
    }

    const cx = Math.floor((leftCut * W) / 2) * 2;
    const cy = Math.floor((topCut * H) / 2) * 2;
    const cw = Math.max(32, Math.floor(((1 - leftCut - rightCut) * W) / 2) * 2);
    const ch = Math.max(32, Math.floor(((1 - topCut - bottomCut) * H) / 2) * 2);
    return {
      args: ['-vf', `crop=${cw}:${ch}:${cx}:${cy},scale=${W - (W % 2)}:${H - (H % 2)}:flags=lanczos`],
      isComplex: false,
    };
  }

  // Fallback rectangle descriptor used only when pure filter graph is queried standalone
  // (actual erase/alpha rendering uses pixel-exact masks in server/watermarkEngine.ts)
  const filters = active.map((r) => {
    const box = toFfmpegDelogoRect(r, W, H);
    const needsTime =
      !r.fullDuration && (r.startTime > 0.05 || r.endTime < segmentDuration - 0.05);
    const enable = needsTime
      ? `:enable='between(t,${clamp(r.startTime, 0, segmentDuration).toFixed(2)},${clamp(r.endTime, 0, segmentDuration).toFixed(2)})'`
      : '';
    return `delogo=x=${box.x}:y=${box.y}:w=${box.w}:h=${box.h}${enable}`;
  });
  return { args: ['-vf', filters.join(',')], isComplex: false };
}

/**
 * Parse FFmpeg stderr line (`time=00:01:23.45 ... speed=2.45x`) into progress %.
 */
export function parseFfmpegProgress(
  stderrChunk: string,
  totalDuration: number
): { percent: number; speed: string | null } | null {
  const safeTotal = Math.max(0.1, totalDuration);
  const timeMatch = /time=(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/.exec(stderrChunk);
  if (!timeMatch) return null;

  const hours = Number(timeMatch[1]);
  const minutes = Number(timeMatch[2]);
  const seconds = Number(timeMatch[3]);
  const currentSec = hours * 3600 + minutes * 60 + seconds;
  const percent = clamp(Math.round((currentSec / safeTotal) * 100), 0, 99);

  const speedMatch = /speed=\s*([\d.]+x)/.exec(stderrChunk);
  return {
    percent,
    speed: speedMatch ? speedMatch[1] : null,
  };
}

export function getOutputCodecArgs(
  format: OutputFormat,
  preset: QualityPreset,
  originalAudioCodec: string | null
): { videoArgs: string[]; audioArgs: string[]; audioCopied: boolean; extension: string } {
  const crfMap: Record<QualityPreset, number> = {
    fast: 26,
    balanced: 22,
    quality: 18,
  };
  const x264PresetMap: Record<QualityPreset, string> = {
    fast: 'ultrafast',
    balanced: 'veryfast',
    quality: 'medium',
  };

  if (format === 'webm') {
    const cpuUsed = preset === 'fast' ? '6' : preset === 'balanced' ? '4' : '2';
    const canCopyAudio = originalAudioCodec === 'opus' || originalAudioCodec === 'vorbis';
    return {
      videoArgs: ['-c:v', 'libvpx-vp9', '-crf', String(crfMap[preset] + 6), '-b:v', '0', '-cpu-used', cpuUsed, '-row-mt', '1'],
      audioArgs: canCopyAudio ? ['-c:a', 'copy'] : ['-c:a', 'libopus', '-b:a', '128k'],
      audioCopied: canCopyAudio,
      extension: '.webm',
    };
  }

  if (format === 'mp4') {
    return {
      videoArgs: [
        '-c:v',
        'libx264',
        '-profile:v',
        'main',
        '-level:v',
        '4.1',
        '-preset',
        x264PresetMap[preset],
        '-crf',
        String(crfMap[preset]),
        '-pix_fmt',
        'yuv420p',
        '-tag:v',
        'avc1',
        '-brand',
        'mp42',
        '-color_range',
        'tv',
        '-colorspace',
        'bt709',
        '-color_primaries',
        'bt709',
        '-color_trc',
        'bt709',
        '-vsync',
        'cfr',
        '-video_track_timescale',
        '90000',
        '-movflags',
        '+faststart',
      ],
      audioArgs: ['-c:a', 'aac', '-profile:a', 'aac_low', '-ar', '48000', '-ac', '2', '-b:a', '160k'],
      audioCopied: false,
      extension: '.mp4',
    };
  }

  const canCopyAudio =
    originalAudioCodec === 'aac' ||
    originalAudioCodec === 'mp3' ||
    (format === 'mkv' && (originalAudioCodec === 'opus' || originalAudioCodec === 'ac3' || originalAudioCodec === 'flac'));

  const extraFormatFlags =
    format === 'mov' ? ['-movflags', '+faststart', '-pix_fmt', 'yuv420p'] : ['-pix_fmt', 'yuv420p'];

  return {
    videoArgs: [
      '-c:v',
      'libx264',
      '-preset',
      x264PresetMap[preset],
      '-crf',
      String(crfMap[preset]),
      ...extraFormatFlags,
    ],
    audioArgs: canCopyAudio ? ['-c:a', 'copy'] : ['-c:a', 'aac', '-b:a', '160k'],
    audioCopied: canCopyAudio,
    extension: `.${format}`,
  };
}

export function sanitizeOutputFilename(originalName: string, outputExt: string): string {
  const filenameOnly = originalName.split(/[\\/]/).pop() || 'video';
  const base = filenameOnly
    .replace(/\.[^/.]+$/, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^[._]+|[._]+$/g, '')
    .slice(0, 64);
  const safeExt = outputExt.startsWith('.') ? outputExt : `.${outputExt}`;
  return `${base || 'video'}_clean${safeExt}`;
}

export function validateRegionList(regions: WatermarkRegion[]): WatermarkRegion[] {
  return regions
    .filter((r) => r && typeof r === 'object')
    .map((r, idx) => {
      const clamped = clampNormalizedRect({
        x: Number(r.x),
        y: Number(r.y),
        w: Number(r.w),
        h: Number(r.h),
      });
      const startTime = Math.max(0, Number(r.startTime) || 0);
      const endTime = Math.max(startTime + 0.1, Number(r.endTime) || startTime + 1);
      return {
        id: String(r.id || `reg_${idx + 1}`).slice(0, 64),
        label: String(r.label || `Region ${idx + 1}`).slice(0, 48),
        category: (['logo', 'text', 'timestamp', 'banner', 'ticker', 'other'].includes(r.category)
          ? r.category
          : 'other') as WatermarkCategory,
        ...clamped,
        startTime: Number(startTime.toFixed(2)),
        endTime: Number(endTime.toFixed(2)),
        fullDuration: Boolean(r.fullDuration),
        enabled: r.enabled !== false,
        source: r.source === 'ai' ? 'ai' : 'manual',
        confidence: typeof r.confidence === 'number' ? clamp(r.confidence, 0, 1) : undefined,
        occurrences: typeof r.occurrences === 'number' ? Math.max(1, Math.round(r.occurrences)) : undefined,
      };
    });
}
