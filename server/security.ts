import dns from 'node:dns/promises';
import net from 'node:net';
import path from 'node:path';
import type { AudioBitrate, ExtractionMode, OutputFormat, VideoQuality } from '../src/types/media.ts';

export const ALLOWED_VIDEO_FORMATS: readonly OutputFormat[] = [
  'mp4',
  'mkv',
  'webm',
  'mov',
  'avi',
  'gif',
];

export const ALLOWED_AUDIO_FORMATS: readonly OutputFormat[] = [
  'mp3',
  'm4a',
  'wav',
  'flac',
  'ogg',
  'opus',
  'aac',
];

export const ALL_ALLOWED_FORMATS: readonly OutputFormat[] = [
  ...ALLOWED_VIDEO_FORMATS,
  ...ALLOWED_AUDIO_FORMATS,
];

export const ALLOWED_MODES: readonly ExtractionMode[] = [
  'video_audio',
  'audio_only',
  'video_only',
];

export const ALLOWED_VIDEO_QUALITIES: readonly VideoQuality[] = [
  'best',
  '1080',
  '720',
  '480',
  '360',
];

export const ALLOWED_AUDIO_BITRATES: readonly AudioBitrate[] = [
  '320k',
  '192k',
  '128k',
  'lossless',
];

function ipv4ToInt(ip: string): number {
  const parts = ip.split('.').map(Number);
  return ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0;
}

function isPrivateOrReservedIPv4(ip: string): boolean {
  if (net.isIPv4(ip) === false) return true;
  const num = ipv4ToInt(ip);
  const ranges: Array<[number, number]> = [
    [ipv4ToInt('0.0.0.0'), ipv4ToInt('0.255.255.255')],       // Unspecified
    [ipv4ToInt('10.0.0.0'), ipv4ToInt('10.255.255.255')],     // RFC1918
    [ipv4ToInt('100.64.0.0'), ipv4ToInt('100.127.255.255')],  // CGNAT
    [ipv4ToInt('127.0.0.0'), ipv4ToInt('127.255.255.255')],   // Loopback
    [ipv4ToInt('169.254.0.0'), ipv4ToInt('169.254.255.255')], // Link-local / Metadata
    [ipv4ToInt('172.16.0.0'), ipv4ToInt('172.31.255.255')],   // RFC1918
    [ipv4ToInt('192.0.0.0'), ipv4ToInt('192.0.0.255')],       // IETF protocol
    [ipv4ToInt('192.0.2.0'), ipv4ToInt('192.0.2.255')],       // TEST-NET-1
    [ipv4ToInt('192.168.0.0'), ipv4ToInt('192.168.255.255')], // RFC1918
    [ipv4ToInt('198.18.0.0'), ipv4ToInt('198.19.255.255')],   // Benchmarking
    [ipv4ToInt('224.0.0.0'), ipv4ToInt('255.255.255.255')],   // Multicast & Reserved
  ];
  return ranges.some(([start, end]) => num >= start && num <= end);
}

function isPrivateOrReservedIPv6(ip: string): boolean {
  const normalized = ip.toLowerCase().split('%')[0];
  if (normalized === '::' || normalized === '::1') return true;
  if (normalized.startsWith('::ffff:')) {
    const mappedV4 = normalized.slice('::ffff:'.length);
    if (net.isIPv4(mappedV4)) {
      return isPrivateOrReservedIPv4(mappedV4);
    }
  }
  // Unique local addresses fc00::/7 (fc.. or fd..)
  if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true;
  // Link-local fe80::/10 (fe80..febf)
  if (/^fe[89ab][0-9a-f]:/i.test(normalized)) return true;
  // Multicast ff00::/8
  if (normalized.startsWith('ff')) return true;
  return false;
}

export function isBlockedIp(ip: string): boolean {
  const version = net.isIP(ip);
  if (version === 4) return isPrivateOrReservedIPv4(ip);
  if (version === 6) return isPrivateOrReservedIPv6(ip);
  return true;
}

export async function validatePublicHttpUrl(rawUrl: string): Promise<URL> {
  if (typeof rawUrl !== 'string') {
    throw new Error('ბმული აუცილებელია.');
  }
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048) {
    throw new Error('ბმული ცარიელია ან ზედმეტად გრძელია.');
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('არასწორი URL ფორმატი. გთხოვთ შეიყვანოთ სრული http:// ან https:// ბმული.');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('მხარდაჭერილია მხოლოდ http:// და https:// ბმულები.');
  }

  if (parsed.username || parsed.password) {
    throw new Error('ბმული არ უნდა შეიცავდეს ჩაშენებულ ავტორიზაციის მონაცემებს.');
  }

  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    throw new Error('შიდა ან ლოკალური ქსელის მისამართები დაბლოკილია.');
  }

  const ipLiteral = host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;
  if (net.isIP(ipLiteral) !== 0) {
    if (isBlockedIp(ipLiteral)) {
      throw new Error('ლოკალური ან პრივატული IP მისამართი დაბლოკილია.');
    }
    return parsed;
  }

  let resolved: Array<{ address: string; family: number }>;
  try {
    resolved = await dns.lookup(host, { all: true });
  } catch {
    throw new Error('დომენის მისამართის მოძიება ვერ მოხერხდა. შეამოწმეთ ბმული.');
  }

  if (!resolved.length || resolved.some((entry) => isBlockedIp(entry.address))) {
    throw new Error('მიზნობრივი მისამართი მიუწვდომელია უსაფრთხოების წესების გამო.');
  }

  return parsed;
}

export function safeJobPath(baseDir: string, ...segments: string[]): string {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, ...segments);
  if (!resolvedTarget.startsWith(resolvedBase + path.sep)) {
    throw new Error('Invalid file path boundary');
  }
  return resolvedTarget;
}

export function sanitizeFilename(rawName: string, ext: string): string {
  const cleaned = rawName
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 96);

  const base = cleaned || 'mediavault_extract';
  const safeExt = ext.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'mp4';
  return `${base}.${safeExt}`;
}

export function validateTimecode(raw?: string): string | undefined {
  if (!raw || !raw.trim()) return undefined;
  const trimmed = raw.trim();
  if (!/^\d{1,3}(:\d{1,2}){0,2}(\.\d{1,3})?$/.test(trimmed)) {
    throw new Error('დროის ფორმატი უნდა იყოს HH:MM:SS ან წამები (მაგ: 01:25).');
  }
  return trimmed;
}

export function timecodeToSeconds(tc?: string): number | undefined {
  if (!tc) return undefined;
  const parts = tc.split(':').map(Number);
  if (parts.some((n) => Number.isNaN(n) || n < 0)) return undefined;
  if (parts.length === 1) return parts[0];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return undefined;
}
