import type { ApiFormat, ApiMode, AudioBitrate, VideoQuality } from '../types';

export const LOADER_API_BASE = 'https://loader.to/api';
export const CONVERT2MP3_API_BASE = 'https://convert2mp3s.com/api';
export const GITHUB_REPO_SOURCE = 'https://github.com/akuncoding211-ai/Fast-YouTube-to-MP3-Converter-API';

export const STUDIO_BANNER_IMAGE = '/src/assets/images/converter_studio_banner_1797824201943.jpg';
export const FALLBACK_COVER_IMAGE = '/src/assets/images/media_fallback_cover_1797824203332.jpg';

export const SUPPORTED_PLATFORMS = [
  { id: 'youtube', name: 'YouTube', note: 'Video, Shorts, Music · Unduh langsung (yt-dlp)' },
  { id: 'facebook', name: 'Facebook', note: 'Watch, Reels, Share Link · Unduh langsung bebas iklan' },
  { id: 'tiktok', name: 'TikTok', note: 'Unduh langsung MP4 tanpa watermark & MP3' },
  { id: 'soundcloud', name: 'SoundCloud', note: 'Track & Audio Stream · Unduh langsung & oEmbed' },
  { id: 'instagram', name: 'Instagram', note: 'Reels & Post Video · Unduh langsung (yt-dlp)' },
  { id: 'twitter', name: 'Twitter / X', note: 'Video Post · Unduh langsung (yt-dlp)' },
  { id: 'vimeo', name: 'Vimeo', note: 'Video HD · Unduh langsung & oEmbed' },
  { id: 'dailymotion', name: 'Dailymotion', note: 'Video Publik · Unduh langsung (yt-dlp)' },
  { id: 'vk', name: 'VK', note: 'Video VK · Unduh langsung (yt-dlp)' },
  { id: 'aol', name: 'AOL Video', note: 'Klip Video · Referensi repo' },
];

export const AUDIO_BITRATES: { value: AudioBitrate; label: string; hint: string }[] = [
  { value: '320', label: '320 kbps', hint: 'Kualitas studio' },
  { value: '256', label: '256 kbps', hint: 'Sangat jernih' },
  { value: '192', label: '192 kbps', hint: 'Seimbang' },
  { value: '128', label: '128 kbps', hint: 'Hemat kuota' },
];

export const VIDEO_QUALITIES: { value: VideoQuality; label: string; hint: string }[] = [
  { value: 'original', label: 'Asli', hint: 'Tanpa ubah resolusi' },
  { value: '1080p', label: '1080p', hint: 'Full HD tajam' },
  { value: '720p', label: '720p HD', hint: 'Jernih & cepat' },
  { value: '480p', label: '480p SD', hint: 'Ukuran ringan' },
  { value: '360p', label: '360p', hint: 'Paling hemat' },
];

export const API_MODES: {
  id: ApiMode;
  name: string;
  endpointTemplate: string;
  summary: string;
  whenToUse: string;
}[] = [
  {
    id: 'single',
    name: 'Tombol Cepat (Single Format)',
    endpointTemplate: `${LOADER_API_BASE}/button/?url={VIDEO_URL}&f={FTYPE}`,
    summary: 'Membuka satu tombol konversi eksternal untuk format MP3, MP4, atau WEBM (situs eksternal mengandung iklan).',
    whenToUse: 'Hanya untuk alternatif cadangan di situs eksternal.',
  },
  {
    id: 'button',
    name: 'Tombol Kualitas (Multi-Resolusi)',
    endpointTemplate: `${LOADER_API_BASE}/button/?url={VIDEO_URL}&f={QUALITY}`,
    summary: 'Membuka tombol unduhan eksternal sesuai resolusi pilihan (1080p, 720p, 480p, 360p) atau audio MP3.',
    whenToUse: 'Opsi cadangan bila unduhan langsung sedang dibatasi.',
  },
  {
    id: 'widget',
    name: 'Kartu Konverter Lengkap (Card)',
    endpointTemplate: `${LOADER_API_BASE}/card2/?url={VIDEO_URL}`,
    summary: 'Membuka halaman kartu konverter eksternal lengkap dengan banyak format sekaligus.',
    whenToUse: 'Berguna bila ingin berpindah format tambahan di situs eksternal.',
  },
  {
    id: 'widgetv2',
    name: 'Widget Penuh (All-in-One)',
    endpointTemplate: `${LOADER_API_BASE}/widget/?url={VIDEO_URL}`,
    summary: 'Membuka tampilan widget penuh eksternal alternatif.',
    whenToUse: 'Dipakai sebagai referensi widget eksternal di situs lain.',
  },
];

