import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import type {
  FrameThumbnail,
  OutputFormat,
  QualityPreset,
  RemovalMethod,
  VideoMetadata,
  WatermarkRegion,
} from '../src/lib/types';
import {
  BROWSER_NATIVE_EXTENSIONS,
  buildFfmpegFilterGraph,
  computeSampleTimestamps,
  getFileExtension,
  getOutputCodecArgs,
  getSegmentLocalRegions,
  parseFfmpegProgress,
  planSegments,
} from '../src/lib/videoMath';
import { isJobCancelled, registerProcess, resolveInsideJobDir } from './jobStore';
import { ffmpegSupportsDrawtext, getFfmpegPath, getFfprobePath } from './mediaBinaries';
import { buildPerPatchFilterArgs, buildPerRegionPatchAssets } from './watermarkEngine';

function runBinary(
  binary: 'ffmpeg' | 'ffprobe',
  args: string[],
  options?: {
    jobId?: string;
    onStderr?: (chunk: string) => void;
    timeoutMs?: number;
  }
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const executable = binary === 'ffmpeg' ? getFfmpegPath() : getFfprobePath();
    const proc = spawn(executable, args, { shell: false });
    if (options?.jobId) {
      registerProcess(options.jobId, proc);
    }

    let stdout = '';
    let stderr = '';
    let killedByTimeout = false;

    const timer =
      options?.timeoutMs && options.timeoutMs > 0
        ? setTimeout(() => {
            killedByTimeout = true;
            try {
              proc.kill('SIGKILL');
            } catch {
              // ignore
            }
          }, options.timeoutMs)
        : null;

    proc.stdout.on('data', (buf: Buffer) => {
      stdout += buf.toString('utf-8');
    });

    proc.stderr.on('data', (buf: Buffer) => {
      const text = buf.toString('utf-8');
      stderr += text;
      if (stderr.length > 32000) {
        stderr = stderr.slice(-16000);
      }
      options?.onStderr?.(text);
    });

    proc.on('error', (err) => {
      if (timer) clearTimeout(timer);
      reject(new Error(`Failed to launch ${binary}: ${err.message}`));
    });

    proc.on('close', (code) => {
      if (timer) clearTimeout(timer);
      if (options?.jobId && isJobCancelled(options.jobId)) {
        reject(new Error('CANCELLED'));
        return;
      }
      if (killedByTimeout) {
        reject(new Error(`${binary} timed out processing this video segment.`));
        return;
      }
      if (code !== 0) {
        const tail = stderr.trim().split('\n').slice(-4).join(' ');
        reject(new Error(tail || `${binary} exited with code ${code}`));
        return;
      }
      resolve({ stdout, stderr });
    });
  });
}

function parseFrameRate(raw?: string): number {
  if (!raw) return 30;
  const parts = raw.split('/');
  if (parts.length === 2) {
    const num = Number(parts[0]);
    const den = Number(parts[1]);
    if (Number.isFinite(num) && Number.isFinite(den) && den > 0) {
      return Number((num / den).toFixed(2));
    }
  }
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Number(n.toFixed(2)) : 30;
}

