import type { ApiFormat, AudioBitrate, FileOutputFormat, QualityProfile } from '../types';

export interface SizeEstimate {
  estimatedBytes: number;
  minBytes: number;
  maxBytes: number;
  videoKbps: number;
  audioKbps: number;
  totalKbps: number;
  downloadTime10MbpsSec: number;
  downloadTime50MbpsSec: number;
  downloadTime100MbpsSec: number;
  isLongVideo: boolean;
  isUltraLongVideo: boolean;
  qualityNote: string;
}

export interface ProfileMeta {
  id: QualityProfile;
  label: string;
  hint: string;
  crf: number;
  preset: string;
}

export const QUALITY_PROFILES: ProfileMeta[] = [
  {
    id: 'hemat',
    label: 'Ringan Jernih',
    hint: 'Ukuran ~40% lebih kecil tanpa mengurangi kejernihan suara & gambar (default)',
    crf: 28,
    preset: 'veryfast',
  },
  {
    id: 'seimbang',
    label: 'Seimbang',
    hint: 'Detail ekstra tinggi dengan ukuran tetap terkendali',
    crf: 25,
    preset: 'veryfast',
  },
  {
    id: 'tinggi',
    label: 'Kualitas Tinggi',
    hint: 'Bitrate penuh mendekati sumber asli (file lebih besar)',
    crf: 21,
    preset: 'fast',
  },
];

// Realistic VBR average bitrates (kbps) tailored so long 1h–5h+ videos balance quality & size.
const VIDEO_BITRATE_TABLE: Record<
  'mp4' | 'webm',
  Record<'1080p' | '720p' | '480p' | '360p' | 'original', Record<QualityProfile, { v: number; a: number }>>
> = {
  mp4: {
    '1080p': {
      hemat: { v: 1550, a: 96 },
      seimbang: { v: 2500, a: 128 },
      tinggi: { v: 4200, a: 192 },
    },
    '720p': {
      hemat: { v: 850, a: 96 },
      seimbang: { v: 1350, a: 128 },
      tinggi: { v: 2300, a: 160 },
    },
    '480p': {
      hemat: { v: 450, a: 80 },
      seimbang: { v: 700, a: 96 },
      tinggi: { v: 1150, a: 128 },
    },
    '360p': {
      hemat: { v: 260, a: 64 },
      seimbang: { v: 400, a: 80 },
      tinggi: { v: 650, a: 96 },
    },
    original: {
      hemat: { v: 1250, a: 96 },
      seimbang: { v: 2100, a: 128 },
      tinggi: { v: 3600, a: 160 },
    },
  },
  webm: {
    '1080p': {
      hemat: { v: 1150, a: 96 },
      seimbang: { v: 1850, a: 112 },
      tinggi: { v: 3100, a: 128 },
    },
    '720p': {
      hemat: { v: 620, a: 80 },
      seimbang: { v: 1000, a: 96 },
      tinggi: { v: 1650, a: 128 },
    },
    '480p': {
      hemat: { v: 330, a: 64 },
      seimbang: { v: 520, a: 80 },
      tinggi: { v: 820, a: 96 },
    },
    '360p': {
      hemat: { v: 200, a: 64 },
      seimbang: { v: 310, a: 64 },
      tinggi: { v: 480, a: 80 },
    },
    original: {
      hemat: { v: 950, a: 80 },
      seimbang: { v: 1550, a: 96 },
      tinggi: { v: 2500, a: 128 },
    },
  },
};

export function estimateDownloadSize(params: {
  durationSec: number;
  format: ApiFormat | FileOutputFormat;
  audioBitrate?: AudioBitrate;
  videoResolution?: string;
  profile?: QualityProfile;
}): SizeEstimate {
  const safeDuration = Math.max(1, Math.min(86_400 * 3, Math.round(params.durationSec || 0)));
  const profile: QualityProfile = params.profile ?? 'hemat';
  const format = params.format;

  let videoKbps = 0;
  let audioKbps = 0;
  let overheadFactor = 1.02;
  let qualityNote = '';

  if (format === 'wav') {
    // Uncompressed PCM 16-bit stereo 44.1 kHz
    audioKbps = 1411.2;
    overheadFactor = 1.005;
    qualityNote = 'Audio tanpa kompresi (PCM lossless). Ukuran sangat besar untuk durasi panjang.';
  } else if (format === 'm4a') {
    // Direct audio-only stream copy (no re-encoding): typically ~66–96 kbps AAC-HE/AAC-LC on social platforms
    const requested = Number(params.audioBitrate);
    audioKbps = requested && params.audioBitrate ? requested : 80;
    overheadFactor = 1.015;
    qualityNote = 'Audio asli tanpa konversi ulang — paling cepat & tetap jernih.';
  } else if (format === 'mp3') {
    const requested = Number(params.audioBitrate) || 128;
    // Joint-stereo VBR effective average matches compact online converters
    audioKbps =
      requested >= 320
        ? 320
        : requested >= 256
          ? 195
          : requested >= 192
            ? 155
            : 118;
    overheadFactor = 1.01;
    qualityNote =
      requested >= 256
        ? 'Audio detail tinggi dengan ukuran efisien.'
        : requested >= 192
          ? 'VBR jernih setara 192 kbps namun lebih hemat ruang.'
          : 'VBR ringan & jernih—ideal untuk musik, kajian, dan durasi panjang.';
  } else {
    const resKey = (
      params.videoResolution === '1080p' ||
      params.videoResolution === '720p' ||
      params.videoResolution === '480p' ||
      params.videoResolution === '360p' ||
      params.videoResolution === 'original'
        ? params.videoResolution
        : '720p'
    );
    const entry = VIDEO_BITRATE_TABLE[format][resKey][profile];
    videoKbps = entry.v;
    audioKbps = entry.a;
    overheadFactor = format === 'mp4' ? 1.025 : 1.02;

    if (resKey === '1080p') {
      qualityNote =
        format === 'webm'
          ? 'Full HD tajam dengan kompresi VP9 lebih hemat dibanding MP4.'
          : 'Full HD sangat tajam; pastikan ruang penyimpanan cukup untuk durasi 5+ jam.';
    } else if (resKey === '720p') {
      qualityNote =
        format === 'webm'
          ? 'HD tajam & sangat hemat ruang—pilihan ideal untuk video 5+ jam.'
          : 'HD jernih di layar HP & laptop dengan ukuran terkendali.';
    } else if (resKey === '480p') {
      qualityNote = 'Kualitas standar ringan untuk menghemat kuota dan memori.';
    } else {
      qualityNote = 'Resolusi paling ringkas untuk video berdurasi sangat panjang.';
    }
  }

  const totalKbps = videoKbps + audioKbps;
  const estimatedBytes = Math.round(((totalKbps * 1000) / 8) * safeDuration * overheadFactor);
  // Audio CBR stays tight (±3%); VBR video fluctuates naturally (-14% to +16%)
  const varianceLow = videoKbps > 0 ? 0.86 : 0.97;
  const varianceHigh = videoKbps > 0 ? 1.16 : 1.03;

  return {
    estimatedBytes,
    minBytes: Math.round(estimatedBytes * varianceLow),
    maxBytes: Math.round(estimatedBytes * varianceHigh),
    videoKbps,
    audioKbps,
    totalKbps,
    downloadTime10MbpsSec: Math.max(1, Math.round((estimatedBytes * 8) / (10 * 1_000_000))),
    downloadTime50MbpsSec: Math.max(1, Math.round((estimatedBytes * 8) / (50 * 1_000_000))),
    downloadTime100MbpsSec: Math.max(1, Math.round((estimatedBytes * 8) / (100 * 1_000_000))),
    isLongVideo: safeDuration >= 3600,
    isUltraLongVideo: safeDuration >= 18_000,
    qualityNote,
  };
}

