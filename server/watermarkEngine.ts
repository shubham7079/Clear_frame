import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import type { WatermarkRegion } from '../src/lib/types';
import { clamp } from '../src/lib/videoMath';
import { getFfmpegPath } from './mediaBinaries';

// ---------- Pure TypeScript PNG Writer (zero native dependencies) ----------

const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[i] = c >>> 0;
}

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makeChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

export function writeGrayscalePng(
  filePath: string,
  width: number,
  height: number,
  pixels: Uint8Array
): void {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 0;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0;
    raw.set(pixels.subarray(y * width, (y + 1) * width), y * stride + 1);
  }
  const compressed = zlib.deflateSync(raw, { level: 6 });
  const png = Buffer.concat([
    signature,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', compressed),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
  fs.writeFileSync(filePath, png);
}

export function writeRgbPng(
  filePath: string,
  width: number,
  height: number,
  rgb: Uint8Array
): void {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const rowBytes = width * 3;
  const stride = rowBytes + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0;
    raw.set(rgb.subarray(y * rowBytes, (y + 1) * rowBytes), y * stride + 1);
  }
  const compressed = zlib.deflateSync(raw, { level: 6 });
  const png = Buffer.concat([
    signature,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', compressed),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
  fs.writeFileSync(filePath, png);
}

// ---------- Fast Cropped Patch Sampling via FFmpeg rawvideo ----------

function extractRawRgbFrame(
  sourcePath: string,
  timestamp: number,
  x: number,
  y: number,
  w: number,
  h: number
): Promise<Uint8Array | null> {
  return new Promise((resolve) => {
    const args = [
      '-v',
      'error',
      '-ss',
      timestamp.toFixed(3),
      '-i',
      sourcePath,
      '-frames:v',
      '1',
      '-vf',
      `crop=${w}:${h}:${x}:${y}`,
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgb24',
      '-',
    ];
    const proc = spawn(getFfmpegPath(), args, { shell: false });
    const chunks: Buffer[] = [];
    proc.stdout.on('data', (buf: Buffer) => chunks.push(buf));
    proc.on('error', () => resolve(null));
    proc.on('close', (code) => {
      if (code !== 0) {
        resolve(null);
        return;
      }
      const joined = Buffer.concat(chunks);
      if (joined.length < w * h * 3) {
        resolve(null);
        return;
      }
      resolve(new Uint8Array(joined.buffer, joined.byteOffset, w * h * 3));
    });
  });
}

function medianOfSorted(arr: number[]): number {
  if (arr.length === 0) return 0;
  const mid = Math.floor(arr.length / 2);
  return arr.length % 2 === 1 ? arr[mid] : (arr[mid - 1] + arr[mid]) / 2;
}

function dilateBinary(src: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  if (radius <= 0) return src;
  const dst = new Uint8Array(src.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let hit = 0;
      const y0 = Math.max(0, y - radius);
      const y1 = Math.min(height - 1, y + radius);
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(width - 1, x + radius);
      for (let yy = y0; yy <= y1 && !hit; yy++) {
        for (let xx = x0; xx <= x1; xx++) {
          if (src[yy * width + xx] > 0) {
            hit = 255;
            break;
          }
        }
      }
      dst[y * width + x] = hit;
    }
  }
  return dst;
}

function buildRimMask(
  matte: Float32Array,
  width: number,
  height: number,
  gradThreshold: number
): Uint8Array {
  const rim = new Uint8Array(width * height);
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      let mn = 255;
      let mx = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const v = matte[(y + dy) * width + (x + dx)];
          if (v < mn) mn = v;
          if (v > mx) mx = v;
        }
      }
      if (mx - mn > gradThreshold) {
        rim[i] = 255;
      }
    }
  }
  return rim;
}

function detectStaticSeamRows(
  frames: Uint8Array[],
  width: number,
  height: number
): { rowIsStaticBlack: Uint8Array; seamY: number } {
  const rowIsStaticBlack = new Uint8Array(height);
  if (frames.length === 0) return { rowIsStaticBlack, seamY: -1 };

  const sampleCols = [0, 1, 2, 3, width - 4, width - 3, width - 2, width - 1].filter(
    (x) => x >= 0 && x < width
  );

  for (let y = 0; y < height; y++) {
    let maxVal = 0;
    for (let f = 0; f < frames.length; f++) {
      const fr = frames[f];
      for (let ci = 0; ci < sampleCols.length; ci++) {
        const k = (y * width + sampleCols[ci]) * 3;
        const lum = Math.max(fr[k], fr[k + 1], fr[k + 2]);
        if (lum > maxVal) maxVal = lum;
      }
    }
    if (maxVal < 12) rowIsStaticBlack[y] = 1;
  }

  let seamY = -1;
  for (let y = 4; y < height - 4; y++) {
    if (rowIsStaticBlack[y - 1] === 0 && rowIsStaticBlack[y] === 1 && rowIsStaticBlack[y + 1] === 1) {
      seamY = y;
      break;
    }
  }
  return { rowIsStaticBlack, seamY };
}

