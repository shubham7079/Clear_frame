import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import type {
  DetectionDensity,
  JobRecord,
  OutputFormat,
  ProcessOptionsPayload,
  QualityPreset,
  RemovalMethod,
} from './src/lib/types';
import {
  getFileExtension,
  isSupportedVideoExtension,
  sanitizeOutputFilename,
  validateRegionList,
} from './src/lib/videoMath';
import {
  clearCancelled,
  createJobId,
  deleteJob,
  getJob,
  initJobStore,
  isJobCancelled,
  isValidJobId,
  listJobs,
  markCancelled,
  resolveInsideJobDir,
  updateJob,
  upsertJob,
} from './server/jobStore';
import {
  ensureBrowserPreview,
  extractDetectionFrames,
  extractThumbnails,
  generateSampleWatermarkedVideo,
  probeVideo,
  processVideoWatermarkRemoval,
} from './server/ffmpegService';
import { detectWatermarksAcrossFrames } from './server/aiDetector';

const PORT = Number(process.env.PORT) || 3000;
const MAX_UPLOAD_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB limit for long videos

initJobStore();

const app = express();
app.use(express.json({ limit: '4mb' }));

// Disable x-powered-by header
app.disable('x-powered-by');

function streamFileWithRange(
  req: Request,
  res: Response,
  filePath: string,
  contentType: string,
  downloadFilename?: string
): void {
  if (!fs.existsSync(filePath)) {
    res.status(404).json({ error: 'Media file not found.' });
    return;
  }

  const stat = fs.statSync(filePath);
  const fileSize = stat.size;
  const range = req.headers.range;

  res.setHeader('X-Content-Type-Options', 'nosniff');

  if (downloadFilename) {
    const safeName = downloadFilename.replace(/["\r\n]/g, '_');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${safeName}"; filename*=UTF-8''${encodeURIComponent(safeName)}`
    );
    res.writeHead(200, {
      'Content-Length': fileSize,
      'Content-Type': contentType,
      'Cache-Control': 'private, max-age=3600',
    });
    fs.createReadStream(filePath).pipe(res);
    return;
  }

  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (!match) {
      res.status(416).setHeader('Content-Range', `bytes */${fileSize}`).end();
      return;
    }
    const start = match[1] ? Number(match[1]) : 0;
    const end = match[2] ? Math.min(Number(match[2]), fileSize - 1) : fileSize - 1;
    if (!Number.isFinite(start) || !Number.isFinite(end) || start >= fileSize || start > end) {
      res.status(416).setHeader('Content-Range', `bytes */${fileSize}`).end();
      return;
    }

    res.writeHead(206, {
      'Content-Range': `bytes ${start}-${end}/${fileSize}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': end - start + 1,
      'Content-Type': contentType,
      'Cache-Control': 'no-store',
    });
    fs.createReadStream(filePath, { start, end }).pipe(res);
  } else {
    res.writeHead(200, {
      'Content-Length': fileSize,
      'Content-Type': contentType,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-store',
    });
    fs.createReadStream(filePath).pipe(res);
  }
}

function getMimeForExt(ext: string): string {
  switch (ext.toLowerCase()) {
    case '.mp4':
    case '.m4v':
      return 'video/mp4';
    case '.webm':
      return 'video/webm';
    case '.mov':
      return 'video/quicktime';
    case '.mkv':
      return 'video/x-matroska';
    case '.avi':
      return 'video/x-msvideo';
    case '.ogv':
      return 'video/ogg';
    default:
      return 'application/octet-stream';
  }
}

async function prepareIngestedJob(jobId: string, originalName: string, sourcePath: string): Promise<void> {
  try {
    updateJob(jobId, {
      status: 'preparing',
      stageLabel: 'Inspecting video stream & codec',
      progress: 15,
    });

    const meta = await probeVideo(sourcePath, originalName);
    if (isJobCancelled(jobId)) return;

    updateJob(jobId, {
      metadata: meta,
      sizeBytes: meta.sizeBytes,
      stageLabel: meta.needsProxy
        ? `Converting ${meta.extension.toUpperCase()} preview for browser playback`
        : 'Generating timeline thumbnails',
      progress: meta.needsProxy ? 40 : 65,
    });

    await ensureBrowserPreview(jobId, sourcePath, meta);
    if (isJobCancelled(jobId)) return;

    updateJob(jobId, {
      stageLabel: 'Generating timeline thumbnails',
      progress: 80,
    });

    const previewPath = meta.needsProxy
      ? resolveInsideJobDir(jobId, 'preview.mp4')
      : sourcePath;
    const thumbs = await extractThumbnails(jobId, previewPath, meta.duration, 8);
    if (isJobCancelled(jobId)) return;

    updateJob(jobId, {
      status: 'ready',
      stageLabel: 'Ready to detect watermarks',
      progress: 0,
      previewUrl: `/api/jobs/${jobId}/preview`,
      thumbnails: thumbs,
      error: null,
    });
  } catch (err) {
    if (isJobCancelled(jobId)) return;
    const msg = err instanceof Error ? err.message : 'Failed to read uploaded video.';
    updateJob(jobId, {
      status: 'error',
      stageLabel: 'Inspection failed',
      progress: 0,
      error: msg,
    });
  }
}

