import { ScanSearch, Trash2, Eye, EyeOff, Plus, Loader2, X } from 'lucide-react';
import type {
  DetectionDensity,
  JobRecord,
  OutputFormat,
  QualityPreset,
  RemovalMethod,
  WatermarkRegion,
} from '../lib/types';
import { formatDuration } from '../lib/videoMath';

interface InspectorPanelProps {
  job: JobRecord;
  selectedRegionId: string | null;
  detectionDensity: DetectionDensity;
  removalMethod: RemovalMethod;
  qualityPreset: QualityPreset;
  outputFormat: OutputFormat;
  isDetecting: boolean;
  isProcessing: boolean;
  onChangeDensity: (d: DetectionDensity) => void;
  onDetectWatermarks: () => void;
  onSelectRegion: (id: string) => void;
  onUpdateRegion: (id: string, patch: Partial<WatermarkRegion>, commit?: boolean) => void;
  onDeleteRegion: (id: string) => void;
  onStartDraw: () => void;
  onChangeMethod: (m: RemovalMethod) => void;
  onChangeQuality: (q: QualityPreset) => void;
  onChangeFormat: (f: OutputFormat) => void;
  onStartProcessing: () => void;
  onCancelJob: () => void;
}

const REMOVAL_OPTIONS: Array<{ value: RemovalMethod; label: string; hint: string }> = [
  {
    value: 'erase',
    label: 'Erase',
    hint: 'Unblends translucent layers and erases only the exact watermark pixels — no box blur.',
  },
  {
    value: 'alpha',
    label: 'Unblend',
    hint: 'Pure transparency removal for ghost logos and semi-transparent stamps, restoring sharp background detail.',
  },
  {
    value: 'crop',
    label: 'Crop',
    hint: 'Trims the narrowest outer border containing edge watermarks with Lanczos scaling.',
  },
];