export interface PerRegionPatchAsset {
  region: WatermarkRegion;
  patchRect: { x: number; y: number; w: number; h: number };
  /** Pre-multiplied watermark tint (tint * alpha) RGB PNG for exact zero-blur unblending */
  premultTintPath: string | null;
  /** Remaining opacity (1 - alpha) * 255 RGB PNG (clamped >= 20) for exact per-channel division */
  invAlphaPath: string | null;
  /** Tight 2px transition rim mask for H.264/4:2:0 ringing cleanup on unblended logos */
  rimMaskPath: string | null;
  /** Exact-shape binary mask PNG for solid opaque watermark erase */
  opaqueMaskPath: string | null;
  hasTranslucent: boolean;
  hasOpaque: boolean;
}

/**
 * Attempts exact dark-floor + ordinary least squares (OLS) reverse-alpha separation.
 * Recovers pixel-perfect underlying moving footage, road lines, textures, and letterbox bars
 * whenever a semi-transparent watermark appears over dark/fade frames anywhere in the clip.
 */
function solveDarkFloorTranslucent(
  frames: Uint8Array[],
  pw: number,
  ph: number,
  workDir: string,
  rIdx: number
): {
  premultTintPath: string;
  invAlphaPath: string;
  rimMaskPath: string;
} | null {
  if (frames.length < 2) return null;

  const darkFrames: Uint8Array[] = [];
  for (let f = 0; f < frames.length; f++) {
    const fr = frames[f];
    let darkCollar = 0;
    let totalCollar = 0;
    let darkAll = 0;
    for (let y = 0; y < ph; y++) {
      for (let x = 0; x < pw; x++) {
        const k = (y * pw + x) * 3;
        const lum = Math.max(fr[k], fr[k + 1], fr[k + 2]);
        if (lum < 10) darkAll++;
        if (y < 6 || x < 6 || x >= pw - 6) {
          totalCollar++;
          if (lum < 10) darkCollar++;
        }
      }
    }
    if (totalCollar > 0 && darkCollar / totalCollar > 0.92 && darkAll / (pw * ph) > 0.5) {
      darkFrames.push(fr);
    }
  }

  if (darkFrames.length === 0) return null;

  const totalPx = pw * ph;
  const pR = new Float32Array(totalPx);
  const pG = new Float32Array(totalPx);
  const pB = new Float32Array(totalPx);
  const nD = darkFrames.length;
  const tmp = new Array<number>(nD);

  for (let i = 0; i < totalPx; i++) {
    for (let c = 0; c < 3; c++) {
      for (let f = 0; f < nD; f++) {
        tmp[f] = darkFrames[f][i * 3 + c];
      }
      tmp.sort((a, b) => a - b);
      const med = medianOfSorted(tmp);
      if (c === 0) pR[i] = med;
      else if (c === 1) pG[i] = med;
      else pB[i] = med;
    }
  }

  const pY = new Float32Array(totalPx);
  const wmLums: number[] = [];
  let satSum = 0;
  for (let i = 0; i < totalPx; i++) {
    const avg = (pR[i] + pG[i] + pB[i]) / 3;
    pY[i] = avg;
    if (avg > 20) {
      wmLums.push(avg);
      satSum += Math.max(pR[i], pG[i], pB[i]) - Math.min(pR[i], pG[i], pB[i]);
    }
  }

  if (wmLums.length < 30) return null;
  wmLums.sort((a, b) => a - b);
  const pPeak = wmLums[Math.floor(wmLums.length * 0.92)];
  if (pPeak < 22) return null;

  const isAchromatic = satSum / wmLums.length < 10;

  // Deep interior pixels for unbiased OLS regression O = s * B + o
  const interior: Array<{ x: number; y: number; i: number }> = [];
  for (let y = 3; y < ph - 3; y++) {
    for (let x = 3; x < pw - 3; x++) {
      const i = y * pw + x;
      if (pY[i] < pPeak * 0.88) continue;
      let deep = true;
      for (let dy = -2; dy <= 2 && deep; dy++) {
        for (let dx = -2; dx <= 2 && deep; dx++) {
          if (pY[(y + dy) * pw + (x + dx)] < pPeak * 0.85) {
            deep = false;
          }
        }
      }
      if (deep) interior.push({ x, y, i });
    }
  }

  if (interior.length < 25) return null;

  // Accumulate per-channel regression sums across ALL frames using uniform same-row clean pairs
  const nArr = [0, 0, 0];
  const sbArr = [0, 0, 0];
  const soArr = [0, 0, 0];
  const sbbArr = [0, 0, 0];
  const sboArr = [0, 0, 0];
  const minB = [255, 255, 255];
  const maxB = [0, 0, 0];
  const samplePairs: Array<Array<[number, number]>> = [[], [], []];

  for (let f = 0; f < frames.length; f++) {
    const fr = frames[f];
    for (let pi = 0; pi < interior.length; pi++) {
      const pt = interior[pi];
      let clL = -1;
      let clR = -1;
      for (let d = 4; d <= 30; d++) {
        if (clL < 0 && pt.x - d >= 0 && pY[pt.y * pw + (pt.x - d)] < 4) {
          clL = pt.y * pw + (pt.x - d);
        }
        if (clR < 0 && pt.x + d < pw && pY[pt.y * pw + (pt.x + d)] < 4) {
          clR = pt.y * pw + (pt.x + d);
        }
        if (clL >= 0 && clR >= 0) break;
      }
      if (clL < 0 || clR < 0) continue;

      for (let c = 0; c < 3; c++) {
        const b1 = fr[clL * 3 + c];
        const b2 = fr[clR * 3 + c];
        if (Math.abs(b1 - b2) > 8) continue;
        const bVal = (b1 + b2) / 2;
        const oVal = fr[pt.i * 3 + c];
        nArr[c]++;
        sbArr[c] += bVal;
        soArr[c] += oVal;
        sbbArr[c] += bVal * bVal;
        sboArr[c] += bVal * oVal;
        if (bVal < minB[c]) minB[c] = bVal;
        if (bVal > maxB[c]) maxB[c] = bVal;
        if (samplePairs[c].length < 4000 && (pi + f) % 3 === 0) {
          samplePairs[c].push([bVal, oVal]);
        }
      }
    }
  }

  const slopeCh = [0.5, 0.5, 0.5];
  const alphaCh = [0.5, 0.5, 0.5];
  const pPeakCh = [pPeak, pPeak, pPeak];

  for (let c = 0; c < 3; c++) {
    const n = nArr[c];
    if (n < 40) return null;
    const denom = n * sbbArr[c] - sbArr[c] * sbArr[c];
    const spread = maxB[c] - minB[c];
    if (spread < 30 || denom <= 1e-3) return null;

    const s = (n * sboArr[c] - sbArr[c] * soArr[c]) / denom;
    const o = (soArr[c] - s * sbArr[c]) / n;

    // Require clear translucent linear tracking (opaque text yields s ~ 0 and large MAE)
    if (s < 0.08 || s > 0.94) return null;

    let maeSum = 0;
    const sp = samplePairs[c];
    for (let k = 0; k < sp.length; k++) {
      maeSum += Math.abs(sp[k][1] - (s * sp[k][0] + o));
    }
    const mae = sp.length > 0 ? maeSum / sp.length : 99;
    if (mae > 12) return null;

    slopeCh[c] = s;
    alphaCh[c] = clamp(1 - s, 0.06, 0.92);
    const pv = interior
      .map((pt) => (c === 0 ? pR[pt.i] : c === 1 ? pG[pt.i] : pB[pt.i]))
      .sort((a, b) => a - b);
    pPeakCh[c] = medianOfSorted(pv) || pPeak;
  }

  // For pure white/neutral overlays, unify slope & premult luminance to prevent 4:2:0 chroma fringes
  const sharedAlpha = (alphaCh[0] + alphaCh[1] + alphaCh[2]) / 3;
  const sharedPeak = (pPeakCh[0] + pPeakCh[1] + pPeakCh[2]) / 3;

  const premult = new Uint8Array(totalPx * 3);
  const invAlpha = new Uint8Array(totalPx * 3);
  invAlpha.fill(255);

  for (let i = 0; i < totalPx; i++) {
    const avg = pY[i];
    if (avg < 2) continue;
    for (let c = 0; c < 3; c++) {
      const pVal = isAchromatic ? avg : c === 0 ? pR[i] : c === 1 ? pG[i] : pB[i];
      const pk = isAchromatic ? sharedPeak : pPeakCh[c];
      const aBase = isAchromatic ? sharedAlpha : alphaCh[c];
      const a = clamp((pVal / Math.max(10, pk)) * aBase, 0, 0.92);
      premult[i * 3 + c] = Math.round(clamp(pVal, 0, 255));
      invAlpha[i * 3 + c] = Math.max(20, Math.round((1 - a) * 255));
    }
  }

  const rimMask = buildRimMask(pY, pw, ph, 18);

  const premultTintPath = path.join(workDir, `premult_${rIdx}.png`);
  const invAlphaPath = path.join(workDir, `invalpha_${rIdx}.png`);
  const rimMaskPath = path.join(workDir, `rim_${rIdx}.png`);
  writeRgbPng(premultTintPath, pw, ph, premult);
  writeRgbPng(invAlphaPath, pw, ph, invAlpha);
  writeGrayscalePng(rimMaskPath, pw, ph, rimMask);

  return { premultTintPath, invAlphaPath, rimMaskPath };
}

