import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import type {
  AudioBitrate,
  ExtractionMode,
  LibraryCategory,
  LibraryItem,
  OutputFormat,
  VideoQuality,
} from '../src/types/media.ts';
import { ALLOWED_AUDIO_FORMATS, safeJobPath, sanitizeFilename } from './security.ts';

const execFileAsync = promisify(execFile);

export const LIBRARY_BASE_DIR = path.resolve(process.cwd(), 'mediavault-library');
const INDEX_FILE_PATH = path.join(LIBRARY_BASE_DIR, 'index.json');

let indexQueue: Promise<unknown> = Promise.resolve();

function withIndexLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = indexQueue.then(fn, fn);
  indexQueue = next.catch(() => {});
  return next;
}

export async function initLibraryStore(): Promise<void> {
  await fsp.mkdir(path.join(LIBRARY_BASE_DIR, 'audio'), { recursive: true });
  await fsp.mkdir(path.join(LIBRARY_BASE_DIR, 'video'), { recursive: true });
  if (!fs.existsSync(INDEX_FILE_PATH)) {
    await fsp.writeFile(INDEX_FILE_PATH, '[]', 'utf8');
  }
}

async function readIndexRaw(): Promise<LibraryItem[]> {
  try {
    const raw = await fsp.readFile(INDEX_FILE_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as LibraryItem[]) : [];
  } catch {
    return [];
  }
}

async function writeIndexRaw(items: LibraryItem[]): Promise<void> {
  const tmpPath = `${INDEX_FILE_PATH}.tmp`;
  await fsp.writeFile(tmpPath, JSON.stringify(items, null, 2), 'utf8');
  await fsp.rename(tmpPath, INDEX_FILE_PATH);
}

async function probeDurationSeconds(filePath: string): Promise<number | undefined> {
  try {
    const { stdout } = await execFileAsync(
      'ffprobe',
      ['-v', 'quiet', '-print_format', 'json', '-show_format', filePath],
      { timeout: 8000 }
    );
    const parsed = JSON.parse(stdout) as { format?: { duration?: string } };
    const dur = parsed.format?.duration ? Number(parsed.format.duration) : undefined;
    return dur && Number.isFinite(dur) ? dur : undefined;
  } catch {
    return undefined;
  }
}

export function getMimeTypeForFormat(format: string): string {
  switch (format.toLowerCase()) {
    case 'mp3':
      return 'audio/mpeg';
    case 'm4a':
      return 'audio/mp4';
    case 'wav':
      return 'audio/wav';
    case 'flac':
      return 'audio/flac';
    case 'ogg':
      return 'audio/ogg';
    case 'opus':
      return 'audio/opus';
    case 'aac':
      return 'audio/aac';
    case 'mp4':
      return 'video/mp4';
    case 'webm':
      return 'video/webm';
    case 'mov':
      return 'video/quicktime';
    case 'mkv':
      return 'video/x-matroska';
    case 'avi':
      return 'video/x-msvideo';
    case 'gif':
      return 'image/gif';
    default:
      return 'application/octet-stream';
  }
}

