import { execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { chromium } from 'playwright-core';
import type {
  AudioBitrate,
  DiscoveredStream,
  ExtractionJob,
  ExtractionMode,
  MediaAnalysisResult,
  MediaStreamFormat,
  OutputFormat,
  VideoQuality,
} from '../src/types/media.ts';
import {
  ALLOWED_AUDIO_FORMATS,
  safeJobPath,
  sanitizeFilename,
  timecodeToSeconds,
  validatePublicHttpUrl,
  validateTimecode,
} from './security.ts';
import { saveExtractedFileToLibrary } from './libraryStore.ts';

const execFileAsync = promisify(execFile);

export const JOBS_BASE_DIR = path.join(os.tmpdir(), 'mediavault-jobs');
const CACHE_BIN_DIR = path.join(os.tmpdir(), 'mediavault-bin');
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

interface JobRecord {
  job: ExtractionJob;
  filePath?: string;
  jobDir: string;
  listeners: Set<(job: ExtractionJob) => void>;
}

const jobStore = new Map<string, JobRecord>();

export async function initMediaEngine(): Promise<void> {
  await fsp.mkdir(JOBS_BASE_DIR, { recursive: true });
  await fsp.mkdir(CACHE_BIN_DIR, { recursive: true });
  await ensureYtDlpBinary().catch((err) => {
    console.warn('[MediaVault] yt-dlp bootstrap warning:', err instanceof Error ? err.message : err);
  });

  // Periodic cleanup of expired job directories older than 45 minutes
  setInterval(() => {
    const cutoff = Date.now() - 45 * 60 * 1000;
    for (const [id, record] of jobStore.entries()) {
      if (
        (record.job.status === 'completed' || record.job.status === 'failed') &&
        record.job.createdAt < cutoff
      ) {
        jobStore.delete(id);
        fsp.rm(record.jobDir, { recursive: true, force: true }).catch(() => {});
      }
    }
  }, 10 * 60 * 1000).unref();
}

let cachedYtDlpPath: string | null = null;

export async function ensureYtDlpBinary(): Promise<string> {
  if (cachedYtDlpPath && fs.existsSync(cachedYtDlpPath)) {
    return cachedYtDlpPath;
  }

  const moduleBin = path.resolve(process.cwd(), 'node_modules', 'yt-dlp-exec', 'bin', 'yt-dlp');
  if (fs.existsSync(moduleBin)) {
    cachedYtDlpPath = moduleBin;
    return moduleBin;
  }

  const fallbackBin = path.join(CACHE_BIN_DIR, 'yt-dlp');
  if (fs.existsSync(fallbackBin)) {
    cachedYtDlpPath = fallbackBin;
    return fallbackBin;
  }

  const response = await fetch('https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp', {
    headers: { 'User-Agent': USER_AGENT },
  });
  if (!response.ok) {
    throw new Error(`Failed to fetch yt-dlp binary (${response.status})`);
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  await fsp.writeFile(fallbackBin, buffer, { mode: 0o755 });
  await fsp.chmod(fallbackBin, 0o755);
  cachedYtDlpPath = fallbackBin;
  return fallbackBin;
}

async function writeTempCookies(cookiesText?: string): Promise<string | undefined> {
  if (!cookiesText || !cookiesText.trim()) return undefined;
  const trimmed = cookiesText.trim();
  if (trimmed.length > 256 * 1024) {
    throw new Error('Cookies ფაილი ზედმეტად დიდია (მაქს. 256KB).');
  }
  const cookieFile = safeJobPath(JOBS_BASE_DIR, `cookies-${crypto.randomUUID()}.txt`);
  await fsp.writeFile(cookieFile, trimmed, { encoding: 'utf8', mode: 0o600 });
  return cookieFile;
}

interface YtDlpRawFormat {
  format_id?: string;
  ext?: string;
  width?: number;
  height?: number;
  fps?: number;
  vcodec?: string;
  acodec?: string;
  filesize?: number;
  filesize_approx?: number;
  tbr?: number;
  format_note?: string;
}

interface YtDlpRawEntry {
  id?: string;
  title?: string;
  url?: string;
  webpage_url?: string;
  duration?: number;
  thumbnail?: string;
  ext?: string;
}

interface YtDlpRawInfo {
  _type?: string;
  title?: string;
  uploader?: string;
  channel?: string;
  webpage_url?: string;
  duration?: number;
  thumbnail?: string;
  description?: string;
  formats?: YtDlpRawFormat[];
  entries?: YtDlpRawEntry[];
}

function mapYtDlpFormats(rawFormats: YtDlpRawFormat[] = []): MediaStreamFormat[] {
  const mapped: MediaStreamFormat[] = [];
  for (const f of rawFormats) {
    if (!f.format_id || !f.ext) continue;
    const hasVideo = Boolean(f.vcodec && f.vcodec !== 'none');
    const hasAudio = Boolean(f.acodec && f.acodec !== 'none');
    if (!hasVideo && !hasAudio) continue;

    const resolution =
      hasVideo && f.width && f.height
        ? `${f.width}×${f.height}`
        : hasVideo && f.height
          ? `${f.height}p`
          : undefined;

    const parts: string[] = [f.ext.toUpperCase()];
    if (resolution) parts.push(resolution);
    if (f.fps && f.fps > 1) parts.push(`${Math.round(f.fps)}fps`);
    if (hasVideo && !hasAudio) parts.push('მხოლოდ ვიდეო');
    if (hasAudio && !hasVideo) parts.push('მხოლოდ აუდიო');
    if (f.tbr) parts.push(`${Math.round(f.tbr)} kbps`);

    mapped.push({
      formatId: f.format_id,
      ext: f.ext,
      resolution,
      width: f.width,
      height: f.height,
      fps: f.fps,
      vcodec: f.vcodec !== 'none' ? f.vcodec : undefined,
      acodec: f.acodec !== 'none' ? f.acodec : undefined,
      filesize: f.filesize ?? f.filesize_approx,
      tbr: f.tbr,
      hasVideo,
      hasAudio,
      label: parts.join(' · '),
    });
  }
  return mapped.slice(0, 40);
}

async function runFfprobe(targetUrl: string): Promise<MediaAnalysisResult | null> {
  try {
    const { stdout } = await execFileAsync(
      'ffprobe',
      [
        '-v',
        'quiet',
        '-print_format',
        'json',
        '-show_format',
        '-show_streams',
        '-user_agent',
        USER_AGENT,
        '-i',
        targetUrl,
      ],
      { timeout: 15000, maxBuffer: 4 * 1024 * 1024 }
    );

    const data = JSON.parse(stdout) as {
      format?: {
        filename?: string;
        format_name?: string;
        duration?: string;
        size?: string;
        bit_rate?: string;
        tags?: { title?: string; artist?: string };
      };
      streams?: Array<{
        index: number;
        codec_type?: string;
        codec_name?: string;
        width?: number;
        height?: number;
        bit_rate?: string;
        r_frame_rate?: string;
      }>;
    };

    const streams = data.streams ?? [];
    if (!streams.length) return null;

    const videoStream = streams.find((s) => s.codec_type === 'video' && s.codec_name !== 'mjpeg');
    const audioStream = streams.find((s) => s.codec_type === 'audio');
    if (!videoStream && !audioStream) return null;

    const parsedUrl = new URL(targetUrl);
    const pathName = decodeURIComponent(parsedUrl.pathname.split('/').pop() || '');
    const ext = path.extname(pathName).replace('.', '').toLowerCase() || (videoStream ? 'mp4' : 'mp3');
    const baseTitle = data.format?.tags?.title || pathName.replace(/\.[^.]+$/, '') || parsedUrl.hostname;
    const duration = data.format?.duration ? Number(data.format.duration) : undefined;
    const size = data.format?.size ? Number(data.format.size) : undefined;
    const tbr = data.format?.bit_rate ? Math.round(Number(data.format.bit_rate) / 1000) : undefined;

    const resolution =
      videoStream?.width && videoStream?.height
        ? `${videoStream.width}×${videoStream.height}`
        : undefined;

    const labelParts = [ext.toUpperCase()];
    if (resolution) labelParts.push(resolution);
    if (tbr) labelParts.push(`${tbr} kbps`);

    return {
      sourceUrl: targetUrl,
      resolvedUrl: targetUrl,
      extractor: 'ffprobe',
      title: baseTitle,
      uploader: data.format?.tags?.artist || parsedUrl.hostname,
      domain: parsedUrl.hostname,
      duration: Number.isFinite(duration) ? duration : undefined,
      hasVideo: Boolean(videoStream),
      hasAudio: Boolean(audioStream),
      formats: [
        {
          formatId: 'direct',
          ext,
          resolution,
          width: videoStream?.width,
          height: videoStream?.height,
          vcodec: videoStream?.codec_name,
          acodec: audioStream?.codec_name,
          filesize: Number.isFinite(size) ? size : undefined,
          tbr,
          hasVideo: Boolean(videoStream),
          hasAudio: Boolean(audioStream),
          label: labelParts.join(' · '),
        },
      ],
    };
  } catch {
    return null;
  }
}

async function safeFetchPage(initialUrl: URL): Promise<{ html: string; finalUrl: string } | null> {
  let currentUrl = initialUrl;
  for (let hop = 0; hop < 5; hop++) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    try {
      const res = await fetch(currentUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        },
      });

      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        if (!loc) return null;
        const nextResolved = new URL(loc, currentUrl).toString();
        currentUrl = await validatePublicHttpUrl(nextResolved);
        continue;
      }

      if (!res.ok) return null;
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('text/html') && !contentType.includes('application/xhtml')) {
        return null;
      }

      const text = await res.text();
      return { html: text.slice(0, 1_500_000), finalUrl: currentUrl.toString() };
    } catch {
      return null;
    } finally {
      clearTimeout(timeout);
    }
  }
  return null;
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

