export type RemovalMethod = 'erase' | 'alpha' | 'crop';
export type QualityPreset = 'fast' | 'balanced' | 'quality';
export type OutputFormat = 'mp4' | 'webm' | 'mov' | 'mkv' | 'avi';
export type DetectionDensity = 'quick' | 'standard' | 'thorough';

export type WatermarkCategory =
  | 'logo'
  | 'text'
  | 'timestamp'
  | 'banner'
  | 'ticker'
  | 'other';

export interface WatermarkRegion {
  id: string;
  label: string;
  category: WatermarkCategory;
  /** Normalized coordinates relative to video dimensions (0..1) */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Time window in seconds */
  startTime: number;
  endTime: number;
  /** Apply across entire video duration regardless of individual detections */
  fullDuration: boolean;
  enabled: boolean;
  source: 'ai' | 'manual';
  confidence?: number;
  occurrences?: number;
}

export interface VideoMetadata {
  width: number;
  height: number;
  duration: number;
  fps: number;
  codec: string;
  audioCodec: string | null;
  hasAudio: boolean;
  bitrate: number;
  sizeBytes: number;
  container: string;
  extension: string;
  needsProxy: boolean;
}

export interface FrameThumbnail {
  index: number;
  timestamp: number;
  url: string;
}

export type JobStatus =
  | 'uploading'
  | 'preparing'
  | 'ready'
  | 'detecting'
  | 'processing'
  | 'completed'
  | 'cancelled'
  | 'error';

export interface ProcessingSegmentInfo {
  index: number;
  total: number;
  startTime: number;
  endTime: number;
}

export interface JobRecord {
  id: string;
  originalName: string;
  extension: string;
  sizeBytes: number;
  status: JobStatus;
  stageLabel: string;
  progress: number;
  error: string | null;
  createdAt: string;
  updatedAt: string;
  metadata: VideoMetadata | null;
  previewUrl: string | null;
  outputUrl: string | null;
  outputFilename: string | null;
  outputSizeBytes: number | null;
  outputFormat: OutputFormat;
  removalMethod: RemovalMethod;
  qualityPreset: QualityPreset;
  regions: WatermarkRegion[];
  thumbnails: FrameThumbnail[];
  segmentInfo: ProcessingSegmentInfo | null;
  processingSpeed: string | null;
  processingSeconds: number | null;
  segmentCount: number;
  audioCopied: boolean;
  isSample: boolean;
}

export interface RawGeminiDetection {
  label: string;
  category: WatermarkCategory;
  box_2d: [number, number, number, number]; // [ymin, xmin, ymax, xmax] in 0..1000
  confidence: number;
}

export interface ProcessOptionsPayload {
  regions: WatermarkRegion[];
  removalMethod: RemovalMethod;
  qualityPreset: QualityPreset;
  outputFormat: OutputFormat;
  cropEdge?: 'bottom' | 'top' | 'left' | 'right';
}

export interface SupportedFormatInfo {
  extension: string;
  containerName: string;
  commonUse: string;
  previewMode: 'Direct Playback' | 'Auto Proxy';
  outputSupported: boolean;
}
