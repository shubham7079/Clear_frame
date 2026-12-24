import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, X } from 'lucide-react';
import { TopBar, type AppView } from './components/TopBar';
import { UploadStage } from './components/UploadStage';
import { VideoStage } from './components/VideoStage';
import { InspectorPanel } from './components/InspectorPanel';
import { CompareStage } from './components/CompareStage';
import { QueueView } from './components/QueueView';
import { FormatsView } from './components/FormatsView';
import {
  cancelJob,
  createSampleJob,
  fetchJob,
  fetchJobs,
  removeJob,
  runAiDetection,
  saveJobRegions,
  startProcessingJob,
  uploadVideoInChunks,
  type UploadProgress,
} from './lib/api';
import type {
  DetectionDensity,
  JobRecord,
  OutputFormat,
  QualityPreset,
  RemovalMethod,
  WatermarkRegion,
} from './lib/types';
import { formatBytes, formatDuration, isSupportedVideoExtension } from './lib/videoMath';

export default function App() {
  const [view, setView] = useState<AppView>('studio');
  const [jobs, setJobs] = useState<JobRecord[]>([]);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [studioMode, setStudioMode] = useState<'edit' | 'compare'>('edit');

  const [uploadProgress, setUploadProgress] = useState<UploadProgress | null>(null);
  const [uploadFilename, setUploadFilename] = useState<string | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [isLoadingSample, setIsLoadingSample] = useState(false);
  const [isDetecting, setIsDetecting] = useState(false);

  const [selectedRegionId, setSelectedRegionId] = useState<string | null>(null);
  const [drawMode, setDrawMode] = useState(false);
  const [detectionDensity, setDetectionDensity] = useState<DetectionDensity>('standard');
  const [removalMethod, setRemovalMethod] = useState<RemovalMethod>('erase');
  const [qualityPreset, setQualityPreset] = useState<QualityPreset>('balanced');
  const [outputFormat, setOutputFormat] = useState<OutputFormat>('mp4');
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const activeJob = jobs.find((j) => j.id === activeJobId) ?? null;
  const latestRegionsRef = useRef<WatermarkRegion[]>([]);
  latestRegionsRef.current = activeJob?.regions ?? [];

  // Load persisted server jobs on mount
  useEffect(() => {
    void fetchJobs()
      .then((list) => {
        setJobs(list);
      })
      .catch(() => {
        // Non-fatal initial load failure
      });
  }, []);

  // Poll jobs whenever any job is preparing, detecting, or processing
  const hasInFlightJobs = jobs.some(
    (j) => j.status === 'preparing' || j.status === 'processing' || j.status === 'detecting'
  );

  useEffect(() => {
    if (!hasInFlightJobs) return;
    const interval = setInterval(() => {
      void fetchJobs()
        .then((list) => {
          setJobs(list);
          // Automatically transition active job to compare stage on completion
          if (activeJobId) {
            const current = list.find((j) => j.id === activeJobId);
            if (current && current.status === 'completed' && current.outputUrl) {
              setStudioMode('compare');
            }
          }
        })
        .catch(() => {});
    }, 900);
    return () => clearInterval(interval);
  }, [hasInFlightJobs, activeJobId]);

  const upsertLocalJob = useCallback((updated: JobRecord) => {
    setJobs((prev) => {
      const idx = prev.findIndex((j) => j.id === updated.id);
      if (idx === -1) return [updated, ...prev];
      const copy = [...prev];
      copy[idx] = updated;
      return copy;
    });
  }, []);

  const syncJobSettings = (job: JobRecord) => {
    setRemovalMethod(
      job.removalMethod === 'alpha' || job.removalMethod === 'crop'
        ? job.removalMethod
        : 'erase'
    );
    setQualityPreset(job.qualityPreset);
    setOutputFormat('mp4');
    setSelectedRegionId(job.regions[0]?.id ?? null);
    setStudioMode(job.status === 'completed' && job.outputUrl ? 'compare' : 'edit');
    setDrawMode(false);
  };

  const handleSelectFile = async (file: File) => {
    setErrorBanner(null);
    if (!isSupportedVideoExtension(file.name, file.type)) {
      setErrorBanner(
        'That file type is not a supported video format. Choose MP4, MOV, MKV, AVI, WebM, FLV, WMV, MTS, or another video container.'
      );
      return;
    }

    setIsUploading(true);
    setUploadFilename(file.name);
    setUploadProgress({
      loadedBytes: 0,
      totalBytes: file.size,
      percent: 0,
      chunkIndex: 1,
      totalChunks: Math.max(1, Math.ceil(file.size / (5 * 1024 * 1024))),
    });
    setView('studio');

    try {
      const job = await uploadVideoInChunks(file, (info) => {
        setUploadProgress(info);
      });
      upsertLocalJob(job);
      setActiveJobId(job.id);
      syncJobSettings(job);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Video upload failed.');
    } finally {
      setIsUploading(false);
      setUploadProgress(null);
      setUploadFilename(null);
    }
  };

  const handleTrySample = async () => {
    setErrorBanner(null);
    setIsLoadingSample(true);
    setView('studio');
    try {
      const job = await createSampleJob();
      upsertLocalJob(job);
      setActiveJobId(job.id);
      syncJobSettings(job);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Could not create sample video.');
    } finally {
      setIsLoadingSample(false);
    }
  };

  const handleNewVideo = () => {
    setErrorBanner(null);
    setActiveJobId(null);
    setSelectedRegionId(null);
    setDrawMode(false);
    setStudioMode('edit');
    setView('studio');
  };

  const handleDetectWatermarks = async () => {
    if (!activeJob) return;
    setErrorBanner(null);
    setIsDetecting(true);
    try {
      const { job, detectedCount } = await runAiDetection(activeJob.id, detectionDensity);
      upsertLocalJob(job);
      if (detectedCount > 0) {
        setSelectedRegionId(job.regions[0]?.id ?? null);
      }
    } catch (err) {
      const refreshed = await fetchJob(activeJob.id).catch(() => null);
      if (refreshed) upsertLocalJob(refreshed);
      setErrorBanner(
        err instanceof Error
          ? err.message
          : 'AI watermark detection failed. You can still draw regions manually.'
      );
    } finally {
      setIsDetecting(false);
    }
  };

  const handleUpdateRegion = (
    id: string,
    patch: Partial<WatermarkRegion>,
    commit = false
  ) => {
    if (!activeJob) return;
    const nextRegions = activeJob.regions.map((r) =>
      r.id === id ? { ...r, ...patch } : r
    );
    upsertLocalJob({ ...activeJob, regions: nextRegions });
    if (commit) {
      void saveJobRegions(activeJob.id, nextRegions).catch(() => {});
    }
  };

  const handleCommitRegions = () => {
    if (!activeJob) return;
    void saveJobRegions(activeJob.id, latestRegionsRef.current).catch(() => {});
  };

  const handleCreateRegion = (
    rect: { x: number; y: number; w: number; h: number },
    _timestamp: number
  ) => {
    if (!activeJob || !activeJob.metadata) return;
    const newRegion: WatermarkRegion = {
      id: `manual_${Date.now()}`,
      label: `Watermark ${activeJob.regions.length + 1}`,
      category: 'logo',
      ...rect,
      startTime: 0,
      endTime: activeJob.metadata.duration,
      fullDuration: true,
      enabled: true,
      source: 'manual',
    };
    const nextRegions = [...activeJob.regions, newRegion];
    upsertLocalJob({ ...activeJob, regions: nextRegions });
    setSelectedRegionId(newRegion.id);
    void saveJobRegions(activeJob.id, nextRegions).catch(() => {});
  };

  const handleDeleteRegion = (id: string) => {
    if (!activeJob) return;
    const nextRegions = activeJob.regions.filter((r) => r.id !== id);
    upsertLocalJob({ ...activeJob, regions: nextRegions });
    if (selectedRegionId === id) {
      setSelectedRegionId(nextRegions[0]?.id ?? null);
    }
    void saveJobRegions(activeJob.id, nextRegions).catch(() => {});
  };

  const handleStartProcessing = async () => {
    if (!activeJob) return;
    setErrorBanner(null);
    try {
      const updated = await startProcessingJob(activeJob.id, {
        regions: activeJob.regions,
        removalMethod,
        qualityPreset,
        outputFormat,
      });
      upsertLocalJob(updated);
      setStudioMode('edit');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to start processing.');
    }
  };

  const handleCancelJob = async (jobId: string) => {
    try {
      const updated = await cancelJob(jobId);
      upsertLocalJob(updated);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Could not cancel job.');
    }
  };

  const handleDeleteJob = async (jobId: string) => {
    try {
      await removeJob(jobId);
      setJobs((prev) => prev.filter((j) => j.id !== jobId));
      if (activeJobId === jobId) {
        setActiveJobId(null);
        setSelectedRegionId(null);
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Could not delete job.');
    }
  };

  const handleOpenJobFromQueue = (job: JobRecord) => {
    setErrorBanner(null);
    setActiveJobId(job.id);
    syncJobSettings(job);
    setView('studio');
  };

  const activeInFlightCount = jobs.filter(
    (j) => j.status === 'processing' || j.status === 'detecting' || j.status === 'preparing'
  ).length;

  return (
    <div className="flex min-h-screen flex-col bg-[#0D0F12] text-[#F2F4F8]">
      <TopBar
        activeView={view}
        activeJobCount={activeInFlightCount}
        onNavigate={setView}
        onNewVideo={handleNewVideo}
      />

      {/* Global actionable error banner */}
      {errorBanner && (
        <div
          role="alert"
          className="mx-auto mt-4 w-full max-w-[1440px] px-4 sm:px-6"
        >
          <div className="flex items-start justify-between gap-3 rounded-lg border border-[#EF4444]/40 bg-[#EF4444]/10 px-4 py-3 text-sm text-[#FCA5A5]">
            <div className="flex items-start gap-2.5">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#EF4444]" aria-hidden="true" />
              <span>{errorBanner}</span>
            </div>
            <button
              type="button"
              onClick={() => setErrorBanner(null)}
              aria-label="Dismiss error message"
              className="text-[#FCA5A5] hover:text-white cursor-pointer shrink-0"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      {view === 'queue' && (
        <QueueView
          jobs={jobs}
          onOpenJob={handleOpenJobFromQueue}
          onCancelJob={(id) => void handleCancelJob(id)}
          onDeleteJob={(id) => void handleDeleteJob(id)}
          onNewVideo={handleNewVideo}
        />
      )}

      {view === 'formats' && <FormatsView />}

      {view === 'studio' && (
        <>
          {!activeJob || activeJob.status === 'uploading' || activeJob.status === 'preparing' ? (
            <UploadStage
              isUploading={isUploading}
              isPreparing={activeJob?.status === 'preparing'}
              uploadProgress={uploadProgress}
              uploadFilename={uploadFilename}
              preparingLabel={activeJob?.stageLabel ?? null}
              preparingProgress={activeJob?.progress ?? 0}
              isLoadingSample={isLoadingSample}
              onSelectFile={(f) => void handleSelectFile(f)}
              onTrySample={() => void handleTrySample()}
              onOpenFormats={() => setView('formats')}
            />
          ) : studioMode === 'compare' && activeJob.status === 'completed' && activeJob.outputUrl ? (
            <CompareStage
              job={activeJob}
              onEditAgain={() => setStudioMode('edit')}
              onNewVideo={handleNewVideo}
            />
          ) : (
            <main className="mx-auto flex w-full max-w-[1600px] flex-1 flex-col px-4 py-5 sm:px-6">
              {/* Quiet metadata header row */}
              <div className="mb-4 flex flex-wrap items-baseline justify-between gap-3 border-b border-[#252A33] pb-3.5">
                <div className="min-w-0">
                  <h1 className="truncate text-lg font-semibold text-[#F2F4F8]">
                    {activeJob.originalName}
                  </h1>
                  {activeJob.metadata && (
                    <p className="mt-0.5 font-mono text-xs text-[#9AA2B1] tabular-nums">
                      {activeJob.metadata.width} × {activeJob.metadata.height}
                      <span aria-hidden="true"> · </span>
                      {formatDuration(activeJob.metadata.duration)}
                      <span aria-hidden="true"> · </span>
                      {activeJob.metadata.fps} fps
                      <span aria-hidden="true"> · </span>
                      {activeJob.metadata.codec.toUpperCase()}
                      <span aria-hidden="true"> · </span>
                      {formatBytes(activeJob.metadata.sizeBytes)}
                      {activeJob.metadata.needsProxy ? (
                        <>
                          <span aria-hidden="true"> · </span>
                          <span className="text-[#E5A032]">Proxy preview</span>
                        </>
                      ) : null}
                    </p>
                  )}
                </div>

                {activeJob.status === 'completed' && activeJob.outputUrl && (
                  <button
                    type="button"
                    onClick={() => setStudioMode('compare')}
                    className="text-xs font-medium text-[#E5A032] hover:text-[#F0AE42] underline underline-offset-4 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    View latest export
                  </button>
                )}
              </div>

              {activeJob.status === 'error' && activeJob.error && (
                <div className="mb-4 rounded-lg border border-[#EF4444]/40 bg-[#EF4444]/10 px-4 py-3 text-sm text-[#FCA5A5]">
                  {activeJob.error}
                </div>
              )}

              {/* Main 2-column workstation */}
              {activeJob.previewUrl && activeJob.metadata ? (
                <div className="flex flex-1 flex-col gap-5 lg:flex-row lg:items-start">
                  <VideoStage
                    previewUrl={activeJob.previewUrl}
                    metadata={activeJob.metadata}
                    regions={activeJob.regions}
                    selectedRegionId={selectedRegionId}
                    thumbnails={activeJob.thumbnails}
                    drawMode={drawMode}
                    onToggleDrawMode={setDrawMode}
                    onSelectRegion={setSelectedRegionId}
                    onUpdateRegion={(id, patch) => handleUpdateRegion(id, patch, false)}
                    onCreateRegion={handleCreateRegion}
                    onCommitRegions={handleCommitRegions}
                  />

                  <InspectorPanel
                    job={activeJob}
                    selectedRegionId={selectedRegionId}
                    detectionDensity={detectionDensity}
                    removalMethod={removalMethod}
                    qualityPreset={qualityPreset}
                    outputFormat={outputFormat}
                    isDetecting={isDetecting || activeJob.status === 'detecting'}
                    isProcessing={activeJob.status === 'processing'}
                    onChangeDensity={setDetectionDensity}
                    onDetectWatermarks={() => void handleDetectWatermarks()}
                    onSelectRegion={setSelectedRegionId}
                    onUpdateRegion={handleUpdateRegion}
                    onDeleteRegion={handleDeleteRegion}
                    onStartDraw={() => setDrawMode(true)}
                    onChangeMethod={setRemovalMethod}
                    onChangeQuality={setQualityPreset}
                    onChangeFormat={setOutputFormat}
                    onStartProcessing={() => void handleStartProcessing()}
                    onCancelJob={() => void handleCancelJob(activeJob.id)}
                  />
                </div>
              ) : (
                <div className="rounded-xl border border-[#252A33] bg-[#14171C] p-10 text-center">
                  <p className="text-sm text-[#9AA2B1]">
                    {activeJob.stageLabel || 'Video preview is unavailable.'}
                  </p>
                </div>
              )}
            </main>
          )}
        </>
      )}
    </div>
  );
}
