import { useRef, useState } from 'react';
import { Upload, Film, ArrowRight } from 'lucide-react';
import { ACCEPTED_VIDEO_EXTENSIONS, formatBytes } from '../lib/videoMath';
import type { UploadProgress } from '../lib/api';

interface UploadStageProps {
  isUploading: boolean;
  isPreparing: boolean;
  uploadProgress: UploadProgress | null;
  uploadFilename: string | null;
  preparingLabel: string | null;
  preparingProgress: number;
  isLoadingSample: boolean;
  onSelectFile: (file: File) => void;
  onTrySample: () => void;
  onOpenFormats: () => void;
}

export function UploadStage({
  isUploading,
  isPreparing,
  uploadProgress,
  uploadFilename,
  preparingLabel,
  preparingProgress,
  isLoadingSample,
  onSelectFile,
  onTrySample,
  onOpenFormats,
}: UploadStageProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dragActive, setDragActive] = useState(false);

  const handleFiles = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    onSelectFile(files[0]);
  };

  const acceptValue = `video/*,${ACCEPTED_VIDEO_EXTENSIONS.join(',')}`;
  const busy = isUploading || isPreparing || isLoadingSample;

  return (
    <main className="mx-auto flex w-full max-w-[1160px] flex-1 flex-col justify-center px-4 py-10 sm:px-6 sm:py-16">
      {/* Compact editorial lead */}
      <div className="mb-10 max-w-2xl">
        <h1 className="text-3xl font-semibold tracking-tight text-[#F2F4F8] sm:text-5xl [text-wrap:balance]">
          Remove watermarks from any video, at any length.
        </h1>
        <p className="mt-4 text-base leading-relaxed text-[#9AA2B1]">
          Upload MP4, MOV, MKV, AVI, WebM, FLV, WMV, MTS, or any standard video extension.
          Keyframes are scanned with AI to locate logos, dates, and overlays, then removed
          in segmented passes while keeping original audio in sync.
        </p>
      </div>

      {/* Drop Zone */}
      <div
        onDragEnter={(e) => {
          e.preventDefault();
          if (!busy) setDragActive(true);
        }}
        onDragOver={(e) => {
          e.preventDefault();
          if (!busy) setDragActive(true);
        }}
        onDragLeave={(e) => {
          e.preventDefault();
          setDragActive(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          setDragActive(false);
          if (!busy) handleFiles(e.dataTransfer.files);
        }}
        className={`relative rounded-xl border border-dashed transition-colors ${
          dragActive
            ? 'border-[#E5A032] bg-[#E5A032]/8'
            : 'border-[#2E3542] bg-[#14171C] hover:border-[#434C5E]'
        } p-8 sm:p-14`}
      >
        <input
          ref={inputRef}
          type="file"
          accept={acceptValue}
          aria-label="Choose a video file to remove watermarks from"
          className="sr-only"
          onChange={(e) => {
            handleFiles(e.target.files);
            e.target.value = '';
          }}
        />

        {isUploading && uploadProgress ? (
          <div className="mx-auto max-w-lg py-4">
            <div className="flex items-baseline justify-between gap-4">
              <p className="truncate text-sm font-medium text-[#F2F4F8]">
                Uploading {uploadFilename || 'video'}
              </p>
              <span className="font-mono text-sm text-[#E5A032] tabular-nums">
                {uploadProgress.percent}%
              </span>
            </div>
            <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-[#252A33]">
              <div
                className="h-full bg-[#E5A032] transition-[width] duration-150"
                style={{ width: `${uploadProgress.percent}%` }}
              />
            </div>
            <p className="mt-3 font-mono text-xs text-[#9AA2B1] tabular-nums">
              {formatBytes(uploadProgress.loadedBytes)} of {formatBytes(uploadProgress.totalBytes)}
              <span aria-hidden="true"> · </span>
              Chunk {uploadProgress.chunkIndex} of {uploadProgress.totalChunks}
            </p>
          </div>
        ) : isPreparing || isLoadingSample ? (
          <div className="mx-auto max-w-lg py-4">
            <div className="flex items-baseline justify-between gap-4">
              <p className="text-sm font-medium text-[#F2F4F8]">
                {isLoadingSample ? 'Preparing sample watermarked video' : preparingLabel || 'Inspecting video stream'}
              </p>
              <span className="font-mono text-sm text-[#E5A032] tabular-nums">
                {isLoadingSample ? '' : `${preparingProgress}%`}
              </span>
            </div>
            <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-[#252A33]">
              <div
                className={`h-full bg-[#E5A032] transition-[width] duration-300 ${
                  isLoadingSample ? 'w-2/5 animate-pulse' : ''
                }`}
                style={isLoadingSample ? undefined : { width: `${Math.max(8, preparingProgress)}%` }}
              />
            </div>
            <p className="mt-3 text-xs text-[#9AA2B1]">
              Probing codecs, building browser preview if needed, and extracting timeline frames.
            </p>
          </div>
        ) : (
          <div className="flex flex-col items-start justify-between gap-8 lg:flex-row lg:items-center">
            <div className="flex items-start gap-4">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-[#1D222B] text-[#E5A032]">
                <Upload className="h-5 w-5" aria-hidden="true" />
              </div>
              <div>
                <h2 className="text-lg font-semibold text-[#F2F4F8]">
                  Drop a video file here
                </h2>
                <p className="mt-1 text-sm text-[#9AA2B1]">
                  Streamed in 5 MB chunks for long recordings up to 2 GB.
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-xs text-[#6C7586]">
                  <span>MP4 · MOV · MKV · AVI · WebM · FLV · WMV · MTS · MXF</span>
                  <button
                    type="button"
                    onClick={onOpenFormats}
                    className="font-sans text-[#9AA2B1] underline underline-offset-2 hover:text-[#F2F4F8] cursor-pointer whitespace-nowrap"
                  >
                    See all formats
                  </button>
                </div>
              </div>
            </div>

            <div className="flex w-full flex-wrap items-center gap-3 lg:w-auto lg:flex-nowrap lg:shrink-0">
              <button
                type="button"
                onClick={() => inputRef.current?.click()}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-md bg-[#E5A032] px-5 py-2.5 text-sm font-semibold text-[#0D0F12] cursor-pointer hover:bg-[#F0AE42] transition-colors whitespace-nowrap shrink-0"
              >
                <Upload className="h-4 w-4" aria-hidden="true" />
                Select Video File
              </button>

              <button
                type="button"
                onClick={onTrySample}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-md border border-[#2E3542] bg-[#1A1E25] px-4 py-2.5 text-sm font-medium text-[#F2F4F8] cursor-pointer hover:border-[#495264] hover:bg-[#222730] transition-colors whitespace-nowrap shrink-0"
              >
                <Film className="h-4 w-4 text-[#E5A032]" aria-hidden="true" />
                Try Sample Video
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Quiet hairline 3-column workflow summary (zero nested cards) */}
      <div className="mt-12 grid grid-cols-1 gap-8 border-t border-[#252A33] pt-8 md:grid-cols-3">
        <div>
          <p className="font-mono text-xs text-[#E5A032] tabular-nums">01</p>
          <h3 className="mt-1.5 text-sm font-semibold text-[#F2F4F8]">
            Any Extension Ingest
          </h3>
          <p className="mt-1.5 text-sm leading-relaxed text-[#9AA2B1]">
            Non-browser containers like MKV, AVI, FLV, WMV, and camcorder MTS files
            automatically receive a lightweight preview proxy while keeping the full source
            file for final rendering.
          </p>
        </div>

        <div>
          <p className="font-mono text-xs text-[#E5A032] tabular-nums">02</p>
          <h3 className="mt-1.5 text-sm font-semibold text-[#F2F4F8]">
            AI Region Detection
          </h3>
          <p className="mt-1.5 text-sm leading-relaxed text-[#9AA2B1]">
            Evenly spaced frames are analyzed to pinpoint static logos, recording dates, and
            time-limited promo banners. Refine any box or draw new ones directly on the frame.
          </p>
        </div>

        <div>
          <p className="font-mono text-xs text-[#E5A032] tabular-nums">03</p>
          <h3 className="mt-1.5 text-sm font-semibold text-[#F2F4F8]">
            Segmented Long-Video Engine
          </h3>
          <p className="mt-1.5 text-sm leading-relaxed text-[#9AA2B1]">
            Recordings longer than a minute are processed in clean 60-second segments and
            joined without re-encoding audio—preventing timeouts and skipping watermark-free
            sections.
          </p>
          <button
            type="button"
            onClick={onTrySample}
            disabled={busy}
            className="mt-3 inline-flex items-center gap-1.5 text-xs font-medium text-[#E5A032] hover:text-[#F0AE42] cursor-pointer disabled:opacity-50"
          >
            Test with a watermarked sample clip
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>
    </main>
  );
}
