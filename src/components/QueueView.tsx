import { Download, Trash2, X, ExternalLink } from 'lucide-react';
import type { JobRecord } from '../lib/types';
import { formatBytes, formatDuration } from '../lib/videoMath';

interface QueueViewProps {
  jobs: JobRecord[];
  onOpenJob: (job: JobRecord) => void;
  onCancelJob: (jobId: string) => void;
  onDeleteJob: (jobId: string) => void;
  onNewVideo: () => void;
}

function getStatusColor(status: JobRecord['status']): string {
  switch (status) {
    case 'completed':
      return 'text-[#22C55E]';
    case 'processing':
    case 'detecting':
    case 'preparing':
    case 'uploading':
      return 'text-[#E5A032]';
    case 'error':
      return 'text-[#EF4444]';
    default:
      return 'text-[#9AA2B1]';
  }
}

function getStatusLabel(job: JobRecord): string {
  switch (job.status) {
    case 'completed':
      return 'Completed';
    case 'processing':
      return `Processing ${job.progress}%`;
    case 'detecting':
      return 'Scanning';
    case 'preparing':
      return 'Preparing';
    case 'uploading':
      return `Uploading ${job.progress}%`;
    case 'cancelled':
      return 'Cancelled';
    case 'error':
      return 'Failed';
    default:
      return 'Ready';
  }
}

export function QueueView({
  jobs,
  onOpenJob,
  onCancelJob,
  onDeleteJob,
  onNewVideo,
}: QueueViewProps) {
  return (
    <main className="mx-auto w-full max-w-[1280px] flex-1 px-4 py-8 sm:px-6 sm:py-10">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#252A33] pb-5">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#F2F4F8]">
            Processing Queue
          </h1>
          <p className="mt-1 text-sm text-[#9AA2B1]">
            Monitor active long-video jobs, reopen finished comparisons, or download clean exports.
          </p>
        </div>

        <button
          type="button"
          onClick={onNewVideo}
          className="rounded-md bg-[#E5A032] px-4 py-2 text-sm font-semibold text-[#0D0F12] hover:bg-[#F0AE42] cursor-pointer transition-colors whitespace-nowrap shrink-0"
        >
          Add Video
        </button>
      </div>

      {jobs.length === 0 ? (
        <div className="mt-10 rounded-xl border border-[#252A33] bg-[#14171C] p-12 text-center">
          <p className="text-base font-medium text-[#F2F4F8]">No videos in queue yet</p>
          <p className="mt-1.5 text-sm text-[#9AA2B1]">
            Upload any video or load the sample clip to start removing watermarks.
          </p>
          <button
            type="button"
            onClick={onNewVideo}
            className="mt-5 rounded-md bg-[#E5A032] px-4 py-2 text-sm font-semibold text-[#0D0F12] hover:bg-[#F0AE42] cursor-pointer"
          >
            Go to Studio
          </button>
        </div>
      ) : (
        <div className="mt-6 overflow-x-auto rounded-xl border border-[#252A33] bg-[#14171C]">
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead>
              <tr className="border-b border-[#252A33] text-xs text-[#6C7586]">
                <th className="px-4 py-3 font-medium">File</th>
                <th className="px-4 py-3 font-medium">Format</th>
                <th className="px-4 py-3 font-medium">Duration</th>
                <th className="px-4 py-3 font-medium">Regions</th>
                <th className="px-4 py-3 font-medium">Size</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#252A33]">
              {jobs.map((job) => {
                const isRunning =
                  job.status === 'processing' ||
                  job.status === 'detecting' ||
                  job.status === 'preparing';
                const enabledRegions = job.regions.filter((r) => r.enabled).length;

                return (
                  <tr
                    key={job.id}
                    className="hover:bg-[#191D24] transition-colors"
                  >
                    <td className="max-w-[260px] px-4 py-3.5">
                      <button
                        type="button"
                        onClick={() => onOpenJob(job)}
                        className="truncate font-medium text-[#F2F4F8] hover:text-[#E5A032] cursor-pointer text-left block max-w-full"
                      >
                        {job.originalName}
                      </button>
                    </td>
                    <td className="px-4 py-3.5 font-mono text-xs text-[#9AA2B1]">
                      {job.extension.replace('.', '').toUpperCase()}
                    </td>
                    <td className="px-4 py-3.5 font-mono text-xs text-[#9AA2B1] tabular-nums">
                      {job.metadata ? formatDuration(job.metadata.duration) : '—'}
                    </td>
                    <td className="px-4 py-3.5 font-mono text-xs text-[#9AA2B1] tabular-nums">
                      {enabledRegions}
                    </td>
                    <td className="px-4 py-3.5 font-mono text-xs text-[#9AA2B1] tabular-nums">
                      {formatBytes(job.outputSizeBytes ?? job.sizeBytes)}
                    </td>
                    <td className={`px-4 py-3.5 text-xs font-medium tabular-nums ${getStatusColor(job.status)}`}>
                      {getStatusLabel(job)}
                    </td>
                    <td className="px-4 py-3.5">
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => onOpenJob(job)}
                          aria-label={`Open ${job.originalName}`}
                          className="inline-flex h-8 items-center gap-1 rounded border border-[#252A33] px-2.5 text-xs text-[#F2F4F8] hover:border-[#3D4657] cursor-pointer"
                        >
                          <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                          Open
                        </button>

                        {job.status === 'completed' && job.outputUrl && (
                          <a
                            href={`${job.outputUrl}?download=1`}
                            download={job.outputFilename || 'clean.mp4'}
                            aria-label={`Download ${job.outputFilename || job.originalName}`}
                            className="inline-flex h-8 w-8 items-center justify-center rounded border border-[#252A33] text-[#E5A032] hover:border-[#E5A032]"
                          >
                            <Download className="h-3.5 w-3.5" aria-hidden="true" />
                          </a>
                        )}

                        {isRunning && (
                          <button
                            type="button"
                            onClick={() => onCancelJob(job.id)}
                            aria-label={`Cancel ${job.originalName}`}
                            className="inline-flex h-8 w-8 items-center justify-center rounded border border-[#252A33] text-[#9AA2B1] hover:text-[#EF4444] cursor-pointer"
                          >
                            <X className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => onDeleteJob(job.id)}
                          aria-label={`Delete ${job.originalName}`}
                          className="inline-flex h-8 w-8 items-center justify-center rounded border border-[#252A33] text-[#6C7586] hover:text-[#EF4444] cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </main>
  );
}