export async function probeVideo(filePath: string, originalName: string): Promise<VideoMetadata> {
  const { stdout } = await runBinary(
    'ffprobe',
    ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', filePath],
    { timeoutMs: 30000 }
  );

  let parsed: {
    streams?: Array<{
      codec_type?: string;
      codec_name?: string;
      width?: number;
      height?: number;
      avg_frame_rate?: string;
      r_frame_rate?: string;
      duration?: string;
      bit_rate?: string;
    }>;
    format?: {
      duration?: string;
      size?: string;
      bit_rate?: string;
      format_name?: string;
    };
  };

  try {
    parsed = JSON.parse(stdout);
  } catch {
    throw new Error('Could not read video stream metadata. Ensure the file is a valid video.');
  }

  const videoStream = parsed.streams?.find((s) => s.codec_type === 'video');
  if (!videoStream || !videoStream.width || !videoStream.height) {
    throw new Error('No readable video stream found in the uploaded file.');
  }

  const audioStream = parsed.streams?.find((s) => s.codec_type === 'audio');
  const durationRaw = Number(parsed.format?.duration ?? videoStream.duration ?? 0);
  const sizeBytes = Number(parsed.format?.size ?? fs.statSync(filePath).size);
  const bitrate = Number(parsed.format?.bit_rate ?? videoStream.bit_rate ?? 0);
  const ext = getFileExtension(originalName) || '.mp4';
  const codec = (videoStream.codec_name || 'unknown').toLowerCase();

  // Browser preview works natively for H.264/VP8/VP9/AV1 in mp4/mov/webm/m4v/ogv
  const isBrowserCodec = ['h264', 'vp8', 'vp9', 'av1', 'theora'].includes(codec);
  const isBrowserContainer = BROWSER_NATIVE_EXTENSIONS.has(ext);
  const needsProxy = !(isBrowserCodec && isBrowserContainer);

  return {
    width: videoStream.width,
    height: videoStream.height,
    duration: Number.isFinite(durationRaw) && durationRaw > 0 ? Number(durationRaw.toFixed(2)) : 1,
    fps: parseFrameRate(videoStream.avg_frame_rate || videoStream.r_frame_rate),
    codec,
    audioCodec: audioStream?.codec_name?.toLowerCase() ?? null,
    hasAudio: Boolean(audioStream),
    bitrate: Number.isFinite(bitrate) ? Math.round(bitrate) : 0,
    sizeBytes,
    container: parsed.format?.format_name || ext.replace('.', ''),
    extension: ext,
    needsProxy,
  };
}

export async function ensureBrowserPreview(
  jobId: string,
  sourcePath: string,
  meta: VideoMetadata
): Promise<string> {
  if (!meta.needsProxy) {
    return sourcePath;
  }

  const proxyPath = resolveInsideJobDir(jobId, 'preview.mp4');
  // Fast remux if already H.264, otherwise lightweight ultrafast H.264 proxy for smooth scrubbing
  const isH264 = meta.codec === 'h264';
  const args = isH264
    ? [
        '-y',
        '-i',
        sourcePath,
        '-c:v',
        'copy',
        '-c:a',
        'aac',
        '-b:a',
        '128k',
        '-movflags',
        '+faststart',
        proxyPath,
      ]
    : [
        '-y',
        '-i',
        sourcePath,
        '-vf',
        'scale=min(960\\,iw):-2',
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        '-crf',
        '28',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-b:a',
        '128k',
        '-movflags',
        '+faststart',
        proxyPath,
      ];

  await runBinary('ffmpeg', args, { jobId, timeoutMs: 10 * 60 * 1000 });
  return proxyPath;
}

export async function extractThumbnails(
  jobId: string,
  sourcePath: string,
  duration: number,
  count = 8
): Promise<FrameThumbnail[]> {
  const thumbDir = resolveInsideJobDir(jobId, 'thumbs');
  if (!fs.existsSync(thumbDir)) fs.mkdirSync(thumbDir, { recursive: true });

  const safeDur = Math.max(0.5, duration);
  const actualCount = Math.max(1, Math.min(12, count));
  const thumbs: FrameThumbnail[] = [];

  for (let i = 0; i < actualCount; i++) {
    const ts =
      actualCount === 1
        ? safeDur / 2
        : Number(((i / (actualCount - 1)) * Math.max(0.1, safeDur - 0.15)).toFixed(2));
    const filename = `thumb_${String(i).padStart(2, '0')}.jpg`;
    const outPath = path.join(thumbDir, filename);

    await runBinary(
      'ffmpeg',
      [
        '-y',
        '-ss',
        String(ts),
        '-i',
        sourcePath,
        '-frames:v',
        '1',
        '-vf',
        'scale=320:-2',
        '-q:v',
        '6',
        outPath,
      ],
      { jobId, timeoutMs: 20000 }
    );

    if (fs.existsSync(outPath)) {
      thumbs.push({
        index: i,
        timestamp: ts,
        url: `/api/jobs/${jobId}/thumb/${filename}`,
      });
    }
  }

  return thumbs;
}