export function InspectorPanel({
  job,
  selectedRegionId,
  detectionDensity,
  removalMethod,
  qualityPreset,
  outputFormat,
  isDetecting,
  isProcessing,
  onChangeDensity,
  onDetectWatermarks,
  onSelectRegion,
  onUpdateRegion,
  onDeleteRegion,
  onStartDraw,
  onChangeMethod,
  onChangeQuality,
  onChangeFormat,
  onStartProcessing,
  onCancelJob,
}: InspectorPanelProps) {
  const duration = job.metadata?.duration || 1;
  const activeCount = job.regions.filter((r) => r.enabled).length;
  const isLongVideo = duration > 69;

  return (
    <aside className="flex w-full flex-col rounded-xl border border-[#252A33] bg-[#14171C] lg:w-[344px] lg:shrink-0">
      <div className="flex-1 divide-y divide-[#252A33] overflow-y-auto">
        {/* Section 1: AI Auto-Detect */}
        <section className="p-4">
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="text-sm font-semibold text-[#F2F4F8]">AI Detection</h2>
            <span className="font-mono text-[11px] text-[#6C7586] tabular-nums">
              {detectionDensity === 'quick'
                ? '4 frames'
                : detectionDensity === 'thorough'
                  ? '10 frames'
                  : '6 frames'}
            </span>
          </div>

          <div className="mt-3 grid grid-cols-3 gap-1 rounded-md bg-[#0D0F12] p-1">
            {([
              ['quick', 'Quick'],
              ['standard', 'Standard'],
              ['thorough', 'Thorough'],
            ] as const).map(([val, label]) => (
              <button
                key={val}
                type="button"
                disabled={isDetecting || isProcessing}
                onClick={() => onChangeDensity(val)}
                className={`rounded py-1.5 text-xs font-medium cursor-pointer transition-colors disabled:opacity-50 ${
                  detectionDensity === val
                    ? 'bg-[#222732] text-[#F2F4F8]'
                    : 'text-[#9AA2B1] hover:text-[#F2F4F8]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <button
            type="button"
            disabled={isDetecting || isProcessing}
            onClick={onDetectWatermarks}
            className="mt-3 inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-md border border-[#323A49] bg-[#1C212A] px-4 text-sm font-medium text-[#F2F4F8] hover:border-[#E5A032]/70 hover:text-[#E5A032] cursor-pointer transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
          >
            {isDetecting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin text-[#E5A032]" aria-hidden="true" />
                Scanning frames…
              </>
            ) : (
              <>
                <ScanSearch className="h-4 w-4 text-[#E5A032]" aria-hidden="true" />
                Detect Watermarks
              </>
            )}
          </button>
        </section>

        {/* Section 2: Watermark Regions */}
        <section className="p-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-[#F2F4F8]">
              Regions ({activeCount}/{job.regions.length})
            </h2>
            <button
              type="button"
              disabled={isProcessing}
              onClick={onStartDraw}
              className="inline-flex items-center gap-1 text-xs font-medium text-[#E5A032] hover:text-[#F0AE42] cursor-pointer disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Add Box
            </button>
          </div>

          {job.regions.length === 0 ? (
            <p className="mt-3 text-xs leading-relaxed text-[#6C7586]">
              No watermark regions yet. Run AI Detection above or click Draw Region to mark an
              overlay directly on the video.
            </p>
          ) : (
            <div className="mt-3 space-y-2">
              {job.regions.map((region) => {
                const isSelected = region.id === selectedRegionId;
                return (
                  <div
                    key={region.id}
                    onClick={() => onSelectRegion(region.id)}
                    className={`rounded-md border p-2.5 transition-colors cursor-pointer ${
                      isSelected
                        ? 'border-[#E5A032]/75 bg-[#1B1F27]'
                        : 'border-[#252A33] bg-[#101217] hover:border-[#343C4B]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        aria-label={`${region.enabled ? 'Disable' : 'Enable'} region ${region.label}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onUpdateRegion(region.id, { enabled: !region.enabled }, true);
                        }}
                        className="text-[#9AA2B1] hover:text-[#F2F4F8] cursor-pointer shrink-0"
                      >
                        {region.enabled ? (
                          <Eye className="h-3.5 w-3.5 text-[#E5A032]" aria-hidden="true" />
                        ) : (
                          <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                      </button>

                      <input
                        type="text"
                        value={region.label}
                        aria-label="Watermark region label"
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) =>
                          onUpdateRegion(region.id, { label: e.target.value }, false)
                        }
                        onBlur={() => onUpdateRegion(region.id, {}, true)}
                        className={`min-w-0 flex-1 bg-transparent text-xs font-medium outline-none ${
                          region.enabled ? 'text-[#F2F4F8]' : 'text-[#6C7586] line-through'
                        }`}
                      />

                      <button
                        type="button"
                        aria-label={`Delete region ${region.label}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteRegion(region.id);
                        }}
                        className="text-[#6C7586] hover:text-[#EF4444] cursor-pointer shrink-0"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>

                    <div className="mt-1.5 flex items-center justify-between text-[11px] text-[#6C7586]">
                      <span className="capitalize">
                        {region.source === 'ai' ? 'AI' : 'Manual'}
                        {region.confidence != null ? (
                          <>
                            <span aria-hidden="true"> · </span>
                            <span className="font-mono tabular-nums">
                              {Math.round(region.confidence * 100)}%
                            </span>
                          </>
                        ) : null}
                      </span>
                      <span className="font-mono tabular-nums">
                        {region.fullDuration
                          ? 'Full video'
                          : `${formatDuration(region.startTime)}–${formatDuration(region.endTime)}`}
                      </span>
                    </div>

                    {isSelected && (
                      <div
                        onClick={(e) => e.stopPropagation()}
                        className="mt-2.5 border-t border-[#252A33] pt-2.5"
                      >
                        <label className="flex items-center gap-2 text-xs text-[#9AA2B1] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={region.fullDuration}
                            onChange={(e) =>
                              onUpdateRegion(
                                region.id,
                                {
                                  fullDuration: e.target.checked,
                                  startTime: e.target.checked ? 0 : region.startTime,
                                  endTime: e.target.checked ? duration : region.endTime,
                                },
                                true
                              )
                            }
                            className="accent-[#E5A032]"
                          />
                          Apply across entire video
                        </label>

                        {!region.fullDuration && (
                          <div className="mt-2 grid grid-cols-2 gap-2">
                            <label className="block">
                              <span className="text-[11px] text-[#6C7586]">Start (s)</span>
                              <input
                                type="number"
                                min={0}
                                max={Math.max(0, region.endTime - 0.1)}
                                step={0.1}
                                value={region.startTime}
                                onChange={(e) =>
                                  onUpdateRegion(
                                    region.id,
                                    { startTime: Math.max(0, Number(e.target.value) || 0) },
                                    true
                                  )
                                }
                                className="mt-1 w-full rounded border border-[#2A313E] bg-[#0D0F12] px-2 py-1 font-mono text-xs text-[#F2F4F8] tabular-nums"
                              />
                            </label>
                            <label className="block">
                              <span className="text-[11px] text-[#6C7586]">End (s)</span>
                              <input
                                type="number"
                                min={region.startTime + 0.1}
                                max={duration}
                                step={0.1}
                                value={region.endTime}
                                onChange={(e) =>
                                  onUpdateRegion(
                                    region.id,
                                    {
                                      endTime: Math.min(
                                        duration,
                                        Math.max(region.startTime + 0.1, Number(e.target.value) || duration)
                                      ),
                                    },
                                    true
                                  )
                                }
                                className="mt-1 w-full rounded border border-[#2A313E] bg-[#0D0F12] px-2 py-1 font-mono text-xs text-[#F2F4F8] tabular-nums"
                              />
                            </label>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Section 3: Removal Method & Export Settings */}
        <section className="p-4 space-y-4">
          <div>
            <h2 className="text-sm font-semibold text-[#F2F4F8]">Removal Method</h2>
            <div className="mt-2.5 grid grid-cols-3 gap-1.5">
              {REMOVAL_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  disabled={isProcessing}
                  onClick={() => onChangeMethod(opt.value)}
                  className={`rounded-md border px-2 py-2 text-center text-xs font-medium cursor-pointer transition-colors disabled:opacity-50 whitespace-nowrap ${
                    removalMethod === opt.value
                      ? 'border-[#E5A032] bg-[#E5A032]/12 text-[#F2F4F8]'
                      : 'border-[#252A33] bg-[#0D0F12] text-[#9AA2B1] hover:border-[#394252] hover:text-[#F2F4F8]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <p className="mt-2 text-xs text-[#6C7586]">
              {REMOVAL_OPTIONS.find((o) => o.value === removalMethod)?.hint}
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="block">
              <span className="text-xs font-medium text-[#9AA2B1]">Output Format</span>
              <div className="mt-1.5 flex h-9 w-full items-center rounded-md border border-[#252A33] bg-[#0D0F12] px-2.5 font-mono text-xs text-[#F2F4F8]">
                MP4 (H.264)
              </div>
            </div>

            <label className="block">
              <span className="text-xs font-medium text-[#9AA2B1]">Efficiency</span>
              <select
                value={qualityPreset}
                disabled={isProcessing}
                onChange={(e) => onChangeQuality(e.target.value as QualityPreset)}
                className="mt-1.5 h-9 w-full rounded-md border border-[#252A33] bg-[#0D0F12] px-2.5 text-xs text-[#F2F4F8] cursor-pointer"
              >
                <option value="fast">Fast Draft</option>
                <option value="balanced">Balanced</option>
                <option value="quality">High Quality</option>
              </select>
            </label>
          </div>

          {isLongVideo && (
            <p className="text-xs leading-relaxed text-[#9AA2B1]">
              Long-video mode active: processed in 60-second segments and concatenated with
              synced audio.
            </p>
          )}
        </section>
      </div>

      {/* Bottom primary action / live progress */}
      <div className="border-t border-[#252A33] p-4">
        {isProcessing ? (
          <div>
            <div className="flex items-baseline justify-between gap-2">
              <span className="truncate text-xs font-medium text-[#F2F4F8]">
                {job.stageLabel}
              </span>
              <span className="font-mono text-xs text-[#E5A032] tabular-nums">
                {job.progress}%
              </span>
            </div>
            <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[#252A33]">
              <div
                className="h-full bg-[#E5A032] transition-[width] duration-200"
                style={{ width: `${Math.max(3, job.progress)}%` }}
              />
            </div>
            <div className="mt-2.5 flex items-center justify-between gap-2">
              <span className="font-mono text-[11px] text-[#6C7586] tabular-nums">
                {job.segmentInfo && job.segmentInfo.total > 1
                  ? `Segment ${job.segmentInfo.index}/${job.segmentInfo.total}`
                  : 'Single pass'}
                {job.processingSpeed ? ` · ${job.processingSpeed}` : ''}
              </span>
              <button
                type="button"
                onClick={onCancelJob}
                className="inline-flex items-center gap-1 text-xs font-medium text-[#9AA2B1] hover:text-[#EF4444] cursor-pointer"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            disabled={activeCount === 0 || isDetecting}
            onClick={onStartProcessing}
            className="inline-flex min-h-[44px] w-full items-center justify-center rounded-md bg-[#E5A032] px-4 text-sm font-semibold text-[#0D0F12] hover:bg-[#F0AE42] cursor-pointer transition-colors disabled:opacity-45 disabled:cursor-not-allowed"
          >
            {activeCount > 0
              ? `Remove Watermarks (${activeCount})`
              : 'Add a Region to Start'}
          </button>
        )}
      </div>
    </aside>
  );
}
