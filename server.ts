import express, { type NextFunction, type Request, type Response } from 'express';
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import multer from 'multer';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const FREE_TIER_SAFE = process.env.FREE_TIER_SAFE === 'true';

const MAX_UPLOAD_MB = Math.max(
  10,
  Math.min(250, Number(process.env.MAX_UPLOAD_MB) || (FREE_TIER_SAFE ? 50 : 250))
);
const MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024;
const DIRECT_MAX_MB = Math.max(
  20,
  Math.min(500, Number(process.env.DIRECT_MAX_MB) || (FREE_TIER_SAFE ? 280 : 350))
);
const FFMPEG_THREADS = Math.max(1, Math.min(4, Number(process.env.FFMPEG_THREADS) || (FREE_TIER_SAFE ? 1 : 2)));
const FFMPEG_TIMEOUT_MS = FREE_TIER_SAFE ? 8 * 60 * 1000 : 15 * 60 * 1000;
const MAX_CONCURRENT_JOBS = Math.max(
  1,
  Math.min(4, Number(process.env.MAX_CONCURRENT_JOBS) || (FREE_TIER_SAFE ? 1 : 2))
);
const RATE_LIMIT_PER_MIN = Math.max(
  5,
  Math.min(120, Number(process.env.RATE_LIMIT_PER_MIN) || (FREE_TIER_SAFE ? 20 : 60))
);
const TIKTOK_MAX_DOWNLOAD_MB = Math.max(
  15,
  Math.min(200, Number(process.env.TIKTOK_MAX_DOWNLOAD_MB) || (FREE_TIER_SAFE ? 80 : 150))
);
const TIKTOK_MAX_AUDIO_REENCODE_MB = Math.max(
  5,
  Math.min(60, Number(process.env.TIKTOK_MAX_AUDIO_REENCODE_MB) || (FREE_TIER_SAFE ? 20 : 60))
);

const TEMP_DIR = path.resolve(os.tmpdir(), 'klipkonvert-media');
fs.mkdirSync(TEMP_DIR, { recursive: true });

const LOADER_BASE = 'https://loader.to/api';
const LEGACY_CONVERT2MP3_BASE = 'https://convert2mp3s.com/api';

const YTDLP_DOWNLOAD_PATH = path.resolve(TEMP_DIR, 'yt-dlp');
const YTDLP_OFFICIAL_RELEASE_URL =
  'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux';

function resolveYtDlpBin(): string | null {
  const candidates = [
    process.env.YTDLP_BIN,
    '/usr/local/bin/yt-dlp',
    '/usr/bin/yt-dlp',
    '/tmp/yt-dlp',
    YTDLP_DOWNLOAD_PATH,
  ].filter((p): p is string => Boolean(p && p.trim()));

  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate) && fs.statSync(candidate).size > 1_000_000) {
        return candidate;
      }
    } catch {
      // continue
    }
  }
  return null;
}

let ytDlpBootstrapPromise: Promise<string | null> | null = null;

async function ensureYtDlpBin(): Promise<string | null> {
  const existing = resolveYtDlpBin();
  if (existing) return existing;

  if (process.platform !== 'linux' || process.arch !== 'x64') {
    return null;
  }

  if (!ytDlpBootstrapPromise) {
    ytDlpBootstrapPromise = (async () => {
      const partPath = path.resolve(TEMP_DIR, 'yt-dlp.part');
      if (!partPath.startsWith(TEMP_DIR + path.sep) || !YTDLP_DOWNLOAD_PATH.startsWith(TEMP_DIR + path.sep)) {
        return null;
      }
      try {
        console.log('Bootstrapping yt-dlp_linux binary into TEMP_DIR...');
        const resp = await fetch(YTDLP_OFFICIAL_RELEASE_URL, {
          redirect: 'follow',
          signal: AbortSignal.timeout(45_000),
        });
        if (!resp.ok || !resp.body) {
          return null;
        }
        const fileStream = fs.createWriteStream(partPath, { mode: 0o755 });
        const nodeReadable = Readable.fromWeb(resp.body as Parameters<typeof Readable.fromWeb>[0]);
        await new Promise<void>((resolve, reject) => {
          nodeReadable.pipe(fileStream);
          fileStream.on('finish', () => fileStream.close(() => resolve()));
          fileStream.on('error', reject);
          nodeReadable.on('error', reject);
        });
        const stat = fs.statSync(partPath);
        if (stat.size < 10 * 1024 * 1024) {
          safeUnlink(partPath);
          return null;
        }
        fs.chmodSync(partPath, 0o755);
        fs.renameSync(partPath, YTDLP_DOWNLOAD_PATH);
        console.log(`yt-dlp_linux bootstrapped (${Math.round(stat.size / (1024 * 1024))} MB)`);
        return YTDLP_DOWNLOAD_PATH;
      } catch (err) {
        safeUnlink(partPath);
        console.error('Failed to bootstrap yt-dlp_linux:', err instanceof Error ? err.message : 'unknown');
        return null;
      } finally {
        ytDlpBootstrapPromise = null;
      }
    })();
  }

  return ytDlpBootstrapPromise;
}

function getOptionalCookiesFile(): string | null {
  const rawEnv = process.env.YOUTUBE_COOKIES_BASE64;
  if (!rawEnv || !rawEnv.trim()) return null;
  const target = path.resolve(TEMP_DIR, 'yt-cookies.txt');
  if (!target.startsWith(TEMP_DIR + path.sep)) return null;
  try {
    // Strip accidental surrounding quotes and whitespace/newlines
    const cleaned = rawEnv.trim().replace(/^["']|["']$/g, '').replace(/\s+/g, '');
    if (!cleaned) return null;
    const content = Buffer.from(cleaned, 'base64').toString('utf8');
    const isNetscapeCookie =
      content.length >= 20 &&
      (/#\s*Netscape\s+HTTP\s+Cookie/i.test(content) ||
        content.includes('.youtube.com\t') ||
        content.includes('.google.com\t'));
    if (!isNetscapeCookie) {
      console.warn('YOUTUBE_COOKIES_BASE64 is present but does not appear to be valid base64-encoded Netscape cookies.txt');
      return null;
    }
    fs.writeFileSync(target, content, { mode: 0o600 });
    return target;
  } catch {
    return null;
  }
}

// --- Lightweight In-Memory Rate Limiter & Quota Protection ---
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

function pruneRateBuckets() {
  const now = Date.now();
  for (const [key, bucket] of rateBuckets) {
    if (bucket.resetAt <= now) rateBuckets.delete(key);
  }
  if (rateBuckets.size > 2000) rateBuckets.clear();
}

function rateLimit(maxPerMin: number) {
  return (req: Request, res: Response, next: NextFunction) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const key = `${req.path}:${ip}`;
    const now = Date.now();
    const existing = rateBuckets.get(key);

    if (!existing || existing.resetAt <= now) {
      if (rateBuckets.size > 1500) pruneRateBuckets();
      rateBuckets.set(key, { count: 1, resetAt: now + 60_000 });
      next();
      return;
    }

    if (existing.count >= maxPerMin) {
      const retryAfterSec = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error: `Terlalu banyak permintaan dalam waktu singkat. Coba lagi dalam ${retryAfterSec} detik agar kuota server tetap aman.`,
      });
      return;
    }

    existing.count += 1;
    next();
  };
}

// --- In-Memory TTL Cache ---
const inspectCache = new Map<string, { value: Record<string, unknown>; expiresAt: number }>();
const INSPECT_CACHE_TTL_MS = 10 * 60 * 1000;
const INSPECT_CACHE_MAX = 200;

let statusCache: { value: Record<string, unknown>; expiresAt: number } | null = null;
const STATUS_CACHE_TTL_MS = 2 * 60 * 1000;

function getCachedInspect(url: string): Record<string, unknown> | null {
  const hit = inspectCache.get(url);
  if (!hit) return null;
  if (hit.expiresAt <= Date.now()) {
    inspectCache.delete(url);
    return null;
  }
  return hit.value;
}

function setCachedInspect(url: string, value: Record<string, unknown>) {
  if (inspectCache.size >= INSPECT_CACHE_MAX) {
    const oldestKey = inspectCache.keys().next().value;
    if (oldestKey) inspectCache.delete(oldestKey);
  }
  inspectCache.set(url, { value, expiresAt: Date.now() + INSPECT_CACHE_TTL_MS });
}

// Server-side thumbnail URL cache keyed by canonical video URL (avoids arbitrary URL proxying)
const thumbnailCache = new Map<string, { imgUrl: string; expiresAt: number }>();
const THUMB_CACHE_TTL_MS = 30 * 60 * 1000;
const THUMB_CACHE_MAX = 300;

function setCachedThumbnail(canonicalVideoUrl: string, imgUrl: string) {
  if (thumbnailCache.size >= THUMB_CACHE_MAX) {
    const oldestKey = thumbnailCache.keys().next().value;
    if (oldestKey) thumbnailCache.delete(oldestKey);
  }
  thumbnailCache.set(canonicalVideoUrl, { imgUrl, expiresAt: Date.now() + THUMB_CACHE_TTL_MS });
}

function getCachedThumbnail(canonicalVideoUrl: string): string | null {
  const hit = thumbnailCache.get(canonicalVideoUrl);
  if (!hit) return null;
  if (hit.expiresAt <= Date.now()) {
    thumbnailCache.delete(canonicalVideoUrl);
    return null;
  }
  return hit.imgUrl;
}

const ALLOWED_THUMB_SUFFIXES = [
  '.ytimg.com',
  '.ggpht.com',
  '.fbcdn.net',
  '.facebook.com',
  '.cdninstagram.com',
  '.instagram.com',
  '.tiktokcdn.com',
  '.tiktokcdn-us.com',
  '.tiktokcdn-eu.com',
  '.tikwm.com',
  '.byteoversea.com',
  '.ibytedtos.com',
  '.twimg.com',
  '.vimeocdn.com',
  '.sndcdn.com',
  '.dmcdn.net',
  '.dailymotion.com',
  '.userapi.com',
  '.vkuserphoto.ru',
  '.vk-cdn.net',
  '.akamaized.net',
];

function isAllowedThumbnailUrl(candidate: string | null | undefined): string | null {
  const safe = isSafeHttpsUrl(candidate);
  if (!safe) return null;
  try {
    const host = new URL(safe).hostname.toLowerCase();
    const ok = ALLOWED_THUMB_SUFFIXES.some((suffix) => host === suffix.slice(1) || host.endsWith(suffix));
    return ok ? safe : null;
  } catch {
    return null;
  }
}

function cleanFacebookTitle(rawTitle: string, uploader?: string): string {
  let cleaned = rawTitle.trim();
  // Strip noisy view/reaction counts prefix added by Facebook HTML/yt-dlp (e.g. "27K views · 426 reactions | Title | Author")
  cleaned = cleaned.replace(/^\s*[\d.,]+\s*[KMB]?\s+(?:views|tayangan|reactions?|tanggapan|likes?|suka)(?:\s*·\s*[\d.,]+\s*[KMB]?\s+(?:views|tayangan|reactions?|tanggapan|likes?|suka|comments?|komentar|shares?))*\s*\|\s*/i, '');
  if (uploader && uploader.trim()) {
    const escaped = uploader.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    cleaned = cleaned.replace(new RegExp(`\\s*\\|\\s*${escaped}\\s*$`, 'i'), '');
  }
  return cleaned.trim() || rawTitle.trim();
}

// --- Concurrency Guard for Low-RAM Render Free Tier ---
let activeFfmpegJobs = 0;

function acquireFfmpegSlot(): boolean {
  if (activeFfmpegJobs >= MAX_CONCURRENT_JOBS) return false;
  activeFfmpegJobs += 1;
  return true;
}

function releaseFfmpegSlot() {
  activeFfmpegJobs = Math.max(0, activeFfmpegJobs - 1);
}

const DIRECT_JOB_TTL_MS = 5 * 60 * 1000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type DirectJobPhase = 'preparing' | 'downloading' | 'converting' | 'ready' | 'error' | 'cancelled';

interface DirectJob {
  id: string;
  format: string;
  platform: string;
  platformLabel: string;
  realTitle: string;
  phase: DirectJobPhase;
  percent: number;
  message: string;
  speed: string | null;
  eta: string | null;
  downloaded: string | null;
  total: string | null;
  filename: string | null;
  sizeBytes: number | null;
  fileUrl: string | null;
  filePath: string | null;
  finalExt: string | null;
  code: string | null;
  error: string | null;
  child: ChildProcess | null;
  convertTimer: NodeJS.Timeout | null;
  timeoutTimer: NodeJS.Timeout | null;
  expireTimer: NodeJS.Timeout | null;
  slotReleased: boolean;
  cancelled: boolean;
  streaming: boolean;
  subscribers: Set<Response>;
  createdAt: number;
}

const directJobs = new Map<string, DirectJob>();

