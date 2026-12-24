import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import {
  Play,
  Pause,
  Volume2,
  VolumeX,
  SkipBack,
  SkipForward,
  SquareDashedMousePointer,
} from 'lucide-react';
import type { FrameThumbnail, VideoMetadata, WatermarkRegion } from '../lib/types';
import { clamp, clampNormalizedRect, formatDuration, formatTimestampPrecise } from '../lib/videoMath';

interface VideoStageProps {
  previewUrl: string;
  metadata: VideoMetadata;
  regions: WatermarkRegion[];
  selectedRegionId: string | null;
  thumbnails: FrameThumbnail[];
  drawMode: boolean;
  onToggleDrawMode: (active: boolean) => void;
  onSelectRegion: (id: string | null) => void;
  onUpdateRegion: (id: string, patch: Partial<WatermarkRegion>) => void;
  onCreateRegion: (rect: { x: number; y: number; w: number; h: number }, timestamp: number) => void;
  onCommitRegions: () => void;
}

type DragAction =
  | { type: 'draw'; startX: number; startY: number }
  | { type: 'move'; regionId: string; startX: number; startY: number; orig: WatermarkRegion }
  | {
      type: 'resize';
      regionId: string;
      corner: 'nw' | 'ne' | 'sw' | 'se';
      startX: number;
      startY: number;
      orig: WatermarkRegion;
    };