// ---------- API Routes ----------

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok' });
});

app.get('/api/jobs', (_req, res) => {
  res.json({ jobs: listJobs() });
});

app.get('/api/jobs/:jobId', (req, res) => {
  const { jobId } = req.params;
  if (!isValidJobId(jobId)) {
    res.status(400).json({ error: 'Invalid job ID.' });
    return;
  }
  const job = getJob(jobId);
  if (!job) {
    res.status(404).json({ error: 'Job not found.' });
    return;
  }
  res.json({ job });
});

// 1. Chunked upload init (supports any video extension & very long files)
app.post('/api/upload/init', (req, res) => {
  const filename = String(req.body?.filename || '').trim();
  const sizeBytes = Number(req.body?.sizeBytes || 0);
  const mimeType = String(req.body?.mimeType || '');

  if (!filename) {
    res.status(400).json({ error: 'Filename is required.' });
    return;
  }
  if (!isSupportedVideoExtension(filename, mimeType)) {
    res.status(400).json({
      error: 'Unsupported file type. Please upload a video file (.mp4, .mov, .mkv, .avi, .webm, .flv, .wmv, .mts, etc.).',
    });
    return;
  }
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0 || sizeBytes > MAX_UPLOAD_BYTES) {
    res.status(400).json({ error: 'Video file must be between 1 byte and 2 GB.' });
    return;
  }

  const ext = getFileExtension(filename) || '.mp4';
  const jobId = createJobId();
  const safeSourcePath = resolveInsideJobDir(jobId, `source${ext.replace(/[^a-z0-9.]/gi, '')}`);
  fs.writeFileSync(safeSourcePath, Buffer.alloc(0));

  const now = new Date().toISOString();
  const job: JobRecord = {
    id: jobId,
    originalName: path.basename(filename).slice(0, 120),
    extension: ext,
    sizeBytes,
    status: 'uploading',
    stageLabel: 'Uploading video',
    progress: 0,
    error: null,
    createdAt: now,
    updatedAt: now,
    metadata: null,
    previewUrl: null,
    outputUrl: null,
    outputFilename: null,
    outputSizeBytes: null,
    outputFormat: 'mp4',
    removalMethod: 'erase',
    qualityPreset: 'balanced',
    regions: [],
    thumbnails: [],
    segmentInfo: null,
    processingSpeed: null,
    processingSeconds: null,
    segmentCount: 1,
    audioCopied: false,
    isSample: false,
  };

  upsertJob(job);
  res.json({ job });
});

// 2. Append raw binary chunk straight to disk (low memory footprint for long videos)
app.put(
  '/api/upload/:jobId/chunk',
  express.raw({ type: 'application/octet-stream', limit: '25mb' }),
  (req, res) => {
    const { jobId } = req.params;
    const job = getJob(jobId);
    if (!job) {
      res.status(404).json({ error: 'Upload job not found.' });
      return;
    }
    if (job.status !== 'uploading') {
      res.status(409).json({ error: 'Job is no longer accepting upload chunks.' });
      return;
    }

    const chunk = req.body;
    if (!Buffer.isBuffer(chunk) || chunk.length === 0) {
      res.status(400).json({ error: 'Empty chunk payload.' });
      return;
    }

    const safeExt = job.extension.replace(/[^a-z0-9.]/gi, '') || '.mp4';
    const sourcePath = resolveInsideJobDir(jobId, `source${safeExt}`);
    fs.appendFileSync(sourcePath, chunk);

    const written = fs.statSync(sourcePath).size;
    if (written > MAX_UPLOAD_BYTES) {
      deleteJob(jobId);
      res.status(413).json({ error: 'Upload exceeded 2 GB maximum limit.' });
      return;
    }

    const pct = Math.min(99, Math.round((written / Math.max(1, job.sizeBytes)) * 100));
    updateJob(jobId, {
      progress: pct,
      stageLabel: `Uploading video (${pct}%)`,
    });

    res.json({ bytesReceived: written, progress: pct });
  }
);

