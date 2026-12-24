import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import type { ChildProcess } from 'child_process';
import type { JobRecord } from '../src/lib/types';

export const DATA_ROOT = path.resolve(os.tmpdir(), 'clearframe-data');
const JOBS_FILE = path.join(DATA_ROOT, 'jobs.json');
const JOB_ID_PATTERN = /^[a-zA-Z0-9_-]{8,64}$/;

const jobs = new Map<string, JobRecord>();
const activeProcesses = new Map<string, Set<ChildProcess>>();
const cancelledJobs = new Set<string>();

function ensureDir(dir: string): void {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

export function initJobStore(): void {
  ensureDir(DATA_ROOT);
  if (!fs.existsSync(JOBS_FILE)) return;

  try {
    const raw = fs.readFileSync(JOBS_FILE, 'utf-8');
    const list = JSON.parse(raw) as JobRecord[];
    if (Array.isArray(list)) {
      for (const item of list) {
        if (item && typeof item.id === 'string' && isValidJobId(item.id)) {
          // Reset jobs that were interrupted mid-flight by a server restart
          if (item.status === 'processing' || item.status === 'detecting' || item.status === 'preparing') {
            item.status = item.metadata ? 'ready' : 'error';
            item.stageLabel = item.metadata ? 'Ready to process' : 'Interrupted by restart';
            item.progress = item.metadata ? 0 : 0;
          }
          jobs.set(item.id, item);
        }
      }
    }
  } catch {
    // Ignore corrupted index and rebuild cleanly
  }
}

let saveTimer: NodeJS.Timeout | null = null;
function schedulePersist(): void {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      ensureDir(DATA_ROOT);
      const serialized = JSON.stringify(Array.from(jobs.values()), null, 2);
      const tmpPath = `${JOBS_FILE}.tmp`;
      fs.writeFileSync(tmpPath, serialized, 'utf-8');
      fs.renameSync(tmpPath, JOBS_FILE);
    } catch {
      // Non-fatal persistence warning
    }
  }, 150);
}

export function isValidJobId(id: string): boolean {
  return JOB_ID_PATTERN.test(id);
}

export function createJobId(): string {
  return `cf_${crypto.randomBytes(8).toString('hex')}`;
}

export function getJobDir(jobId: string): string {
  if (!isValidJobId(jobId)) {
    throw new Error('Invalid job identifier.');
  }
  const resolved = path.resolve(DATA_ROOT, jobId);
  if (!resolved.startsWith(DATA_ROOT + path.sep)) {
    throw new Error('Invalid job path.');
  }
  ensureDir(resolved);
  return resolved;
}

export function resolveInsideJobDir(jobId: string, ...parts: string[]): string {
  const base = getJobDir(jobId);
  const resolved = path.resolve(base, ...parts);
  if (!resolved.startsWith(base + path.sep)) {
    throw new Error('Path escapes job workspace.');
  }
  return resolved;
}

export function upsertJob(job: JobRecord): JobRecord {
  job.updatedAt = new Date().toISOString();
  jobs.set(job.id, job);
  schedulePersist();
  return job;
}

export function updateJob(jobId: string, patch: Partial<JobRecord>): JobRecord | null {
  const existing = jobs.get(jobId);
  if (!existing) return null;
  const updated: JobRecord = {
    ...existing,
    ...patch,
    updatedAt: new Date().toISOString(),
  };
  jobs.set(jobId, updated);
  schedulePersist();
  return updated;
}

export function getJob(jobId: string): JobRecord | null {
  if (!isValidJobId(jobId)) return null;
  return jobs.get(jobId) ?? null;
}

export function listJobs(): JobRecord[] {
  return Array.from(jobs.values()).sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
}

export function registerProcess(jobId: string, proc: ChildProcess): void {
  let set = activeProcesses.get(jobId);
  if (!set) {
    set = new Set();
    activeProcesses.set(jobId, set);
  }
  set.add(proc);
  const cleanup = () => {
    set?.delete(proc);
    if (set && set.size === 0) activeProcesses.delete(jobId);
  };
  proc.once('exit', cleanup);
  proc.once('error', cleanup);
}

export function markCancelled(jobId: string): void {
  cancelledJobs.add(jobId);
  const set = activeProcesses.get(jobId);
  if (set) {
    for (const proc of set) {
      try {
        proc.kill('SIGKILL');
      } catch {
        // Ignore already-exited process
      }
    }
    activeProcesses.delete(jobId);
  }
}

export function clearCancelled(jobId: string): void {
  cancelledJobs.delete(jobId);
}

export function isJobCancelled(jobId: string): boolean {
  return cancelledJobs.has(jobId);
}

export function deleteJob(jobId: string): boolean {
  if (!isValidJobId(jobId)) return false;
  markCancelled(jobId);
  const existed = jobs.delete(jobId);
  try {
    const dir = path.resolve(DATA_ROOT, jobId);
    if (dir.startsWith(DATA_ROOT + path.sep) && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  } catch {
    // Best-effort cleanup
  }
  schedulePersist();
  return existed;
}