function serializeDirectJob(job: DirectJob) {
  return {
    jobId: job.id,
    phase: job.phase,
    percent: Math.max(0, Math.min(100, Math.round(job.percent))),
    message: job.message,
    speed: job.speed,
    eta: job.eta,
    downloaded: job.downloaded,
    total: job.total,
    filename: job.filename,
    sizeBytes: job.sizeBytes,
    fileUrl: job.fileUrl,
    code: job.code,
    error: job.error,
  };
}

function broadcastDirectJob(job: DirectJob) {
  const payload = `data: ${JSON.stringify(serializeDirectJob(job))}\n\n`;
  for (const res of job.subscribers) {
    try {
      res.write(payload);
    } catch {
      job.subscribers.delete(res);
    }
  }
}

function closeDirectJobSubscribers(job: DirectJob) {
  for (const res of job.subscribers) {
    try {
      res.end();
    } catch {
      // ignore
    }
  }
  job.subscribers.clear();
}

function listProducedJobFiles(jobId: string): string[] {
  try {
    return fs
      .readdirSync(TEMP_DIR)
      .filter((name) => name.startsWith(`dl-${jobId}.`))
      .map((name) => path.resolve(TEMP_DIR, name))
      .filter((full) => full.startsWith(TEMP_DIR + path.sep));
  } catch {
    return [];
  }
}

function releaseJobSlot(job: DirectJob) {
  if (!job.slotReleased) {
    job.slotReleased = true;
    releaseFfmpegSlot();
  }
}

function clearJobTimers(job: DirectJob) {
  if (job.convertTimer) {
    clearInterval(job.convertTimer);
    job.convertTimer = null;
  }
  if (job.timeoutTimer) {
    clearTimeout(job.timeoutTimer);
    job.timeoutTimer = null;
  }
  if (job.expireTimer) {
    clearTimeout(job.expireTimer);
    job.expireTimer = null;
  }
}

function destroyDirectJob(job: DirectJob, removeFromMap = true) {
  clearJobTimers(job);
  if (job.child && job.child.exitCode === null) {
    const proc = job.child;
    try {
      proc.kill('SIGTERM');
    } catch {
      // ignore
    }
    setTimeout(() => {
      if (proc.exitCode === null) {
        try {
          proc.kill('SIGKILL');
        } catch {
          // ignore
        }
      }
    }, 2000).unref();
  }
  job.child = null;
  for (const f of listProducedJobFiles(job.id)) {
    safeUnlink(f);
  }
  job.filePath = null;
  releaseJobSlot(job);
  closeDirectJobSubscribers(job);
  if (removeFromMap) {
    directJobs.delete(job.id);
  }
}

function sweepStaleTempFiles(maxAgeMs = 20 * 60 * 1000) {
  try {
    const now = Date.now();
    const activePrefixes = Array.from(directJobs.keys()).map((id) => `dl-${id}.`);
    const entries = fs.readdirSync(TEMP_DIR);
    for (const name of entries) {
      if (name === 'yt-cookies.txt' || name === 'yt-dlp' || name === 'yt-dlp.part') continue;
      if (maxAgeMs > 0 && activePrefixes.some((p) => name.startsWith(p))) continue;
      const fullPath = path.resolve(TEMP_DIR, name);
      if (!fullPath.startsWith(TEMP_DIR + path.sep)) continue;
      try {
        const stat = fs.statSync(fullPath);
        if (stat.isFile() && now - stat.mtimeMs > maxAgeMs) {
          fs.unlinkSync(fullPath);
        }
      } catch {
        // ignore
      }
    }
    for (const job of directJobs.values()) {
      if (
        (job.phase === 'ready' || job.phase === 'error' || job.phase === 'cancelled') &&
        !job.streaming &&
        now - job.createdAt > DIRECT_JOB_TTL_MS + 60_000
      ) {
        destroyDirectJob(job, true);
      }
    }
  } catch {
    // ignore
  }
}

sweepStaleTempFiles(0);
const sweepTimer = setInterval(() => {
  sweepStaleTempFiles();
  pruneRateBuckets();
}, 2 * 60 * 1000);
sweepTimer.unref();

const ALLOWED_PLATFORMS: Record<string, { label: string; hosts: string[] }> = {
  youtube: {
    label: 'YouTube',
    hosts: ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be'],
  },
  facebook: {
    label: 'Facebook',
    hosts: ['facebook.com', 'www.facebook.com', 'm.facebook.com', 'web.facebook.com', 'fb.watch', 'fb.com', 'www.fb.com'],
  },
  tiktok: {
    label: 'TikTok',
    hosts: ['tiktok.com', 'www.tiktok.com', 'm.tiktok.com', 'vm.tiktok.com', 'vt.tiktok.com'],
  },
  soundcloud: {
    label: 'SoundCloud',
    hosts: ['soundcloud.com', 'www.soundcloud.com', 'm.soundcloud.com'],
  },
  instagram: {
    label: 'Instagram',
    hosts: ['instagram.com', 'www.instagram.com'],
  },
  twitter: {
    label: 'Twitter / X',
    hosts: ['twitter.com', 'www.twitter.com', 'mobile.twitter.com', 'x.com', 'www.x.com'],
  },
  vimeo: {
    label: 'Vimeo',
    hosts: ['vimeo.com', 'www.vimeo.com', 'player.vimeo.com'],
  },
  dailymotion: {
    label: 'Dailymotion',
    hosts: ['dailymotion.com', 'www.dailymotion.com', 'dai.ly'],
  },
  vk: {
    label: 'VK',
    hosts: ['vk.com', 'www.vk.com', 'm.vk.com'],
  },
  aol: {
    label: 'AOL Video',
    hosts: ['aol.com', 'www.aol.com', 'video.aol.com'],
  },
};

const ALL_ALLOWED_HOSTS = new Set(Object.values(ALLOWED_PLATFORMS).flatMap((p) => p.hosts));
const TIKTOK_HOSTS = new Set(ALLOWED_PLATFORMS.tiktok.hosts);

const ALLOWED_TIKTOK_CDN_SUFFIXES = [
  '.tiktokcdn.com',
  '.tiktokcdn-us.com',
  '.tiktokcdn-eu.com',
  '.tikwm.com',
  '.byteoversea.com',
  '.ibytedtos.com',
  '.tiktokv.com',
];

function isPrivateOrBlockedHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (lower === 'localhost' || lower === '0.0.0.0' || lower === '::1' || lower.endsWith('.local')) {
    return true;
  }
  const ipv4Match = lower.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const [, a, b] = ipv4Match.map(Number);
    if (
      a === 10 ||
      a === 127 ||
      a === 0 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168)
    ) {
      return true;
    }
  }
  return false;
}

function isAllowedTikTokCdnUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'https:') return null;
    const host = u.hostname.toLowerCase();
    if (isPrivateOrBlockedHost(host)) return null;
    const allowed = ALLOWED_TIKTOK_CDN_SUFFIXES.some((suffix) => host.endsWith(suffix));
    return allowed ? u.toString() : null;
  } catch {
    return null;
  }
}

function parseAllowedVideoUrl(raw: string): { url: URL; platform: string; platformLabel: string } | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 1000) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  if (isPrivateOrBlockedHost(host) || !ALL_ALLOWED_HOSTS.has(host)) {
    return null;
  }

  for (const [key, info] of Object.entries(ALLOWED_PLATFORMS)) {
    if (info.hosts.includes(host)) {
      return { url: parsed, platform: key, platformLabel: info.label };
    }
  }
  return null;
}

function parseTikTokUrl(raw: string): URL | null {
  if (typeof raw !== 'string') return null;
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    const host = u.hostname.toLowerCase();
    if (isPrivateOrBlockedHost(host) || !TIKTOK_HOSTS.has(host)) return null;
    return u;
  } catch {
    return null;
  }
}

function extractYouTubeId(parsed: URL): string | null {
  const host = parsed.hostname.toLowerCase();
  if (host === 'youtu.be') {
    const id = parsed.pathname.split('/').filter(Boolean)[0];
    return id && /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : null;
  }
  const v = parsed.searchParams.get('v');
  if (v && /^[a-zA-Z0-9_-]{11}$/.test(v)) return v;

  const pathMatch = parsed.pathname.match(/^\/(?:shorts|embed|live|v)\/([a-zA-Z0-9_-]{11})/);
  return pathMatch ? pathMatch[1] : null;
}

function extractFacebookId(parsed: URL): { id: string | null; kind: string } {
  const vParam = parsed.searchParams.get('v');
  if (vParam && /^\d{5,25}$/.test(vParam)) return { id: vParam, kind: 'Watch' };
  const reelMatch = parsed.pathname.match(/\/reel\/(\d{5,25})/);
  if (reelMatch) return { id: reelMatch[1], kind: 'Reels' };
  const videoMatch = parsed.pathname.match(/\/videos\/(?:[^/]+\/)?(\d{5,25})/);
  if (videoMatch) return { id: videoMatch[1], kind: 'Video' };
  const shareMatch = parsed.pathname.match(/\/share\/(?:v|r)\/([a-zA-Z0-9_-]+)/);
  if (shareMatch) return { id: shareMatch[1], kind: 'Share Link' };
  if (parsed.hostname.toLowerCase() === 'fb.watch') {
    const code = parsed.pathname.split('/').filter(Boolean)[0];
    return { id: code && /^[a-zA-Z0-9_-]+$/.test(code) ? code : null, kind: 'fb.watch' };
  }
  return { id: null, kind: 'Video' };
}

function extractTikTokId(parsed: URL): string | null {
  const m = parsed.pathname.match(/\/video\/(\d{8,25})/);
  if (m) return m[1];
  const p = parsed.pathname.match(/\/photo\/(\d{8,25})/);
  return p ? p[1] : null;
}

function parseIsoDurationToSeconds(iso: string): number | null {
  const match = iso.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i);
  if (!match) return null;
  const h = Number(match[1] || 0);
  const m = Number(match[2] || 0);
  const s = Number(match[3] || 0);
  const total = h * 3600 + m * 60 + s;
  return Number.isFinite(total) && total > 0 && total <= 86_400 * 3 ? total : null;
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;|&#0*39;|&#x0*27;/gi, "'")
    .replace(/&nbsp;|&#xa0;|&#160;/gi, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code < 1114111 ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_, num) => {
      const code = Number(num);
      return Number.isFinite(code) && code > 0 && code < 1114111 ? String.fromCodePoint(code) : '';
    });
}