// 3. Complete upload & start background FFmpeg inspection/thumbnailing
app.post('/api/upload/:jobId/complete', (req, res) => {
  const { jobId } = req.params;
  const job = getJob(jobId);
  if (!job) {
    res.status(404).json({ error: 'Upload job not found.' });
    return;
  }

  const safeExt = job.extension.replace(/[^a-z0-9.]/gi, '') || '.mp4';
  const sourcePath = resolveInsideJobDir(jobId, `source${safeExt}`);
  if (!fs.existsSync(sourcePath) || fs.statSync(sourcePath).size === 0) {
    res.status(400).json({ error: 'Uploaded file is empty.' });
    return;
  }

  clearCancelled(jobId);
  const updated = updateJob(jobId, {
    status: 'preparing',
    stageLabel: 'Inspecting video stream',
    progress: 10,
  });

  // Fire-and-forget async preparation
  void prepareIngestedJob(jobId, job.originalName, sourcePath);

  res.json({ job: updated });
});

// 4. Instant realistic sample video with real watermarks
app.post('/api/sample', async (_req, res) => {
  const jobId = createJobId();
  const sourcePath = resolveInsideJobDir(jobId, 'source.mp4');
  const now = new Date().toISOString();

  const job: JobRecord = {
    id: jobId,
    originalName: 'studio_footage_sample.mp4',
    extension: '.mp4',
    sizeBytes: 0,
    status: 'preparing',
    stageLabel: 'Creating sample watermarked video',
    progress: 12,
    error: null,
    createdAt: now,
    updatedAt: now,
    metadata: null,
    previewUrl: null,
    outputUrl: null,
    outputFilename: null,
    outputSizeBytes: null,
    outputFormat: 'mp4',
    removalMethod: 'erase',
    qualityPreset: 'balanced',
    regions: [],
    thumbnails: [],
    segmentInfo: null,
    processingSpeed: null,
    processingSeconds: null,
    segmentCount: 1,
    audioCopied: false,
    isSample: true,
  };
  upsertJob(job);

  try {
    await generateSampleWatermarkedVideo(sourcePath);
    const meta = await probeVideo(sourcePath, 'studio_footage_sample.mp4');
    const thumbs = await extractThumbnails(jobId, sourcePath, meta.duration, 8);
    const ready = updateJob(jobId, {
      status: 'ready',
      stageLabel: 'Sample loaded — click Detect Watermarks',
      progress: 0,
      metadata: meta,
      sizeBytes: meta.sizeBytes,
      previewUrl: `/api/jobs/${jobId}/preview`,
      thumbnails: thumbs,
    });
    res.json({ job: ready });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Failed to create sample video.';
    updateJob(jobId, {
      status: 'error',
      stageLabel: 'Sample generation failed',
      error: msg,
    });
    res.status(500).json({ error: msg });
  }
});