async function scanHtmlPageForMedia(parsedUrl: URL): Promise<MediaAnalysisResult | null> {
  const page = await safeFetchPage(parsedUrl);
  if (!page) return null;

  const { html, finalUrl } = page;
  const baseUrl = new URL(finalUrl);

  const titleMatch =
    html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i) ||
    html.match(/<title[^>]*>([^<]+)<\/title>/i);
  const pageTitle = titleMatch ? decodeHtmlEntities(titleMatch[1].trim()) : baseUrl.hostname;

  const thumbMatch = html.match(
    /<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i
  );
  let pageThumb: string | undefined;
  if (thumbMatch) {
    try {
      pageThumb = new URL(decodeHtmlEntities(thumbMatch[1]), baseUrl).toString();
    } catch {
      pageThumb = undefined;
    }
  }

  const foundUrls = new Map<string, { kind: 'video' | 'audio' | 'stream'; ext?: string }>();

  const addCandidate = (raw: string, kind: 'video' | 'audio' | 'stream') => {
    const cleaned = decodeHtmlEntities(raw.trim());
    if (!cleaned || cleaned.startsWith('data:') || cleaned.startsWith('blob:')) return;
    try {
      const abs = new URL(cleaned, baseUrl);
      if (abs.protocol !== 'http:' && abs.protocol !== 'https:') return;
      const extMatch = abs.pathname.match(/\.([a-z0-9]{2,5})$/i);
      const ext = extMatch ? extMatch[1].toLowerCase() : undefined;
      if (!foundUrls.has(abs.toString())) {
        foundUrls.set(abs.toString(), { kind, ext });
      }
    } catch {
      // ignore invalid URLs
    }
  };

  // Match <video>, <audio>, <source>, meta og:video / og:audio / twitter:player:stream
  const tagPatterns: Array<{ regex: RegExp; kind: 'video' | 'audio' | 'stream' }> = [
    { regex: /<video[^>]+src=["']([^"']+)["']/gi, kind: 'video' },
    { regex: /<audio[^>]+src=["']([^"']+)["']/gi, kind: 'audio' },
    { regex: /<source[^>]+src=["']([^"']+)["']/gi, kind: 'video' },
    {
      regex: /<meta[^>]+property=["']og:video(?::url|:secure_url)?["'][^>]+content=["']([^"']+)["']/gi,
      kind: 'video',
    },
    {
      regex: /<meta[^>]+property=["']og:audio(?::url|:secure_url)?["'][^>]+content=["']([^"']+)["']/gi,
      kind: 'audio',
    },
    {
      regex: /<meta[^>]+name=["']twitter:player:stream["'][^>]+content=["']([^"']+)["']/gi,
      kind: 'stream',
    },
    {
      regex: /https?:\/\/[^\s"'<>\\)]+\.(?:mp4|webm|mkv|mov|m3u8|mpd|mp3|m4a|wav|ogg|flac|aac)(?:\?[^\s"'<>\\)]*)?/gi,
      kind: 'stream',
    },
  ];

  for (const { regex, kind } of tagPatterns) {
    let m: RegExpExecArray | null;
    while ((m = regex.exec(html)) !== null) {
      const candidate = m[1] || m[0];
      const lower = candidate.toLowerCase();
      const detectedKind: 'video' | 'audio' | 'stream' =
        /\.(mp3|m4a|wav|ogg|flac|aac|opus)(\?|$)/.test(lower)
          ? 'audio'
          : /\.(mp4|webm|mkv|mov)(\?|$)/.test(lower)
            ? 'video'
            : kind;
      addCandidate(candidate, detectedKind);
      if (foundUrls.size >= 25) break;
    }
  }

  if (foundUrls.size === 0) return null;

  const discoveredStreams: DiscoveredStream[] = [];
  let index = 1;
  for (const [streamUrl, meta] of foundUrls.entries()) {
    const streamPath = new URL(streamUrl).pathname;
    const filename = decodeURIComponent(streamPath.split('/').pop() || '') || `Stream ${index}`;
    discoveredStreams.push({
      id: `stream-${index}`,
      title: filename,
      url: streamUrl,
      kind: meta.kind,
      ext: meta.ext,
      thumbnail: pageThumb,
    });
    index++;
  }

  // Probe the first candidate via ffprobe if possible
  const primary = discoveredStreams[0];
  let probed: MediaAnalysisResult | null = null;
  try {
    await validatePublicHttpUrl(primary.url);
    probed = await runFfprobe(primary.url);
  } catch {
    probed = null;
  }

  return {
    sourceUrl: parsedUrl.toString(),
    resolvedUrl: primary.url,
    extractor: 'html-scanner',
    title: pageTitle,
    uploader: baseUrl.hostname,
    domain: baseUrl.hostname,
    duration: probed?.duration,
    thumbnail: pageThumb,
    hasVideo: probed ? probed.hasVideo : discoveredStreams.some((s) => s.kind !== 'audio'),
    hasAudio: probed ? probed.hasAudio : true,
    discoveredStreams,
    formats: probed?.formats ?? [
      {
        formatId: 'scanned',
        ext: primary.ext || 'mp4',
        hasVideo: primary.kind !== 'audio',
        hasAudio: true,
        label: `${(primary.ext || 'MEDIA').toUpperCase()} · ვებგვერდის ნაკადი`,
      },
    ],
  };
}

function findChromiumExecutable(): string | undefined {
  const candidates = [
    process.env.CHROMIUM_PATH,
    '/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
  ];
  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

async function scanWithHeadlessBrowser(parsedUrl: URL): Promise<MediaAnalysisResult | null> {
  const executablePath = findChromiumExecutable();
  if (!executablePath) return null;

  const browser = await chromium.launch({
    executablePath,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
  });

  try {
    const context = await browser.newContext({
      userAgent: USER_AGENT,
      viewport: { width: 1280, height: 800 },
    });
    const page = await context.newPage();

    // Enforce SSRF validation on outbound browser sub-requests
    const checkedHosts = new Map<string, boolean>();
    await page.route('**/*', async (route) => {
      const reqUrl = route.request().url();
      if (reqUrl.startsWith('data:') || reqUrl.startsWith('blob:')) {
        await route.continue();
        return;
      }
      try {
        const u = new URL(reqUrl);
        if (u.protocol !== 'http:' && u.protocol !== 'https:') {
          await route.abort();
          return;
        }
        const hostKey = u.hostname.toLowerCase();
        let allowed = checkedHosts.get(hostKey);
        if (allowed === undefined) {
          try {
            await validatePublicHttpUrl(reqUrl);
            allowed = true;
          } catch {
            allowed = false;
          }
          checkedHosts.set(hostKey, allowed);
        }
        if (!allowed) {
          await route.abort();
          return;
        }
        await route.continue();
      } catch {
        await route.abort();
      }
    });

    await page.addInitScript(() => {
      const captured: string[] = [];
      (window as unknown as { __mvCapturedUrls: string[] }).__mvCapturedUrls = captured;

      const recordUrl = (val: unknown) => {
        if (typeof val === 'string' && /^https?:\/\//i.test(val)) {
          captured.push(val);
        }
      };

      const OrigAudio = window.Audio;
      window.Audio = function (src?: string) {
        recordUrl(src);
        return new OrigAudio(src);
      } as unknown as typeof Audio;

      const origPlay = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function () {
        recordUrl(this.src || this.currentSrc);
        return origPlay.apply(this);
      };

      const srcDesc = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'src');
      if (srcDesc?.set && srcDesc?.get) {
        Object.defineProperty(HTMLMediaElement.prototype, 'src', {
          set(val: string) {
            recordUrl(val);
            return srcDesc.set!.call(this, val);
          },
          get() {
            return srcDesc.get!.call(this);
          },
        });
      }
    });

    const capturedMedia = new Map<string, { kind: 'video' | 'audio' | 'stream'; ext?: string }>();
    const addCaptured = (raw: string, contentType = '') => {
      if (!raw || !/^https?:\/\//i.test(raw)) return;
      const lower = raw.toLowerCase();
      const ct = contentType.toLowerCase();
      const isMediaCt =
        ct.startsWith('audio/') ||
        ct.startsWith('video/') ||
        ct.includes('mpegurl') ||
        ct.includes('dash+xml');
      const extMatch = raw.split('?')[0].match(/\.([a-z0-9]{2,5})$/i);
      const ext = extMatch ? extMatch[1].toLowerCase() : undefined;
      const isMediaExt = Boolean(
        ext && ['mp3', 'mp4', 'm4a', 'wav', 'ogg', 'aac', 'flac', 'opus', 'm3u8', 'mpd', 'webm', 'mkv', 'mov'].includes(ext)
      );
      if (!isMediaCt && !isMediaExt) return;

      const kind: 'video' | 'audio' | 'stream' =
        ct.startsWith('audio/') || (ext && ['mp3', 'm4a', 'wav', 'ogg', 'aac', 'flac', 'opus'].includes(ext))
          ? 'audio'
          : ct.startsWith('video/') || (ext && ['mp4', 'webm', 'mkv', 'mov'].includes(ext))
            ? 'video'
            : 'stream';

      if (!capturedMedia.has(raw)) {
        capturedMedia.set(raw, { kind, ext });
      }
    };

    page.on('response', (res) => {
      const ct = res.headers()['content-type'] || '';
      addCaptured(res.url(), ct);
    });

    await page.goto(parsedUrl.toString(), { waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => {});
    await Promise.race([
      page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {}),
      page.waitForTimeout(3500),
    ]);

    const collectDomAndHooks = async () => {
      const urls = await page.evaluate(() => {
        const list: string[] = [];
        const win = window as unknown as { __mvCapturedUrls?: string[] };
        if (Array.isArray(win.__mvCapturedUrls)) {
          list.push(...win.__mvCapturedUrls);
        }
        document.querySelectorAll('audio, video, source').forEach((el) => {
          const mediaEl = el as HTMLMediaElement;
          const s = mediaEl.currentSrc || mediaEl.src || el.getAttribute('src');
          if (s) list.push(s);
        });
        return list;
      });
      for (const u of urls) {
        addCaptured(u);
      }
    };

    await collectDomAndHooks();

    // If JS player requires user click to decrypt/load media URL, trigger consent dismiss & play
    if (capturedMedia.size === 0) {
      await page
        .evaluate(() => {
          const consentBtn = Array.from(document.querySelectorAll('button, div, strong, a')).find((el) => {
            const txt = (el.textContent || '').trim();
            return /^(accept all|accept|agree|allow all|got it)$/i.test(txt);
          }) as HTMLElement | undefined;
          consentBtn?.click();

          const playSelectors = [
            '.icon-play',
            '.stat-pill--play',
            '.play-btn',
            '[class*="play-btn"]',
            '[class*="playIcon"]',
            '[aria-label*="play" i]',
            'button[title*="play" i]',
            '.vjs-big-play-button',
            '.plyr__control--overlaid',
            '.ytp-large-play-button',
          ];
          for (const sel of playSelectors) {
            const el = document.querySelector(sel) as HTMLElement | null;
            if (el) {
              el.click();
            }
          }
        })
        .catch(() => {});

      await page.waitForTimeout(3500);
      await collectDomAndHooks();
    }

    if (capturedMedia.size === 0) {
      return null;
    }

    const meta = await page.evaluate(() => {
      const ogTitle = document.querySelector('meta[property="og:title"]')?.getAttribute('content');
      const ogImg = document.querySelector('meta[property="og:image"]')?.getAttribute('content');
      return {
        title: (ogTitle || document.title || '').trim(),
        thumbnail: ogImg?.trim() || undefined,
      };
    });

    const discoveredStreams: DiscoveredStream[] = [];
    let idx = 1;
    for (const [streamUrl, info] of capturedMedia.entries()) {
      let filename = `Stream ${idx}`;
      try {
        const p = new URL(streamUrl).pathname;
        filename = decodeURIComponent(p.split('/').pop() || '') || filename;
      } catch {
        // ignore
      }
      discoveredStreams.push({
        id: `browser-stream-${idx}`,
        title: meta.title || filename,
        url: streamUrl,
        kind: info.kind,
        ext: info.ext,
        thumbnail: meta.thumbnail,
      });
      idx++;
    }

    const primary = discoveredStreams[0];
    let probed: MediaAnalysisResult | null = null;
    try {
      await validatePublicHttpUrl(primary.url);
      probed = await runFfprobe(primary.url);
    } catch {
      probed = null;
    }

    const cleanTitle = meta.title || probed?.title || parsedUrl.hostname;
    return {
      sourceUrl: parsedUrl.toString(),
      resolvedUrl: primary.url,
      extractor: 'browser-interceptor',
      title: cleanTitle,
      uploader: parsedUrl.hostname,
      domain: parsedUrl.hostname,
      duration: probed?.duration,
      thumbnail: meta.thumbnail,
      hasVideo: probed ? probed.hasVideo : primary.kind === 'video',
      hasAudio: probed ? probed.hasAudio : true,
      discoveredStreams: discoveredStreams.length > 1 ? discoveredStreams : undefined,
      formats: probed?.formats ?? [
        {
          formatId: 'browser',
          ext: primary.ext || (primary.kind === 'audio' ? 'mp3' : 'mp4'),
          hasVideo: primary.kind === 'video',
          hasAudio: true,
          label: `${(primary.ext || 'MEDIA').toUpperCase()} · ბრაუზერის ნაკადი`,
        },
      ],
    };
  } catch {
    return null;
  } finally {
    await browser.close().catch(() => {});
  }
}

export async function analyzeMediaUrl(
  rawUrl: string,
  cookiesText?: string
): Promise<MediaAnalysisResult> {
  const parsedUrl = await validatePublicHttpUrl(rawUrl);
  const ytDlpBin = await ensureYtDlpBinary();
  const cookieFile = await writeTempCookies(cookiesText);

  let ytDlpErrorText = '';
  try {
    const args = [
      '--dump-single-json',
      '--no-warnings',
      '--flat-playlist',
      '--playlist-end',
      '20',
      '--socket-timeout',
      '15',
      '--user-agent',
      USER_AGENT,
    ];
    if (cookieFile) {
      args.push('--cookies', cookieFile);
    }
    args.push('--', parsedUrl.toString());

    const { stdout } = await execFileAsync(ytDlpBin, args, {
      timeout: 30000,
      maxBuffer: 12 * 1024 * 1024,
    });

    const info = JSON.parse(stdout) as YtDlpRawInfo;
    if (info._type === 'playlist' && Array.isArray(info.entries) && info.entries.length > 0) {
      const streams: DiscoveredStream[] = info.entries
        .filter((e) => e.url || e.webpage_url)
        .map((e, idx) => ({
          id: e.id || `entry-${idx + 1}`,
          title: e.title || `მედია #${idx + 1}`,
          url: e.webpage_url || e.url || parsedUrl.toString(),
          kind: 'video',
          ext: e.ext,
          duration: e.duration,
          thumbnail: e.thumbnail,
        }));

      const first = streams[0];
      return {
        sourceUrl: parsedUrl.toString(),
        resolvedUrl: first ? first.url : parsedUrl.toString(),
        extractor: 'yt-dlp',
        title: info.title || parsedUrl.hostname,
        uploader: info.uploader || info.channel || parsedUrl.hostname,
        domain: parsedUrl.hostname,
        duration: first?.duration,
        thumbnail: info.thumbnail || first?.thumbnail,
        isPlaylist: true,
        hasVideo: true,
        hasAudio: true,
        discoveredStreams: streams,
        formats: [],
      };
    }

    const formats = mapYtDlpFormats(info.formats);
    if (formats.length === 0 && !info.duration) {
      const directProbe = await runFfprobe(parsedUrl.toString());
      if (directProbe) {
        return directProbe;
      }
    }
    const hasVideo = formats.length > 0 ? formats.some((f) => f.hasVideo) : true;
    const hasAudio = formats.length > 0 ? formats.some((f) => f.hasAudio) : true;

    return {
      sourceUrl: parsedUrl.toString(),
      resolvedUrl: info.webpage_url || parsedUrl.toString(),
      extractor: 'yt-dlp',
      title: info.title || parsedUrl.hostname,
      uploader: info.uploader || info.channel || parsedUrl.hostname,
      domain: parsedUrl.hostname,
      duration: info.duration,
      thumbnail: info.thumbnail,
      description: info.description?.slice(0, 280),
      hasVideo,
      hasAudio,
      formats,
    };
  } catch (err: unknown) {
    const e = err as { stderr?: string; message?: string };
    ytDlpErrorText = e.stderr || e.message || '';
  } finally {
    if (cookieFile) {
      await fsp.rm(cookieFile, { force: true }).catch(() => {});
    }
  }

  // Fallback 1: Direct stream probe via ffprobe
  const probed = await runFfprobe(parsedUrl.toString());
  if (probed) {
    return probed;
  }

  // Fallback 2: HTML page media scanner (only if not a YouTube bot wall)
  if (!/Sign in to confirm you.?re not a bot/i.test(ytDlpErrorText)) {
    const scanned = await scanHtmlPageForMedia(parsedUrl);
    if (scanned) {
      return scanned;
    }

    // Fallback 3: Headless browser interceptor for JS-rendered / encrypted web players
    const intercepted = await scanWithHeadlessBrowser(parsedUrl);
    if (intercepted) {
      return intercepted;
    }
  }

  if (/Sign in to confirm you.?re not a bot/i.test(ytDlpErrorText)) {
    const botErr = new Error(
      'BOT_VERIFICATION_REQUIRED: პლატფორმა ითხოვს ავტორიზაციას (Cookies). გახსენით "Cookies (არასავალდებულო)" ველი და ჩასვით ბრაუზერის cookies.txt.'
    );
    throw botErr;
  }

  throw new Error(
    'ამ ბმულზე აუდიო ან ვიდეო ნაკადი ვერ მოიძებნა. შეამოწმეთ ბმული ან სცადეთ პირდაპირი მედია-ლინკი.'
  );
}

function updateJob(record: JobRecord, patch: Partial<ExtractionJob>): void {
  record.job = { ...record.job, ...patch };
  for (const listener of record.listeners) {
    try {
      listener(record.job);
    } catch {
      // ignore listener errors
    }
  }
}

export function getJob(id: string): ExtractionJob | undefined {
  return jobStore.get(id)?.job;
}

export function getJobFileRecord(id: string): { job: ExtractionJob; filePath: string } | undefined {
  const rec = jobStore.get(id);
  if (!rec || !rec.filePath) return undefined;
  return { job: rec.job, filePath: rec.filePath };
}

export function subscribeToJob(id: string, cb: (job: ExtractionJob) => void): () => void {
  const rec = jobStore.get(id);
  if (!rec) return () => {};
  rec.listeners.add(cb);
  cb(rec.job);
  return () => {
    rec.listeners.delete(cb);
  };
}

export function listJobs(): ExtractionJob[] {
  return Array.from(jobStore.values())
    .map((r) => r.job)
    .sort((a, b) => b.createdAt - a.createdAt);
}

export async function deleteJob(id: string): Promise<boolean> {
  const rec = jobStore.get(id);
  if (!rec) return false;
  jobStore.delete(id);
  await fsp.rm(rec.jobDir, { recursive: true, force: true }).catch(() => {});
  return true;
}

function buildFfmpegArgs(params: {
  inputPathOrUrl: string;
  outputPath: string;
  mode: ExtractionMode;
  outputFormat: OutputFormat;
  videoQuality: VideoQuality;
  audioBitrate: AudioBitrate;
  startTime?: string;
  endTime?: string;
  isRemoteInput: boolean;
}): string[] {
  const args: string[] = ['-y', '-hide_banner', '-loglevel', 'error', '-progress', 'pipe:1'];

  if (params.isRemoteInput) {
    args.push('-user_agent', USER_AGENT);
  }
  if (params.startTime) {
    args.push('-ss', params.startTime);
  }
  args.push('-i', params.inputPathOrUrl);
  if (params.endTime) {
    if (params.startTime) {
      const startSec = timecodeToSeconds(params.startTime);
      const endSec = timecodeToSeconds(params.endTime);
      if (startSec !== undefined && endSec !== undefined && endSec > startSec) {
        args.push('-t', String(endSec - startSec));
      }
    } else {
      args.push('-to', params.endTime);
    }
  }

  const isAudioOut = ALLOWED_AUDIO_FORMATS.includes(params.outputFormat) || params.mode === 'audio_only';
  const bitrateVal =
    params.audioBitrate === 'lossless' ? '320k' : params.audioBitrate;

  if (isAudioOut) {
    args.push('-vn');
    switch (params.outputFormat) {
      case 'mp3':
        args.push('-c:a', 'libmp3lame', '-b:a', bitrateVal);
        break;
      case 'm4a':
        args.push('-c:a', 'aac', '-b:a', bitrateVal, '-movflags', '+faststart');
        break;
      case 'aac':
        args.push('-c:a', 'aac', '-b:a', bitrateVal, '-f', 'adts');
        break;
      case 'wav':
        args.push('-c:a', 'pcm_s16le');
        break;
      case 'flac':
        args.push('-c:a', 'flac');
        break;
      case 'ogg':
        args.push('-c:a', 'libvorbis', '-b:a', bitrateVal);
        break;
      case 'opus':
        args.push('-c:a', 'libopus', '-b:a', bitrateVal);
        break;
      default:
        args.push('-c:a', 'libmp3lame', '-b:a', bitrateVal);
    }
    args.push(params.outputPath);
    return args;
  }

  // Video output formats
  const scaleFilters: string[] = [];
  if (params.videoQuality !== 'best') {
    scaleFilters.push(`scale=-2:'min(${params.videoQuality},ih)'`);
  }

  if (params.outputFormat === 'gif') {
    const gifScale = params.videoQuality === 'best' ? '480' : params.videoQuality;
    args.push(
      '-an',
      '-vf',
      `fps=12,scale='min(${gifScale},iw)':-2:flags=lanczos,split[s0][s1];[s0]palettegen[p];[s1][p]paletteuse`,
      params.outputPath
    );
    return args;
  }

  if (params.mode === 'video_only') {
    args.push('-an');
  }

  if (scaleFilters.length > 0) {
    args.push('-vf', scaleFilters.join(','));
  }

  switch (params.outputFormat) {
    case 'mp4':
      args.push(
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        '22',
        '-pix_fmt',
        'yuv420p',
        ...(params.mode === 'video_only' ? [] : ['-c:a', 'aac', '-b:a', '192k']),
        '-movflags',
        '+faststart'
      );
      break;
    case 'mov':
      args.push(
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        '21',
        '-pix_fmt',
        'yuv420p',
        ...(params.mode === 'video_only' ? [] : ['-c:a', 'aac', '-b:a', '192k'])
      );
      break;
    case 'mkv':
      args.push(
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        '21',
        ...(params.mode === 'video_only' ? [] : ['-c:a', 'aac', '-b:a', '192k'])
      );
      break;
    case 'webm':
      args.push(
        '-c:v',
        'libvpx-vp9',
        '-crf',
        '31',
        '-b:v',
        '0',
        '-deadline',
        'realtime',
        '-cpu-used',
        '4',
        ...(params.mode === 'video_only' ? [] : ['-c:a', 'libopus', '-b:a', '160k'])
      );
      break;
    case 'avi':
      args.push(
        '-c:v',
        'mpeg4',
        '-q:v',
        '4',
        ...(params.mode === 'video_only' ? [] : ['-c:a', 'libmp3lame', '-b:a', '192k'])
      );
      break;
    default:
      args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '22');
  }

  args.push(params.outputPath);
  return args;
}

async function runFfmpegWithProgress(
  args: string[],
  expectedDurationSec: number | undefined,
  onProgress: (pct: number) => void
): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const proc = spawn('ffmpeg', args, { shell: false });
    let stderrTail = '';

    proc.stdout.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      const outTimeMatch = text.match(/out_time_us=(\d+)/);
      if (outTimeMatch && expectedDurationSec && expectedDurationSec > 0) {
        const currentSec = Number(outTimeMatch[1]) / 1_000_000;
        const pct = Math.min(99, Math.max(1, Math.round((currentSec / expectedDurationSec) * 100)));
        onProgress(pct);
      }
    });

    proc.stderr.on('data', (chunk: Buffer) => {
      stderrTail = (stderrTail + chunk.toString('utf8')).slice(-2000);
    });

    proc.on('error', (err) => reject(err));
    proc.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(stderrTail || `FFmpeg exited with code ${code}`));
    });
  });
}