export async function extractDetectionFrames(
  jobId: string,
  sourcePath: string,
  duration: number,
  density: 'quick' | 'standard' | 'thorough'
): Promise<Array<{ timestamp: number; filePath: string; base64: string }>> {
  const detectDir = resolveInsideJobDir(jobId, 'detect');
  if (!fs.existsSync(detectDir)) fs.mkdirSync(detectDir, { recursive: true });

  const timestamps = computeSampleTimestamps(duration, density);
  const frames: Array<{ timestamp: number; filePath: string; base64: string }> = [];

  for (let i = 0; i < timestamps.length; i++) {
    const ts = timestamps[i];
    const outPath = path.join(detectDir, `frame_${String(i).padStart(2, '0')}.jpg`);
    await runBinary(
      'ffmpeg',
      [
        '-y',
        '-ss',
        String(ts),
        '-i',
        sourcePath,
        '-frames:v',
        '1',
        '-vf',
        'scale=min(768\\,iw):-2',
        '-q:v',
        '6',
        outPath,
      ],
      { jobId, timeoutMs: 25000 }
    );

    if (fs.existsSync(outPath)) {
      const buf = fs.readFileSync(outPath);
      frames.push({
        timestamp: ts,
        filePath: outPath,
        base64: buf.toString('base64'),
      });
    }
  }

  return frames;
}

export interface ProcessVideoParams {
  jobId: string;
  sourcePath: string;
  outputPath: string;
  meta: VideoMetadata;
  regions: WatermarkRegion[];
  removalMethod: RemovalMethod;
  qualityPreset: QualityPreset;
  outputFormat: OutputFormat;
  onProgress: (info: {
    progress: number;
    stageLabel: string;
    speed: string | null;
    segmentIndex: number;
    segmentTotal: number;
    segmentStart: number;
    segmentEnd: number;
  }) => void;
}