// Preserves clean readable video titles (including Indonesian characters & spaces)
function sanitizeTitleFilename(rawTitle: string, ext: string): { display: string; ascii: string; header: string } {
  const safeExt = ext.replace(/[^a-zA-Z0-9]/g, '').toLowerCase() || 'mp4';
  const cleaned = rawTitle
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/[<>:"/\\|?*#]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120)
    .replace(/[. ]+$/, '');

  const base = cleaned || 'klipkonvert-media';
  const display = `${base}.${safeExt}`;

  const asciiBase = base
    .normalize('NFKD')
    .replace(/[^\x20-\x7E]/g, '')
    .replace(/["'\\;]/g, '')
    .trim()
    .slice(0, 100) || 'klipkonvert-media';
  const ascii = `${asciiBase}.${safeExt}`;

  const utf8Encoded = encodeURIComponent(display).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  const header = `attachment; filename="${ascii}"; filename*=UTF-8''${utf8Encoded}`;

  return { display, ascii, header };
}

function extractMetaTag(html: string, propertyName: string): string | null {
  const re1 = new RegExp(
    `<meta[^>]+(?:property|name|itemprop)=["']${propertyName}["'][^>]+content=["']([^"']{1,2000})["']`,
    'i'
  );
  const m1 = html.match(re1);
  if (m1?.[1]) return decodeHtmlEntities(m1[1].trim());

  const re2 = new RegExp(
    `<meta[^>]+content=["']([^"']{1,2000})["'][^>]+(?:property|name|itemprop)=["']${propertyName}["']`,
    'i'
  );
  const m2 = html.match(re2);
  return m2?.[1] ? decodeHtmlEntities(m2[1].trim()) : null;
}

async function fetchOpenGraphMeta(targetUrl: string): Promise<{
  title: string | null;
  image: string | null;
  durationSec: number | null;
}> {
  try {
    const resp = await fetch(targetUrl, {
      method: 'GET',
      redirect: 'follow',
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; KlipKonvert/1.0)',
        Accept: 'text/html',
      },
      signal: AbortSignal.timeout(8000),
    });
    if (!resp.ok || !(resp.headers.get('content-type') || '').includes('text/html')) {
      return { title: null, image: null, durationSec: null };
    }
    const text = (await resp.text()).slice(0, 350_000);
    const ogTitle = extractMetaTag(text, 'og:title');
    const ogImage =
      extractMetaTag(text, 'og:image') ||
      extractMetaTag(text, 'og:image:url') ||
      extractMetaTag(text, 'twitter:image');
    const ogDur = extractMetaTag(text, 'video:duration') || extractMetaTag(text, 'duration');
    const numDur = ogDur ? safePositiveNumber(ogDur) ?? parseIsoDurationToSeconds(ogDur) : null;
    return {
      title: ogTitle,
      image: isAllowedThumbnailUrl(ogImage),
      durationSec: numDur,
    };
  } catch {
    return { title: null, image: null, durationSec: null };
  }
}

function buildActiveLoaderEndpoints(encodedUrl: string) {
  return {
    singleMp3: `${LOADER_BASE}/button/?url=${encodedUrl}&f=mp3`,
    singleMp4: `${LOADER_BASE}/button/?url=${encodedUrl}&f=720`,
    singleWebm: `${LOADER_BASE}/button/?url=${encodedUrl}&f=webm`,
    buttonMp3: `${LOADER_BASE}/button/?url=${encodedUrl}&f=mp3`,
    buttonMp4: `${LOADER_BASE}/button/?url=${encodedUrl}&f=720`,
    buttonWebm: `${LOADER_BASE}/button/?url=${encodedUrl}&f=webm`,
    widget: `${LOADER_BASE}/card2/?url=${encodedUrl}`,
    widgetv2: `${LOADER_BASE}/widget/?url=${encodedUrl}`,
  };
}

function buildLegacyEndpoints(encodedUrl: string) {
  return {
    singleMp3: `${LEGACY_CONVERT2MP3_BASE}/single/mp3?url=${encodedUrl}`,
    singleMp4: `${LEGACY_CONVERT2MP3_BASE}/single/mp4?url=${encodedUrl}`,
    singleWebm: `${LEGACY_CONVERT2MP3_BASE}/single/webm?url=${encodedUrl}`,
    buttonMp3: `${LEGACY_CONVERT2MP3_BASE}/button/mp3?url=${encodedUrl}`,
    buttonMp4: `${LEGACY_CONVERT2MP3_BASE}/button/mp4?url=${encodedUrl}`,
    buttonWebm: `${LEGACY_CONVERT2MP3_BASE}/button/webm?url=${encodedUrl}`,
    widget: `${LEGACY_CONVERT2MP3_BASE}/widget?url=${encodedUrl}`,
    widgetv2: `${LEGACY_CONVERT2MP3_BASE}/widgetv2?url=${encodedUrl}`,
  };
}

function isSafeHttpsUrl(candidate: string | null | undefined): string | null {
  if (!candidate) return null;
  try {
    const u = new URL(candidate);
    return u.protocol === 'https:' ? u.toString() : null;
  } catch {
    return null;
  }
}

function safePositiveNumber(value: unknown): number | null {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
}

function safeUnlink(filePath: string) {
  try {
    const resolved = path.resolve(filePath);
    if (resolved.startsWith(TEMP_DIR + path.sep) && fs.existsSync(resolved)) {
      fs.unlinkSync(resolved);
    }
  } catch {
    // Ignore cleanup errors
  }
}

interface TikWmPayload {
  code?: number;
  msg?: string;
  data?: {
    id?: string;
    title?: string;
    cover?: string;
    duration?: number;
    size?: number;
    hd_size?: number;
    wm_size?: number;
    play?: string;
    hdplay?: string;
    wmplay?: string;
    music?: string;
    play_count?: number;
    digg_count?: number;
    comment_count?: number;
    author?: {
      unique_id?: string;
      nickname?: string;
    };
    music_info?: {
      title?: string;
      author?: string;
    };
  };
}

async function fetchTikWmData(tiktokUrl: string): Promise<TikWmPayload['data'] | null> {
  const apiUrl = `https://www.tikwm.com/api/?url=${encodeURIComponent(tiktokUrl)}&hd=1`;
  const resp = await fetch(apiUrl, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (compatible; KlipKonvert/1.0)',
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(10_000),
  });
  if (!resp.ok) return null;
  const json = (await resp.json()) as TikWmPayload;
  if (json.code !== 0 || !json.data) return null;
  return json.data;
}

async function fetchRemoteTotalBytes(safeUrl: string): Promise<number | null> {
  try {
    const resp = await fetch(safeUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0',
        Referer: 'https://www.tikwm.com/',
        Range: 'bytes=0-0',
      },
      signal: AbortSignal.timeout(5000),
    });
    const contentRange = resp.headers.get('content-range');
    if (contentRange) {
      const m = contentRange.match(/\/(\d+)$/);
      if (m?.[1]) return safePositiveNumber(m[1]);
    }
    return safePositiveNumber(resp.headers.get('content-length'));
  } catch {
    return null;
  }
}

async function fetchYtDlpInfo(videoUrl: string): Promise<{
  title?: string;
  uploader?: string;
  durationSec?: number;
  thumbnail?: string;
} | null> {
  const bin = await ensureYtDlpBin();
  if (!bin) return null;
  const cookiesFile = getOptionalCookiesFile();
  const isYtUrl = (() => {
    try {
      const h = new URL(videoUrl).hostname.toLowerCase();
      return h.includes('youtube.com') || h === 'youtu.be';
    } catch {
      return false;
    }
  })();
  const args = ['--no-playlist', '--no-warnings', '--skip-download', '-j'];
  if (cookiesFile && isYtUrl) args.push('--cookies', cookiesFile);
  args.push('--', videoUrl);

  try {
    const { stdout } = await execFileAsync(bin, args, {
      timeout: FREE_TIER_SAFE ? 30_000 : 20_000,
      maxBuffer: 4 * 1024 * 1024,
    });
    const data = JSON.parse(stdout) as Record<string, unknown>;
    let bestThumb: string | undefined = isSafeHttpsUrl(typeof data.thumbnail === 'string' ? data.thumbnail : null) ?? undefined;
    if (!bestThumb && Array.isArray(data.thumbnails)) {
      for (let i = data.thumbnails.length - 1; i >= 0; i -= 1) {
        const entry = data.thumbnails[i] as Record<string, unknown> | null;
        const candidate = entry && typeof entry.url === 'string' ? isSafeHttpsUrl(entry.url) : null;
        if (candidate) {
          bestThumb = candidate;
          break;
        }
      }
    }
    return {
      title: typeof data.title === 'string' && data.title.trim() ? data.title.trim() : undefined,
      uploader:
        typeof data.uploader === 'string' && data.uploader.trim()
          ? data.uploader.trim()
          : typeof data.channel === 'string' && data.channel.trim()
            ? data.channel.trim()
            : undefined,
      durationSec: safePositiveNumber(data.duration) ?? undefined,
      thumbnail: bestThumb,
    };
  } catch {
    return null;
  }
}

