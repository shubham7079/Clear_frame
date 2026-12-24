import { useEffect, useRef, useState } from 'react';
import { Download, Play, Pause, RotateCcw, ArrowLeftRight } from 'lucide-react';
import type { JobRecord } from '../lib/types';
import { clamp, formatBytes, formatDuration, formatTimestampPrecise } from '../lib/videoMath';

interface CompareStageProps {
  job: JobRecord;
  onEditAgain: () => void;
  onNewVideo: () => void;
}

type ViewMode = 'split' | 'after' | 'before';

export function CompareStage({ job, onEditAgain, onNewVideo }: CompareStageProps) {
  const beforeRef = useRef<HTMLVideoElement | null>(null);
  const afterRef = useRef<HTMLVideoElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const [mode, setMode] = useState<ViewMode>('split');
  const [splitPos, setSplitPos] = useState(50);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(job.metadata?.duration || 1);
  const [draggingSplit, setDraggingSplit] = useState(false);
  const [videoError, setVideoError] = useState<string | null>(null);

  const activeRegionCount = job.regions.filter((r) => r.enabled).length;

  useEffect(() => {
    setDuration(job.metadata?.duration || 1);
    setVideoError(null);
  }, [job.metadata?.duration, job.outputUrl]);

  const togglePlay = () => {
    const a = afterRef.current;
    const b = beforeRef.current;
    if (!a) return;
    if (a.paused) {
      if (b) b.currentTime = a.currentTime;
      void a.play().catch(() => {});
      if (b) void b.play().catch(() => {});
    } else {
      a.pause();
      b?.pause();
    }
  };

  const seekTo = (t: number) => {
    const safe = clamp(t, 0, Math.max(0.1, duration));
    if (afterRef.current) afterRef.current.currentTime = safe;
    if (beforeRef.current) beforeRef.current.currentTime = safe;
    setCurrentTime(safe);
  };

  const handleSplitPointerMove = (clientX: number) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    const pct = clamp(((clientX - rect.left) / rect.width) * 100, 4, 96);
    setSplitPos(pct);
  };

  const ratioNum = job.metadata
    ? job.metadata.width / Math.max(1, job.metadata.height)
    : 16 / 9;
  const aspectRatio = job.metadata
    ? `${job.metadata.width} / ${job.metadata.height}`
    : '16 / 9';

  return (
    <main className="mx-auto w-full max-w-[1280px] flex-1 px-4 py-6 sm:px-6 sm:py-8 overflow-x-hidden">
      {/* Header row */}
      <div className="flex flex-col justify-between gap-4 border-b border-[#252A33] pb-5 md:flex-row md:items-end">
        <div className="min-w-0">
          <p className="text-xs font-medium text-[#22C55E]">Export Ready</p>
          <h1 className="mt-1 truncate text-xl sm:text-2xl font-semibold tracking-tight text-[#F2F4F8]">
            {job.outputFilename || job.originalName}
          </h1>
          <p className="mt-1 font-mono text-xs text-[#9AA2B1] tabular-nums">
            {activeRegionCount} region{activeRegionCount === 1 ? '' : 's'} removed
            <span aria-hidden="true"> · </span>
            {job.outputFormat.toUpperCase()}
            {job.outputSizeBytes ? (
              <>
                <span aria-hidden="true"> · </span>
                {formatBytes(job.outputSizeBytes)}
              </>
            ) : null}
            <span aria-hidden="true"> · </span>
            {formatDuration(duration)}
            {job.segmentCount > 1 ? (
              <>
                <span aria-hidden="true"> · </span>
                {job.segmentCount} segments merged
              </>
            ) : null}
            {job.audioCopied ? (
              <>
                <span aria-hidden="true"> · </span>
                Audio stream copied
              </>
            ) : null}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={onEditAgain}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-md border border-[#252A33] bg-[#14171C] px-3.5 text-sm font-medium text-[#F2F4F8] hover:border-[#3D4657] cursor-pointer transition-colors whitespace-nowrap shrink-0"
          >
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
            Edit Regions
          </button>

          <a
            href={`${job.outputUrl}?download=1`}
            download={job.outputFilename || 'clean_video.mp4'}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-md bg-[#E5A032] px-4 text-sm font-semibold text-[#0D0F12] hover:bg-[#F0AE42] transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            Download Clean Video
          </a>
        </div>
      </div>

      {/* Comparison mode toolbar */}
      <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-md border border-[#252A33] bg-[#14171C] p-1">
          {([
            ['split', 'Split Compare'],
            ['after', 'Clean Output'],
            ['before', 'Original'],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setMode(key)}
              className={`rounded px-3 py-1.5 text-xs font-medium cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                mode === key
                  ? 'bg-[#252B36] text-[#F2F4F8]'
                  : 'text-[#9AA2B1] hover:text-[#F2F4F8]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={onNewVideo}
          className="text-xs font-medium text-[#9AA2B1] hover:text-[#F2F4F8] underline underline-offset-4 cursor-pointer"
        >
          Process another video
        </button>
      </div>

      {/* Synchronized video comparison stage */}
      <div className="mt-3 rounded-xl border border-[#252A33] bg-[#08090B] p-3 sm:p-5">
        {/* Labels above video frame so corner watermarks remain completely visible */}
        <div className="mx-auto mb-2 flex items-center justify-between text-[11px] font-medium" style={{ width: `min(100%, calc(62vh * ${ratioNum.toFixed(4)}))` }}>
          <span className={mode === 'after' ? 'opacity-30 text-[#9AA2B1]' : 'text-[#F2F4F8]'}>
            Original (Left)
          </span>
          <span className={mode === 'before' ? 'opacity-30 text-[#9AA2B1]' : 'text-[#E5A032]'}>
            Clean Output (Right)
          </span>
        </div>

        <div
          ref={containerRef}
          onPointerMove={(e) => {
            if (draggingSplit) handleSplitPointerMove(e.clientX);
          }}
          onPointerUp={() => setDraggingSplit(false)}
          onPointerCancel={() => setDraggingSplit(false)}
          onPointerLeave={() => setDraggingSplit(false)}
          style={{
            aspectRatio,
            width: `min(100%, calc(62vh * ${ratioNum.toFixed(4)}))`,
          }}
          className="relative mx-auto overflow-hidden rounded-md bg-black select-none"
        >
          {/* After (clean output) full layer */}
          {job.outputUrl && (
            <video
              ref={afterRef}
              src={job.outputUrl}
              playsInline
              preload="auto"
              onPlay={() => setIsPlaying(true)}
              onPause={() => setIsPlaying(false)}
              onLoadedMetadata={(e) => {
                const d = e.currentTarget.duration;
                if (Number.isFinite(d) && d > 0) setDuration(d);
              }}
              onTimeUpdate={(e) => {
                const t = e.currentTarget.currentTime;
                setCurrentTime(t);
                // Keep original video tightly synced while playing
                const b = beforeRef.current;
                if (b && Math.abs(b.currentTime - t) > 0.18) {
                  b.currentTime = t;
                }
              }}
              onError={() => {
                setVideoError(
                  'Inline preview failed to decode in this browser. Re-process to refresh the universal MP4 export or download the file directly.'
                );
              }}
              className={`h-full w-full object-contain block ${
                mode === 'before' ? 'opacity-0' : 'opacity-100'
              }`}
            />
          )}

          {videoError && (
            <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/85 p-6 text-center">
              <p className="max-w-sm text-sm text-[#FCA5A5]">{videoError}</p>
            </div>
          )}

          {/* Before (original preview) clipped to split divider */}
          {job.previewUrl && (
            <div
              className="pointer-events-none absolute inset-0 overflow-hidden"
              style={{
                clipPath:
                  mode === 'before'
                    ? 'inset(0 0 0 0)'
                    : mode === 'after'
                      ? 'inset(0 100% 0 0)'
                      : `inset(0 ${100 - splitPos}% 0 0)`,
              }}
            >
              <video
                ref={beforeRef}
                src={job.previewUrl}
                muted
                playsInline
                preload="auto"
                className="h-full w-full object-contain block"
              />
            </div>
          )}

          {/* Draggable vertical split divider */}
          {mode === 'split' && (
            <div
              style={{ left: `${splitPos}%` }}
              onPointerDown={(e) => {
                e.preventDefault();
                setDraggingSplit(true);
                handleSplitPointerMove(e.clientX);
              }}
              role="slider"
              aria-label="Drag to compare before and after video"
              aria-valuemin={4}
              aria-valuemax={96}
              aria-valuenow={Math.round(splitPos)}
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'ArrowLeft') setSplitPos((p) => clamp(p - 4, 4, 96));
                if (e.key === 'ArrowRight') setSplitPos((p) => clamp(p + 4, 4, 96));
              }}
              className="absolute top-0 bottom-0 z-10 w-6 -translate-x-1/2 cursor-ew-resize flex items-center justify-center"
            >
              <div className="h-full w-[2px] bg-[#E5A032]" />
              <div className="absolute flex h-8 w-8 items-center justify-center rounded-full border border-[#0D0F12] bg-[#E5A032] text-[#0D0F12]">
                <ArrowLeftRight className="h-4 w-4" aria-hidden="true" />
              </div>
            </div>
          )}
        </div>

        {/* Synchronized playback controls */}
        <div className="mt-4 flex items-center gap-3">
          <button
            type="button"
            onClick={togglePlay}
            aria-label={isPlaying ? 'Pause comparison playback' : 'Play comparison playback'}
            className="flex h-9 w-11 shrink-0 items-center justify-center rounded-md bg-[#E5A032] text-[#0D0F12] hover:bg-[#F0AE42] cursor-pointer transition-colors"
          >
            {isPlaying ? (
              <Pause className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Play className="h-4 w-4 ml-0.5" aria-hidden="true" />
            )}
          </button>

          <input
            type="range"
            min={0}
            max={duration}
            step={0.05}
            value={currentTime}
            aria-label="Scrub comparison timeline"
            onChange={(e) => seekTo(Number(e.target.value))}
            className="cf-slider flex-1"
          />

          <span className="font-mono text-xs text-[#9AA2B1] tabular-nums whitespace-nowrap">
            {formatTimestampPrecise(currentTime)} / {formatTimestampPrecise(duration)}
          </span>
        </div>
      </div>

      {/* Concise export stats strip */}
      <div className="mt-5 grid grid-cols-2 gap-6 border-t border-[#252A33] pt-5 sm:grid-cols-4">
        <div>
          <p className="text-xs text-[#6C7586]">Original Size</p>
          <p className="mt-1 font-mono text-sm text-[#F2F4F8] tabular-nums">
            {formatBytes(job.sizeBytes)}
          </p>
        </div>
        <div>
          <p className="text-xs text-[#6C7586]">Output Size</p>
          <p className="mt-1 font-mono text-sm text-[#F2F4F8] tabular-nums">
            {job.outputSizeBytes ? formatBytes(job.outputSizeBytes) : '—'}
          </p>
        </div>
        <div>
          <p className="text-xs text-[#6C7586]">Render Time</p>
          <p className="mt-1 font-mono text-sm text-[#F2F4F8] tabular-nums">
            {job.processingSeconds != null ? `${job.processingSeconds.toFixed(1)}s` : '—'}
          </p>
        </div>
        <div>
          <p className="text-xs text-[#6C7586]">Method</p>
          <p className="mt-1 text-sm text-[#F2F4F8]">
            {job.removalMethod === 'alpha'
              ? 'Alpha Unblend'
              : job.removalMethod === 'crop'
                ? 'Edge Crop'
                : 'Smart Erase'}
          </p>
        </div>
      </div>
    </main>
  );
}