export async function processVideoWatermarkRemoval(
  params: ProcessVideoParams
): Promise<{ segmentCount: number; audioCopied: boolean; outputSizeBytes: number }> {
  const {
    jobId,
    sourcePath,
    outputPath,
    meta,
    regions,
    removalMethod,
    qualityPreset,
    outputFormat,
    onProgress,
  } = params;

  const activeRegions = regions.filter((r) => r.enabled);
  const segments = planSegments(meta.duration, 60);
  const codec = getOutputCodecArgs(outputFormat, qualityPreset, meta.audioCodec);
  const maskWorkRoot = resolveInsideJobDir(jobId, 'masks');

  const buildArgsForSegment = async (
    segIndex: number,
    segStart: number,
    segDuration: number,
    localRegions: WatermarkRegion[],
    segOutPath: string,
    includeSeek: boolean
  ): Promise<string[]> => {
    const baseInput = includeSeek
      ? ['-y', '-ss', String(segStart), '-i', sourcePath]
      : ['-y', '-i', sourcePath];
    const trimArgs = includeSeek ? ['-t', String(segDuration)] : [];

    if (localRegions.length === 0) {
      return [...baseInput, ...trimArgs, ...codec.videoArgs, ...codec.audioArgs, segOutPath];
    }

    if (removalMethod === 'crop') {
      const filter = buildFfmpegFilterGraph(
        localRegions,
        meta.width,
        meta.height,
        'crop',
        segDuration
      );
      return [...baseInput, ...trimArgs, ...filter.args, ...codec.videoArgs, ...codec.audioArgs, segOutPath];
    }

    // Zero-blur pixel-exact extraction & reverse-alpha / removelogo reconstruction
    const segMaskDir = path.join(maskWorkRoot, `seg_${String(segIndex).padStart(4, '0')}`);
    const patchAssets = await buildPerRegionPatchAssets(
      sourcePath,
      meta.width,
      meta.height,
      segStart,
      segDuration,
      localRegions,
      segMaskDir,
      removalMethod === 'alpha' ? 'alpha' : 'erase'
    );
    const { extraInputs, filterComplexArgs } = buildPerPatchFilterArgs(patchAssets, segDuration);

    if (filterComplexArgs.length === 0) {
      // Fallback: no distinct watermark pixels detected above noise threshold
      return [...baseInput, ...trimArgs, ...codec.videoArgs, ...codec.audioArgs, segOutPath];
    }

    return [
      ...baseInput,
      ...extraInputs,
      ...trimArgs,
      ...filterComplexArgs,
      ...codec.videoArgs,
      ...codec.audioArgs,
      segOutPath,
    ];
  };

  try {
    // Fast single-pass path for short videos (<= ~69s)
    if (segments.length === 1) {
      onProgress({
        progress: 4,
        stageLabel: activeRegions.length > 0 ? 'Extracting exact watermark pixels' : 'Exporting video',
        speed: null,
        segmentIndex: 1,
        segmentTotal: 1,
        segmentStart: 0,
        segmentEnd: meta.duration,
      });

      const args = await buildArgsForSegment(
        0,
        0,
        meta.duration,
        activeRegions,
        outputPath,
        false
      );

      onProgress({
        progress: 14,
        stageLabel: activeRegions.length > 0 ? 'Erasing watermark cleanly' : 'Exporting video',
        speed: null,
        segmentIndex: 1,
        segmentTotal: 1,
        segmentStart: 0,
        segmentEnd: meta.duration,
      });

      await runBinary('ffmpeg', args, {
        jobId,
        timeoutMs: 30 * 60 * 1000,
        onStderr: (chunk) => {
          const parsed = parseFfmpegProgress(chunk, meta.duration);
          if (parsed) {
            onProgress({
              progress: Math.max(14, Math.min(97, 14 + Math.round(parsed.percent * 0.84))),
              stageLabel: activeRegions.length > 0 ? 'Erasing watermark cleanly' : 'Exporting video',
              speed: parsed.speed,
              segmentIndex: 1,
              segmentTotal: 1,
              segmentStart: 0,
              segmentEnd: meta.duration,
            });
          }
        },
      });

      const stats = fs.statSync(outputPath);
      return {
        segmentCount: 1,
        audioCopied: codec.audioCopied,
        outputSizeBytes: stats.size,
      };
    }

    // Segmented long-video path: process each chunk cleanly, skipping filters on watermark-free chunks, then stream-copy concat
    const segDir = resolveInsideJobDir(jobId, 'segments');
    if (!fs.existsSync(segDir)) fs.mkdirSync(segDir, { recursive: true });
    const segmentPaths: string[] = [];

    for (const seg of segments) {
      if (isJobCancelled(jobId)) throw new Error('CANCELLED');

      const localRegions = getSegmentLocalRegions(activeRegions, seg.startTime, seg.endTime);
      const segOutPath = path.join(segDir, `seg_${String(seg.index).padStart(4, '0')}${codec.extension}`);
      segmentPaths.push(segOutPath);

      const basePct = (seg.index / segments.length) * 90;
      const segSpan = 90 / segments.length;

      const segLabel =
        localRegions.length > 0
          ? `Erasing segment ${seg.index + 1} of ${segments.length}`
          : `Copying clean segment ${seg.index + 1} of ${segments.length}`;

      onProgress({
        progress: Math.round(basePct + 1),
        stageLabel: segLabel,
        speed: null,
        segmentIndex: seg.index + 1,
        segmentTotal: segments.length,
        segmentStart: seg.startTime,
        segmentEnd: seg.endTime,
      });

      const args = await buildArgsForSegment(
        seg.index,
        seg.startTime,
        seg.duration,
        localRegions,
        segOutPath,
        true
      );

      await runBinary('ffmpeg', args, {
        jobId,
        timeoutMs: 20 * 60 * 1000,
        onStderr: (chunk) => {
          const parsed = parseFfmpegProgress(chunk, seg.duration);
          if (parsed) {
            onProgress({
              progress: Math.min(92, Math.round(basePct + (parsed.percent / 100) * segSpan)),
              stageLabel: segLabel,
              speed: parsed.speed,
              segmentIndex: seg.index + 1,
              segmentTotal: segments.length,
              segmentStart: seg.startTime,
              segmentEnd: seg.endTime,
            });
          }
        },
      });
    }

    // Concat segments losslessly
    onProgress({
      progress: 94,
      stageLabel: 'Merging segments and syncing audio',
      speed: null,
      segmentIndex: segments.length,
      segmentTotal: segments.length,
      segmentStart: 0,
      segmentEnd: meta.duration,
    });

    const concatListPath = path.join(segDir, 'concat.txt');
    const listContent = segmentPaths
      .map((p) => `file '${p.replace(/'/g, "'\\''")}'`)
      .join('\n');
    fs.writeFileSync(concatListPath, listContent, 'utf-8');

    await runBinary(
      'ffmpeg',
      [
        '-y',
        '-f',
        'concat',
        '-safe',
        '0',
        '-i',
        concatListPath,
        '-c',
        'copy',
        ...(outputFormat === 'mp4' || outputFormat === 'mov' ? ['-movflags', '+faststart'] : []),
        outputPath,
      ],
      { jobId, timeoutMs: 10 * 60 * 1000 }
    );

    try {
      fs.rmSync(segDir, { recursive: true, force: true });
    } catch {
      // non-fatal
    }

    const stats = fs.statSync(outputPath);
    return {
      segmentCount: segments.length,
      audioCopied: codec.audioCopied,
      outputSizeBytes: stats.size,
    };
  } finally {
    try {
      fs.rmSync(maskWorkRoot, { recursive: true, force: true });
    } catch {
      // non-fatal mask cleanup
    }
  }
}