// 5. Server-side AI watermark detection using sampled frames + Gemini
app.post('/api/jobs/:jobId/detect', async (req, res) => {
  const { jobId } = req.params;
  const job = getJob(jobId);
  if (!job || !job.metadata) {
    res.status(404).json({ error: 'Video job is not ready yet.' });
    return;
  }

  const densityRaw = String(req.body?.density || 'standard');
  const density: DetectionDensity =
    densityRaw === 'quick' || densityRaw === 'thorough' ? densityRaw : 'standard';

  const safeExt = job.extension.replace(/[^a-z0-9.]/gi, '') || '.mp4';
  const sourcePath = job.metadata.needsProxy
    ? resolveInsideJobDir(jobId, 'preview.mp4')
    : resolveInsideJobDir(jobId, `source${safeExt}`);

  clearCancelled(jobId);
  updateJob(jobId, {
    status: 'detecting',
    stageLabel: 'Sampling keyframes across video',
    progress: 20,
    error: null,
  });

  try {
    const frames = await extractDetectionFrames(jobId, sourcePath, job.metadata.duration, density);
    updateJob(jobId, {
      stageLabel: `Scanning ${frames.length} frames with AI vision`,
      progress: 60,
    });

    const detected = await detectWatermarksAcrossFrames(
      frames.map((f) => ({ timestamp: f.timestamp, base64: f.base64 })),
      job.metadata.duration
    );

    // Keep any user-drawn manual regions while replacing prior AI detections
    const manualRegions = job.regions.filter((r) => r.source === 'manual');
    const merged = [...detected, ...manualRegions];

    const updated = updateJob(jobId, {
      status: 'ready',
      stageLabel:
        detected.length > 0
          ? `Detected ${detected.length} watermark region${detected.length === 1 ? '' : 's'}`
          : 'No watermarks detected automatically — draw regions manually if needed',
      progress: 0,
      regions: merged,
      error: null,
    });

    res.json({ job: updated, detectedCount: detected.length });
  } catch (err) {
    if (isJobCancelled(jobId)) {
      res.status(409).json({ error: 'Detection cancelled.' });
      return;
    }
    const msg = err instanceof Error ? err.message : 'AI watermark detection failed.';
    const updated = updateJob(jobId, {
      status: 'ready',
      stageLabel: 'Detection failed — adjust regions manually or retry',
      progress: 0,
      error: msg,
    });
    res.status(502).json({ error: msg, job: updated });
  }
});

// 6. Save updated region masks from editor
app.patch('/api/jobs/:jobId/regions', (req, res) => {
  const { jobId } = req.params;
  const job = getJob(jobId);
  if (!job) {
    res.status(404).json({ error: 'Job not found.' });
    return;
  }
  const incoming = Array.isArray(req.body?.regions) ? req.body.regions : [];
  const validated = validateRegionList(incoming);
  const updated = updateJob(jobId, { regions: validated });
  res.json({ job: updated });
});

// 7. Start efficient watermark removal job (segmented for long videos)
app.post('/api/jobs/:jobId/process', (req, res) => {
  const { jobId } = req.params;
  const job = getJob(jobId);
  if (!job || !job.metadata) {
    res.status(404).json({ error: 'Video job is not ready.' });
    return;
  }

  const body = (req.body || {}) as Partial<ProcessOptionsPayload>;
  const regions = validateRegionList(
    Array.isArray(body.regions) ? body.regions : job.regions
  );
  const activeCount = regions.filter((r) => r.enabled).length;
  if (activeCount === 0) {
    res.status(400).json({ error: 'Enable or draw at least one watermark region before processing.' });
    return;
  }

  const removalMethod: RemovalMethod =
    body.removalMethod === 'alpha' || body.removalMethod === 'crop'
      ? body.removalMethod
      : 'erase';

  const qualityPreset: QualityPreset =
    body.qualityPreset === 'fast' || body.qualityPreset === 'quality'
      ? body.qualityPreset
      : 'balanced';

  // Always export edited videos as full-length playable MP4
  const outputFormat: OutputFormat = 'mp4';

  const safeExt = job.extension.replace(/[^a-z0-9.]/gi, '') || '.mp4';
  const sourcePath = resolveInsideJobDir(jobId, `source${safeExt}`);
  const outputFilename = sanitizeOutputFilename(job.originalName, '.mp4');
  const outputPath = resolveInsideJobDir(jobId, 'clean.mp4');

  clearCancelled(jobId);
  const updated = updateJob(jobId, {
    status: 'processing',
    stageLabel: 'Preparing removal pipeline',
    progress: 2,
    error: null,
    regions,
    removalMethod,
    qualityPreset,
    outputFormat,
    outputFilename,
    outputUrl: null,
    outputSizeBytes: null,
    processingSpeed: null,
    processingSeconds: null,
    segmentInfo: null,
  });

  const startedAt = Date.now();
  const meta = job.metadata;

  void (async () => {
    try {
      const result = await processVideoWatermarkRemoval({
        jobId,
        sourcePath,
        outputPath,
        meta,
        regions,
        removalMethod,
        qualityPreset,
        outputFormat,
        onProgress: (info) => {
          if (isJobCancelled(jobId)) return;
          updateJob(jobId, {
            progress: info.progress,
            stageLabel: info.stageLabel,
            processingSpeed: info.speed,
            segmentInfo: {
              index: info.segmentIndex,
              total: info.segmentTotal,
              startTime: info.segmentStart,
              endTime: info.segmentEnd,
            },
          });
        },
      });

      if (isJobCancelled(jobId)) return;

      const elapsedSec = Number(((Date.now() - startedAt) / 1000).toFixed(1));
      updateJob(jobId, {
        status: 'completed',
        stageLabel: 'Watermark removal complete',
        progress: 100,
        outputUrl: `/api/jobs/${jobId}/output`,
        outputFilename,
        outputSizeBytes: result.outputSizeBytes,
        segmentCount: result.segmentCount,
        audioCopied: result.audioCopied,
        processingSeconds: elapsedSec,
        error: null,
      });
    } catch (err) {
      if (isJobCancelled(jobId) || (err instanceof Error && err.message === 'CANCELLED')) {
        updateJob(jobId, {
          status: 'cancelled',
          stageLabel: 'Processing cancelled',
          progress: 0,
        });
        return;
      }
      const msg = err instanceof Error ? err.message : 'Video processing failed.';
      updateJob(jobId, {
        status: 'error',
        stageLabel: 'Processing failed',
        error: msg,
      });
    }
  })();

  res.json({ job: updated });
});

