import type {
  DetectionDensity,
  JobRecord,
  ProcessOptionsPayload,
  WatermarkRegion,
} from './types';

const CHUNK_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB chunks for reliable long-video uploads

async function readJsonOrThrow<T>(res: Response): Promise<T> {
  let payload: Record<string, unknown> | null = null;
  try {
    payload = (await res.json()) as Record<string, unknown>;
  } catch {
    payload = null;
  }
  if (!res.ok) {
    const message =
      (payload && typeof payload.error === 'string' && payload.error) ||
      `Request failed (${res.status})`;
    throw new Error(message);
  }
  return payload as T;
}

export async function fetchJobs(): Promise<JobRecord[]> {
  const res = await fetch('/api/jobs');
  const data = await readJsonOrThrow<{ jobs: JobRecord[] }>(res);
  return data.jobs;
}

export async function fetchJob(jobId: string): Promise<JobRecord> {
  const res = await fetch(`/api/jobs/${encodeURIComponent(jobId)}`);
  const data = await readJsonOrThrow<{ job: JobRecord }>(res);
  return data.job;
}

export interface UploadProgress {
  loadedBytes: number;
  totalBytes: number;
  percent: number;
  chunkIndex: number;
  totalChunks: number;
}

export async function uploadVideoInChunks(
  file: File,
  onProgress: (info: UploadProgress) => void,
  signal?: AbortSignal
): Promise<JobRecord> {
  const initRes = await fetch('/api/upload/init', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      filename: file.name,
      sizeBytes: file.size,
      mimeType: file.type,
    }),
    signal,
  });
  const { job } = await readJsonOrThrow<{ job: JobRecord }>(initRes);

  const totalChunks = Math.max(1, Math.ceil(file.size / CHUNK_SIZE_BYTES));
  let loaded = 0;

  for (let i = 0; i < totalChunks; i++) {
    const start = i * CHUNK_SIZE_BYTES;
    const end = Math.min(file.size, start + CHUNK_SIZE_BYTES);
    const slice = file.slice(start, end);
    const buffer = await slice.arrayBuffer();

    const chunkRes = await fetch(
      `/api/upload/${encodeURIComponent(job.id)}/chunk?index=${i}`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: buffer,
        signal,
      }
    );
    await readJsonOrThrow<{ bytesReceived: number; progress: number }>(chunkRes);
    loaded = end;
    onProgress({
      loadedBytes: loaded,
      totalBytes: file.size,
      percent: Math.min(100, Math.round((loaded / Math.max(1, file.size)) * 100)),
      chunkIndex: i + 1,
      totalChunks,
    });
  }

  const completeRes = await fetch(`/api/upload/${encodeURIComponent(job.id)}/complete`, {
    method: 'POST',
    signal,
  });
  const completeData = await readJsonOrThrow<{ job: JobRecord }>(completeRes);
  return completeData.job;
}

export async function createSampleJob(): Promise<JobRecord> {
  const res = await fetch('/api/sample', { method: 'POST' });
  const data = await readJsonOrThrow<{ job: JobRecord }>(res);
  return data.job;
}

export async function runAiDetection(
  jobId: string,
  density: DetectionDensity
): Promise<{ job: JobRecord; detectedCount: number }> {
  const res = await fetch(`/api/jobs/${encodeURIComponent(jobId)}/detect`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ density }),
  });
  return readJsonOrThrow<{ job: JobRecord; detectedCount: number }>(res);
}

export async function saveJobRegions(
  jobId: string,
  regions: WatermarkRegion[]
): Promise<JobRecord> {
  const res = await fetch(`/api/jobs/${encodeURIComponent(jobId)}/regions`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ regions }),
  });
  const data = await readJsonOrThrow<{ job: JobRecord }>(res);
  return data.job;
}

export async function startProcessingJob(
  jobId: string,
  options: ProcessOptionsPayload
): Promise<JobRecord> {
  const res = await fetch(`/api/jobs/${encodeURIComponent(jobId)}/process`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(options),
  });
  const data = await readJsonOrThrow<{ job: JobRecord }>(res);
  return data.job;
}

export async function cancelJob(jobId: string): Promise<JobRecord> {
  const res = await fetch(`/api/jobs/${encodeURIComponent(jobId)}/cancel`, {
    method: 'POST',
  });
  const data = await readJsonOrThrow<{ job: JobRecord }>(res);
  return data.job;
}

export async function removeJob(jobId: string): Promise<void> {
  const res = await fetch(`/api/jobs/${encodeURIComponent(jobId)}`, {
    method: 'DELETE',
  });
  await readJsonOrThrow<{ deleted: boolean }>(res);
}
