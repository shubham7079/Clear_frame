import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFfmpegFilterGraph,
  computeIoU,
  computeSampleTimestamps,
  formatBytes,
  formatDuration,
  geminiBoxToNormalizedRect,
  getSegmentLocalRegions,
  isSupportedVideoExtension,
  mergeDetectedRegions,
  parseFfmpegProgress,
  planSegments,
  sanitizeOutputFilename,
  toFfmpegDelogoRect,
} from './videoMath';
import type { WatermarkRegion } from './types';

test('isSupportedVideoExtension accepts any video container and rejects documents', () => {
  assert.equal(isSupportedVideoExtension('clip.mp4'), true);
  assert.equal(isSupportedVideoExtension('archive.mkv'), true);
  assert.equal(isSupportedVideoExtension('camera.mts'), true);
  assert.equal(isSupportedVideoExtension('legacy.rmvb'), true);
  assert.equal(isSupportedVideoExtension('broadcast.mxf'), true);
  assert.equal(isSupportedVideoExtension('notes.txt'), false);
  assert.equal(isSupportedVideoExtension('report.pdf'), false);
  assert.equal(isSupportedVideoExtension('photo.png'), false);
  assert.equal(isSupportedVideoExtension('rawfile.bin', 'video/mp4'), true);
});

test('formatDuration and formatBytes format tabular strings accurately', () => {
  assert.equal(formatDuration(0), '00:00');
  assert.equal(formatDuration(75.4), '01:15');
  assert.equal(formatDuration(3725), '1:02:05');
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(1536), '1.5 KB');
  assert.equal(formatBytes(5 * 1024 * 1024), '5.0 MB');
  assert.equal(formatBytes(2 * 1024 * 1024 * 1024), '2.0 GB');
});

test('geminiBoxToNormalizedRect converts 0..1000 coordinates and ignores degenerate boxes', () => {
  const rect = geminiBoxToNormalizedRect([850, 750, 950, 980], 0.005);
  assert.ok(rect);
  assert.ok(rect.x < 0.75);
  assert.ok(rect.y < 0.85);
  assert.ok(rect.x + rect.w <= 1);
  assert.ok(rect.y + rect.h <= 1);

  // Full frame background box should be rejected
  assert.equal(geminiBoxToNormalizedRect([0, 0, 990, 990]), null);
  // Microscopic noise box should be rejected
  assert.equal(geminiBoxToNormalizedRect([100, 100, 102, 102]), null);
});

test('mergeDetectedRegions deduplicates persistent watermarks and preserves intermittent time windows', () => {
  const merged = mergeDetectedRegions(
    [
      {
        timestamp: 0.5,
        detections: [
          { label: 'Studio Logo', category: 'logo', box_2d: [880, 770, 960, 970], confidence: 0.94 },
        ],
      },
      {
        timestamp: 3.5,
        detections: [
          { label: 'Studio Logo', category: 'logo', box_2d: [878, 772, 958, 972], confidence: 0.92 },
          { label: 'Preview Copy', category: 'text', box_2d: [880, 30, 950, 230], confidence: 0.9 },
        ],
      },
      {
        timestamp: 6.5,
        detections: [
          { label: 'Studio Logo', category: 'logo', box_2d: [880, 770, 960, 970], confidence: 0.95 },
          { label: 'Preview Copy', category: 'text', box_2d: [882, 32, 952, 232], confidence: 0.88 },
        ],
      },
      {
        timestamp: 11.0,
        detections: [
          { label: 'Studio Logo', category: 'logo', box_2d: [880, 770, 960, 970], confidence: 0.96 },
        ],
      },
    ],
    12,
    0.25
  );

  assert.equal(merged.length, 2);
  const logo = merged.find((r) => r.label === 'Studio Logo');
  const preview = merged.find((r) => r.label === 'Preview Copy');
  assert.ok(logo);
  assert.ok(preview);
  assert.equal(logo.fullDuration, true);
  assert.equal(preview.fullDuration, false);
  assert.ok(preview.startTime > 0);
  assert.ok(preview.endTime < 12);
});

test('toFfmpegDelogoRect enforces 1px interior margin required by FFmpeg delogo', () => {
  const edgeBox = toFfmpegDelogoRect({ x: 0, y: 0, w: 1, h: 1 }, 1280, 720);
  assert.ok(edgeBox.x >= 1);
  assert.ok(edgeBox.y >= 1);
  assert.ok(edgeBox.x + edgeBox.w <= 1279);
  assert.ok(edgeBox.y + edgeBox.h <= 719);
});

