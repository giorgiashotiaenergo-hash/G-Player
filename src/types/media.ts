export type ExtractionMode = 'video_audio' | 'audio_only' | 'video_only';

export type VideoFormat = 'mp4' | 'mkv' | 'webm' | 'mov' | 'avi' | 'gif';
export type AudioFormat = 'mp3' | 'm4a' | 'wav' | 'flac' | 'ogg' | 'opus' | 'aac';
export type OutputFormat = VideoFormat | AudioFormat;

export type VideoQuality = 'best' | '1080' | '720' | '480' | '360';
export type AudioBitrate = '320k' | '192k' | '128k' | 'lossless';

export interface MediaStreamFormat {
  formatId: string;
  ext: string;
  resolution?: string;
  width?: number;
  height?: number;
  fps?: number;
  vcodec?: string;
  acodec?: string;
  filesize?: number;
  tbr?: number;
  hasVideo: boolean;
  hasAudio: boolean;
  label: string;
}

export interface DiscoveredStream {
  id: string;
  title: string;
  url: string;
  kind: 'video' | 'audio' | 'stream';
  ext?: string;
  duration?: number;
  resolution?: string;
  thumbnail?: string;
}

export interface MediaAnalysisResult {
  sourceUrl: string;
  resolvedUrl: string;
  extractor: 'yt-dlp' | 'ffprobe' | 'html-scanner' | 'browser-interceptor';
  title: string;
  uploader?: string;
  domain: string;
  duration?: number;
  thumbnail?: string;
  description?: string;
  hasVideo: boolean;
  hasAudio: boolean;
  isPlaylist?: boolean;
  discoveredStreams?: DiscoveredStream[];
  formats: MediaStreamFormat[];
}

export type JobStatus = 'queued' | 'downloading' | 'converting' | 'completed' | 'failed';

export interface ExtractionJob {
  id: string;
  sourceUrl: string;
  title: string;
  mode: ExtractionMode;
  outputFormat: OutputFormat;
  videoQuality: VideoQuality;
  audioBitrate: AudioBitrate;
  startTime?: string;
  endTime?: string;
  status: JobStatus;
  progress: number;
  speed?: string;
  eta?: string;
  stageLabel: string;
  outputFilename?: string;
  outputSize?: number;
  duration?: number;
  thumbnail?: string;
  libraryItemId?: string;
  error?: string;
  createdAt: number;
  completedAt?: number;
}

export type LibraryCategory = 'audio' | 'video';

export interface LibraryItem {
  id: string;
  title: string;
  sourceUrl: string;
  domain: string;
  category: LibraryCategory;
  mode: ExtractionMode;
  format: OutputFormat;
  qualityLabel: string;
  relativePath: string;
  filename: string;
  size: number;
  duration?: number;
  thumbnail?: string;
  createdAt: number;
}

export interface LocalHistoryItem {
  id: string;
  sourceUrl: string;
  title: string;
  domain: string;
  mode: ExtractionMode;
  outputFormat: OutputFormat;
  videoQuality: VideoQuality;
  audioBitrate: AudioBitrate;
  outputFilename?: string;
  outputSize?: number;
  duration?: number;
  status: JobStatus;
  createdAt: number;
}