const ALLOWED_UPLOAD_EXTS = new Set([
  '.mp4', '.mov', '.mkv', '.webm', '.avi', '.flv', '.m4v', '.3gp',
  '.mp3', '.wav', '.m4a', '.aac', '.ogg', '.flac', '.opus', '.wma',
]);

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, TEMP_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const safeExt = ALLOWED_UPLOAD_EXTS.has(ext) ? ext : '.bin';
    cb(null, `in-${crypto.randomUUID()}${safeExt}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: MAX_UPLOAD_BYTES },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const isMediaMime =
      file.mimetype.startsWith('audio/') ||
      file.mimetype.startsWith('video/') ||
      file.mimetype === 'application/octet-stream';
    if (ALLOWED_UPLOAD_EXTS.has(ext) && isMediaMime) {
      cb(null, true);
    } else {
      cb(new Error('Format file tidak didukung. Gunakan audio/video seperti MP4, MOV, MKV, WEBM, MP3, WAV, atau M4A.'));
    }
  },
});

const OUTPUT_FORMATS = new Set(['mp3', 'mp4', 'webm', 'm4a', 'wav']);
const DIRECT_FORMATS = new Set(['mp3', 'm4a', 'mp4', 'webm']);
const AUDIO_BITRATES = new Set(['128', '192', '256', '320']);
const VIDEO_QUALITIES = new Set(['original', '1080p', '720p', '480p', '360p']);
const QUALITY_PROFILES = new Set(['hemat', 'seimbang', 'tinggi']);
const TIKTOK_DL_TYPES = new Set(['hdplay', 'play', 'wmplay', 'music']);

const MIME_BY_FORMAT: Record<string, string> = {
  mp3: 'audio/mpeg',
  mp4: 'video/mp4',
  webm: 'video/webm',
  m4a: 'audio/mp4',
  wav: 'audio/wav',
};

const PROFILE_CONFIG: Record<string, { crf: string; preset: string; vp9Crf: string }> = {
  hemat: { crf: '28', preset: 'veryfast', vp9Crf: '37' },
  seimbang: { crf: '25', preset: 'veryfast', vp9Crf: '34' },
  tinggi: { crf: '21', preset: FREE_TIER_SAFE ? 'fast' : 'medium', vp9Crf: '29' },
};

function resolveDistDir(): string {
  const sameLevel = path.resolve(__dirname, 'dist');
  if (fs.existsSync(sameLevel)) return sameLevel;
  return path.resolve(__dirname, '../dist');
}

async function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '64kb' }));

  app.get('/api/health', async (_req, res) => {
    let ffmpegAvailable = false;
    try {
      await execFileAsync('ffmpeg', ['-version'], { timeout: 3000 });
      ffmpegAvailable = true;
    } catch {
      ffmpegAvailable = false;
    }
    res.json({
      ok: true,
      ffmpegAvailable,
      ytDlpAvailable: Boolean(resolveYtDlpBin()),
      maxUploadMb: MAX_UPLOAD_MB,
      directMaxMb: DIRECT_MAX_MB,
      freeTierSafe: FREE_TIER_SAFE,
      activeJobs: activeFfmpegJobs,
      maxConcurrentJobs: MAX_CONCURRENT_JOBS,
    });
  });

  app.get('/api/api-status', rateLimit(15), async (_req, res) => {
    if (statusCache && statusCache.expiresAt > Date.now()) {
      res.json(statusCache.value);
      return;
    }

    const checkHttp = async (id: string, name: string, purpose: string, url: string) => {
      try {
        const resp = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(5000) });
        const ok = resp.status >= 200 && resp.status < 400;
        return {
          id,
          name,
          purpose,
          reachable: ok,
          statusCode: resp.status,
          note: ok ? 'Terjangkau & siap digunakan' : `Respons HTTP ${resp.status}`,
        };
      } catch {
        return { id, name, purpose, reachable: false, statusCode: 0, note: 'Koneksi gagal atau timeout' };
      }
    };

    const checkYtDlp = async () => {
      const bin = resolveYtDlpBin();
      if (!bin) {
        return {
          id: 'ytdlp',
          name: 'Mesin Unduh Langsung (yt-dlp)',
          purpose: 'Unduh bebas iklan + nama sesuai judul',
          reachable: false,
          statusCode: 0,
          note: 'Belum terinstal',
        };
      }
      try {
        await execFileAsync(bin, ['--version'], { timeout: 3000 });
        return {
          id: 'ytdlp',
          name: 'Mesin Unduh Langsung (yt-dlp)',
          purpose: 'Unduh bebas iklan + nama sesuai judul',
          reachable: true,
          statusCode: 200,
          note: 'Aktif di server',
        };
      } catch {
        return {
          id: 'ytdlp',
          name: 'Mesin Unduh Langsung (yt-dlp)',
          purpose: 'Unduh bebas iklan + nama sesuai judul',
          reachable: false,
          statusCode: 0,
          note: 'Gagal dijalankan',
        };
      }
    };

    const checkFfmpeg = async () => {
      try {
        await execFileAsync('ffmpeg', ['-version'], { timeout: 3000 });
        return {
          id: 'ffmpeg',
          name: 'FFmpeg Lokal',
          purpose: `Konversi file hingga ${MAX_UPLOAD_MB} MB (${FREE_TIER_SAFE ? 'mode hemat RAM' : 'durasi 5+ jam'})`,
          reachable: true,
          statusCode: 200,
          note: 'Aktif di server',
        };
      } catch {
        return {
          id: 'ffmpeg',
          name: 'FFmpeg Lokal',
          purpose: `Konversi file hingga ${MAX_UPLOAD_MB} MB`,
          reachable: false,
          statusCode: 0,
          note: 'Tidak tersedia',
        };
      }
    };

    const providers = await Promise.all([
      checkYtDlp(),
      checkFfmpeg(),
      checkHttp('tikwm', 'TikWM API', 'Unduh langsung TikTok MP4 & MP3 bebas iklan', 'https://www.tikwm.com/api/'),
      checkHttp(
        'yt-oembed',
        'YouTube oEmbed',
        'Judul & thumbnail YouTube akurat',
        'https://www.youtube.com/oembed?url=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3DpRpeEdMmmQ0&format=json'
      ),
    ]);

    const allHealthy = providers.every((p) => p.reachable);
    const anyHealthy = providers.some((p) => p.reachable);

    const payload = {
      allHealthy,
      reachable: anyHealthy,
      checkedAt: new Date().toISOString(),
      message: allHealthy
        ? 'Seluruh mesin unduh langsung bebas iklan (yt-dlp, FFmpeg, TikWM, dan YouTube oEmbed) aktif.'
        : 'Sebagian layanan sedang tidak merespons. Periksa rincian status di bawah.',
      providers,
    };

    statusCache = { value: payload, expiresAt: Date.now() + STATUS_CACHE_TTL_MS };
    res.json(payload);
  });

  app.post('/api/inspect', rateLimit(RATE_LIMIT_PER_MIN), async (req, res) => {
    const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    const parsedInfo = parseAllowedVideoUrl(rawUrl);

    if (!parsedInfo) {
      res.status(400).json({
        error:
          'Tautan tidak valid atau platform belum didukung. Gunakan tautan dari YouTube, Facebook, TikTok, SoundCloud, Instagram, Twitter/X, Vimeo, Dailymotion, VK, atau AOL Video.',
      });
      return;
    }

    const { url: parsed, platform, platformLabel } = parsedInfo;
    const canonicalUrl = parsed.toString();

    const cached = getCachedInspect(canonicalUrl);
    if (cached) {
      res.json(cached);
      return;
    }

    const encodedUrl = encodeURIComponent(canonicalUrl);

    let title = `Video ${platformLabel}`;
    let author = platformLabel;
    let thumbnailUrl: string | null = null;
    let videoId: string | null = null;
    let embedUrl: string | null = null;
    let mediaKind = 'Video';
    let durationSec: number | null = null;
    let durationSource: 'tikwm' | 'oembed' | 'page' | 'none' = 'none';
    let metadataSource: 'oembed' | 'opengraph' | 'tikwm' | 'parsed' = 'parsed';
    let tiktokDetails: Record<string, unknown> | undefined;

    try {
      if (platform === 'youtube') {
        videoId = extractYouTubeId(parsed);
        const ytCanonical = videoId ? `https://www.youtube.com/watch?v=${videoId}` : canonicalUrl;
        const ytEncoded = encodeURIComponent(ytCanonical);
        if (videoId) {
          embedUrl = `https://www.youtube.com/embed/${videoId}`;
          thumbnailUrl = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
        }
        const oembedTarget = `https://www.youtube.com/oembed?url=${ytEncoded}&format=json`;
        const resp = await fetch(oembedTarget, { signal: AbortSignal.timeout(7000) });
        if (resp.ok) {
          const data = (await resp.json()) as Record<string, unknown>;
          if (typeof data.title === 'string' && data.title.trim()) title = data.title.trim();
          if (typeof data.author_name === 'string' && data.author_name.trim()) author = data.author_name.trim();
          const safeThumb = isSafeHttpsUrl(typeof data.thumbnail_url === 'string' ? data.thumbnail_url : null);
          if (safeThumb) thumbnailUrl = safeThumb;
          metadataSource = 'oembed';
        }
        // Try yt-dlp first when cookies are configured
        if (getOptionalCookiesFile()) {
          const ytInfo = await fetchYtDlpInfo(ytCanonical);
          if (ytInfo?.durationSec) {
            durationSec = ytInfo.durationSec;
            durationSource = 'page';
          }
          if (ytInfo?.title) title = ytInfo.title;
        }
        // Cookie-free exact duration lookup matched strictly on videoId
        if (!durationSec && videoId) {
          const searchDur = await fetchYouTubeDurationViaSearch(videoId, title, author);
          if (searchDur) {
            durationSec = searchDur;
            durationSource = 'page';
          }
        }
      } else if (platform === 'tiktok') {
        videoId = extractTikTokId(parsed);
        mediaKind = 'TikTok Video';
        const data = await fetchTikWmData(canonicalUrl);
        if (data) {
          if (typeof data.id === 'string' && /^\d{5,30}$/.test(data.id)) videoId = data.id;
          if (typeof data.title === 'string' && data.title.trim()) title = data.title.trim();
          const handle = data.author?.unique_id || 'tiktok';
          const nickname = data.author?.nickname || handle;
          author = `@${handle} (${nickname})`;

          const hdUrl = isAllowedTikTokCdnUrl(data.hdplay);
          const playUrl = isAllowedTikTokCdnUrl(data.play);
          const wmUrl = isAllowedTikTokCdnUrl(data.wmplay);
          const musicUrl = isAllowedTikTokCdnUrl(data.music);

          const musicSizeBytes = musicUrl ? await fetchRemoteTotalBytes(musicUrl) : null;
          const coverProxyUrl = isAllowedTikTokCdnUrl(data.cover)
            ? `/api/tiktok-cover?url=${encodedUrl}`
            : null;
          thumbnailUrl = coverProxyUrl;
          durationSec = safePositiveNumber(data.duration);
          if (durationSec) durationSource = 'tikwm';
          if (videoId) {
            embedUrl = `https://www.tiktok.com/player/v1/${videoId}?embed_from=oembed&music_info=1&description=1`;
          }
          metadataSource = 'tikwm';
          tiktokDetails = {
            authorHandle: handle,
            authorName: nickname,
            durationSec: durationSec ?? 0,
            playCount: Number(data.play_count) || 0,
            likeCount: Number(data.digg_count) || 0,
            commentCount: Number(data.comment_count) || 0,
            musicTitle: data.music_info?.title || 'Audio asli TikTok',
            musicAuthor: data.music_info?.author || nickname,
            hasHd: Boolean(hdUrl),
            hasPlay: Boolean(playUrl),
            hasWm: Boolean(wmUrl),
            hasMusic: Boolean(musicUrl),
            hdSizeBytes: safePositiveNumber(data.hd_size),
            playSizeBytes: safePositiveNumber(data.size),
            wmSizeBytes: safePositiveNumber(data.wm_size),
            musicSizeBytes,
            coverProxyUrl,
            downloadUrls: {
              hdplay: `/api/tiktok-download?url=${encodedUrl}&type=hdplay`,
              play: `/api/tiktok-download?url=${encodedUrl}&type=play`,
              wmplay: `/api/tiktok-download?url=${encodedUrl}&type=wmplay`,
              music: `/api/tiktok-download?url=${encodedUrl}&type=music`,
            },
          };
        } else {
          const resp = await fetch(`https://www.tiktok.com/oembed?url=${encodedUrl}`, {
            signal: AbortSignal.timeout(7000),
          });
          if (resp.ok) {
            const oembed = (await resp.json()) as Record<string, unknown>;
            if (typeof oembed.title === 'string' && oembed.title.trim()) title = oembed.title.trim();
            if (typeof oembed.author_name === 'string' && oembed.author_name.trim()) author = oembed.author_name.trim();
            if (typeof oembed.embed_product_id === 'string' && /^\d{5,30}$/.test(oembed.embed_product_id)) {
              videoId = oembed.embed_product_id;
              embedUrl = `https://www.tiktok.com/player/v1/${videoId}?embed_from=oembed`;
            }
            metadataSource = 'oembed';
          }
        }
      } else if (platform === 'facebook') {
        const fbMeta = extractFacebookId(parsed);
        videoId = fbMeta.id;
        mediaKind = fbMeta.kind;
        title = videoId ? `Facebook ${fbMeta.kind} (${videoId})` : 'Video Facebook';
        embedUrl = `https://www.facebook.com/plugins/video.php?href=${encodedUrl}&show_text=false&width=560`;

        // Primary: yt-dlp gets exact Facebook title, uploader, duration & thumbnail ad-free!
        const fbInfo = await fetchYtDlpInfo(canonicalUrl);
        if (fbInfo) {
          if (fbInfo.uploader) author = fbInfo.uploader;
          if (fbInfo.title) title = cleanFacebookTitle(fbInfo.title, fbInfo.uploader);
          const safeFbThumb = isAllowedThumbnailUrl(fbInfo.thumbnail);
          if (safeFbThumb) {
            setCachedThumbnail(canonicalUrl, safeFbThumb);
            thumbnailUrl = `/api/media-thumbnail?url=${encodedUrl}`;
          }
          if (fbInfo.durationSec) {
            durationSec = fbInfo.durationSec;
            durationSource = 'page';
          }
          metadataSource = 'opengraph';
        }
        // Fallback OpenGraph if yt-dlp lacked thumbnail or failed (e.g. cold Render Free Tier CPU)
        if (!thumbnailUrl || metadataSource === 'parsed') {
          const og = await fetchOpenGraphMeta(canonicalUrl);
          if (metadataSource === 'parsed' && og.title && !/^facebook$/i.test(og.title) && !/log in/i.test(og.title)) {
            title = cleanFacebookTitle(og.title);
            metadataSource = 'opengraph';
          }
          if (!durationSec && og.durationSec) {
            durationSec = og.durationSec;
            durationSource = 'page';
          }
          if (!thumbnailUrl && og.image) {
            setCachedThumbnail(canonicalUrl, og.image);
            thumbnailUrl = `/api/media-thumbnail?url=${encodedUrl}`;
          }
        }
      } else if (platform === 'vimeo') {
        const resp = await fetch(`https://vimeo.com/api/oembed.json?url=${encodedUrl}`, {
          signal: AbortSignal.timeout(6000),
        });
        if (resp.ok) {
          const data = (await resp.json()) as Record<string, unknown>;
          if (typeof data.title === 'string' && data.title.trim()) title = data.title.trim();
          if (typeof data.author_name === 'string' && data.author_name.trim()) author = data.author_name.trim();
          const safeThumb = isAllowedThumbnailUrl(typeof data.thumbnail_url === 'string' ? data.thumbnail_url : null);
          if (safeThumb) {
            setCachedThumbnail(canonicalUrl, safeThumb);
            thumbnailUrl = `/api/media-thumbnail?url=${encodedUrl}`;
          }
          const dur = safePositiveNumber(data.duration);
          if (dur) {
            durationSec = dur;
            durationSource = 'oembed';
          }
          if (typeof data.video_id === 'number' || typeof data.video_id === 'string') {
            videoId = String(data.video_id);
          }
          metadataSource = 'oembed';
        }
      } else if (platform === 'soundcloud') {
        const resp = await fetch(`https://soundcloud.com/oembed?url=${encodedUrl}&format=json`, {
          signal: AbortSignal.timeout(6000),
        });
        if (resp.ok) {
          const data = (await resp.json()) as Record<string, unknown>;
          if (typeof data.title === 'string' && data.title.trim()) title = data.title.trim();
          if (typeof data.author_name === 'string' && data.author_name.trim()) author = data.author_name.trim();
          const safeThumb = isAllowedThumbnailUrl(typeof data.thumbnail_url === 'string' ? data.thumbnail_url : null);
          if (safeThumb) {
            setCachedThumbnail(canonicalUrl, safeThumb);
            thumbnailUrl = `/api/media-thumbnail?url=${encodedUrl}`;
          }
          metadataSource = 'oembed';
        }
        // Supplement duration via yt-dlp when available
        const scInfo = await fetchYtDlpInfo(canonicalUrl);
        if (scInfo?.durationSec) {
          durationSec = scInfo.durationSec;
          durationSource = 'page';
        }
        if (!thumbnailUrl && scInfo?.thumbnail) {
          const safeScThumb = isAllowedThumbnailUrl(scInfo.thumbnail);
          if (safeScThumb) {
            setCachedThumbnail(canonicalUrl, safeScThumb);
            thumbnailUrl = `/api/media-thumbnail?url=${encodedUrl}`;
          }
        }
      } else {
        // Instagram, Twitter/X, Dailymotion, VK, AOL Video — extract real title, duration & thumbnail via yt-dlp
        const info = await fetchYtDlpInfo(canonicalUrl);
        if (info) {
          if (info.title) title = info.title;
          if (info.uploader) author = info.uploader;
          if (info.durationSec) {
            durationSec = info.durationSec;
            durationSource = 'page';
          }
          const safeThumb = isAllowedThumbnailUrl(info.thumbnail);
          if (safeThumb) {
            setCachedThumbnail(canonicalUrl, safeThumb);
            thumbnailUrl = `/api/media-thumbnail?url=${encodedUrl}`;
          }
          metadataSource = 'opengraph';
        }
      }
    } catch {
      // keep fallback metadata
    }

    const resultPayload = {
      url: canonicalUrl,
      platform,
      platformLabel,
      mediaKind,
      videoId,
      title,
      author,
      thumbnailUrl,
      embedUrl,
      durationSec,
      durationSource,
      metadataSource,
      endpoints: buildActiveLoaderEndpoints(encodedUrl),
      legacyEndpoints: buildLegacyEndpoints(encodedUrl),
      ...(tiktokDetails ? { tiktok: tiktokDetails } : {}),
      inspectedAt: new Date().toISOString(),
    };

    if (metadataSource !== 'parsed') {
      setCachedInspect(canonicalUrl, resultPayload);
    }

    res.json(resultPayload);
  });

  function cleanMetric(val: string | undefined): string | null {
    if (!val) return null;
    const trimmed = val.trim();
    if (
      !trimmed ||
      trimmed === 'NA' ||
      trimmed === 'N/A' ||
      trimmed === 'Unknown' ||
      trimmed === 'Unknown B/s' ||
      trimmed === 'None'
    ) {
      return null;
    }
    return trimmed;
  }

  function parseClockDurationToSeconds(text: string): number | null {
    const trimmed = text.trim();
    if (!/^\d{1,3}(?::\d{1,2}){1,2}$/.test(trimmed)) return null;
    const parts = trimmed.split(':').map(Number);
    if (parts.some((n) => !Number.isFinite(n) || n < 0)) return null;
    let total = 0;
    if (parts.length === 3) total = parts[0] * 3600 + parts[1] * 60 + parts[2];
    else if (parts.length === 2) total = parts[0] * 60 + parts[1];
    return total > 0 && total <= 86_400 * 3 ? total : null;
  }

  function normalizeSingleVideoUrl(parsed: URL, platform: string): string {
    if (platform === 'youtube') {
      const vid = extractYouTubeId(parsed);
      if (vid) return `https://www.youtube.com/watch?v=${vid}`;
    }
    return parsed.toString();
  }

  async function fetchYouTubeDurationViaSearch(
    videoId: string,
    title: string,
    author: string
  ): Promise<number | null> {
    const cleanTitle = title && !title.startsWith('Video ') ? title.trim() : '';
    const cleanAuthor = author && author !== 'YouTube' ? author.trim() : '';
    const query = `${cleanTitle} ${cleanAuthor}`.trim() || videoId;

    try {
      const resp = await fetch('https://www.youtube.com/youtubei/v1/search?prettyPrint=false', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        },
        body: JSON.stringify({
          context: { client: { clientName: 'WEB', clientVersion: '2.20241126.01.00', hl: 'en', gl: 'US' } },
          query: query.slice(0, 140),
        }),
        signal: AbortSignal.timeout(7000),
      });
      if (!resp.ok) return null;
      const json = (await resp.json()) as unknown;

      const findVideoRenderer = (node: unknown, depth = 0): Record<string, unknown> | null => {
        if (!node || typeof node !== 'object' || depth > 14) return null;
        if (Array.isArray(node)) {
          for (const item of node) {
            const hit = findVideoRenderer(item, depth + 1);
            if (hit) return hit;
          }
          return null;
        }
        const rec = node as Record<string, unknown>;
        const vr = rec.videoRenderer as Record<string, unknown> | undefined;
        if (vr && vr.videoId === videoId) return vr;
        for (const val of Object.values(rec)) {
          const hit = findVideoRenderer(val, depth + 1);
          if (hit) return hit;
        }
        return null;
      };

      const renderer = findVideoRenderer(json);
      if (!renderer) return null;
      const lengthText = renderer.lengthText as Record<string, unknown> | undefined;
      const simpleText = typeof lengthText?.simpleText === 'string' ? lengthText.simpleText : '';
      return parseClockDurationToSeconds(simpleText);
    } catch {
      return null;
    }
  }

  function buildYtDlpArgs(params: {
    outputTemplate: string;
    canonicalUrl: string;
    format: string;
    bitrate: string;
    quality: string;
    profile: string;
    cookiesFile: string | null;
    progress: boolean;
  }): string[] {
    const args = [
      '--no-playlist',
      '--no-warnings',
      '--socket-timeout',
      '20',
      '--retries',
      '2',
      '--js-runtimes',
      'node',
      '--concurrent-fragments',
      '4',
      '--max-filesize',
      `${DIRECT_MAX_MB}M`,
      '-o',
      params.outputTemplate,
    ];

    if (params.progress) {
      args.push(
        '--newline',
        '--progress',
        '--progress-template',
        'download:KKPROG|%(progress._percent_str)s|%(progress._speed_str)s|%(progress._eta_str)s|%(progress._downloaded_bytes_str)s|%(progress._total_bytes_str)s'
      );
    } else {
      args.push('--no-progress');
    }

    const isYouTubeTarget = (() => {
      try {
        const h = new URL(params.canonicalUrl).hostname.toLowerCase();
        return h.includes('youtube.com') || h === 'youtu.be';
      } catch {
        return false;
      }
    })();

    if (params.cookiesFile && isYouTubeTarget) {
      args.push('--cookies', params.cookiesFile);
    }

    if (params.format === 'm4a') {
      // Lossless audio-only stream copy (no re-encoding): ~10-16x faster & smallest size!
      args.push('-f', 'bestaudio[ext=m4a]/bestaudio/best', '-x', '--audio-format', 'm4a');
    } else if (params.format === 'mp3') {
      // Explicit audio-only download + fast joint-stereo LAME (-compression_level 7 speeds up 26–45%)
      args.push('-f', 'bestaudio[ext=m4a]/bestaudio/best');
      if (params.bitrate === '320') {
        args.push(
          '-x',
          '--audio-format',
          'mp3',
          '--audio-quality',
          '320K',
          '--postprocessor-args',
          'ExtractAudio+ffmpeg_o:-joint_stereo 1 -compression_level 7'
        );
      } else {
        const vbrQ = params.bitrate === '256' ? '2' : params.bitrate === '192' ? '4' : '5';
        args.push(
          '-x',
          '--audio-format',
          'mp3',
          '--audio-quality',
          vbrQ,
          '--postprocessor-args',
          'ExtractAudio+ffmpeg_o:-joint_stereo 1 -compression_level 7'
        );
      }
    } else if (params.format === 'mp4') {
      const maxH =
        params.quality === '1080p'
          ? 1080
          : params.quality === '480p'
            ? 480
            : params.quality === '360p'
              ? 360
              : 720;
      const maxTbr =
        params.profile === 'hemat'
          ? maxH === 1080
            ? 2000
            : maxH === 480
              ? 600
              : maxH === 360
                ? 350
                : 1100
          : params.profile === 'seimbang'
            ? maxH === 1080
              ? 3000
              : maxH === 480
                ? 900
                : maxH === 360
                  ? 500
                  : 1650
            : 0;
      const maxAbr = params.profile === 'hemat' ? 96 : params.profile === 'seimbang' ? 128 : 192;
      const formatSelector =
        maxTbr > 0
          ? `bestvideo[height<=${maxH}][fps<=30][tbr<=${maxTbr}][ext=mp4]+bestaudio[abr<=${maxAbr}][ext=m4a]/bestvideo[height<=${maxH}][fps<=30][tbr<=${maxTbr}]+bestaudio[abr<=${maxAbr}]/best[height<=${maxH}][tbr<=${maxTbr + maxAbr}][ext=mp4]/bestvideo[height<=${maxH}][ext=mp4]+bestaudio[ext=m4a]/best[height<=${maxH}][ext=mp4]/best[ext=mp4]/best`
          : `bestvideo[height<=${maxH}][ext=mp4]+bestaudio[ext=m4a]/best[height<=${maxH}][ext=mp4]/best[ext=mp4]/best`;
      args.push(
        '-f',
        formatSelector,
        '--merge-output-format',
        'mp4',
        '--postprocessor-args',
        'Merger+ffmpeg_o:-movflags +faststart'
      );
    } else if (params.format === 'webm') {
      const maxH =
        params.quality === '1080p'
          ? 1080
          : params.quality === '480p'
            ? 480
            : params.quality === '360p'
              ? 360
              : 720;
      const maxAbr = params.profile === 'hemat' ? 96 : 128;
      args.push(
        '-f',
        `bestvideo[height<=${maxH}][fps<=30][ext=webm]+bestaudio[abr<=${maxAbr}][ext=webm]/bestvideo[height<=${maxH}][ext=webm]+bestaudio[ext=webm]/best[height<=${maxH}]/best`,
        '--remux-video',
        'webm'
      );
    }

    // `--` prevents URL from ever being parsed as a CLI option
    args.push('--', params.canonicalUrl);
    return args;
  }

  function sanitizeErrorLine(raw: string): string | null {
    const errLine = raw
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.startsWith('ERROR:'))
      .pop();
    if (!errLine) return null;
    const cleaned = errLine
      .replace(/^ERROR:\s*(\[[^\]]+\]\s*[a-zA-Z0-9_-]{6,15}:\s*)?/i, '')
      .replace(/https?:\/\/\S+/g, '')
      .replace(/\/(?:tmp|usr|app|home|var)\/\S+/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 140);
    return cleaned || null;
  }

  function mapYtDlpError(stderrText: string, message: string): { code: string | null; error: string } {
    const combined = `${stderrText}\n${message}`;
    if (/Sign in to confirm your age|age.?restricted/i.test(combined)) {
      return {
        code: 'AGE_RESTRICTED',
        error: 'Video ini dibatasi usia oleh platform sumber sehingga memerlukan cookies akun yang sudah login.',
      };
    }
    if (/Sign in to confirm|not a bot|Use --cookies/i.test(combined)) {
      return {
        code: 'YOUTUBE_BOT_GATE',
        error:
          'YouTube meminta verifikasi bot untuk IP server cloud ini sehingga unduhan langsung sementara tertahan. Untuk mengaktifkan unduhan YouTube langsung 100% bebas iklan di Render, tambahkan atau perbarui variabel YOUTUBE_COOKIES_BASE64 di dashboard Render.',
      };
    }
    if (/cookies are no longer valid|cookie.*expired|Netscape HTTP Cookie/i.test(combined)) {
      return {
        code: 'COOKIES_INVALID',
        error:
          'Cookies YouTube (YOUTUBE_COOKIES_BASE64) di server sudah kedaluwarsa atau formatnya tidak valid. Ekspor ulang cookies.txt dalam format Netscape lalu perbarui di dashboard Render.',
      };
    }
    if (/n challenge|JS challenge|PO Token|sabr/i.test(combined)) {
      return {
        code: 'YOUTUBE_CHALLENGE',
        error:
          'YouTube meminta verifikasi tambahan (PO Token/cookies) dari IP server cloud ini. Perbarui YOUTUBE_COOKIES_BASE64 di Render atau coba alternatif cadangan.',
      };
    }
    if (/HTTP Error 403|403:\s*Forbidden/i.test(combined)) {
      return {
        code: 'SOURCE_FORBIDDEN',
        error:
          'Server sumber menolak akses stream (HTTP 403). Untuk YouTube di server cloud, pastikan YOUTUBE_COOKIES_BASE64 masih aktif lalu coba lagi.',
      };
    }
    if (/Requested format is not available|no video formats found/i.test(combined)) {
      return {
        code: 'FORMAT_UNAVAILABLE',
        error:
          'Format atau kualitas yang dipilih tidak tersedia dari sumber video ini. Coba ganti ke M4A, MP3, atau resolusi video lainnya.',
      };
    }
    if (/Private video|This video is private/i.test(combined)) {
      return {
        code: 'PRIVATE_VIDEO',
        error: 'Video bersifat privat sehingga tidak dapat diunduh.',
      };
    }
    if (/Video unavailable|has been removed|not available in your country/i.test(combined)) {
      return {
        code: 'VIDEO_UNAVAILABLE',
        error: 'Video tidak tersedia, telah dihapus, atau dibatasi wilayah oleh platform sumber.',
      };
    }
    if (/File is larger than max-filesize/i.test(combined)) {
      return {
        code: 'FILE_TOO_LARGE',
        error: `Ukuran file melebihi batas unduhan langsung server (${DIRECT_MAX_MB} MB). Coba pilih format M4A, MP3 128 kbps, atau resolusi lebih ringan.`,
      };
    }
    const hint = sanitizeErrorLine(stderrText);
    if (hint) {
      console.warn('yt-dlp download failed:', hint);
    }
    return {
      code: 'DOWNLOAD_FAILED',
      error: hint
        ? `Gagal mengambil stream langsung (${hint}). Pastikan tautan bersifat publik atau coba lagi.`
        : 'Gagal mengambil stream langsung dari sumber video. Pastikan tautan bersifat publik dan coba lagi.',
    };
  }

  // --- Real-Time SSE Direct Download Jobs (progress %, speed, ETA, cancel) ---
  app.post('/api/direct-jobs', rateLimit(10), async (req, res) => {
    const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    const rawFormat = typeof req.body?.format === 'string' ? req.body.format.toLowerCase().trim() : 'mp3';
    const rawBitrate = typeof req.body?.bitrate === 'string' ? req.body.bitrate.trim() : '128';
    const rawQuality = typeof req.body?.quality === 'string' ? req.body.quality.trim() : '720p';
    const rawProfile = typeof req.body?.profile === 'string' ? req.body.profile.trim() : 'hemat';
    const clientTitle = typeof req.body?.title === 'string' ? req.body.title.trim().slice(0, 140) : '';

    const parsedInfo = parseAllowedVideoUrl(rawUrl);
    if (!parsedInfo || !DIRECT_FORMATS.has(rawFormat)) {
      res.status(400).json({ error: 'Tautan video atau format keluaran tidak valid.' });
      return;
    }

    const bin = await ensureYtDlpBin();
    if (!bin) {
      res.status(503).json({
        error: 'Mesin pengunduh sedang tidak dapat dijangkau saat ini. Silakan coba beberapa saat lagi.',
      });
      return;
    }

    if (!acquireFfmpegSlot()) {
      res.status(429).json({
        error: 'Server sedang memproses unduhan lain. Silakan tunggu beberapa detik lalu coba lagi.',
      });
      return;
    }

    const jobId = crypto.randomUUID();
    const safeBitrate = AUDIO_BITRATES.has(rawBitrate) ? rawBitrate : '128';
    const safeQuality = VIDEO_QUALITIES.has(rawQuality) ? rawQuality : '720p';
    const safeProfile = QUALITY_PROFILES.has(rawProfile) ? rawProfile : 'hemat';
    const canonicalUrl = normalizeSingleVideoUrl(parsedInfo.url, parsedInfo.platform);

    const job: DirectJob = {
      id: jobId,
      format: rawFormat,
      platform: parsedInfo.platform,
      platformLabel: parsedInfo.platformLabel,
      realTitle: clientTitle || `${parsedInfo.platformLabel} Media`,
      phase: 'preparing',
      percent: 4,
      message: 'Menghubungi server sumber & menyiapkan unduhan...',
      speed: null,
      eta: null,
      downloaded: null,
      total: null,
      filename: null,
      sizeBytes: null,
      fileUrl: null,
      filePath: null,
      finalExt: null,
      code: null,
      error: null,
      child: null,
      convertTimer: null,
      timeoutTimer: null,
      expireTimer: null,
      slotReleased: false,
      cancelled: false,
      streaming: false,
      subscribers: new Set(),
      createdAt: Date.now(),
    };
    directJobs.set(jobId, job);

    // Return immediately so client attaches EventSource for live updates
    res.status(202).json({ jobId });

    void (async () => {
      try {
        const cookiesFile = getOptionalCookiesFile();

        if (!clientTitle || clientTitle.startsWith('Video ') || clientTitle.startsWith('Facebook Watch (')) {
          job.message = 'Membaca judul asli video...';
          broadcastDirectJob(job);
          const info = await fetchYtDlpInfo(canonicalUrl);
          if (job.cancelled) return;
          if (info?.title) {
            job.realTitle =
              job.platform === 'facebook' ? cleanFacebookTitle(info.title, info.uploader) : info.title;
          }
        }

        if (job.cancelled) return;

        const outputTemplate = path.resolve(TEMP_DIR, `dl-${jobId}.%(ext)s`);
        const args = buildYtDlpArgs({
          outputTemplate,
          canonicalUrl,
          format: rawFormat,
          bitrate: safeBitrate,
          quality: safeQuality,
          profile: safeProfile,
          cookiesFile,
          progress: true,
        });

        job.phase = 'preparing';
        job.percent = 5;
        job.message = 'Membuka halaman video & mengambil stream...';
        broadcastDirectJob(job);

        const dlWeightEnd = rawFormat === 'mp3' ? 68 : rawFormat === 'm4a' ? 84 : 80;
        const child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
        job.child = child;

        job.timeoutTimer = setTimeout(() => {
          if (!job.cancelled && job.child && job.child.exitCode === null) {
            job.phase = 'error';
            job.code = 'TIMEOUT';
            job.error =
              'Proses melebihi batas waktu server. Untuk video sangat panjang, gunakan format M4A (tanpa ubah ulang) agar selesai jauh lebih cepat.';
            job.message = 'Waktu proses habis.';
            broadcastDirectJob(job);
            destroyDirectJob(job, false);
            job.expireTimer = setTimeout(() => directJobs.delete(job.id), 60_000);
            job.expireTimer.unref();
          }
        }, FFMPEG_TIMEOUT_MS);
        job.timeoutTimer.unref();

        let stderrAccum = '';
        let stdoutBuf = '';
        let stderrBuf = '';
        let lastBroadcastAt = 0;

        const enterConvertingPhase = () => {
          if (job.cancelled || job.phase === 'converting' || job.phase === 'ready') return;
          job.phase = 'converting';
          job.percent = Math.max(job.percent, dlWeightEnd + 2);
          job.speed = null;
          job.eta = null;
          job.message =
            rawFormat === 'm4a'
              ? 'Menyimpan audio asli M4A (tanpa konversi ulang)...'
              : rawFormat === 'mp3'
                ? 'Mengonversi audio ke MP3...'
                : 'Menggabungkan video & audio...';
          broadcastDirectJob(job);

          if (!job.convertTimer) {
            job.convertTimer = setInterval(() => {
              if (job.cancelled || job.phase !== 'converting') return;
              if (job.percent < 94) {
                const step = job.percent < 82 ? 2 : job.percent < 90 ? 1 : 0.4;
                job.percent = Math.min(94, job.percent + step);
                broadcastDirectJob(job);
              }
            }, 1400);
            job.convertTimer.unref();
          }
        };

        const handleLine = (rawLine: string, isStderr: boolean) => {
          const line = rawLine.trim();
          if (!line) return;
          if (isStderr) {
            stderrAccum = `${stderrAccum}\n${line}`.slice(-6000);
          }

          if (line.startsWith('KKPROG|')) {
            const parts = line.split('|');
            const pctStr = (parts[1] || '').replace('%', '').trim();
            const pctNum = Number(pctStr);
            if (Number.isFinite(pctNum) && pctNum >= 0 && pctNum <= 100) {
              const mapped = 8 + (pctNum / 100) * (dlWeightEnd - 8);
              job.percent = Math.max(job.percent, mapped);
              job.phase = 'downloading';
              job.speed = cleanMetric(parts[2]);
              job.eta = cleanMetric(parts[3]);
              job.downloaded = cleanMetric(parts[4]);
              job.total = cleanMetric(parts[5]);
              job.message =
                rawFormat === 'mp3' || rawFormat === 'm4a'
                  ? 'Mengunduh jalur audio asli...'
                  : 'Mengunduh stream video & audio...';
              const now = Date.now();
              if (now - lastBroadcastAt > 250 || pctNum >= 99) {
                lastBroadcastAt = now;
                broadcastDirectJob(job);
              }
            }
            return;
          }

          if (job.phase === 'preparing' && /Downloading webpage|Extracting URL|Downloading .*player API/i.test(line)) {
            job.percent = Math.max(job.percent, 6);
            job.message = /player API/i.test(line)
              ? 'Mengekstrak stream audio/video dari sumber...'
              : 'Membuka halaman video dari sumber...';
            const now = Date.now();
            if (now - lastBroadcastAt > 300) {
              lastBroadcastAt = now;
              broadcastDirectJob(job);
            }
          }

          if (
            isStderr &&
            !job.cancelled &&
            job.phase !== 'error' &&
            /Sign in to confirm|not a bot|Use --cookies/i.test(line)
          ) {
            const mapped = mapYtDlpError(line, '');
            job.phase = 'error';
            job.code = mapped.code;
            job.error = mapped.error;
            job.message = 'Verifikasi bot YouTube diperlukan di server cloud.';
            broadcastDirectJob(job);
            setTimeout(() => closeDirectJobSubscribers(job), 400).unref();
            destroyDirectJob(job, false);
            job.expireTimer = setTimeout(() => directJobs.delete(job.id), 60_000);
            job.expireTimer.unref();
            return;
          }

          if (
            line.includes('[ExtractAudio]') ||
            line.includes('[FixupM4a]') ||
            line.includes('[Merger]') ||
            line.includes('[VideoRemuxer]') ||
            line.includes('[Remux]')
          ) {
            enterConvertingPhase();
          }
        };

        child.stdout?.on('data', (chunk: Buffer) => {
          stdoutBuf += chunk.toString('utf8');
          const lines = stdoutBuf.split(/\r?\n/);
          stdoutBuf = lines.pop() ?? '';
          for (const l of lines) handleLine(l, false);
        });

        child.stderr?.on('data', (chunk: Buffer) => {
          stderrBuf += chunk.toString('utf8');
          const lines = stderrBuf.split(/\r?\n/);
          stderrBuf = lines.pop() ?? '';
          for (const l of lines) handleLine(l, true);
        });

        child.on('error', (err) => {
          if (job.cancelled) return;
          clearJobTimers(job);
          job.child = null;
          for (const f of listProducedJobFiles(job.id)) safeUnlink(f);
          releaseJobSlot(job);
          const mapped = mapYtDlpError(stderrAccum, err.message);
          job.phase = 'error';
          job.code = mapped.code;
          job.error = mapped.error;
          job.message = 'Unduhan gagal.';
          broadcastDirectJob(job);
          setTimeout(() => closeDirectJobSubscribers(job), 400).unref();
          job.expireTimer = setTimeout(() => {
            closeDirectJobSubscribers(job);
            directJobs.delete(job.id);
          }, 60_000);
          job.expireTimer.unref();
        });

        child.on('close', (code) => {
          if (stdoutBuf.trim()) handleLine(stdoutBuf, false);
          if (stderrBuf.trim()) handleLine(stderrBuf, true);
          clearJobTimers(job);
          job.child = null;
          releaseJobSlot(job);

          if (job.cancelled || job.phase === 'error') {
            return;
          }

          if (code !== 0) {
            for (const f of listProducedJobFiles(job.id)) safeUnlink(f);
            const mapped = mapYtDlpError(stderrAccum, `exit ${code}`);
            job.phase = 'error';
            job.code = mapped.code;
            job.error = mapped.error;
            job.message = 'Unduhan gagal.';
            broadcastDirectJob(job);
            setTimeout(() => closeDirectJobSubscribers(job), 400).unref();
            job.expireTimer = setTimeout(() => {
              closeDirectJobSubscribers(job);
              directJobs.delete(job.id);
            }, 60_000);
            job.expireTimer.unref();
            return;
          }

          const files = listProducedJobFiles(job.id);
          const targetFile = files.find((f) => f.toLowerCase().endsWith(`.${rawFormat}`)) || files[0];
          if (!targetFile || !fs.existsSync(targetFile)) {
            for (const f of files) safeUnlink(f);
            job.phase = 'error';
            job.code = 'FILE_NOT_FOUND';
            job.error = `Video melebihi batas ukuran langsung (${DIRECT_MAX_MB} MB) atau tidak tersedia dalam format ini.`;
            job.message = 'File hasil tidak ditemukan.';
            broadcastDirectJob(job);
            setTimeout(() => closeDirectJobSubscribers(job), 400).unref();
            job.expireTimer = setTimeout(() => {
              closeDirectJobSubscribers(job);
              directJobs.delete(job.id);
            }, 60_000);
            job.expireTimer.unref();
            return;
          }

          const finalExt = path.extname(targetFile).replace('.', '').toLowerCase() || rawFormat;
          const stat = fs.statSync(targetFile);
          const fname = sanitizeTitleFilename(job.realTitle, finalExt);

          job.phase = 'ready';
          job.percent = 100;
          job.speed = null;
          job.eta = null;
          job.filePath = targetFile;
          job.finalExt = finalExt;
          job.filename = fname.display;
          job.sizeBytes = stat.size;
          job.fileUrl = `/api/direct-jobs/${job.id}/file`;
          job.message = 'File siap diunduh!';
          broadcastDirectJob(job);
          setTimeout(() => closeDirectJobSubscribers(job), 400).unref();

          job.expireTimer = setTimeout(() => {
            if (!job.streaming) destroyDirectJob(job, true);
          }, DIRECT_JOB_TTL_MS);
          job.expireTimer.unref();
        });
      } catch (err) {
        if (job.cancelled) return;
        clearJobTimers(job);
        for (const f of listProducedJobFiles(job.id)) safeUnlink(f);
        releaseJobSlot(job);
        const mapped = mapYtDlpError('', err instanceof Error ? err.message : '');
        job.phase = 'error';
        job.code = mapped.code;
        job.error = mapped.error;
        job.message = 'Unduhan gagal.';
        broadcastDirectJob(job);
        setTimeout(() => closeDirectJobSubscribers(job), 400).unref();
        job.expireTimer = setTimeout(() => {
          closeDirectJobSubscribers(job);
          directJobs.delete(job.id);
        }, 60_000);
        job.expireTimer.unref();
      }
    })();
  });

  app.get('/api/direct-jobs/:id/events', (req, res) => {
    const id = req.params.id;
    if (!UUID_RE.test(id)) {
      res.status(400).json({ error: 'ID pekerjaan tidak valid.' });
      return;
    }
    const job = directJobs.get(id);
    if (!job) {
      res.status(404).json({ error: 'Pekerjaan unduhan tidak ditemukan atau sudah berakhir.' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    res.write(`data: ${JSON.stringify(serializeDirectJob(job))}\n\n`);
    if (job.phase === 'ready' || job.phase === 'error' || job.phase === 'cancelled') {
      res.end();
      return;
    }

    job.subscribers.add(res);

    const keepAlive = setInterval(() => {
      try {
        res.write(': keepalive\n\n');
      } catch {
        clearInterval(keepAlive);
      }
    }, 15_000);
    keepAlive.unref();

    req.on('close', () => {
      clearInterval(keepAlive);
      job.subscribers.delete(res);
    });
  });

  app.get('/api/direct-jobs/:id/file', (req, res) => {
    const id = req.params.id;
    if (!UUID_RE.test(id)) {
      res.status(400).json({ error: 'ID pekerjaan tidak valid.' });
      return;
    }
    const job = directJobs.get(id);
    if (!job || job.phase !== 'ready' || !job.filePath) {
      res.status(404).json({ error: 'File belum siap atau sudah kedaluwarsa.' });
      return;
    }

    const resolved = path.resolve(job.filePath);
    if (!resolved.startsWith(TEMP_DIR + path.sep) || !fs.existsSync(resolved)) {
      destroyDirectJob(job, true);
      res.status(404).json({ error: 'File hasil tidak tersedia lagi.' });
      return;
    }

    job.streaming = true;
    const finalExt = job.finalExt || job.format;
    const stat = fs.statSync(resolved);
    const fname = sanitizeTitleFilename(job.realTitle, finalExt);

    res.setHeader('Content-Type', MIME_BY_FORMAT[finalExt] || 'application/octet-stream');
    res.setHeader('Content-Length', String(stat.size));
    res.setHeader('Content-Disposition', fname.header);
    res.setHeader('X-Download-Filename', encodeURIComponent(fname.display));
    res.setHeader('X-Download-Size', String(stat.size));

    const cleanupOnce = () => {
      job.streaming = false;
      destroyDirectJob(job, true);
    };
    const stream = fs.createReadStream(resolved);
    stream.on('error', () => {
      cleanupOnce();
      if (!res.headersSent) res.status(500).json({ error: 'Gagal mengirim file hasil unduhan.' });
    });
    res.on('finish', cleanupOnce);
    res.on('close', cleanupOnce);
    stream.pipe(res);
  });

  app.delete('/api/direct-jobs/:id', (req, res) => {
    const id = req.params.id;
    if (!UUID_RE.test(id)) {
      res.status(400).json({ error: 'ID pekerjaan tidak valid.' });
      return;
    }
    const job = directJobs.get(id);
    if (!job) {
      res.json({ ok: true });
      return;
    }
    job.cancelled = true;
    job.phase = 'cancelled';
    job.message = 'Unduhan dibatalkan.';
    broadcastDirectJob(job);
    destroyDirectJob(job, true);
    res.json({ ok: true });
  });

  // --- Ad-free, Zero-Redirect Direct Server Download (yt-dlp + ffmpeg) ---
  app.get('/api/direct-download', rateLimit(8), async (req, res) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    const rawFormat = typeof req.query.format === 'string' ? req.query.format.toLowerCase().trim() : 'mp3';
    const rawBitrate = typeof req.query.bitrate === 'string' ? req.query.bitrate.trim() : '128';
    const rawQuality = typeof req.query.quality === 'string' ? req.query.quality.trim() : '720p';
    const rawProfile = typeof req.query.profile === 'string' ? req.query.profile.trim() : 'hemat';
    const clientTitle = typeof req.query.title === 'string' ? req.query.title.trim() : '';

    const parsedInfo = parseAllowedVideoUrl(rawUrl);
    if (!parsedInfo || !DIRECT_FORMATS.has(rawFormat)) {
      res.status(400).json({ error: 'Tautan video atau format keluaran tidak valid.' });
      return;
    }

    const bin = await ensureYtDlpBin();
    if (!bin) {
      res.status(503).json({
        error: 'Mesin pengunduh sedang tidak dapat dijangkau saat ini. Silakan coba beberapa saat lagi.',
      });
      return;
    }

    if (!acquireFfmpegSlot()) {
      res.status(429).json({
        error: 'Server sedang memproses unduhan lain. Silakan tunggu beberapa detik lalu coba lagi.',
      });
      return;
    }

    const jobId = crypto.randomUUID();
    const outputTemplate = path.resolve(TEMP_DIR, `dl-${jobId}.%(ext)s`);
    const safeBitrate = AUDIO_BITRATES.has(rawBitrate) ? rawBitrate : '128';
    const safeQuality = VIDEO_QUALITIES.has(rawQuality) ? rawQuality : '720p';
    const safeProfile = QUALITY_PROFILES.has(rawProfile) ? rawProfile : 'hemat';
    const canonicalUrl = normalizeSingleVideoUrl(parsedInfo.url, parsedInfo.platform);

    let released = false;
    const cleanup = () => {
      for (const f of listProducedJobFiles(jobId)) safeUnlink(f);
      if (!released) {
        released = true;
        releaseFfmpegSlot();
      }
    };

    try {
      const cookiesFile = getOptionalCookiesFile();

      let realTitle = clientTitle;
      if (!realTitle || realTitle.startsWith('Video ') || realTitle.startsWith('Facebook Watch (')) {
        const info = await fetchYtDlpInfo(canonicalUrl);
        if (info?.title) {
          realTitle = parsedInfo.platform === 'facebook' ? cleanFacebookTitle(info.title, info.uploader) : info.title;
        }
      }
      if (!realTitle) realTitle = `${parsedInfo.platformLabel} Media`;

      const args = buildYtDlpArgs({
        outputTemplate,
        canonicalUrl,
        format: rawFormat,
        bitrate: safeBitrate,
        quality: safeQuality,
        profile: safeProfile,
        cookiesFile,
        progress: false,
      });

      await execFileAsync(bin, args, {
        timeout: FFMPEG_TIMEOUT_MS,
        maxBuffer: 8 * 1024 * 1024,
      });

      const files = listProducedJobFiles(jobId);
      const targetFile = files.find((f) => f.toLowerCase().endsWith(`.${rawFormat}`)) || files[0];

      if (!targetFile || !fs.existsSync(targetFile)) {
        cleanup();
        res.status(404).json({
          error: `Video melebihi batas ukuran langsung (${DIRECT_MAX_MB} MB) atau tidak tersedia dalam format ini.`,
        });
        return;
      }

      const finalExt = path.extname(targetFile).replace('.', '').toLowerCase() || rawFormat;
      const stat = fs.statSync(targetFile);
      const fname = sanitizeTitleFilename(realTitle, finalExt);

      res.setHeader('Content-Type', MIME_BY_FORMAT[finalExt] || 'application/octet-stream');
      res.setHeader('Content-Length', String(stat.size));
      res.setHeader('Content-Disposition', fname.header);
      res.setHeader('X-Download-Filename', encodeURIComponent(fname.display));
      res.setHeader('X-Download-Size', String(stat.size));

      const stream = fs.createReadStream(targetFile);
      stream.on('error', () => {
        cleanup();
        if (!res.headersSent) res.status(500).json({ error: 'Gagal mengirim file hasil unduhan.' });
      });
      res.on('finish', cleanup);
      res.on('close', cleanup);
      stream.pipe(res);
    } catch (err) {
      cleanup();
      const stderrText =
        err && typeof err === 'object' && 'stderr' in err ? String((err as { stderr?: unknown }).stderr || '') : '';
      const mapped = mapYtDlpError(stderrText, err instanceof Error ? err.message : '');
      const status = mapped.code === 'YOUTUBE_BOT_GATE' ? 503 : mapped.code === 'FILE_TOO_LARGE' ? 413 : 502;
      res.status(status).json({
        ...(mapped.code ? { code: mapped.code } : {}),
        error: mapped.error,
      });
    }
  });

  // Secure cached thumbnail proxy so Facebook/Instagram/X/etc. thumbnails always render in browser
  app.get('/api/media-thumbnail', rateLimit(40), async (req, res) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    const parsedInfo = parseAllowedVideoUrl(rawUrl);
    if (!parsedInfo) {
      res.status(400).end();
      return;
    }

    const canonicalUrl = parsedInfo.url.toString();
    let imgUrl = getCachedThumbnail(canonicalUrl);

    if (!imgUrl) {
      const info = await fetchYtDlpInfo(canonicalUrl);
      const safe = isAllowedThumbnailUrl(info?.thumbnail);
      if (safe) {
        setCachedThumbnail(canonicalUrl, safe);
        imgUrl = safe;
      } else {
        const og = await fetchOpenGraphMeta(canonicalUrl);
        if (og.image) {
          setCachedThumbnail(canonicalUrl, og.image);
          imgUrl = og.image;
        }
      }
    }

    if (!imgUrl) {
      res.status(404).end();
      return;
    }

    try {
      const upstream = await fetch(imgUrl, {
        headers: { 'User-Agent': 'Mozilla/5.0' },
        signal: AbortSignal.timeout(8000),
      });
      if (!upstream.ok || !upstream.body) {
        res.status(502).end();
        return;
      }
      const contentType = upstream.headers.get('content-type') || '';
      if (!contentType.startsWith('image/')) {
        res.status(502).end();
        return;
      }
      const contentLen = Number(upstream.headers.get('content-length') || 0);
      if (contentLen > 6 * 1024 * 1024) {
        res.status(413).end();
        return;
      }
      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'public, max-age=1800');
      Readable.fromWeb(upstream.body as Parameters<typeof Readable.fromWeb>[0]).pipe(res);
    } catch {
      if (!res.headersSent) res.status(502).end();
    }
  });

  app.get('/api/tiktok-cover', rateLimit(40), async (req, res) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    const parsed = parseTikTokUrl(rawUrl);
    if (!parsed) {
      res.status(400).end();
      return;
    }

    try {
      const data = await fetchTikWmData(parsed.toString());
      const coverUrl = isAllowedTikTokCdnUrl(data?.cover);
      if (!coverUrl) {
        res.status(404).end();
        return;
      }

      const upstream = await fetch(coverUrl, {
        headers: { 'User-Agent': 'Mozilla/5.0', Referer: 'https://www.tikwm.com/' },
        signal: AbortSignal.timeout(8000),
      });
      if (!upstream.ok || !upstream.body) {
        res.status(502).end();
        return;
      }

      const contentType = upstream.headers.get('content-type') || 'image/jpeg';
      if (!contentType.startsWith('image/')) {
        res.status(502).end();
        return;
      }

      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'public, max-age=3600');
      Readable.fromWeb(upstream.body as Parameters<typeof Readable.fromWeb>[0]).pipe(res);
    } catch {
      if (!res.headersSent) res.status(502).end();
    }
  });

  // Uses REAL TikTok video title as downloaded filename!
  app.get('/api/tiktok-download', rateLimit(12), async (req, res) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    const rawType = typeof req.query.type === 'string' ? req.query.type.trim() : 'play';
    const rawBitrate = typeof req.query.bitrate === 'string' ? req.query.bitrate.trim() : '';

    const parsed = parseTikTokUrl(rawUrl);
    if (!parsed || !TIKTOK_DL_TYPES.has(rawType)) {
      res.status(400).json({ error: 'Tautan TikTok atau jenis unduhan tidak valid.' });
      return;
    }

    try {
      const data = await fetchTikWmData(parsed.toString());
      if (!data) {
        res.status(502).json({ error: 'Gagal mengambil tautan unduhan TikTok. Pastikan video bersifat publik.' });
        return;
      }

      const chosenRaw =
        rawType === 'hdplay'
          ? data.hdplay || data.play
          : rawType === 'wmplay'
            ? data.wmplay
            : rawType === 'music'
              ? data.music
              : data.play;

      const mediaUrl = isAllowedTikTokCdnUrl(chosenRaw);
      if (!mediaUrl) {
        res.status(404).json({ error: 'Format yang dipilih tidak tersedia untuk video TikTok ini.' });
        return;
      }

      const upstream = await fetch(mediaUrl, {
        headers: { 'User-Agent': 'Mozilla/5.0', Referer: 'https://www.tikwm.com/' },
        signal: AbortSignal.timeout(120_000),
      });
      if (!upstream.ok || !upstream.body) {
        res.status(502).json({ error: 'Server media TikTok menolak permintaan unduhan.' });
        return;
      }

      const contentLenHeader = Number(upstream.headers.get('content-length') || 0);
      if (contentLenHeader > TIKTOK_MAX_DOWNLOAD_MB * 1024 * 1024) {
        res.status(413).json({
          error: `Ukuran media melebihi batas kuota proxy (${TIKTOK_MAX_DOWNLOAD_MB} MB) untuk menjaga stabilitas server.`,
        });
        return;
      }

      const isAudio = rawType === 'music';
      const ext = isAudio ? 'mp3' : 'mp4';
      const rawTitle =
        isAudio && data.music_info?.title
          ? data.music_info.title
          : data.title || `TikTok ${data.id || 'video'}`;
      const fname = sanitizeTitleFilename(rawTitle, ext);

      if (isAudio && AUDIO_BITRATES.has(rawBitrate)) {
        if (!acquireFfmpegSlot()) {
          res.status(429).json({
            error: 'Server sedang memproses konversi audio/video lain. Silakan tunggu beberapa detik lalu coba lagi.',
          });
          return;
        }

        const tmpIn = path.resolve(TEMP_DIR, `tik-in-${crypto.randomUUID()}.mp3`);
        const tmpOut = path.resolve(TEMP_DIR, `tik-out-${crypto.randomUUID()}.mp3`);
        let released = false;
        const cleanup = () => {
          safeUnlink(tmpIn);
          safeUnlink(tmpOut);
          if (!released) {
            released = true;
            releaseFfmpegSlot();
          }
        };

        try {
          const buf = Buffer.from(await upstream.arrayBuffer());
          if (buf.length > TIKTOK_MAX_AUDIO_REENCODE_MB * 1024 * 1024) {
            cleanup();
            res.status(413).json({
              error: `Audio terlalu besar untuk konversi ulang bitrate (maks ${TIKTOK_MAX_AUDIO_REENCODE_MB} MB). Pilih opsi "Asli" untuk unduhan langsung.`,
            });
            return;
          }
          fs.writeFileSync(tmpIn, buf);
          await execFileAsync(
            'ffmpeg',
            ['-y', '-threads', String(FFMPEG_THREADS), '-i', tmpIn, '-vn', '-codec:a', 'libmp3lame', '-b:a', `${rawBitrate}k`, '-ar', '44100', tmpOut],
            { timeout: 180_000 }
          );
          const stat = fs.statSync(tmpOut);
          const reName = sanitizeTitleFilename(`${rawTitle} (${rawBitrate}kbps)`, 'mp3');
          res.setHeader('Content-Type', 'audio/mpeg');
          res.setHeader('Content-Length', String(stat.size));
          res.setHeader('Content-Disposition', reName.header);
          const stream = fs.createReadStream(tmpOut);
          stream.on('error', () => {
            cleanup();
            if (!res.headersSent) res.status(500).json({ error: 'Gagal mengirim audio.' });
          });
          res.on('finish', cleanup);
          res.on('close', cleanup);
          stream.pipe(res);
          return;
        } catch {
          cleanup();
          if (!res.headersSent) res.status(500).json({ error: 'Gagal memproses ulang bitrate MP3 TikTok.' });
          return;
        }
      }

      const contentType = isAudio ? 'audio/mpeg' : 'video/mp4';
      res.setHeader('Content-Type', contentType);
      if (contentLenHeader > 0) res.setHeader('Content-Length', String(contentLenHeader));
      res.setHeader('Content-Disposition', fname.header);
      Readable.fromWeb(upstream.body as Parameters<typeof Readable.fromWeb>[0]).pipe(res);
    } catch {
      if (!res.headersSent) res.status(502).json({ error: 'Terjadi kendala saat mengunduh media TikTok.' });
    }
  });

  app.post('/api/probe-file', rateLimit(12), (req, res) => {
    upload.single('file')(req, res, async (uploadErr) => {
      if (uploadErr) {
        const message =
          uploadErr instanceof multer.MulterError && uploadErr.code === 'LIMIT_FILE_SIZE'
            ? `Ukuran file melebihi batas maksimal ${MAX_UPLOAD_MB} MB.`
            : uploadErr.message || 'Gagal membaca file media.';
        res.status(400).json({ error: message });
        return;
      }

      const file = req.file;
      if (!file) {
        res.status(400).json({ error: 'Pilih file media terlebih dahulu.' });
        return;
      }

      const inputPath = path.resolve(file.path);
      try {
        if (!inputPath.startsWith(TEMP_DIR + path.sep)) {
          res.status(400).json({ error: 'Lokasi file tidak valid.' });
          return;
        }

        const { stdout } = await execFileAsync(
          'ffprobe',
          ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', inputPath],
          { timeout: 15_000, maxBuffer: 2 * 1024 * 1024 }
        );
        const parsed = JSON.parse(stdout) as {
          format?: { duration?: string; size?: string; bit_rate?: string };
          streams?: { codec_type?: string; codec_name?: string; width?: number; height?: number }[];
        };

        const videoStream = parsed.streams?.find((s) => s.codec_type === 'video');
        const audioStream = parsed.streams?.find((s) => s.codec_type === 'audio');
        const durationSec = Number(parsed.format?.duration) || 0;
        const sizeBytes = Number(parsed.format?.size) || file.size;
        const bitrateBps = Number(parsed.format?.bit_rate) || 0;

        res.json({
          durationSec: Math.max(0, Math.round(durationSec)),
          sizeBytes,
          width: videoStream?.width ?? null,
          height: videoStream?.height ?? null,
          videoCodec: videoStream?.codec_name ?? null,
          audioCodec: audioStream?.codec_name ?? null,
          bitrateKbps: bitrateBps > 0 ? Math.round(bitrateBps / 1000) : null,
        });
      } catch {
        res.status(500).json({ error: 'Tidak dapat membaca informasi durasi dan codec file media.' });
      } finally {
        safeUnlink(inputPath);
      }
    });
  });

  app.post('/api/convert-file', rateLimit(6), (req, res) => {
    if (!acquireFfmpegSlot()) {
      res.status(429).json({
        error: 'Server sedang memproses konversi lain (mode hemat RAM Render). Silakan tunggu sebentar lalu coba lagi.',
      });
      return;
    }

    let released = false;
    const releaseOnce = () => {
      if (!released) {
        released = true;
        releaseFfmpegSlot();
      }
    };

    upload.single('file')(req, res, async (uploadErr) => {
      if (uploadErr) {
        releaseOnce();
        const message =
          uploadErr instanceof multer.MulterError && uploadErr.code === 'LIMIT_FILE_SIZE'
            ? `Ukuran file melebihi batas maksimal ${MAX_UPLOAD_MB} MB.`
            : uploadErr.message || 'Gagal mengunggah file media.';
        res.status(400).json({ error: message });
        return;
      }

      const file = req.file;
      if (!file) {
        releaseOnce();
        res.status(400).json({ error: 'Pilih file audio atau video terlebih dahulu.' });
        return;
      }

      const inputPath = path.resolve(file.path);
      if (!inputPath.startsWith(TEMP_DIR + path.sep)) {
        safeUnlink(inputPath);
        releaseOnce();
        res.status(400).json({ error: 'Lokasi file tidak valid.' });
        return;
      }

      const format = typeof req.body?.format === 'string' ? req.body.format.toLowerCase().trim() : 'mp3';
      const bitrate = typeof req.body?.bitrate === 'string' ? req.body.bitrate.trim() : '192';
      const quality = typeof req.body?.quality === 'string' ? req.body.quality.trim() : 'original';
      const profile = typeof req.body?.profile === 'string' ? req.body.profile.trim() : 'seimbang';

      if (!OUTPUT_FORMATS.has(format)) {
        safeUnlink(inputPath);
        releaseOnce();
        res.status(400).json({ error: 'Format keluaran tidak didukung.' });
        return;
      }

      const safeBitrate = AUDIO_BITRATES.has(bitrate) ? bitrate : '192';
      const safeQuality = VIDEO_QUALITIES.has(quality) ? quality : 'original';
      const safeProfile = QUALITY_PROFILES.has(profile) ? profile : 'seimbang';
      const pCfg = PROFILE_CONFIG[safeProfile];

      const outputPath = path.resolve(TEMP_DIR, `out-${crypto.randomUUID()}.${format}`);
      if (!outputPath.startsWith(TEMP_DIR + path.sep)) {
        safeUnlink(inputPath);
        releaseOnce();
        res.status(400).json({ error: 'Lokasi keluaran tidak valid.' });
        return;
      }

      const args: string[] = ['-y', '-threads', String(FFMPEG_THREADS), '-i', inputPath];

      if (format === 'mp3') {
        args.push('-vn', '-codec:a', 'libmp3lame', '-b:a', `${safeBitrate}k`, '-ar', '44100');
      } else if (format === 'm4a') {
        args.push('-vn', '-codec:a', 'aac', '-b:a', `${safeBitrate}k`, '-ar', '44100');
      } else if (format === 'wav') {
        args.push('-vn', '-codec:a', 'pcm_s16le', '-ar', '44100');
      } else if (format === 'mp4') {
        args.push(
          '-codec:v', 'libx264',
          '-preset', pCfg.preset,
          '-crf', pCfg.crf,
          '-pix_fmt', 'yuv420p',
          '-movflags', '+faststart',
          '-codec:a', 'aac',
          '-b:a', `${safeBitrate}k`
        );
        if (safeQuality === '1080p') args.push('-vf', 'scale=-2:1080');
        else if (safeQuality === '720p') args.push('-vf', 'scale=-2:720');
        else if (safeQuality === '480p') args.push('-vf', 'scale=-2:480');
        else if (safeQuality === '360p') args.push('-vf', 'scale=-2:360');
      } else if (format === 'webm') {
        args.push(
          '-codec:v', 'libvpx',
          '-deadline', 'realtime',
          '-cpu-used', '4',
          '-crf', pCfg.vp9Crf,
          '-b:v', '1200k',
          '-codec:a', 'libvorbis',
          '-b:a', `${safeBitrate}k`
        );
        if (safeQuality === '1080p') args.push('-vf', 'scale=-2:1080');
        else if (safeQuality === '720p') args.push('-vf', 'scale=-2:720');
        else if (safeQuality === '480p') args.push('-vf', 'scale=-2:480');
        else if (safeQuality === '360p') args.push('-vf', 'scale=-2:360');
      }

      args.push(outputPath);

      const cleanup = () => {
        safeUnlink(inputPath);
        safeUnlink(outputPath);
        releaseOnce();
      };

      try {
        await execFileAsync('ffmpeg', args, { timeout: FFMPEG_TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024 });

        if (!fs.existsSync(outputPath)) {
          throw new Error('Berkas keluaran gagal dibuat.');
        }

        const stat = fs.statSync(outputPath);
        const baseName = path.basename(file.originalname || 'media', path.extname(file.originalname || ''));
        const fname = sanitizeTitleFilename(baseName, format);

        res.setHeader('Content-Type', MIME_BY_FORMAT[format] || 'application/octet-stream');
        res.setHeader('Content-Length', String(stat.size));
        res.setHeader('Content-Disposition', fname.header);
        res.setHeader('X-Converted-Filename', fname.ascii);
        res.setHeader('X-Converted-Size', String(stat.size));

        const readStream = fs.createReadStream(outputPath);
        readStream.on('error', () => {
          cleanup();
          if (!res.headersSent) {
            res.status(500).json({ error: 'Gagal mengirim berkas hasil konversi.' });
          }
        });
        res.on('finish', cleanup);
        res.on('close', cleanup);
        readStream.pipe(res);
      } catch (err) {
        cleanup();
        const detail = err instanceof Error ? err.message : '';
        res.status(500).json({
          error: detail.includes('Invalid data')
            ? 'File media tidak valid atau rusak sehingga tidak dapat dikonversi.'
            : 'Proses konversi FFmpeg gagal atau melebihi batas waktu. Coba profil Hemat Pintar atau format audio MP3 untuk file panjang.',
        });
      }
    });
  });

  if (process.env.NODE_ENV === 'production') {
    const distPath = resolveDistDir();
    app.use(express.static(distPath, { maxAge: '1h' }));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false, watch: null },
      appType: 'spa',
    });
    // Vite 8 injects /@vite/client in dev middleware mode and still opens an HMR WebSocket
    // on port 24678 even with hmr:false/ws:false; short-circuit only its transport methods.
    app.get('/@vite/client', async (_req, res, next) => {
      try {
        const result = await vite.transformRequest('/@vite/client');
        if (!result?.code) {
          next();
          return;
        }
        const patched = result.code
          .replace('async connect(handlers) {', 'async connect() { return;')
          .replace('await wsTransport.disconnect();', 'return;')
          .replace('wsTransport.send(data);', 'return;');
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.send(patched);
      } catch {
        next();
      }
    });
    app.use(vite.middlewares);
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(
      `KlipKonvert running on http://0.0.0.0:${PORT} (freeTierSafe=${FREE_TIER_SAFE}, ytDlp=${Boolean(resolveYtDlpBin())}, maxUploadMb=${MAX_UPLOAD_MB}, directMaxMb=${DIRECT_MAX_MB})`
    );
    // Warm up yt-dlp asynchronously in background if missing (non-blocking for Render healthcheck)
    if (!resolveYtDlpBin()) {
      void ensureYtDlpBin();
    }
  });

  const shutdown = () => {
    clearInterval(sweepTimer);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

createApp().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