test('planSegments keeps short videos single-pass and splits long videos cleanly', () => {
  const shortPlan = planSegments(45, 60);
  assert.equal(shortPlan.length, 1);
  assert.equal(shortPlan[0].startTime, 0);
  assert.equal(shortPlan[0].endTime, 45);

  const longPlan = planSegments(195, 60);
  assert.equal(longPlan.length, 4);
  assert.equal(longPlan[0].startTime, 0);
  assert.equal(longPlan[0].endTime, 60);
  assert.equal(longPlan[3].endTime, 195);

  const mergedTailPlan = planSegments(185, 60);
  assert.equal(mergedTailPlan.length, 3);
  assert.equal(mergedTailPlan[2].startTime, 120);
  assert.equal(mergedTailPlan[2].endTime, 185);
});

test('getSegmentLocalRegions skips inactive regions and shifts active windows to segment-local time', () => {
  const regions: WatermarkRegion[] = [
    {
      id: 'r1',
      label: 'Intro Banner',
      category: 'banner',
      x: 0.1,
      y: 0.1,
      w: 0.2,
      h: 0.1,
      startTime: 10,
      endTime: 25,
      fullDuration: false,
      enabled: true,
      source: 'ai',
    },
    {
      id: 'r2',
      label: 'Late Watermark',
      category: 'text',
      x: 0.7,
      y: 0.8,
      w: 0.2,
      h: 0.1,
      startTime: 70,
      endTime: 95,
      fullDuration: false,
      enabled: true,
      source: 'manual',
    },
  ];

  const seg2 = getSegmentLocalRegions(regions, 60, 120);
  assert.equal(seg2.length, 1);
  assert.equal(seg2[0].id, 'r2');
  assert.equal(seg2[0].startTime, 10);
  assert.equal(seg2[0].endTime, 35);
});

test('buildFfmpegFilterGraph generates valid erase and lanczos crop filter graphs', () => {
  const regions: WatermarkRegion[] = [
    {
      id: 'wm1',
      label: 'Logo',
      category: 'logo',
      x: 0.75,
      y: 0.85,
      w: 0.2,
      h: 0.1,
      startTime: 2,
      endTime: 8,
      fullDuration: false,
      enabled: true,
      source: 'ai',
    },
  ];

  const erase = buildFfmpegFilterGraph(regions, 1280, 720, 'erase', 12);
  assert.equal(erase.isComplex, false);
  assert.ok(erase.args[1].includes("delogo=x="));
  assert.ok(erase.args[1].includes("enable='between(t,2.00,8.00)'"));

  const crop = buildFfmpegFilterGraph(regions, 1280, 720, 'crop', 12);
  assert.equal(crop.isComplex, false);
  assert.ok(crop.args[1].startsWith('crop='));
  assert.ok(crop.args[1].includes('flags=lanczos'));
});

test('parseFfmpegProgress extracts percent and speed accurately', () => {
  const res = parseFfmpegProgress('frame=  180 fps=60 size= 2048kB time=00:01:30.00 bitrate= 512kbits/s speed=3.20x', 180);
  assert.ok(res);
  assert.equal(res.percent, 50);
  assert.equal(res.speed, '3.20x');
});

test('computeSampleTimestamps returns bounded sorted timestamps', () => {
  const ts = computeSampleTimestamps(120, 'standard');
  assert.equal(ts.length, 6);
  for (let i = 1; i < ts.length; i++) {
    assert.ok(ts[i] > ts[i - 1]);
  }
  assert.ok(ts[0] >= 0);
  assert.ok(ts[ts.length - 1] < 120);
});

test('sanitizeOutputFilename strips unsafe characters', () => {
  assert.equal(sanitizeOutputFilename('My Video (final)!.mkv', '.mp4'), 'My_Video_final.mp4'.replace('.mp4', '_clean.mp4'));
  assert.equal(sanitizeOutputFilename('../../secret.avi', '.mp4'), 'secret_clean.mp4');
});

test('computeIoU returns 1 for identical boxes and 0 for disjoint boxes', () => {
  assert.equal(computeIoU({ x: 0.1, y: 0.1, w: 0.2, h: 0.2 }, { x: 0.1, y: 0.1, w: 0.2, h: 0.2 }), 1);
  assert.equal(computeIoU({ x: 0, y: 0, w: 0.1, h: 0.1 }, { x: 0.8, y: 0.8, w: 0.1, h: 0.1 }), 0);
});
