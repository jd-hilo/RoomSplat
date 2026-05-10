export type ProjectStatus = 'draft' | 'queued' | 'processing' | 'ready' | 'failed';
export type ProjectSourceType = 'recorded_video' | 'uploaded_video' | 'arkit_capture' | 'zillow_url';
export type ProcessingStage =
  | 'queued'
  | 'uploading'
  | 'frame_extraction'
  | 'camera_estimation'
  | 'splat_training'
  | 'post_processing'
  | 'ready'
  | 'failed';

export interface BlindSpotInference {
  id: string;
  projectId: string;
  label: string;
  description: string;
  confidence: number;
  severity: 'low' | 'medium' | 'high';
  suggestedCapture?: string;
  positionJson?: string;
}

export interface CaptureQualityMetrics {
  coverageScore: number;
  durationSeconds?: number;
  totalFrames?: number;
  analyzedFrames?: number;
  averageFeaturePoints?: number;
  minimumFeaturePoints?: number;
  normalTrackingRatio?: number;
  weakTrackingRatio?: number;
  wallPlaneCount?: number;
  horizontalPlaneCount?: number;
  floorDetected?: boolean;
  ceilingDetected?: boolean;
  pathLengthMeters?: number;
  pathAreaSquareMeters?: number;
  roomWidthMeters?: number;
  roomDepthMeters?: number;
  roomHeightMeters?: number;
  warnings?: string[];
}

export interface Project {
  id: string;
  name: string;
  sourceType: ProjectSourceType;
  sourceUrl?: string;
  status: ProjectStatus;
  videoDurationSeconds?: number;
  frameCount?: number;
  pointCount?: number;
  syntheticViewCount?: number;
  hasInferredCoverage?: boolean;
  captureQuality?: CaptureQualityMetrics;
  roomModelJson?: string;
  previewImageUrl?: string;
  splatUrl?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ProcessingJob {
  id: string;
  projectId: string;
  stage: ProcessingStage;
  progress: number;
  label: string;
  errorMessage?: string;
  createdAt: string;
  updatedAt: string;
}

export interface UploadedVideo {
  id: string;
  projectId: string;
  fileName: string;
  filePath: string;
  mimeType: string;
  sizeBytes: number;
  durationSeconds?: number;
  createdAt: string;
}

export interface ProjectDetails extends Project {
  job?: ProcessingJob;
  inferences: BlindSpotInference[];
}