/**
 * Generates a realistic 12-second 1280x720 demo video containing:
 *  - Persistent top-left timestamp overlay ("CAM 04 · 2026-12-23")
 *  - Persistent bottom-right brand logo watermark ("© STUDIO PRO")
 *  - Time-windowed bottom-left promo text from 3s..8s ("PREVIEW COPY")
 */
export async function generateSampleWatermarkedVideo(outputPath: string): Promise<void> {
  const fontBold = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf';
  const fontMono = '/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf';
  const hasFont = fs.existsSync(fontBold) && ffmpegSupportsDrawtext();

  const setupChains = [
    `color=c=#1b2430:s=1280x720:d=12:r=24[bg]`,
    `testsrc2=s=1280x720:d=12:r=24,gblur=sigma=24[tex]`,
    `[bg][tex]blend=all_mode=screen:all_opacity=0.22[base]`,
  ];

  const overlayFilters = [
    // Subtle moving geometric forms simulating camera footage motion
    `drawbox=x='120+sin(t*0.7)*80':y='240+cos(t*0.5)*28':w=420:h=240:color=#2c4a6e@0.78:t=fill`,
    `drawbox=x='640+cos(t*0.6)*90':y='180+sin(t*0.8)*30':w=380:h=310:color=#3b607a@0.58:t=fill`,
    `drawbox=x='300+sin(t*0.4)*110':y='430':w=640:h=160:color=#1e2e3e@0.74:t=fill`,
    `drawbox=x='860+sin(t*0.9)*60':y='140+cos(t*0.5)*20':w=110:h=110:color=#d99b43@0.88:t=fill`,
  ];

  if (hasFont) {
    // 1. Persistent top-left camera/date watermark
    overlayFilters.push(
      `drawbox=x=32:y=28:w=274:h=46:color=black@0.52:t=fill`,
      `drawtext=fontfile='${fontMono}':text='CAM 04  2026-12-23':x=48:y=42:fontsize=20:fontcolor=white@0.9`
    );
    // 2. Persistent bottom-right studio logo watermark
    overlayFilters.push(
      `drawbox=x=988:y=632:w=256:h=58:color=white@0.18:t=fill`,
      `drawbox=x=988:y=632:w=256:h=58:color=white@0.48:t=2`,
      `drawtext=fontfile='${fontBold}':text='STUDIO PRO':x=1030:y=650:fontsize=24:fontcolor=white@0.92`
    );
    // 3. Temporary mid-roll watermark visible between 3s and 8s
    overlayFilters.push(
      `drawbox=x=36:y=634:w=252:h=52:color=#000000@0.62:t=fill:enable='between(t,3,8)'`,
      `drawtext=fontfile='${fontBold}':text='PREVIEW COPY':x=56:y=650:fontsize=22:fontcolor=#f5d27a@0.95:enable='between(t,3,8)'`
    );
  } else {
    overlayFilters.push(
      `drawbox=x=32:y=28:w=240:h=46:color=white@0.65:t=fill`,
      `drawbox=x=990:y=632:w=250:h=58:color=white@0.75:t=fill`
    );
  }

  const filterComplex = `${setupChains.join(';')};[base]${overlayFilters.join(',')}[vout]`;

  await runBinary(
    'ffmpeg',
    [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=220:sample_rate=44100:duration=12',
      '-filter_complex',
      filterComplex,
      '-map',
      '[vout]',
      '-map',
      '0:a',
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '23',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '96k',
      '-af',
      'volume=0.05',
      '-movflags',
      '+faststart',
      outputPath,
    ],
    { timeoutMs: 60000 }
  );
}