export function formatPreviewFilename(rawTitle: string, ext: string): string {
  const safeExt = ext.replace(/[^a-zA-Z0-9]/g, '').toLowerCase() || 'mp4';
  const cleaned = (rawTitle || '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/[<>:"/\\|?*#]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120)
    .replace(/[. ]+$/, '');
  return `${cleaned || 'klipkonvert-media'}.${safeExt}`;
}

export function buildDirectDownloadUrl(params: {
  url: string;
  format: ApiFormat;
  bitrate: AudioBitrate;
  quality: string;
  profile?: string;
  title?: string;
}): string {
  const qs = new URLSearchParams({
    url: params.url.trim(),
    format: params.format,
    bitrate: params.bitrate,
    quality: params.quality,
    profile: params.profile || 'hemat',
  });
  if (params.title && params.title.trim()) {
    qs.set('title', params.title.trim().slice(0, 140));
  }
  return `/api/direct-download?${qs.toString()}`;
}

function mapLoaderFormat(mode: ApiMode, format: ApiFormat, videoRes?: string): string {
  if (format === 'mp3' || format === 'm4a') return 'mp3';
  if (format === 'webm') return 'webm';
  if (mode === 'button' && videoRes) {
    if (videoRes === '1080p') return '1080';
    if (videoRes === '720p') return '720';
    if (videoRes === '480p') return '480';
    if (videoRes === '360p') return '360';
  }
  return '720';
}

export function buildActiveConverterUrl(
  mode: ApiMode,
  format: ApiFormat,
  videoUrl: string,
  videoRes?: string
): string {
  const encoded = encodeURIComponent(videoUrl.trim());
  if (mode === 'widget') return `${LOADER_API_BASE}/card2/?url=${encoded}`;
  if (mode === 'widgetv2') return `${LOADER_API_BASE}/widget/?url=${encoded}`;
  const fmt = mapLoaderFormat(mode, format, videoRes);
  return `${LOADER_API_BASE}/button/?url=${encoded}&f=${fmt}`;
}

export function buildLegacyConvert2Mp3Url(mode: ApiMode, format: ApiFormat, videoUrl: string): string {
  const encoded = encodeURIComponent(videoUrl.trim());
  if (mode === 'single') return `${CONVERT2MP3_API_BASE}/single/${format}?url=${encoded}`;
  if (mode === 'button') return `${CONVERT2MP3_API_BASE}/button/${format}?url=${encoded}`;
  if (mode === 'widget') return `${CONVERT2MP3_API_BASE}/widget?url=${encoded}`;
  return `${CONVERT2MP3_API_BASE}/widgetv2?url=${encoded}`;
}

export function buildCodeSnippet(
  provider: 'direct' | 'loader' | 'legacy',
  lang: 'html' | 'js' | 'node' | 'python' | 'php' | 'curl',
  mode: ApiMode,
  format: ApiFormat,
  videoUrl: string
): string {
  const targetUrl =
    provider === 'direct'
      ? buildDirectDownloadUrl({
          url: videoUrl,
          format,
          bitrate: '192',
          quality: '720p',
        })
      : provider === 'loader'
        ? buildActiveConverterUrl(mode, format, videoUrl, '720p')
        : buildLegacyConvert2Mp3Url(mode, format, videoUrl);

  switch (lang) {
    case 'html':
      if (provider === 'direct') {
        return `<!-- Unduhan langsung bebas iklan dari server KlipKonvert -->
<a href="${targetUrl}" download>
  Unduh ${format.toUpperCase()} Langsung (Tanpa Iklan)
</a>`;
      }
      if (provider === 'loader') {
        return `<!-- Cadangan eksternal (loader.to) — mengandung iklan pihak ketiga -->
<a href="${targetUrl}" target="_blank" rel="noopener noreferrer">
  Buka Alternatif Eksternal (${format.toUpperCase()})
</a>`;
      }
      return `<!-- Referensi repo convert2mp3s.com — jangan tambahkan atribut sandbox -->
<iframe id="converterApi" src="${targetUrl}" width="100%" height="360" allowtransparency="true" scrolling="no" style="border:none"></iframe>`;
    case 'js':
      if (provider === 'direct') {
        return `const endpoint = ${JSON.stringify(targetUrl)};

const res = await fetch(endpoint);
if (!res.ok) throw new Error((await res.json()).error);
const blob = await res.blob();
const filename = decodeURIComponent(res.headers.get("X-Download-Filename") || "video.${format}");

const a = document.createElement("a");
a.href = URL.createObjectURL(blob);
a.download = filename;
a.click();`;
      }
      return `const videoUrl = ${JSON.stringify(videoUrl)};
const endpoint = ${JSON.stringify(targetUrl)};

// Buka halaman eksternal di tab baru
window.open(endpoint, "_blank", "noopener,noreferrer");`;
    case 'node':
      return `const endpoint = ${JSON.stringify(provider === 'direct' ? `https://domain-anda.onrender.com${targetUrl}` : targetUrl)};

const response = await fetch(endpoint);
console.log("Status HTTP:", response.status);
console.log("Nama file:", response.headers.get("content-disposition"));`;
    case 'python':
      return `import requests

endpoint = ${JSON.stringify(provider === 'direct' ? `https://domain-anda.onrender.com${targetUrl}` : targetUrl)}
resp = requests.get(endpoint, timeout=120)
print("Status:", resp.status_code)
print("Content-Disposition:", resp.headers.get("content-disposition"))`;
    case 'php':
      return `<?php
$endpoint = ${JSON.stringify(targetUrl)};
echo '<a href="' . htmlspecialchars($endpoint, ENT_QUOTES, 'UTF-8') . '"' . ${provider === 'direct' ? `' download'` : `' target="_blank" rel="noopener noreferrer"'`} . '>Unduh ${format.toUpperCase()}</a>';`;
    case 'curl':
      return provider === 'direct'
        ? `curl -L -OJ "https://domain-anda.onrender.com${targetUrl}"`
        : `curl -i "${targetUrl}"`;
  }
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / Math.pow(1024, i);
  return `${value >= 10 || i === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[i]}`;
}

export function formatCompactNumber(num: number): string {
  if (!Number.isFinite(num) || num <= 0) return '0';
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(1)} jt`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(1)} rb`;
  return String(num);
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0:00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
}

export function formatRelativeTime(isoDate: string): string {
  try {
    const d = new Date(isoDate);
    return d.toLocaleString('id-ID', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return isoDate;
  }
}