/**
 * Computes per-pixel exact watermark separation inside each user region box:
 *  - Stage A: Dark-floor + OLS reverse-alpha unblending (zero blur, restores exact underlying lines & textures).
 *  - Stage B: Seam-safe multi-frame reverse-alpha unblending (for translucent overlays without black frames).
 *  - Stage C: Tight exact-mask erase reconstruction with full-range color fidelity (for solid opaque stamps).
 */
export async function buildPerRegionPatchAssets(
  sourcePath: string,
  frameWidth: number,
  frameHeight: number,
  segmentStart: number,
  segmentDuration: number,
  localRegions: WatermarkRegion[],
  workDir: string,
  mode: 'erase' | 'alpha'
): Promise<PerRegionPatchAsset[]> {
  if (!fs.existsSync(workDir)) fs.mkdirSync(workDir, { recursive: true });

  const W = Math.max(16, Math.floor(frameWidth));
  const H = Math.max(16, Math.floor(frameHeight));
  const results: PerRegionPatchAsset[] = [];

  for (let rIdx = 0; rIdx < localRegions.length; rIdx++) {
    const r = localRegions[rIdx];
    if (!r.enabled) continue;

    const rx0 = clamp(Math.floor(r.x * W), 1, W - 8);
    const ry0 = clamp(Math.floor(r.y * H), 1, H - 8);
    const rw = clamp(Math.ceil(r.w * W), 4, W - 1 - rx0);
    const rh = clamp(Math.ceil(r.h * H), 4, H - 1 - ry0);

    const pad = 16;
    const px0 = clamp(Math.floor((rx0 - pad) / 2) * 2, 0, W - 16);
    const py0 = clamp(Math.floor((ry0 - pad) / 2) * 2, 0, H - 16);
    const px1 = clamp(Math.ceil((rx0 + rw + pad) / 2) * 2, px0 + 16, W);
    const py1 = clamp(Math.ceil((ry0 + rh + pad) / 2) * 2, py0 + 16, H);
    const pw = px1 - px0;
    const ph = py1 - py0;

    const rStart = r.fullDuration
      ? segmentStart
      : segmentStart + clamp(r.startTime, 0, Math.max(0, segmentDuration - 0.1));
    const rEnd = r.fullDuration
      ? segmentStart + segmentDuration
      : segmentStart + clamp(r.endTime, r.startTime + 0.1, segmentDuration);
    const activeDur = Math.max(0.2, rEnd - rStart);

    // Sample up to 24 frames evenly across the active window (fast because only the small patch is cropped)
    const numSamples = Math.max(8, Math.min(24, Math.ceil(activeDur / 0.8)));
    const frames: Uint8Array[] = [];
    for (let i = 0; i < numSamples; i++) {
      const ratio = numSamples === 1 ? 0.5 : i / (numSamples - 1);
      const ts = rStart + 0.08 + ratio * Math.max(0.04, activeDur - 0.16);
      const frame = await extractRawRgbFrame(sourcePath, ts, px0, py0, pw, ph);
      if (frame) frames.push(frame);
    }

    const localX0 = rx0 - px0;
    const localY0 = ry0 - py0;
    const localX1 = Math.min(pw - 2, localX0 + rw);
    const localY1 = Math.min(ph - 2, localY0 + rh);

    if (frames.length === 0) {
      const fallbackMask = new Uint8Array(pw * ph);
      for (let y = localY0; y < localY1; y++) {
        for (let x = localX0; x < localX1; x++) {
          fallbackMask[y * pw + x] = 255;
        }
      }
      const maskPath = path.join(workDir, `opaque_${rIdx}.png`);
      writeGrayscalePng(maskPath, pw, ph, fallbackMask);
      results.push({
        region: r,
        patchRect: { x: px0, y: py0, w: pw, h: ph },
        premultTintPath: null,
        invAlphaPath: null,
        rimMaskPath: null,
        opaqueMaskPath: maskPath,
        hasTranslucent: false,
        hasOpaque: true,
      });
      continue;
    }

    // Stage A: Exact dark-floor + OLS translucent solver (works in BOTH erase and alpha modes!)
    const darkFloorResult = solveDarkFloorTranslucent(frames, pw, ph, workDir, rIdx);
    if (darkFloorResult) {
      results.push({
        region: r,
        patchRect: { x: px0, y: py0, w: pw, h: ph },
        premultTintPath: darkFloorResult.premultTintPath,
        invAlphaPath: darkFloorResult.invAlphaPath,
        rimMaskPath: darkFloorResult.rimMaskPath,
        opaqueMaskPath: null,
        hasTranslucent: true,
        hasOpaque: false,
      });
      continue;
    }

    // Detect static horizontal letterbox seams so collar interpolation NEVER bleeds black bars into moving video
    const { rowIsStaticBlack } = detectStaticSeamRows(frames, pw, ph);

    const obsMedR = new Float32Array(pw * ph);
    const obsMedG = new Float32Array(pw * ph);
    const obsMedB = new Float32Array(pw * ph);
    const bgMedR = new Float32Array(pw * ph);
    const bgMedG = new Float32Array(pw * ph);
    const bgMedB = new Float32Array(pw * ph);

    const frameBgR: Float32Array[] = [];
    const frameBgG: Float32Array[] = [];
    const frameBgB: Float32Array[] = [];

    const ringL = Math.max(0, Math.min(localX0 - 4, pw - 1));
    const ringR = Math.min(pw - 1, Math.max(localX1 + 4, 0));
    const ringT = Math.max(0, Math.min(localY0 - 4, ph - 1));
    const ringB = Math.min(ph - 1, Math.max(localY1 + 4, 0));

    for (let f = 0; f < frames.length; f++) {
      const fr = frames[f];
      const fR = new Float32Array(pw * ph);
      const fG = new Float32Array(pw * ph);
      const fB = new Float32Array(pw * ph);

      for (let y = localY0; y < localY1; y++) {
        const lIdx = (y * pw + ringL) * 3;
        const rIdxPx = (y * pw + ringR) * 3;
        const rowIsBlack = rowIsStaticBlack[y] === 1;
        for (let x = localX0; x < localX1; x++) {
          const p = y * pw + x;
          if (rowIsBlack) {
            fR[p] = 0;
            fG[p] = 0;
            fB[p] = 0;
            continue;
          }
          const tx = ringR > ringL ? clamp((x - ringL) / (ringR - ringL), 0, 1) : 0.5;
          const hR = fr[lIdx] * (1 - tx) + fr[rIdxPx] * tx;
          const hG = fr[lIdx + 1] * (1 - tx) + fr[rIdxPx + 1] * tx;
          const hB = fr[lIdx + 2] * (1 - tx) + fr[rIdxPx + 2] * tx;

          const topValid = rowIsStaticBlack[ringT] === 0;
          const botValid = rowIsStaticBlack[ringB] === 0;
          if (!topValid || !botValid) {
            fR[p] = hR;
            fG[p] = hG;
            fB[p] = hB;
            continue;
          }

          const tIdx = (ringT * pw + x) * 3;
          const bIdx = (ringB * pw + x) * 3;
          const ty = ringB > ringT ? clamp((y - ringT) / (ringB - ringT), 0, 1) : 0.5;

          const vR = fr[tIdx] * (1 - ty) + fr[bIdx] * ty;
          const vG = fr[tIdx + 1] * (1 - ty) + fr[bIdx + 1] * ty;
          const vB = fr[tIdx + 2] * (1 - ty) + fr[bIdx + 2] * ty;

          const dH = Math.min(Math.abs(x - ringL), Math.abs(ringR - x));
          const dV = Math.min(Math.abs(y - ringT), Math.abs(ringB - y));
          const wH = 1 / (dH * dH + 16);
          const wV = 1 / (dV * dV + 16);
          const sum = wH + wV;

          fR[p] = (hR * wH + vR * wV) / sum;
          fG[p] = (hG * wH + vG * wV) / sum;
          fB[p] = (hB * wH + vB * wV) / sum;
        }
      }
      frameBgR.push(fR);
      frameBgG.push(fG);
      frameBgB.push(fB);
    }

    const nF = frames.length;
    const tOR = new Array<number>(nF);
    const tOG = new Array<number>(nF);
    const tOB = new Array<number>(nF);
    const tBR = new Array<number>(nF);
    const tBG = new Array<number>(nF);
    const tBB = new Array<number>(nF);

    for (let y = localY0; y < localY1; y++) {
      for (let x = localX0; x < localX1; x++) {
        const i = y * pw + x;
        for (let f = 0; f < nF; f++) {
          tOR[f] = frames[f][i * 3];
          tOG[f] = frames[f][i * 3 + 1];
          tOB[f] = frames[f][i * 3 + 2];
          tBR[f] = frameBgR[f][i];
          tBG[f] = frameBgG[f][i];
          tBB[f] = frameBgB[f][i];
        }
        tOR.sort((a, b) => a - b);
        tOG.sort((a, b) => a - b);
        tOB.sort((a, b) => a - b);
        tBR.sort((a, b) => a - b);
        tBG.sort((a, b) => a - b);
        tBB.sort((a, b) => a - b);

        obsMedR[i] = medianOfSorted(tOR);
        obsMedG[i] = medianOfSorted(tOG);
        obsMedB[i] = medianOfSorted(tOB);
        bgMedR[i] = medianOfSorted(tBR);
        bgMedG[i] = medianOfSorted(tBG);
        bgMedB[i] = medianOfSorted(tBB);
      }
    }

    const premultTint = new Uint8Array(pw * ph * 3);
    const invAlpha = new Uint8Array(pw * ph * 3);
    invAlpha.fill(255);
    const alphaMatte = new Float32Array(pw * ph);

    const localOpaque = new Uint8Array(pw * ph);
    let translucentCount = 0;
    let opaqueCount = 0;

    for (let y = localY0; y < localY1; y++) {
      for (let x = localX0; x < localX1; x++) {
        const i = y * pw + x;
        const dr = obsMedR[i] - bgMedR[i];
        const dg = obsMedG[i] - bgMedG[i];
        const db = obsMedB[i] - bgMedB[i];
        const obsY = 0.299 * obsMedR[i] + 0.587 * obsMedG[i] + 0.114 * obsMedB[i];
        const bgY = 0.299 * bgMedR[i] + 0.587 * bgMedG[i] + 0.114 * bgMedB[i];
        const lumDiff = obsY - bgY;
        const colorDist = Math.sqrt(dr * dr + dg * dg + db * db);

        let consistent = 0;
        const sign = lumDiff >= 0 ? 1 : -1;
        for (let f = 0; f < nF; f++) {
          const fr = frames[f];
          const foY = 0.299 * fr[i * 3] + 0.587 * fr[i * 3 + 1] + 0.114 * fr[i * 3 + 2];
          const fbY = 0.299 * frameBgR[f][i] + 0.587 * frameBgG[f][i] + 0.114 * frameBgB[f][i];
          const fdr = fr[i * 3] - frameBgR[f][i];
          const fdg = fr[i * 3 + 1] - frameBgG[f][i];
          const fdb = fr[i * 3 + 2] - frameBgB[f][i];
          const fcd = Math.sqrt(fdr * fdr + fdg * fdg + fdb * fdb);
          if ((foY - fbY) * sign > 5 || fcd > 16) consistent++;
        }
        const persistence = consistent / nF;

        if (colorDist < 10 && Math.abs(lumDiff) < 7) continue;
        if (persistence < 0.5 && colorDist < 32) continue;

        if (mode === 'erase') {
          localOpaque[i] = 255;
          opaqueCount++;
          continue;
        }

        // Pure Alpha Unblend mode with seam-safe background estimate
        const rawAlpha =
          lumDiff > 0
            ? clamp(lumDiff / Math.max(18, 255 - bgY), 0, 0.92)
            : clamp(-lumDiff / Math.max(18, bgY), 0, 0.92);
        const safeA = Math.min(rawAlpha, 0.9);
        const estR = clamp((obsMedR[i] - (1 - safeA) * bgMedR[i]) / Math.max(0.08, safeA), 0, 255);
        const estG = clamp((obsMedG[i] - (1 - safeA) * bgMedG[i]) / Math.max(0.08, safeA), 0, 255);
        const estB = clamp((obsMedB[i] - (1 - safeA) * bgMedB[i]) / Math.max(0.08, safeA), 0, 255);
        premultTint[i * 3] = Math.round(clamp(estR * safeA, 0, 255));
        premultTint[i * 3 + 1] = Math.round(clamp(estG * safeA, 0, 255));
        premultTint[i * 3 + 2] = Math.round(clamp(estB * safeA, 0, 255));
        const invVal = Math.max(20, Math.round((1 - safeA) * 255));
        invAlpha[i * 3] = invVal;
        invAlpha[i * 3 + 1] = invVal;
        invAlpha[i * 3 + 2] = invVal;
        alphaMatte[i] = safeA * 255;
        translucentCount++;
      }
    }

    const dilatedOpaque = opaqueCount > 0 ? dilateBinary(localOpaque, pw, ph, 2) : localOpaque;

    let hasOpaque = false;
    let opaqueMaskPath: string | null = null;
    if (mode === 'erase' && opaqueCount > 0) {
      hasOpaque = true;
      opaqueMaskPath = path.join(workDir, `opaque_${rIdx}.png`);
      writeGrayscalePng(opaqueMaskPath, pw, ph, dilatedOpaque);
    }

    let premultTintPath: string | null = null;
    let invAlphaPath: string | null = null;
    let rimMaskPath: string | null = null;
    const hasTranslucent = mode === 'alpha' && translucentCount > 20;
    if (hasTranslucent) {
      premultTintPath = path.join(workDir, `premult_${rIdx}.png`);
      invAlphaPath = path.join(workDir, `invalpha_${rIdx}.png`);
      rimMaskPath = path.join(workDir, `rim_${rIdx}.png`);
      writeRgbPng(premultTintPath, pw, ph, premultTint);
      writeRgbPng(invAlphaPath, pw, ph, invAlpha);
      writeGrayscalePng(rimMaskPath, pw, ph, buildRimMask(alphaMatte, pw, ph, 20));
    }

    results.push({
      region: r,
      patchRect: { x: px0, y: py0, w: pw, h: ph },
      premultTintPath,
      invAlphaPath,
      rimMaskPath,
      opaqueMaskPath,
      hasTranslucent,
      hasOpaque,
    });
  }

  return results;
}