export function formatEta(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '< 1 dtk';
  if (seconds < 60) return `${seconds} dtk`;
  const hours = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = seconds % 60;
  if (hours > 0) return `${hours} jam ${mins} mnt`;
  if (mins >= 10) return `${mins} mnt`;
  return secs > 0 ? `${mins} mnt ${secs} dtk` : `${mins} mnt`;
}

export function formatDurationLong(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0:00';
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

export interface ComparisonRow {
  key: string;
  label: string;
  format: ApiFormat;
  resolution?: string;
  audioBitrate?: AudioBitrate;
  spec: string;
  estimate: SizeEstimate;
  recommendedForLong?: boolean;
}

export function buildFormatComparisonRows(durationSec: number, profile: QualityProfile): ComparisonRow[] {
  const isLong = durationSec >= 3600;
  return [
    {
      key: 'm4a-orig',
      label: 'M4A Audio Asli',
      format: 'm4a',
      spec: 'Tercepat · tanpa ubah ulang',
      estimate: estimateDownloadSize({ durationSec, format: 'm4a', profile }),
      recommendedForLong: isLong,
    },
    {
      key: 'mp3-128',
      label: 'MP3 128 kbps',
      format: 'mp3',
      audioBitrate: '128',
      spec: 'Audio hemat kuota',
      estimate: estimateDownloadSize({ durationSec, format: 'mp3', audioBitrate: '128', profile }),
    },
    {
      key: 'mp3-192',
      label: 'MP3 192 kbps',
      format: 'mp3',
      audioBitrate: '192',
      spec: 'Audio jernih seimbang',
      estimate: estimateDownloadSize({ durationSec, format: 'mp3', audioBitrate: '192', profile }),
      recommendedForLong: isLong,
    },
    {
      key: 'mp3-320',
      label: 'MP3 320 kbps',
      format: 'mp3',
      audioBitrate: '320',
      spec: 'Audio kualitas studio',
      estimate: estimateDownloadSize({ durationSec, format: 'mp3', audioBitrate: '320', profile }),
    },
    {
      key: 'mp4-480p',
      label: 'MP4 480p SD',
      format: 'mp4',
      resolution: '480p',
      spec: 'Video H.264 ringan',
      estimate: estimateDownloadSize({ durationSec, format: 'mp4', videoResolution: '480p', profile }),
    },
    {
      key: 'mp4-720p',
      label: 'MP4 720p HD',
      format: 'mp4',
      resolution: '720p',
      spec: 'Video H.264 jernih',
      estimate: estimateDownloadSize({ durationSec, format: 'mp4', videoResolution: '720p', profile }),
      recommendedForLong: isLong,
    },
    {
      key: 'mp4-1080p',
      label: 'MP4 1080p FHD',
      format: 'mp4',
      resolution: '1080p',
      spec: 'Video H.264 tajam',
      estimate: estimateDownloadSize({ durationSec, format: 'mp4', videoResolution: '1080p', profile }),
    },
    {
      key: 'webm-720p',
      label: 'WEBM 720p HD',
      format: 'webm',
      resolution: '720p',
      spec: 'VP9 · ~25% lebih hemat',
      estimate: estimateDownloadSize({ durationSec, format: 'webm', videoResolution: '720p', profile }),
      recommendedForLong: isLong,
    },
    {
      key: 'webm-1080p',
      label: 'WEBM 1080p FHD',
      format: 'webm',
      resolution: '1080p',
      spec: 'VP9 · Tajam & ringkas',
      estimate: estimateDownloadSize({ durationSec, format: 'webm', videoResolution: '1080p', profile }),
    },
  ];
}