export async function saveExtractedFileToLibrary(params: {
  id: string;
  sourceFilePath: string;
  title: string;
  sourceUrl: string;
  mode: ExtractionMode;
  outputFormat: OutputFormat;
  videoQuality: VideoQuality;
  audioBitrate: AudioBitrate;
  duration?: number;
  thumbnail?: string;
}): Promise<{ item: LibraryItem; filePath: string }> {
  const isAudio =
    ALLOWED_AUDIO_FORMATS.includes(params.outputFormat) || params.mode === 'audio_only';
  const category: LibraryCategory = isAudio ? 'audio' : 'video';
  const formatFolder = params.outputFormat.toLowerCase();

  const targetDir = safeJobPath(LIBRARY_BASE_DIR, category, formatFolder);
  await fsp.mkdir(targetDir, { recursive: true });

  const cleanFilename = sanitizeFilename(params.title, params.outputFormat);
  const ext = path.extname(cleanFilename);
  const baseName = path.basename(cleanFilename, ext);
  const shortTag = crypto.randomBytes(3).toString('hex');
  const diskFilename = `${baseName}_${shortTag}${ext}`;

  const destPath = safeJobPath(targetDir, diskFilename);
  await fsp.copyFile(params.sourceFilePath, destPath);

  const stat = await fsp.stat(destPath);
  const probedDuration = params.duration ?? (await probeDurationSeconds(destPath));

  let domain = 'ბმული';
  try {
    domain = new URL(params.sourceUrl).hostname;
  } catch {
    // ignore
  }

  const qualityLabel = isAudio
    ? params.outputFormat === 'wav' || params.outputFormat === 'flac'
      ? 'Lossless'
      : params.audioBitrate
    : params.videoQuality === 'best'
      ? 'ორიგინალი'
      : `${params.videoQuality}p`;

  const relativePath = path.posix.join(category, formatFolder, diskFilename);

  const item: LibraryItem = {
    id: params.id,
    title: params.title,
    sourceUrl: params.sourceUrl,
    domain,
    category,
    mode: params.mode,
    format: params.outputFormat,
    qualityLabel,
    relativePath,
    filename: cleanFilename,
    size: stat.size,
    duration: probedDuration,
    thumbnail: params.thumbnail,
    createdAt: Date.now(),
  };

  await withIndexLock(async () => {
    const items = await readIndexRaw();
    const next = [item, ...items.filter((x) => x.id !== item.id)];
    await writeIndexRaw(next);
  });

  return { item, filePath: destPath };
}

export async function listLibrary(): Promise<{
  items: LibraryItem[];
  stats: {
    totalCount: number;
    audioCount: number;
    videoCount: number;
    totalSize: number;
    formats: string[];
  };
}> {
  return withIndexLock(async () => {
    const raw = await readIndexRaw();
    const valid: LibraryItem[] = [];
    let dirty = false;

    for (const item of raw) {
      try {
        const resolved = safeJobPath(LIBRARY_BASE_DIR, item.relativePath);
        if (fs.existsSync(resolved)) {
          valid.push(item);
        } else {
          dirty = true;
        }
      } catch {
        dirty = true;
      }
    }

    if (dirty) {
      await writeIndexRaw(valid);
    }

    const sorted = valid.sort((a, b) => b.createdAt - a.createdAt);
    const formatSet = new Set<string>();
    let audioCount = 0;
    let videoCount = 0;
    let totalSize = 0;

    for (const item of sorted) {
      if (item.category === 'audio') audioCount++;
      else videoCount++;
      totalSize += item.size || 0;
      formatSet.add(item.format.toUpperCase());
    }

    return {
      items: sorted,
      stats: {
        totalCount: sorted.length,
        audioCount,
        videoCount,
        totalSize,
        formats: Array.from(formatSet).sort(),
      },
    };
  });
}

export async function getLibraryItemRecord(
  id: string
): Promise<{ item: LibraryItem; filePath: string } | null> {
  const items = await readIndexRaw();
  const item = items.find((x) => x.id === id);
  if (!item) return null;

  try {
    const filePath = safeJobPath(LIBRARY_BASE_DIR, item.relativePath);
    if (!fs.existsSync(filePath)) return null;
    return { item, filePath };
  } catch {
    return null;
  }
}

export async function deleteLibraryItem(id: string): Promise<boolean> {
  return withIndexLock(async () => {
    const items = await readIndexRaw();
    const target = items.find((x) => x.id === id);
    if (!target) return false;

    try {
      const filePath = safeJobPath(LIBRARY_BASE_DIR, target.relativePath);
      await fsp.rm(filePath, { force: true });
    } catch {
      // ignore missing file
    }

    const remaining = items.filter((x) => x.id !== id);
    await writeIndexRaw(remaining);
    return true;
  });
}