/**
 * Generates ultra-fast per-patch FFmpeg filter_complex args:
 *  - Composites strictly in full-range RGB (`gbrp` + `overlay=...:format=rgb`) so pure black
 *    [0,0,0] NEVER shifts to TV-range gray [16,16,16] and ZERO rectangular seams appear.
 *  - Translucent path: exact algebraic reverse alpha blending + edge-only median cleanup on
 *    the 2px anti-aliased transition rim (restoring underlying road lines & textures 100%).
 *  - Opaque path: clean-collar delogo interpolation + cas sharpening, merged strictly onto
 *    the exact watermark pixel mask.
 */
export function buildPerPatchFilterArgs(
  assets: PerRegionPatchAsset[],
  segmentDuration: number
): { extraInputs: string[]; filterComplexArgs: string[] } {
  const active = assets.filter((a) => a.hasTranslucent || a.hasOpaque);
  if (active.length === 0) {
    return { extraInputs: [], filterComplexArgs: [] };
  }

  const extraInputs: string[] = [];
  const chains: string[] = [];
  let prevLabel = '0:v';
  let nextInputIdx = 1;

  // Lift base stream to full-range gbrp ONCE so every patch overlay matches bit-exact black/white levels
  chains.push(`[${prevLabel}]format=gbrp[base_rgb]`);
  prevLabel = 'base_rgb';

  const maskDur = Math.max(2, segmentDuration + 2).toFixed(3);

  active.forEach((asset, idx) => {
    const { x, y, w, h } = asset.patchRect;
    const baseLbl = `b${idx}`;
    const patchIn = `p${idx}`;
    const cropped = `c${idx}`;
    let patchCur = cropped;

    chains.push(`[${prevLabel}]split=2[${baseLbl}][${patchIn}]`);
    chains.push(`[${patchIn}]crop=${w}:${h}:${x}:${y}[${cropped}]`);

    // 1. Exact reverse-alpha unblending path (zero smear, preserves moving texture underneath)
    if (asset.hasTranslucent && asset.premultTintPath && asset.invAlphaPath) {
      const premIdx = nextInputIdx++;
      const invIdx = nextInputIdx++;
      extraInputs.push('-loop', '1', '-t', maskDur, '-i', asset.premultTintPath);
      extraInputs.push('-loop', '1', '-t', maskDur, '-i', asset.invAlphaPath);

      const premGbr = `pr${idx}`;
      const invGbr = `iv${idx}`;
      const subLbl = `sb${idx}`;
      const unbLbl = `ub${idx}`;

      chains.push(`[${premIdx}:v]format=gbrp[${premGbr}]`);
      chains.push(`[${invIdx}:v]format=gbrp[${invGbr}]`);
      chains.push(
        `[${patchCur}][${premGbr}]blend=all_expr='clip(A-B,0,255)':shortest=1[${subLbl}]`
      );
      chains.push(
        `[${subLbl}][${invGbr}]blend=all_expr='clip(A*255/max(20,B),0,255)':shortest=1[${unbLbl}]`
      );
      patchCur = unbLbl;

      // Subtle edge-only median cleanup strictly on the 2px anti-aliased transition rim
      // to suppress H.264/4:2:0 DCT ringing without softening interiors or breaking thin lines
      if (asset.rimMaskPath) {
        const rimIdx = nextInputIdx++;
        extraInputs.push('-loop', '1', '-t', maskDur, '-i', asset.rimMaskPath);

        const uRaw = `ur${idx}`;
        const uMed = `um${idx}`;
        const rMsk = `rk${idx}`;
        const uHealed = `uh${idx}`;

        chains.push(`[${patchCur}]split=2[${uRaw}][${uMed}i]`);
        chains.push(`[${uMed}i]median=radius=2[${uMed}]`);
        chains.push(`[${rimIdx}:v]format=gbrp,gblur=sigma=0.6:steps=1[${rMsk}]`);
        chains.push(`[${uRaw}][${uMed}][${rMsk}]maskedmerge=planes=15[${uHealed}]`);
        patchCur = uHealed;
      }
    }

    // 2. Solid opaque erase path: clean-collar delogo + cas strictly on exact watermark pixels
    if (asset.hasOpaque && asset.opaqueMaskPath) {
      const maskIdx = nextInputIdx++;
      extraInputs.push('-loop', '1', '-t', maskDur, '-i', asset.opaqueMaskPath);

      const rmSrc = `rs${idx}`;
      const rmTmp = `rt${idx}`;
      const rmSharp = `rsh${idx}`;
      const rmMask = `rm${idx}`;
      const rmGbr = `rg${idx}`;

      const dx = 12;
      const dy = 12;
      const dw = Math.max(4, w - 24);
      const dh = Math.max(4, h - 24);

      chains.push(`[${patchCur}]split=2[${rmSrc}][${rmTmp}]`);
      chains.push(
        `[${rmTmp}]format=yuv420p,delogo=x=${dx}:y=${dy}:w=${dw}:h=${dh},cas=strength=0.45,format=gbrp[${rmSharp}]`
      );
      chains.push(`[${maskIdx}:v]format=gbrp,gblur=sigma=0.6:steps=1[${rmMask}]`);
      chains.push(`[${rmSrc}][${rmSharp}][${rmMask}]maskedmerge=planes=15[${rmGbr}]`);
      patchCur = rmGbr;
    }

    const r = asset.region;
    const needsTime =
      !r.fullDuration && (r.startTime > 0.05 || r.endTime < segmentDuration - 0.05);
    const enable = needsTime
      ? `:enable='between(t,${clamp(r.startTime, 0, segmentDuration).toFixed(2)},${clamp(r.endTime, 0, segmentDuration).toFixed(2)})'`
      : '';

    const outLbl = idx === active.length - 1 ? 'vout_rgb' : `st${idx}`;
    chains.push(`[${baseLbl}][${patchCur}]overlay=${x}:${y}:shortest=1:format=rgb${enable}[${outLbl}]`);
    prevLabel = outLbl;
  });

  // Convert once uniformly to even-dimension BT.709 TV-range yuv420p for universal MP4 playback
  chains.push(
    `[${prevLabel}]scale=trunc(iw/2)*2:trunc(ih/2)*2:out_color_matrix=bt709:out_range=tv,format=yuv420p[vout_yuv]`
  );
  prevLabel = 'vout_yuv';

  return {
    extraInputs,
    filterComplexArgs: [
      '-filter_complex',
      chains.join(';'),
      '-map',
      `[${prevLabel}]`,
      '-map',
      '0:a?',
    ],
  };
}
