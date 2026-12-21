import express from 'express';
import { execFile } from 'node:child_process';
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
const TEMP_DIR = path.resolve(os.tmpdir(), 'klipkonvert-media');
fs.mkdirSync(TEMP_DIR, { recursive: true });

const LOADER_BASE = 'https://loader.to/api';
const LEGACY_CONVERT2MP3_BASE = 'https://convert2mp3s.com/api';
const MAX_UPLOAD_BYTES = 250 * 1024 * 1024; // 250 MB to support long 5h+ compressed media
const FFMPEG_TIMEOUT_MS = 15 * 60 * 1000; // 15 minutes for long video/audio conversions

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
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_, num) => {
      const code = Number(num);
      return Number.isFinite(code) && code > 0 && code < 1114111 ? String.fromCodePoint(code) : '';
    });
}

function sanitizeDownloadName(name: string, ext: string): string {
  const cleaned = name
    .replace(/[^a-zA-Z0-9._-\s]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .slice(0, 80);
  return `${cleaned || 'klipkonvert-media'}.${ext}`;
}

function extractMetaTag(html: string, propertyName: string): string | null {
  const re1 = new RegExp(
    `<meta[^>]+(?:property|name|itemprop)=["']${propertyName}["'][^>]+content=["']([^"']{1,400})["']`,
    'i'
  );
  const m1 = html.match(re1);
  if (m1?.[1]) return decodeHtmlEntities(m1[1].trim());

  const re2 = new RegExp(
    `<meta[^>]+content=["']([^"']{1,400})["'][^>]+(?:property|name|itemprop)=["']${propertyName}["']`,
    'i'
  );
  const m2 = html.match(re2);
  return m2?.[1] ? decodeHtmlEntities(m2[1].trim()) : null;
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
  hemat: { crf: '27', preset: 'fast', vp9Crf: '36' },
  seimbang: { crf: '23', preset: 'veryfast', vp9Crf: '32' },
  tinggi: { crf: '20', preset: 'medium', vp9Crf: '27' },
};

async function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '64kb' }));

  app.get('/api/health', async (_req, res) => {
    let ffmpegAvailable = false;
    try {
      await execFileAsync('ffmpeg', ['-version'], { timeout: 3000 });
      ffmpegAvailable = true;
    } catch {
      ffmpegAvailable = false;
    }
    res.json({ ok: true, ffmpegAvailable, maxUploadMb: Math.round(MAX_UPLOAD_BYTES / (1024 * 1024)) });
  });

  app.get('/api/api-status', async (_req, res) => {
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

    const checkFfmpeg = async () => {
      try {
        await execFileAsync('ffmpeg', ['-version'], { timeout: 3000 });
        return {
          id: 'ffmpeg',
          name: 'FFmpeg Lokal',
          purpose: 'Konversi file hingga 250 MB (durasi 5+ jam)',
          reachable: true,
          statusCode: 200,
          note: 'Aktif di server',
        };
      } catch {
        return {
          id: 'ffmpeg',
          name: 'FFmpeg Lokal',
          purpose: 'Konversi file hingga 250 MB (durasi 5+ jam)',
          reachable: false,
          statusCode: 0,
          note: 'Tidak tersedia',
        };
      }
    };

    const providers = await Promise.all([
      checkHttp(
        'loader',
        'loader.to API',
        'Endpoint unduhan YouTube & Facebook',
        'https://loader.to/api/button/?url=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3DpRpeEdMmmQ0&f=mp3'
      ),
      checkHttp('tikwm', 'TikWM API', 'Unduh langsung TikTok MP4 & MP3', 'https://www.tikwm.com/api/'),
      checkHttp(
        'yt-oembed',
        'YouTube oEmbed',
        'Metadata & pratinjau judul/thumbnail YouTube',
        'https://www.youtube.com/oembed?url=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3DpRpeEdMmmQ0&format=json'
      ),
      checkFfmpeg(),
    ]);

    const allHealthy = providers.every((p) => p.reachable);
    const anyHealthy = providers.some((p) => p.reachable);

    res.json({
      allHealthy,
      reachable: anyHealthy,
      checkedAt: new Date().toISOString(),
      message: allHealthy
        ? 'Seluruh API aktif (loader.to, TikWM, YouTube oEmbed, dan FFmpeg lokal) berjalan normal.'
        : 'Sebagian layanan sedang tidak merespons. Periksa rincian status di bawah.',
      providers,
    });
  });

  app.post('/api/inspect', async (req, res) => {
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
        if (videoId) {
          embedUrl = `https://www.youtube.com/embed/${videoId}`;
          thumbnailUrl = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
        }
        const oembedTarget = `https://www.youtube.com/oembed?url=${encodedUrl}&format=json`;
        const resp = await fetch(oembedTarget, { signal: AbortSignal.timeout(7000) });
        if (resp.ok) {
          const data = (await resp.json()) as Record<string, unknown>;
          if (typeof data.title === 'string' && data.title.trim()) title = data.title.trim();
          if (typeof data.author_name === 'string' && data.author_name.trim()) author = data.author_name.trim();
          const safeThumb = isSafeHttpsUrl(typeof data.thumbnail_url === 'string' ? data.thumbnail_url : null);
          if (safeThumb) thumbnailUrl = safeThumb;
          metadataSource = 'oembed';
        }
        // Best-effort duration check from public watch page metadata (supports 5h+ videos)
        if (videoId) {
          try {
            const pageResp = await fetch(`https://www.youtube.com/watch?v=${videoId}&hl=en`, {
              headers: { 'User-Agent': 'KlipKonvert/1.0' },
              signal: AbortSignal.timeout(5000),
            });
            if (pageResp.ok) {
              const html = (await pageResp.text()).slice(0, 600_000);
              const iso = extractMetaTag(html, 'duration');
              if (iso) {
                const sec = parseIsoDurationToSeconds(iso);
                if (sec) {
                  durationSec = sec;
                  durationSource = 'page';
                }
              }
            }
          } catch {
            // Optional best-effort duration lookup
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

        try {
          const resp = await fetch(canonicalUrl, {
            method: 'GET',
            redirect: 'manual',
            headers: {
              'User-Agent': 'Mozilla/5.0 (compatible; KlipKonvert/1.0)',
              Accept: 'text/html',
            },
            signal: AbortSignal.timeout(6000),
          });
          if (resp.ok && (resp.headers.get('content-type') || '').includes('text/html')) {
            const text = (await resp.text()).slice(0, 250_000);
            const ogTitle = extractMetaTag(text, 'og:title');
            const ogImage = extractMetaTag(text, 'og:image');
            const ogDur = extractMetaTag(text, 'video:duration') || extractMetaTag(text, 'duration');
            if (ogTitle && !/^facebook$/i.test(ogTitle) && !/log in/i.test(ogTitle)) {
              title = ogTitle;
              metadataSource = 'opengraph';
            }
            if (ogDur) {
              const numDur = safePositiveNumber(ogDur) ?? parseIsoDurationToSeconds(ogDur);
              if (numDur) {
                durationSec = numDur;
                durationSource = 'page';
              }
            }
            const safeOgImage = isSafeHttpsUrl(ogImage);
            if (safeOgImage) thumbnailUrl = safeOgImage;
          }
        } catch {
          // Facebook may restrict automated OpenGraph fetches.
        }
      } else if (platform === 'vimeo') {
        const resp = await fetch(`https://vimeo.com/api/oembed.json?url=${encodedUrl}`, {
          signal: AbortSignal.timeout(6000),
        });
        if (resp.ok) {
          const data = (await resp.json()) as Record<string, unknown>;
          if (typeof data.title === 'string' && data.title.trim()) title = data.title.trim();
          if (typeof data.author_name === 'string' && data.author_name.trim()) author = data.author_name.trim();
          const safeThumb = isSafeHttpsUrl(typeof data.thumbnail_url === 'string' ? data.thumbnail_url : null);
          if (safeThumb) thumbnailUrl = safeThumb;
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
          const safeThumb = isSafeHttpsUrl(typeof data.thumbnail_url === 'string' ? data.thumbnail_url : null);
          if (safeThumb) thumbnailUrl = safeThumb;
          metadataSource = 'oembed';
        }
      }
    } catch {
      // Keep clean parsed fallback metadata if upstream lookup fails temporarily.
    }

    res.json({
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
    });
  });

  app.get('/api/tiktok-cover', async (req, res) => {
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
      res.setHeader('Cache-Control', 'public, max-age=1800');
      Readable.fromWeb(upstream.body as Parameters<typeof Readable.fromWeb>[0]).pipe(res);
    } catch {
      if (!res.headersSent) res.status(502).end();
    }
  });

  app.get('/api/tiktok-download', async (req, res) => {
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

      const isAudio = rawType === 'music';
      const safeId = data.id && /^\d{5,30}$/.test(data.id) ? data.id : 'video';
      const suffix = rawType === 'hdplay' ? 'hd' : rawType === 'wmplay' ? 'wm' : rawType === 'music' ? 'audio' : 'nowm';
      const ext = isAudio ? 'mp3' : 'mp4';
      const downloadName = sanitizeDownloadName(`tiktok-${safeId}-${suffix}`, ext);

      if (isAudio && AUDIO_BITRATES.has(rawBitrate)) {
        const tmpIn = path.resolve(TEMP_DIR, `tik-in-${crypto.randomUUID()}.mp3`);
        const tmpOut = path.resolve(TEMP_DIR, `tik-out-${crypto.randomUUID()}.mp3`);
        try {
          const buf = Buffer.from(await upstream.arrayBuffer());
          if (buf.length > 60 * 1024 * 1024) throw new Error('File terlalu besar');
          fs.writeFileSync(tmpIn, buf);
          await execFileAsync(
            'ffmpeg',
            ['-y', '-i', tmpIn, '-vn', '-codec:a', 'libmp3lame', '-b:a', `${rawBitrate}k`, '-ar', '44100', tmpOut],
            { timeout: 180_000 }
          );
          const stat = fs.statSync(tmpOut);
          res.setHeader('Content-Type', 'audio/mpeg');
          res.setHeader('Content-Length', String(stat.size));
          res.setHeader(
            'Content-Disposition',
            `attachment; filename="${sanitizeDownloadName(`tiktok-${safeId}-${rawBitrate}kbps`, 'mp3')}"`
          );
          const stream = fs.createReadStream(tmpOut);
          const cleanup = () => {
            safeUnlink(tmpIn);
            safeUnlink(tmpOut);
          };
          res.on('finish', cleanup);
          res.on('close', cleanup);
          stream.pipe(res);
          return;
        } catch {
          safeUnlink(tmpIn);
          safeUnlink(tmpOut);
          res.status(500).json({ error: 'Gagal memproses ulang bitrate MP3 TikTok.' });
          return;
        }
      }

      const contentType = isAudio ? 'audio/mpeg' : 'video/mp4';
      const contentLen = upstream.headers.get('content-length');
      res.setHeader('Content-Type', contentType);
      if (contentLen) res.setHeader('Content-Length', contentLen);
      res.setHeader('Content-Disposition', `attachment; filename="${downloadName}"`);
      Readable.fromWeb(upstream.body as Parameters<typeof Readable.fromWeb>[0]).pipe(res);
    } catch {
      if (!res.headersSent) res.status(502).json({ error: 'Terjadi kendala saat mengunduh media TikTok.' });
    }
  });

  app.post('/api/probe-file', (req, res) => {
    upload.single('file')(req, res, async (uploadErr) => {
      if (uploadErr) {
        const message =
          uploadErr instanceof multer.MulterError && uploadErr.code === 'LIMIT_FILE_SIZE'
            ? 'Ukuran file melebihi batas maksimal 250 MB.'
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

  app.post('/api/convert-file', (req, res) => {
    upload.single('file')(req, res, async (uploadErr) => {
      if (uploadErr) {
        const message =
          uploadErr instanceof multer.MulterError && uploadErr.code === 'LIMIT_FILE_SIZE'
            ? 'Ukuran file melebihi batas maksimal 250 MB.'
            : uploadErr.message || 'Gagal mengunggah file media.';
        res.status(400).json({ error: message });
        return;
      }

      const file = req.file;
      if (!file) {
        res.status(400).json({ error: 'Pilih file audio atau video terlebih dahulu.' });
        return;
      }

      const inputPath = path.resolve(file.path);
      if (!inputPath.startsWith(TEMP_DIR + path.sep)) {
        safeUnlink(inputPath);
        res.status(400).json({ error: 'Lokasi file tidak valid.' });
        return;
      }

      const format = typeof req.body?.format === 'string' ? req.body.format.toLowerCase().trim() : 'mp3';
      const bitrate = typeof req.body?.bitrate === 'string' ? req.body.bitrate.trim() : '192';
      const quality = typeof req.body?.quality === 'string' ? req.body.quality.trim() : 'original';
      const profile = typeof req.body?.profile === 'string' ? req.body.profile.trim() : 'seimbang';

      if (!OUTPUT_FORMATS.has(format)) {
        safeUnlink(inputPath);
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
        res.status(400).json({ error: 'Lokasi keluaran tidak valid.' });
        return;
      }

      const args: string[] = ['-y', '-i', inputPath];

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

      try {
        await execFileAsync('ffmpeg', args, { timeout: FFMPEG_TIMEOUT_MS, maxBuffer: 8 * 1024 * 1024 });

        if (!fs.existsSync(outputPath)) {
          throw new Error('Berkas keluaran gagal dibuat.');
        }

        const stat = fs.statSync(outputPath);
        const baseName = path.basename(file.originalname || 'media', path.extname(file.originalname || ''));
        const downloadName = sanitizeDownloadName(baseName, format);

        res.setHeader('Content-Type', MIME_BY_FORMAT[format] || 'application/octet-stream');
        res.setHeader('Content-Length', String(stat.size));
        res.setHeader('Content-Disposition', `attachment; filename="${downloadName}"`);
        res.setHeader('X-Converted-Filename', downloadName);
        res.setHeader('X-Converted-Size', String(stat.size));

        const readStream = fs.createReadStream(outputPath);
        const cleanup = () => {
          safeUnlink(inputPath);
          safeUnlink(outputPath);
        };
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
        safeUnlink(inputPath);
        safeUnlink(outputPath);
        const detail = err instanceof Error ? err.message : '';
        res.status(500).json({
          error: detail.includes('Invalid data')
            ? 'File media tidak valid atau rusak sehingga tidak dapat dikonversi.'
            : 'Proses konversi FFmpeg gagal atau melebihi batas waktu. Coba profil Hemat Pintar untuk file berdurasi sangat panjang.',
        });
      }
    });
  });

  if (process.env.NODE_ENV === 'production') {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`KlipKonvert server running on http://0.0.0.0:${PORT}`);
  });
}

createApp().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