// 8. Cancel active processing
app.post('/api/jobs/:jobId/cancel', (req, res) => {
  const { jobId } = req.params;
  if (!isValidJobId(jobId) || !getJob(jobId)) {
    res.status(404).json({ error: 'Job not found.' });
    return;
  }
  markCancelled(jobId);
  const updated = updateJob(jobId, {
    status: 'cancelled',
    stageLabel: 'Processing cancelled',
    progress: 0,
  });
  res.json({ job: updated });
});

// 9. Delete job and clean disk workspace
app.delete('/api/jobs/:jobId', (req, res) => {
  const { jobId } = req.params;
  if (!isValidJobId(jobId)) {
    res.status(400).json({ error: 'Invalid job ID.' });
    return;
  }
  const deleted = deleteJob(jobId);
  if (!deleted) {
    res.status(404).json({ error: 'Job not found.' });
    return;
  }
  res.json({ deleted: true });
});

// 10. Media streaming endpoints (HTTP 206 Range support for smooth long-video scrubbing)
app.get('/api/jobs/:jobId/preview', (req, res) => {
  const { jobId } = req.params;
  const job = getJob(jobId);
  if (!job) {
    res.status(404).json({ error: 'Job not found.' });
    return;
  }
  const proxyPath = resolveInsideJobDir(jobId, 'preview.mp4');
  if (fs.existsSync(proxyPath)) {
    streamFileWithRange(req, res, proxyPath, 'video/mp4');
    return;
  }
  const safeExt = job.extension.replace(/[^a-z0-9.]/gi, '') || '.mp4';
  const sourcePath = resolveInsideJobDir(jobId, `source${safeExt}`);
  streamFileWithRange(req, res, sourcePath, getMimeForExt(safeExt));
});

app.get('/api/jobs/:jobId/output', (req, res) => {
  const { jobId } = req.params;
  const job = getJob(jobId);
  if (!job || !job.outputFilename) {
    res.status(404).json({ error: 'Processed video is not available yet.' });
    return;
  }
  const ext = job.outputFormat === 'mp4' ? '.mp4' : `.${job.outputFormat}`;
  const mp4Path = resolveInsideJobDir(jobId, 'clean.mp4');
  const legacyPath = resolveInsideJobDir(jobId, `clean${ext}`);
  const outputPath = fs.existsSync(mp4Path) ? mp4Path : legacyPath;
  const resolvedExt = outputPath === mp4Path ? '.mp4' : ext;
  const downloadName = outputPath === mp4Path
    ? sanitizeOutputFilename(job.originalName, '.mp4')
    : job.outputFilename;
  const isDownload = req.query.download === '1';
  streamFileWithRange(
    req,
    res,
    outputPath,
    getMimeForExt(resolvedExt),
    isDownload ? downloadName : undefined
  );
});

app.get('/api/jobs/:jobId/thumb/:filename', (req, res) => {
  const { jobId, filename } = req.params;
  if (!isValidJobId(jobId) || !/^thumb_\d{2}\.jpg$/.test(filename)) {
    res.status(400).json({ error: 'Invalid thumbnail path.' });
    return;
  }
  const thumbPath = resolveInsideJobDir(jobId, 'thumbs', filename);
  streamFileWithRange(req, res, thumbPath, 'image/jpeg');
});

async function startServer(): Promise<void> {
  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`ClearFrame server listening on http://localhost:${PORT}`);
  });
}

void startServer();