export function VideoStage({
  previewUrl,
  metadata,
  regions,
  selectedRegionId,
  thumbnails,
  drawMode,
  onToggleDrawMode,
  onSelectRegion,
  onUpdateRegion,
  onCreateRegion,
  onCommitRegions,
}: VideoStageProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(metadata.duration || 1);
  const [draftRect, setDraftRect] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const dragRef = useRef<DragAction | null>(null);

  useEffect(() => {
    setDuration(metadata.duration || 1);
    setCurrentTime(0);
    setIsPlaying(false);
  }, [previewUrl, metadata.duration]);

  // Keyboard Space to play/pause when not typing inside an input
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      if (e.code === 'Space') {
        e.preventDefault();
        togglePlay();
      } else if (e.key === 'Escape' && drawMode) {
        onToggleDrawMode(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const togglePlay = () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      void v.play().catch(() => {});
    } else {
      v.pause();
    }
  };

  const seekTo = (t: number) => {
    const v = videoRef.current;
    if (!v) return;
    const clamped = clamp(t, 0, Math.max(0.1, duration));
    v.currentTime = clamped;
    setCurrentTime(clamped);
  };

  const toggleMute = () => {
    const v = videoRef.current;
    if (!v) return;
    v.muted = !v.muted;
    setIsMuted(v.muted);
  };

  const getRelativePoint = (clientX: number, clientY: number) => {
    const el = overlayRef.current;
    if (!el) return { x: 0, y: 0 };
    const rect = el.getBoundingClientRect();
    return {
      x: clamp((clientX - rect.left) / Math.max(1, rect.width), 0, 1),
      y: clamp((clientY - rect.top) / Math.max(1, rect.height), 0, 1),
    };
  };

  const handleOverlayPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!drawMode) {
      onSelectRegion(null);
      return;
    }
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const pt = getRelativePoint(e.clientX, e.clientY);
    dragRef.current = { type: 'draw', startX: pt.x, startY: pt.y };
    setDraftRect({ x: pt.x, y: pt.y, w: 0.01, h: 0.01 });
  };

  const handleBoxPointerDown = (e: ReactPointerEvent<HTMLElement>, region: WatermarkRegion) => {
    if (drawMode) return;
    e.stopPropagation();
    e.preventDefault();
    onSelectRegion(region.id);
    overlayRef.current?.setPointerCapture(e.pointerId);
    const pt = getRelativePoint(e.clientX, e.clientY);
    dragRef.current = {
      type: 'move',
      regionId: region.id,
      startX: pt.x,
      startY: pt.y,
      orig: { ...region },
    };
  };

  const handleCornerPointerDown = (
    e: ReactPointerEvent<HTMLElement>,
    region: WatermarkRegion,
    corner: 'nw' | 'ne' | 'sw' | 'se'
  ) => {
    e.stopPropagation();
    e.preventDefault();
    onSelectRegion(region.id);
    overlayRef.current?.setPointerCapture(e.pointerId);
    const pt = getRelativePoint(e.clientX, e.clientY);
    dragRef.current = {
      type: 'resize',
      regionId: region.id,
      corner,
      startX: pt.x,
      startY: pt.y,
      orig: { ...region },
    };
  };

  const handleOverlayPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    const pt = getRelativePoint(e.clientX, e.clientY);

    if (drag.type === 'draw') {
      const x = Math.min(drag.startX, pt.x);
      const y = Math.min(drag.startY, pt.y);
      const w = Math.abs(pt.x - drag.startX);
      const h = Math.abs(pt.y - drag.startY);
      setDraftRect({ x, y, w, h });
      return;
    }

    if (drag.type === 'move') {
      const dx = pt.x - drag.startX;
      const dy = pt.y - drag.startY;
      const nx = clamp(drag.orig.x + dx, 0, 1 - drag.orig.w);
      const ny = clamp(drag.orig.y + dy, 0, 1 - drag.orig.h);
      onUpdateRegion(drag.regionId, { x: nx, y: ny });
      return;
    }

    if (drag.type === 'resize') {
      const { orig, corner } = drag;
      let x0 = orig.x;
      let y0 = orig.y;
      let x1 = orig.x + orig.w;
      let y1 = orig.y + orig.h;

      if (corner.includes('w')) x0 = clamp(pt.x, 0, x1 - 0.02);
      if (corner.includes('e')) x1 = clamp(pt.x, x0 + 0.02, 1);
      if (corner.includes('n')) y0 = clamp(pt.y, 0, y1 - 0.02);
      if (corner.includes('s')) y1 = clamp(pt.y, y0 + 0.02, 1);

      const clamped = clampNormalizedRect({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
      onUpdateRegion(drag.regionId, clamped);
    }
  };

  const handleOverlayPointerUp = () => {
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag) return;

    if (drag.type === 'draw' && draftRect) {
      if (draftRect.w >= 0.02 && draftRect.h >= 0.02) {
        onCreateRegion(clampNormalizedRect(draftRect), currentTime);
        onToggleDrawMode(false);
      }
      setDraftRect(null);
      return;
    }

    onCommitRegions();
  };

  const aspectRatio = `${metadata.width} / ${metadata.height}`;
  const ratioNum = metadata.width / Math.max(1, metadata.height);
  const isRegionActiveAtTime = (r: WatermarkRegion) =>
    r.fullDuration || (currentTime >= r.startTime && currentTime <= r.endTime);

  return (
    <div className="flex flex-1 flex-col min-w-0">
      {/* Stage Canvas */}
      <div className="relative flex flex-1 items-center justify-center rounded-xl border border-[#252A33] bg-[#08090B] p-3 sm:p-5 min-h-[300px] lg:min-h-[460px]">
        <div
          className="relative overflow-hidden rounded-md bg-black"
          style={{
            aspectRatio,
            width: `min(100%, calc(60vh * ${ratioNum.toFixed(4)}))`,
          }}
        >
          <video
            ref={videoRef}
            src={previewUrl}
            playsInline
            preload="metadata"
            onPlay={() => setIsPlaying(true)}
            onPause={() => setIsPlaying(false)}
            onLoadedMetadata={(e) => {
              const d = e.currentTarget.duration;
              if (Number.isFinite(d) && d > 0) setDuration(d);
            }}
            onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
            className="h-full w-full object-contain block"
          />

          {/* Interactive bounding box overlay locked strictly to video content aspect ratio */}
          <div
            ref={overlayRef}
            data-testid="watermark-overlay"
            onPointerDown={handleOverlayPointerDown}
            onPointerMove={handleOverlayPointerMove}
            onPointerUp={handleOverlayPointerUp}
            onPointerCancel={handleOverlayPointerUp}
            className={`absolute inset-0 select-none touch-none ${
              drawMode ? 'cursor-crosshair' : 'cursor-default'
            }`}
          >
            {regions.map((region) => {
              const isSelected = region.id === selectedRegionId;
              const isActiveNow = isRegionActiveAtTime(region);
              const opacityClass = !region.enabled
                ? 'opacity-25'
                : isActiveNow
                  ? 'opacity-100'
                  : 'opacity-45';

              return (
                <div
                  key={region.id}
                  data-testid={`region-box-${region.id}`}
                  onPointerDown={(e) => handleBoxPointerDown(e, region)}
                  style={{
                    left: `${region.x * 100}%`,
                    top: `${region.y * 100}%`,
                    width: `${region.w * 100}%`,
                    height: `${region.h * 100}%`,
                  }}
                  className={`absolute border transition-opacity ${opacityClass} ${
                    !region.enabled
                      ? 'border-dashed border-[#6C7586] bg-transparent'
                      : isSelected
                        ? 'border-2 border-[#E5A032] bg-[#E5A032]/18'
                        : 'border-[#E5A032]/85 bg-[#E5A032]/10 hover:bg-[#E5A032]/18'
                  } ${drawMode ? 'pointer-events-none' : 'cursor-move'}`}
                >
                  {/* Floating compact label outside top edge when space allows */}
                  <span
                    className={`pointer-events-none absolute left-0 px-1.5 py-0.5 text-[11px] font-medium whitespace-nowrap ${
                      region.y < 0.08 ? 'top-full mt-0.5' : '-top-5'
                    } ${
                      isSelected
                        ? 'bg-[#E5A032] text-[#0D0F12]'
                        : 'bg-[#0D0F12]/90 text-[#F2F4F8]'
                    }`}
                  >
                    {region.label}
                  </span>

                  {/* Resize handles only on selected region */}
                  {isSelected && region.enabled && !drawMode && (
                    <>
                      {(['nw', 'ne', 'sw', 'se'] as const).map((corner) => (
                        <span
                          key={corner}
                          onPointerDown={(e) => handleCornerPointerDown(e, region, corner)}
                          className={`absolute h-3 w-3 rounded-[2px] border border-[#0D0F12] bg-[#E5A032] ${
                            corner.includes('n') ? '-top-1.5' : '-bottom-1.5'
                          } ${corner.includes('w') ? '-left-1.5' : '-right-1.5'} ${
                            corner === 'nw' || corner === 'se'
                              ? 'cursor-nwse-resize'
                              : 'cursor-nesw-resize'
                          }`}
                        />
                      ))}
                    </>
                  )}
                </div>
              );
            })}

            {/* Live drawing draft rectangle */}
            {draftRect && (
              <div
                style={{
                  left: `${draftRect.x * 100}%`,
                  top: `${draftRect.y * 100}%`,
                  width: `${draftRect.w * 100}%`,
                  height: `${draftRect.h * 100}%`,
                }}
                className="pointer-events-none absolute border-2 border-dashed border-[#E5A032] bg-[#E5A032]/20"
              />
            )}
          </div>
        </div>

        {/* Draw-mode banner hint */}
        {drawMode && (
          <div className="pointer-events-none absolute top-4 left-1/2 -translate-x-1/2 rounded-md border border-[#E5A032]/60 bg-[#0D0F12]/95 px-3 py-1.5 text-xs font-medium text-[#F2F4F8]">
            Click and drag over a watermark to mask it · Press Esc to exit
          </div>
        )}
      </div>

      {/* Transport controls */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => seekTo(currentTime - 5)}
            aria-label="Seek backward 5 seconds"
            className="flex h-9 w-9 items-center justify-center rounded-md border border-[#252A33] bg-[#14171C] text-[#9AA2B1] hover:text-[#F2F4F8] cursor-pointer transition-colors"
          >
            <SkipBack className="h-4 w-4" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={togglePlay}
            aria-label={isPlaying ? 'Pause video' : 'Play video'}
            className="flex h-9 w-11 items-center justify-center rounded-md bg-[#E5A032] text-[#0D0F12] hover:bg-[#F0AE42] cursor-pointer transition-colors"
          >
            {isPlaying ? (
              <Pause className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Play className="h-4 w-4 ml-0.5" aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            onClick={() => seekTo(currentTime + 5)}
            aria-label="Seek forward 5 seconds"
            className="flex h-9 w-9 items-center justify-center rounded-md border border-[#252A33] bg-[#14171C] text-[#9AA2B1] hover:text-[#F2F4F8] cursor-pointer transition-colors"
          >
            <SkipForward className="h-4 w-4" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={toggleMute}
            aria-label={isMuted ? 'Unmute audio' : 'Mute audio'}
            className="flex h-9 w-9 items-center justify-center rounded-md border border-[#252A33] bg-[#14171C] text-[#9AA2B1] hover:text-[#F2F4F8] cursor-pointer transition-colors"
          >
            {isMuted ? (
              <VolumeX className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Volume2 className="h-4 w-4" aria-hidden="true" />
            )}
          </button>

          <span className="ml-2 font-mono text-xs text-[#F2F4F8] tabular-nums whitespace-nowrap">
            {formatTimestampPrecise(currentTime)}
            <span className="text-[#6C7586]"> / {formatTimestampPrecise(duration)}</span>
          </span>
        </div>

        <button
          type="button"
          onClick={() => onToggleDrawMode(!drawMode)}
          className={`inline-flex min-h-[36px] items-center gap-2 rounded-md border px-3 text-xs font-medium cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
            drawMode
              ? 'border-[#E5A032] bg-[#E5A032]/15 text-[#E5A032]'
              : 'border-[#252A33] bg-[#14171C] text-[#F2F4F8] hover:border-[#3D4657]'
          }`}
        >
          <SquareDashedMousePointer className="h-3.5 w-3.5" aria-hidden="true" />
          {drawMode ? 'Done Drawing' : 'Draw Region'}
        </button>
      </div>

      {/* Timeline strip with thumbnails & watermark time bands */}
      <div className="mt-3 rounded-lg border border-[#252A33] bg-[#14171C] p-3">
        <div className="relative h-12 overflow-hidden rounded-md bg-[#0B0D10]">
          {thumbnails.length > 0 && (
            <div className="flex h-full w-full">
              {thumbnails.map((thumb) => (
                <img
                  key={thumb.index}
                  src={thumb.url}
                  alt={`Frame at ${formatDuration(thumb.timestamp)}`}
                  referrerPolicy="no-referrer"
                  className="h-full min-w-0 flex-1 object-cover opacity-70"
                  draggable={false}
                />
              ))}
            </div>
          )}

          {/* Watermark time range indicator tracks */}
          <div className="pointer-events-none absolute inset-x-0 bottom-0 flex flex-col gap-[1px] pb-[2px]">
            {regions
              .filter((r) => r.enabled)
              .slice(0, 4)
              .map((r) => {
                const startPct = r.fullDuration ? 0 : (r.startTime / Math.max(0.1, duration)) * 100;
                const widthPct = r.fullDuration
                  ? 100
                  : Math.max(1.5, ((r.endTime - r.startTime) / Math.max(0.1, duration)) * 100);
                return (
                  <div
                    key={r.id}
                    className={`h-[3px] ${
                      r.id === selectedRegionId ? 'bg-[#E5A032]' : 'bg-[#E5A032]/55'
                    }`}
                    style={{
                      marginLeft: `${clamp(startPct, 0, 98)}%`,
                      width: `${clamp(widthPct, 1, 100 - startPct)}%`,
                    }}
                  />
                );
              })}
          </div>

          {/* Playhead hairline */}
          <div
            className="pointer-events-none absolute top-0 bottom-0 w-[2px] bg-[#E5A032]"
            style={{ left: `${clamp((currentTime / Math.max(0.1, duration)) * 100, 0, 100)}%` }}
          />
        </div>

        <input
          type="range"
          min={0}
          max={duration}
          step={0.05}
          value={currentTime}
          aria-label="Scrub video timeline"
          onChange={(e) => seekTo(Number(e.target.value))}
          className="cf-slider mt-2.5 w-full"
        />
      </div>
    </div>
  );
}