async function runYtDlpDownload(params: {
  ytDlpBin: string;
  url: string;
  outputTemplate: string;
  mode: ExtractionMode;
  videoQuality: VideoQuality;
  cookieFile?: string;
  onProgress: (pct: number, speed?: string, eta?: string) => void;
}): Promise<string> {
  const formatSelector = (() => {
    if (params.mode === 'audio_only') {
      return 'bestaudio/best';
    }
    if (params.videoQuality === 'best') {
      return params.mode === 'video_only'
        ? 'bestvideo/best'
        : 'bestvideo+bestaudio/best';
    }
    return params.mode === 'video_only'
      ? `bestvideo[height<=${params.videoQuality}]/best[height<=${params.videoQuality}]/best`
      : `bestvideo[height<=${params.videoQuality}]+bestaudio/best[height<=${params.videoQuality}]/best`;
  })();

  const args = [
    '--no-playlist',
    '--no-warnings',
    '--newline',
    '--socket-timeout',
    '20',
    '--user-agent',
    USER_AGENT,
    '-f',
    formatSelector,
    '-o',
    params.outputTemplate,
  ];
  if (params.cookieFile) {
    args.push('--cookies', params.cookieFile);
  }
  args.push('--', params.url);

  await new Promise<void>((resolve, reject) => {
    const proc = spawn(params.ytDlpBin, args, { shell: false });
    let stderrTail = '';

    proc.stdout.on('data', (chunk: Buffer) => {
      const lines = chunk.toString('utf8').split(/\r?\n/);
      for (const line of lines) {
        const match = line.match(
          /\[download\]\s+(\d+(?:\.\d+)?)%(?:\s+of\s+\S+)?(?:\s+at\s+(\S+))?(?:\s+ETA\s+(\S+))?/
        );
        if (match) {
          const pct = Math.min(100, Math.max(0, Math.round(Number(match[1]))));
          params.onProgress(pct, match[2], match[3]);
        }
      }
    });

    proc.stderr.on('data', (chunk: Buffer) => {
      stderrTail = (stderrTail + chunk.toString('utf8')).slice(-2000);
    });

    proc.on('error', (err) => reject(err));
    proc.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(stderrTail || `yt-dlp exited with code ${code}`));
    });
  });

  const jobDir = path.dirname(params.outputTemplate);
  const files = await fsp.readdir(jobDir);
  const downloaded = files.find((f) => f.startsWith('source.') && !f.endsWith('.part'));
  if (!downloaded) {
    throw new Error('ჩამოტვირთული ფაილი ვერ მოიძებნა.');
  }
  return safeJobPath(jobDir, downloaded);
}

export async function createAndStartJob(input: {
  sourceUrl: string;
  title?: string;
  extractor?: 'yt-dlp' | 'ffprobe' | 'html-scanner' | 'browser-interceptor';
  mode: ExtractionMode;
  outputFormat: OutputFormat;
  videoQuality: VideoQuality;
  audioBitrate: AudioBitrate;
  startTime?: string;
  endTime?: string;
  duration?: number;
  thumbnail?: string;
  cookiesText?: string;
}): Promise<ExtractionJob> {
  const parsedUrl = await validatePublicHttpUrl(input.sourceUrl);
  const startTime = validateTimecode(input.startTime);
  const endTime = validateTimecode(input.endTime);

  if (startTime && endTime) {
    const s = timecodeToSeconds(startTime);
    const e = timecodeToSeconds(endTime);
    if (s !== undefined && e !== undefined && e <= s) {
      throw new Error('დასრულების დრო უნდა აღემატებოდეს დაწყების დროს.');
    }
  }

  const jobId = crypto.randomUUID();
  const jobDir = safeJobPath(JOBS_BASE_DIR, jobId);
  await fsp.mkdir(jobDir, { recursive: true });

  const safeTitle = input.title?.trim() || parsedUrl.hostname;
  const outputFilename = sanitizeFilename(safeTitle, input.outputFormat);

  const initialJob: ExtractionJob = {
    id: jobId,
    sourceUrl: parsedUrl.toString(),
    title: safeTitle,
    mode: input.mode,
    outputFormat: input.outputFormat,
    videoQuality: input.videoQuality,
    audioBitrate: input.audioBitrate,
    startTime,
    endTime,
    status: 'queued',
    progress: 0,
    stageLabel: 'მზადდება ამოღების რიგი...',
    outputFilename,
    duration: input.duration,
    thumbnail: input.thumbnail,
    createdAt: Date.now(),
  };

  const record: JobRecord = {
    job: initialJob,
    jobDir,
    listeners: new Set(),
  };
  jobStore.set(jobId, record);

  // Execute extraction pipeline asynchronously
  void (async () => {
    const cookieFile = await writeTempCookies(input.cookiesText).catch(() => undefined);
    try {
      const outputPath = safeJobPath(jobDir, outputFilename);
      const effectiveDuration = (() => {
        const s = timecodeToSeconds(startTime);
        const e = timecodeToSeconds(endTime);
        if (s !== undefined && e !== undefined && e > s) return e - s;
        if (e !== undefined) return e;
        if (input.duration && s !== undefined) return Math.max(1, input.duration - s);
        return input.duration;
      })();

      const isDirectFfprobeSource =
        input.extractor === 'ffprobe' ||
        input.extractor === 'html-scanner' ||
        input.extractor === 'browser-interceptor';
      let inputForFfmpeg: string;
      let isRemoteInput = false;

      if (isDirectFfprobeSource) {
        updateJob(record, {
          status: 'converting',
          progress: 5,
          stageLabel: 'ნაკადის პირდაპირი ამოღება და კონვერტაცია...',
        });
        inputForFfmpeg = parsedUrl.toString();
        isRemoteInput = true;
      } else {
        updateJob(record, {
          status: 'downloading',
          progress: 2,
          stageLabel: 'წყაროდან მედიის ჩამოტვირთვა...',
        });
        const ytDlpBin = await ensureYtDlpBinary();
        const sourceTemplate = safeJobPath(jobDir, 'source.%(ext)s');

        try {
          inputForFfmpeg = await runYtDlpDownload({
            ytDlpBin,
            url: parsedUrl.toString(),
            outputTemplate: sourceTemplate,
            mode: input.mode,
            videoQuality: input.videoQuality,
            cookieFile,
            onProgress: (pct, speed, eta) => {
              // Map download progress to 0-65%
              const scaled = Math.round(pct * 0.65);
              updateJob(record, {
                status: 'downloading',
                progress: scaled,
                speed,
                eta,
                stageLabel: `ჩამოტვირთვა (${pct}%)`,
              });
            },
          });
        } catch (ytErr) {
          // If yt-dlp fails on a direct media stream, fallback to direct ffmpeg input
          const probed = await runFfprobe(parsedUrl.toString());
          if (!probed) {
            throw ytErr;
          }
          inputForFfmpeg = parsedUrl.toString();
          isRemoteInput = true;
        }
      }

      updateJob(record, {
        status: 'converting',
        progress: isRemoteInput ? 10 : 70,
        speed: undefined,
        eta: undefined,
        stageLabel: `კონვერტაცია ${input.outputFormat.toUpperCase()} ფორმატში...`,
      });

      const ffmpegArgs = buildFfmpegArgs({
        inputPathOrUrl: inputForFfmpeg,
        outputPath,
        mode: input.mode,
        outputFormat: input.outputFormat,
        videoQuality: input.videoQuality,
        audioBitrate: input.audioBitrate,
        startTime,
        endTime,
        isRemoteInput,
      });

      await runFfmpegWithProgress(ffmpegArgs, effectiveDuration, (ffPct) => {
        const mapped = isRemoteInput ? ffPct : Math.round(70 + ffPct * 0.29);
        updateJob(record, {
          status: 'converting',
          progress: Math.min(99, mapped),
          stageLabel: `კონვერტაცია ${input.outputFormat.toUpperCase()} (${ffPct}%)`,
        });
      });

      const stat = await fsp.stat(outputPath);
      if (stat.size === 0) {
        throw new Error('მიღებული ფაილი ცარიელია.');
      }

      const saved = await saveExtractedFileToLibrary({
        id: jobId,
        sourceFilePath: outputPath,
        title: safeTitle,
        sourceUrl: parsedUrl.toString(),
        mode: input.mode,
        outputFormat: input.outputFormat,
        videoQuality: input.videoQuality,
        audioBitrate: input.audioBitrate,
        duration: input.duration,
        thumbnail: input.thumbnail,
      });

      record.filePath = saved.filePath;
      updateJob(record, {
        status: 'completed',
        progress: 100,
        outputSize: saved.item.size,
        duration: saved.item.duration ?? input.duration,
        libraryItemId: saved.item.id,
        stageLabel: 'შენახულია დირექტორიაში',
        completedAt: Date.now(),
      });

      // Clean up temporary scratch files now that the output is stored in mediavault-library
      await fsp.rm(jobDir, { recursive: true, force: true }).catch(() => {});
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'უცნობი შეცდომა დამუშავებისას.';
      const cleanMsg = /Sign in to confirm you.?re not a bot/i.test(msg)
        ? 'პლატფორმა ითხოვს Cookies ავტორიზაციას.'
        : msg.slice(0, 260);
      updateJob(record, {
        status: 'failed',
        error: cleanMsg,
        stageLabel: 'ამოღება ვერ მოხერხდა',
      });
    } finally {
      if (cookieFile) {
        await fsp.rm(cookieFile, { force: true }).catch(() => {});
      }
    }
  })();

  return initialJob;
}
