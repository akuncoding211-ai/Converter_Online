import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Check,
  ChevronDown,
  Clipboard,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Loader2,
  Music,
  Play,
  ShieldCheck,
  Video,
  X,
} from 'lucide-react';
import {
  AUDIO_BITRATES,
  buildActiveConverterUrl,
  buildDirectDownloadUrl,
  formatBytes,
  formatCompactNumber,
  formatPreviewFilename,
} from '../lib/converterApi';
import { estimateDownloadSize, formatDurationLong } from '../lib/sizeEstimator';
import type {
  ApiFormat,
  AudioBitrate,
  HistoryItem,
  InspectedMedia,
  QualityProfile,
} from '../types';
import { MediaThumbnail } from './MediaThumbnail';
import { SizeEstimatorCard } from './SizeEstimatorCard';

interface AllInOneConverterPanelProps {
  onAddHistory: (item: HistoryItem) => void;
}

const FORMAT_OPTIONS: { value: ApiFormat; label: string }[] = [
  { value: 'm4a', label: 'M4A' },
  { value: 'mp3', label: 'MP3' },
  { value: 'mp4', label: 'MP4' },
  { value: 'webm', label: 'WEBM' },
];

interface JobProgressState {
  jobId: string;
  phase: 'preparing' | 'downloading' | 'converting' | 'ready' | 'error' | 'cancelled';
  percent: number;
  message: string;
  speed: string | null;
  eta: string | null;
  downloaded: string | null;
  total: string | null;
  filename: string | null;
  sizeBytes: number | null;
  fileUrl: string | null;
  code: string | null;
  error: string | null;
}

const VIDEO_RES_OPTIONS = [
  { value: '1080p', label: '1080p' },
  { value: '720p', label: '720p' },
  { value: '480p', label: '480p' },
  { value: '360p', label: '360p' },
];

const SAMPLE_LINKS = [
  { label: 'Facebook', url: 'https://www.facebook.com/watch/?v=10153231379946729' },
  { label: 'TikTok', url: 'https://www.tiktok.com/@tiktok/video/7106594312292453675' },
  { label: 'YouTube', url: 'https://www.youtube.com/watch?v=pRpeEdMmmQ0' },
];

function detectPlatformLabel(raw: string): string | null {
  try {
    const u = new URL(raw.trim());
    const h = u.hostname.toLowerCase();
    if (h.includes('youtube.com') || h === 'youtu.be') return 'YouTube';
    if (h.includes('facebook.com') || h === 'fb.watch' || h.includes('fb.com')) return 'Facebook';
    if (h.includes('tiktok.com')) return 'TikTok';
    if (h.includes('instagram.com')) return 'Instagram';
    if (h.includes('twitter.com') || h === 'x.com' || h.endsWith('.x.com')) return 'Twitter / X';
    if (h.includes('soundcloud.com')) return 'SoundCloud';
    if (h.includes('vimeo.com')) return 'Vimeo';
    if (h.includes('dailymotion.com') || h === 'dai.ly') return 'Dailymotion';
    if (h.includes('vk.com')) return 'VK';
    return null;
  } catch {
    return null;
  }
}

function formatClock(seconds: number | null | undefined): string | null {
  if (!seconds || !Number.isFinite(seconds) || seconds <= 0) return null;
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function AllInOneConverterPanel({ onAddHistory }: AllInOneConverterPanelProps) {
  const [urlInput, setUrlInput] = useState('');
  const [format, setFormat] = useState<ApiFormat>('mp4');
  const [bitrate, setBitrate] = useState<AudioBitrate>('128');
  const [videoRes, setVideoRes] = useState('720p');
  const [tiktokMp3Bitrate, setTiktokMp3Bitrate] = useState<AudioBitrate | 'original'>('original');
  const [qualityProfile, setQualityProfile] = useState<QualityProfile>('hemat');
  const [loading, setLoading] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [downloadStatus, setDownloadStatus] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<{ code?: string; message: string } | null>(null);
  const [jobProgress, setJobProgress] = useState<JobProgressState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [media, setMedia] = useState<InspectedMedia | null>(null);
  const [showEmbedPreview, setShowEmbedPreview] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const eventSourceRef = useRef<EventSource | null>(null);
  const activeJobIdRef = useRef<string | null>(null);
  const triggeredDownloadJobRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      eventSourceRef.current?.close();
      eventSourceRef.current = null;
    };
  }, []);

  const detectedLabel = useMemo(() => detectPlatformLabel(urlInput), [urlInput]);
  const isTikTokWithDirect = Boolean(media?.platform === 'tiktok' && media.tiktok);
  const durationSec = media?.durationSec && media.durationSec > 0 ? media.durationSec : null;
  const durationClock = formatClock(durationSec);
  const qualityLabel =
    format === 'mp3'
      ? `${bitrate} kbps`
      : format === 'm4a'
        ? 'Audio asli'
        : videoRes;

  const directDownloadUrl = media
    ? buildDirectDownloadUrl({
        url: media.url,
        format,
        bitrate,
        quality: videoRes,
        profile: qualityProfile,
        title: media.title,
      })
    : '';
  const externalFallbackUrl = media ? buildActiveConverterUrl('button', format, media.url, videoRes) : '';
  const previewFilename = media ? formatPreviewFilename(media.title, format) : '';
  const quickEstimate =
    durationSec && media?.platform !== 'tiktok'
      ? estimateDownloadSize({
          durationSec,
          format,
          audioBitrate: bitrate,
          videoResolution: videoRes,
          profile: qualityProfile,
        })
      : null;

  async function handleInspect(targetUrl?: string) {
    const raw = (targetUrl ?? urlInput).trim();
    if (!raw) {
      setError('Tempel tautan video terlebih dahulu (YouTube, TikTok, Facebook, Instagram, atau platform lainnya).');
      return;
    }

    eventSourceRef.current?.close();
    eventSourceRef.current = null;
    activeJobIdRef.current = null;
    setDownloading(false);
    setJobProgress(null);
    setLoading(true);
    setError(null);
    setDownloadError(null);
    setDownloadStatus(null);
    setShowEmbedPreview(false);

    try {
      const response = await fetch('/api/inspect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: raw }),
      });

      const data = await response.json();
      if (!response.ok) {
        setError(data?.error || 'Tautan tidak dapat diproses.');
        setMedia(null);
        return;
      }

      const inspected = data as InspectedMedia;
      const detectedDur = inspected.durationSec && inspected.durationSec > 0 ? inspected.durationSec : null;
      const nextProfile: QualityProfile = 'hemat';

      setMedia(inspected);
      setQualityProfile(nextProfile);

      const estSize =
        inspected.platform === 'tiktok' && inspected.tiktok
          ? inspected.tiktok.hdSizeBytes ?? inspected.tiktok.playSizeBytes
          : detectedDur
            ? estimateDownloadSize({
                durationSec: detectedDur,
                format,
                audioBitrate: bitrate,
                videoResolution: videoRes,
                profile: nextProfile,
              }).estimatedBytes
            : null;

      onAddHistory({
        id: crypto.randomUUID(),
        source:
          inspected.platform === 'youtube'
            ? 'youtube'
            : inspected.platform === 'facebook'
              ? 'facebook'
              : inspected.platform === 'tiktok'
                ? 'tiktok'
                : 'other',
        title: inspected.title,
        urlOrName: inspected.url,
        format: inspected.platform === 'tiktok' ? 'MP4 / MP3' : format.toUpperCase(),
        quality:
          inspected.platform === 'tiktok'
            ? inspected.tiktok?.hasHd
              ? 'HD Tanpa WM'
              : 'Tanpa WM'
            : qualityLabel,
        estimatedSize: estSize ? `~${formatBytes(estSize)}` : undefined,
        createdAt: inspected.inspectedAt,
        downloadUrl:
          inspected.platform === 'tiktok' && inspected.tiktok
            ? inspected.tiktok.downloadUrls.play
            : buildDirectDownloadUrl({
                url: inspected.url,
                format,
                bitrate,
                quality: videoRes,
                profile: nextProfile,
                title: inspected.title,
              }),
        thumbnailUrl: inspected.thumbnailUrl,
      });
    } catch {
      setError('Gagal mengambil informasi video. Pastikan tautan valid dan koneksi stabil.');
    } finally {
      setLoading(false);
    }
  }

  function closeActiveStream() {
    if (eventSourceRef.current) {
      eventSourceRef.current.close();
      eventSourceRef.current = null;
    }
  }

  async function handleCancelDownload() {
    const jobId = activeJobIdRef.current;
    closeActiveStream();
    activeJobIdRef.current = null;
    setDownloading(false);
    setJobProgress(null);
    setDownloadStatus('Unduhan dibatalkan.');
    if (jobId) {
      try {
        await fetch(`/api/direct-jobs/${jobId}`, { method: 'DELETE' });
      } catch {
        // ignore cancel network errors
      }
    }
  }

  async function handleDirectDownload() {
    if (!media || downloading) return;
    closeActiveStream();
    triggeredDownloadJobRef.current = null;
    setDownloading(true);
    setDownloadError(null);
    setDownloadStatus(null);
    setJobProgress({
      jobId: '',
      phase: 'preparing',
      percent: 2,
      message: 'Memulai pekerjaan unduhan di server...',
      speed: null,
      eta: null,
      downloaded: null,
      total: null,
      filename: null,
      sizeBytes: null,
      fileUrl: null,
      code: null,
      error: null,
    });

    try {
      const response = await fetch('/api/direct-jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: media.url,
          format,
          bitrate,
          quality: videoRes,
          profile: qualityProfile,
          title: media.title,
        }),
      });

      const payload = (await response.json()) as { jobId?: string; error?: string; code?: string };
      if (!response.ok || !payload.jobId) {
        setDownloadError({
          code: payload?.code,
          message: payload?.error || 'Gagal memulai proses unduhan di server.',
        });
        setJobProgress(null);
        setDownloading(false);
        return;
      }

      const jobId = payload.jobId;
      activeJobIdRef.current = jobId;

      const source = new EventSource(`/api/direct-jobs/${jobId}/events`);
      eventSourceRef.current = source;

      source.onmessage = (event) => {
        try {
          const state = JSON.parse(event.data) as JobProgressState;
          setJobProgress(state);

          if (state.phase === 'ready' && state.fileUrl) {
            closeActiveStream();
            activeJobIdRef.current = null;
            setDownloading(false);

            if (triggeredDownloadJobRef.current !== state.jobId) {
              triggeredDownloadJobRef.current = state.jobId;
              const link = document.createElement('a');
              link.href = state.fileUrl;
              if (state.filename) link.download = state.filename;
              document.body.appendChild(link);
              link.click();
              document.body.removeChild(link);
            }

            const sizeText = state.sizeBytes ? ` (${formatBytes(state.sizeBytes)})` : '';
            setDownloadStatus(
              `Selesai! Mengunduh "${state.filename || formatPreviewFilename(media.title, format)}"${sizeText}`
            );
          } else if (state.phase === 'error') {
            closeActiveStream();
            activeJobIdRef.current = null;
            setDownloading(false);
            setDownloadError({
              code: state.code || undefined,
              message: state.error || 'Gagal menyiapkan unduhan langsung dari server.',
            });
          } else if (state.phase === 'cancelled') {
            closeActiveStream();
            activeJobIdRef.current = null;
            setDownloading(false);
          }
        } catch {
          // ignore malformed event chunk
        }
      };

      source.onerror = () => {
        if (eventSourceRef.current !== source) return;
        closeActiveStream();
        activeJobIdRef.current = null;
        setDownloading(false);
        setDownloadError({
          message: 'Koneksi progres terputus dari server. Silakan coba unduh ulang.',
        });
      };
    } catch {
      closeActiveStream();
      activeJobIdRef.current = null;
      setDownloading(false);
      setJobProgress(null);
      setDownloadError({
        message: 'Tidak dapat menghubungi server. Periksa koneksi Anda lalu coba lagi.',
      });
    }
  }

  async function handlePaste() {
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        setUrlInput(text.trim());
        setError(null);
      }
    } catch {
      setError('Browser memblokir akses papan klip. Tempel manual dengan Ctrl+V / Cmd+V.');
    }
  }

  async function handleCopy(value: string, key: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      setError('Tidak dapat menyalin teks ke papan klip.');
    }
  }

  const tiktok = media?.tiktok;
  const musicHref = tiktok
    ? tiktokMp3Bitrate === 'original'
      ? tiktok.downloadUrls.music
      : `${tiktok.downloadUrls.music}&bitrate=${tiktokMp3Bitrate}`
    : '';
  const mp3EstimatedBytes = tiktok
    ? tiktokMp3Bitrate === 'original'
      ? tiktok.musicSizeBytes
      : tiktok.durationSec
        ? estimateDownloadSize({
            durationSec: tiktok.durationSec,
            format: 'mp3',
            audioBitrate: tiktokMp3Bitrate,
          }).estimatedBytes
        : null
    : null;

  return (
    <div className="space-y-8">
      {/* Unified All-in-One Input Surface */}
      <section className="rounded-xl border border-[#E2E6EC] bg-white p-6 md:p-8">
        <div className="flex flex-col gap-5">
          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
            <div>
              <h2 className="text-xl font-semibold tracking-tight text-[#111827] sm:text-2xl">
                Tempel satu tautan untuk semua platform
              </h2>
              <p className="mt-1 text-xs text-slate-500">
                Mendukung YouTube · TikTok · Facebook · Instagram · Twitter/X · SoundCloud · Vimeo · Dailymotion
              </p>
            </div>
            <div className="flex items-center gap-3 text-xs text-slate-500 shrink-0">
              <span>Coba:</span>
              {SAMPLE_LINKS.map((s) => (
                <button
                  key={s.label}
                  type="button"
                  onClick={() => {
                    setUrlInput(s.url);
                    void handleInspect(s.url);
                  }}
                  className="font-medium text-slate-700 underline decoration-slate-300 underline-offset-4 transition-colors hover:text-[#111827]"
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleInspect();
            }}
            className="flex flex-col gap-3 sm:flex-row"
          >
            <div className="relative flex-1">
              <input
                type="url"
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                placeholder="Tempel tautan YouTube, TikTok, Facebook, Instagram, atau X di sini..."
                aria-label="Tautan video semua platform"
                className="h-12 w-full rounded-lg border border-[#D4DAE2] bg-[#F8FAFC] pl-4 pr-24 font-mono-tabular text-sm text-[#111827] placeholder:font-sans placeholder:text-slate-400 transition-colors focus:border-slate-900 focus:bg-white focus:outline-none"
              />
              <div className="absolute right-2 top-1/2 flex -translate-y-1/2 items-center gap-1">
                {urlInput && (
                  <button
                    type="button"
                    onClick={() => {
                      setUrlInput('');
                      setError(null);
                    }}
                    title="Hapus tautan"
                    className="rounded-md p-1.5 text-slate-400 transition-colors hover:bg-slate-200/70 hover:text-slate-700"
                  >
                    <X className="h-4 w-4" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void handlePaste()}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#E2E6EC] bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 whitespace-nowrap shrink-0"
                >
                  <Clipboard className="h-3.5 w-3.5" />
                  Tempel
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="inline-flex h-12 items-center justify-center gap-2 rounded-lg bg-[#0F172A] px-6 text-sm font-semibold text-white transition-colors hover:bg-slate-800 disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              {loading ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Memeriksa...
                </>
              ) : (
                <>
                  Cek Video
                  <ArrowRight className="h-4 w-4" />
                </>
              )}
            </button>
          </form>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
            <span className="inline-flex items-center gap-1.5 text-slate-600">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-700 shrink-0" />
              Bebas iklan, tanpa redirect, dan nama file sesuai judul asli video.
            </span>
            {detectedLabel && (
              <span className="font-medium text-[#111827]">
                Terdeteksi otomatis: {detectedLabel}
              </span>
            )}
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
            >
              {error}
            </div>
          )}
        </div>
      </section>

      {/* Unified Result Preview Card (Thumbnail + Real Duration + Ad-Free Download) */}
      {media && (
        <section className="rounded-xl border border-[#E2E6EC] bg-white p-6 md:p-8">
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
            {/* Video Thumbnail Preview with Duration Overlay */}
            <div className={isTikTokWithDirect ? 'lg:col-span-4' : 'lg:col-span-5'}>
              {showEmbedPreview && media.embedUrl ? (
                <div
                  className={
                    isTikTokWithDirect
                      ? 'mx-auto aspect-[9/14] max-h-[420px] w-full overflow-hidden rounded-lg bg-slate-950'
                      : 'aspect-video w-full overflow-hidden rounded-lg bg-slate-950'
                  }
                >
                  <iframe
                    src={media.embedUrl}
                    title={media.title}
                    className="h-full w-full border-0"
                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                    allowFullScreen
                  />
                </div>
              ) : (
                <MediaThumbnail
                  src={media.thumbnailUrl}
                  alt={media.title}
                  isAudio={(format === 'mp3' || format === 'm4a') && !isTikTokWithDirect}
                  durationLabel={durationClock}
                  className={
                    isTikTokWithDirect
                      ? 'mx-auto aspect-[3/4] max-h-[380px] w-full rounded-lg'
                      : 'aspect-video w-full rounded-lg'
                  }
                />
              )}

              {/* Duration & Estimated Download Size directly below the thumbnail */}
              <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-lg bg-[#F6F7F9] px-3.5 py-2.5 text-xs">
                <div className="flex items-center gap-1.5 text-slate-700">
                  <Clock className="h-3.5 w-3.5 text-slate-500 shrink-0" />
                  <span>Durasi:</span>
                  <span className="font-mono-tabular font-semibold text-[#111827]">
                    {durationSec ? formatDurationLong(durationSec) : 'Tidak terbaca'}
                  </span>
                </div>

                {durationSec && !isTikTokWithDirect && (
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 font-mono-tabular text-[11px] text-slate-600">
                    <span>
                      M4A:{' '}
                      <strong className="text-[#111827]">
                        ~{formatBytes(
                          estimateDownloadSize({
                            durationSec,
                            format: 'm4a',
                            profile: qualityProfile,
                          }).estimatedBytes
                        )}
                      </strong>
                    </span>
                    <span aria-hidden="true" className="text-slate-300">·</span>
                    <span>
                      MP3:{' '}
                      <strong className="text-[#111827]">
                        ~{formatBytes(
                          estimateDownloadSize({
                            durationSec,
                            format: 'mp3',
                            audioBitrate: bitrate,
                            profile: qualityProfile,
                          }).estimatedBytes
                        )}
                      </strong>
                    </span>
                    <span aria-hidden="true" className="text-slate-300">·</span>
                    <span>
                      MP4:{' '}
                      <strong className="text-[#111827]">
                        ~{formatBytes(
                          estimateDownloadSize({
                            durationSec,
                            format: 'mp4',
                            videoResolution: videoRes,
                            profile: qualityProfile,
                          }).estimatedBytes
                        )}
                      </strong>
                    </span>
                  </div>
                )}

                {tiktok && (tiktok.hdSizeBytes || tiktok.playSizeBytes || tiktok.musicSizeBytes) && (
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 font-mono-tabular text-[11px] text-slate-600">
                    {tiktok.musicSizeBytes ? (
                      <span>
                        MP3: <strong className="text-[#111827]">{formatBytes(tiktok.musicSizeBytes)}</strong>
                      </span>
                    ) : null}
                    {(tiktok.hdSizeBytes || tiktok.playSizeBytes) && (
                      <span>
                        MP4:{' '}
                        <strong className="text-[#111827]">
                          {formatBytes((tiktok.hdSizeBytes ?? tiktok.playSizeBytes)!)}
                        </strong>
                      </span>
                    )}
                  </div>
                )}
              </div>

              <div className="mt-2.5 flex items-center justify-between gap-3 text-xs">
                {media.embedUrl ? (
                  <button
                    type="button"
                    onClick={() => setShowEmbedPreview((prev) => !prev)}
                    className="inline-flex items-center gap-1.5 font-medium text-slate-700 hover:text-slate-950 whitespace-nowrap shrink-0"
                  >
                    <Play className="h-3.5 w-3.5" />
                    {showEmbedPreview ? 'Tampilkan gambar' : 'Putar pratinjau'}
                  </button>
                ) : (
                  <span className="text-slate-400">Pratinjau gambar sumber</span>
                )}
                <a
                  href={media.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-slate-500 hover:text-slate-900 whitespace-nowrap shrink-0"
                >
                  Buka asli
                  <ExternalLink className="h-3 w-3" />
                </a>
              </div>
            </div>

            {/* Metadata + Controls */}
            <div className={isTikTokWithDirect ? 'flex flex-col gap-6 lg:col-span-8' : 'flex flex-col gap-5 lg:col-span-7'}>
              <div>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
                  <span className="font-semibold text-[#111827]">{media.platformLabel}</span>
                  <span aria-hidden="true">·</span>
                  <span>{media.mediaKind}</span>
                  {durationSec ? (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-1 font-mono-tabular font-semibold text-[#111827]">
                        <Clock className="h-3 w-3" />
                        {formatDurationLong(durationSec)}
                      </span>
                    </>
                  ) : null}
                  {tiktok && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-tabular">{formatCompactNumber(tiktok.playCount)} tayangan</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-tabular">{formatCompactNumber(tiktok.likeCount)} suka</span>
                    </>
                  )}
                </div>

                <h3 className="mt-2 text-xl font-semibold tracking-tight text-[#111827]">
                  {media.title}
                </h3>
                <p className="mt-1 text-sm text-slate-600">{media.author}</p>
              </div>

              {isTikTokWithDirect && tiktok ? (
                /* Rich TikTok Exact-Size Download List */
                <div className="space-y-5">
                  <div>
                    <p className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                      <Video className="h-3.5 w-3.5" />
                      Video MP4 (Ukuran Asli · Bebas Iklan)
                    </p>
                    <p className="mb-2.5 truncate font-mono-tabular text-[11px] text-slate-500">
                      Nama file: {formatPreviewFilename(media.title, 'mp4')}
                    </p>
                    <div className="divide-y divide-[#ECEFF4] border-y border-[#ECEFF4]">
                      {tiktok.hasHd && (
                        <div className="flex flex-wrap items-center justify-between gap-3 py-3">
                          <div>
                            <p className="text-sm font-semibold text-[#111827]">MP4 HD Tanpa Watermark</p>
                            <p className="font-mono-tabular text-xs text-slate-500">
                              Kualitas terbaik · {tiktok.hdSizeBytes ? formatBytes(tiktok.hdSizeBytes) : '—'}
                            </p>
                          </div>
                          <a
                            href={tiktok.downloadUrls.hdplay}
                            className="inline-flex h-10 items-center gap-2 rounded-lg bg-[#0F172A] px-4 text-xs font-semibold text-white transition-colors hover:bg-slate-800 whitespace-nowrap"
                          >
                            <Download className="h-3.5 w-3.5" />
                            Unduh HD{tiktok.hdSizeBytes ? ` (${formatBytes(tiktok.hdSizeBytes)})` : ''}
                          </a>
                        </div>
                      )}
                      {tiktok.hasPlay && (
                        <div className="flex flex-wrap items-center justify-between gap-3 py-3">
                          <div>
                            <p className="text-sm font-semibold text-[#111827]">MP4 Tanpa Watermark</p>
                            <p className="font-mono-tabular text-xs text-slate-500">
                              Ukuran seimbang · {tiktok.playSizeBytes ? formatBytes(tiktok.playSizeBytes) : '—'}
                            </p>
                          </div>
                          <a
                            href={tiktok.downloadUrls.play}
                            className={`inline-flex h-10 items-center gap-2 rounded-lg px-4 text-xs font-semibold transition-colors whitespace-nowrap ${
                              tiktok.hasHd
                                ? 'border border-[#D4DAE2] bg-white text-slate-800 hover:bg-slate-50'
                                : 'bg-[#0F172A] text-white hover:bg-slate-800'
                            }`}
                          >
                            <Download className="h-3.5 w-3.5" />
                            Unduh MP4{tiktok.playSizeBytes ? ` (${formatBytes(tiktok.playSizeBytes)})` : ''}
                          </a>
                        </div>
                      )}
                      {tiktok.hasWm && (
                        <div className="flex flex-wrap items-center justify-between gap-3 py-3">
                          <div>
                            <p className="text-sm font-medium text-slate-800">MP4 Dengan Watermark</p>
                            <p className="font-mono-tabular text-xs text-slate-500">
                              Versi asli · {tiktok.wmSizeBytes ? formatBytes(tiktok.wmSizeBytes) : '—'}
                            </p>
                          </div>
                          <a
                            href={tiktok.downloadUrls.wmplay}
                            className="inline-flex h-10 items-center gap-2 rounded-lg border border-[#D4DAE2] bg-white px-4 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap"
                          >
                            <Download className="h-3.5 w-3.5" />
                            Unduh{tiktok.wmSizeBytes ? ` (${formatBytes(tiktok.wmSizeBytes)})` : ''}
                          </a>
                        </div>
                      )}
                    </div>
                  </div>

                  {tiktok.hasMusic && (
                    <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
                      <div className="min-w-0">
                        <p className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                          <Music className="h-3.5 w-3.5" />
                          Audio MP3
                          {mp3EstimatedBytes && (
                            <span className="font-mono-tabular font-normal text-slate-500">
                              · {formatBytes(mp3EstimatedBytes)}
                            </span>
                          )}
                        </p>
                        <p className="mt-0.5 truncate font-mono-tabular text-[11px] text-slate-500">
                          {formatPreviewFilename(
                            tiktokMp3Bitrate === 'original'
                              ? tiktok.musicTitle || media.title
                              : `${tiktok.musicTitle || media.title} (${tiktokMp3Bitrate}kbps)`,
                            'mp3'
                          )}
                        </p>
                        <div className="mt-2 flex flex-wrap items-center gap-1 rounded-lg bg-[#F1F4F8] p-1">
                          <button
                            type="button"
                            onClick={() => setTiktokMp3Bitrate('original')}
                            className={`rounded-md px-2.5 py-1.5 text-xs font-semibold transition-all whitespace-nowrap shrink-0 ${
                              tiktokMp3Bitrate === 'original'
                                ? 'bg-white text-[#111827] shadow-xs'
                                : 'text-slate-600 hover:text-[#111827]'
                            }`}
                          >
                            Asli
                          </button>
                          {AUDIO_BITRATES.map((b) => (
                            <button
                              key={b.value}
                              type="button"
                              onClick={() => setTiktokMp3Bitrate(b.value)}
                              className={`rounded-md px-2.5 py-1.5 font-mono-tabular text-xs font-semibold transition-all whitespace-nowrap shrink-0 ${
                                tiktokMp3Bitrate === b.value
                                  ? 'bg-white text-[#111827] shadow-xs'
                                  : 'text-slate-600 hover:text-[#111827]'
                              }`}
                            >
                              {b.value}
                            </button>
                          ))}
                        </div>
                      </div>

                      <a
                        href={musicHref}
                        className="inline-flex h-11 items-center justify-center gap-2 rounded-lg border border-slate-900 bg-white px-5 text-sm font-semibold text-slate-900 transition-colors hover:bg-slate-900 hover:text-white whitespace-nowrap shrink-0"
                      >
                        <Download className="h-4 w-4" />
                        Unduh MP3{mp3EstimatedBytes ? ` (${formatBytes(mp3EstimatedBytes)})` : ''}
                      </a>
                    </div>
                  )}
                </div>
              ) : (
                /* Unified Format/Quality & Direct Ad-Free Download for YouTube, FB, IG, X, SoundCloud, Vimeo, etc. */
                <div className="space-y-4">
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-slate-600">Format Keluaran</label>
                      <div className="grid grid-cols-4 gap-1 rounded-lg bg-[#F1F4F8] p-1">
                        {FORMAT_OPTIONS.map((opt) => (
                          <button
                            key={opt.value}
                            type="button"
                            onClick={() => {
                              setFormat(opt.value);
                              setDownloadStatus(null);
                              setDownloadError(null);
                              setJobProgress(null);
                            }}
                            className={`rounded-md px-1.5 py-2 text-xs font-semibold transition-all whitespace-nowrap ${
                              format === opt.value
                                ? 'bg-white text-[#111827] shadow-xs'
                                : 'text-slate-600 hover:text-[#111827]'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-slate-600">
                        {format === 'mp3'
                          ? 'Bitrate Audio'
                          : format === 'm4a'
                            ? 'Mode Audio Asli'
                            : 'Target Resolusi'}
                      </label>
                      {format === 'm4a' ? (
                        <div className="flex min-h-[40px] items-center rounded-lg border border-[#E2E6EC] bg-[#F8FAFC] px-3 py-2 text-[11px] leading-snug text-slate-600">
                          Tanpa konversi ulang — paling cepat &amp; ukuran paling ringan.
                        </div>
                      ) : format === 'mp3' ? (
                        <div className="grid grid-cols-4 gap-1 rounded-lg bg-[#F1F4F8] p-1">
                          {AUDIO_BITRATES.map((b) => (
                            <button
                              key={b.value}
                              type="button"
                              onClick={() => {
                                setBitrate(b.value);
                                setDownloadStatus(null);
                              }}
                              className={`rounded-md px-1.5 py-2 font-mono-tabular text-xs font-semibold transition-all whitespace-nowrap ${
                                bitrate === b.value
                                  ? 'bg-white text-[#111827] shadow-xs'
                                  : 'text-slate-600 hover:text-[#111827]'
                              }`}
                            >
                              {b.value}
                            </button>
                          ))}
                        </div>
                      ) : (
                        <div className="grid grid-cols-4 gap-1 rounded-lg bg-[#F1F4F8] p-1">
                          {VIDEO_RES_OPTIONS.map((resOpt) => (
                            <button
                              key={resOpt.value}
                              type="button"
                              onClick={() => {
                                setVideoRes(resOpt.value);
                                setDownloadStatus(null);
                              }}
                              className={`rounded-md px-1.5 py-2 font-mono-tabular text-xs font-semibold transition-all whitespace-nowrap ${
                                videoRes === resOpt.value
                                  ? 'bg-white text-[#111827] shadow-xs'
                                  : 'text-slate-600 hover:text-[#111827]'
                              }`}
                            >
                              {resOpt.value}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  {format === 'mp3' && bitrate === '320' && durationSec && durationSec >= 3600 && (
                    <p className="text-xs leading-relaxed text-slate-600">
                      Untuk video berdurasi panjang,{' '}
                      <button
                        type="button"
                        onClick={() => setFormat('m4a')}
                        className="font-semibold text-[#111827] underline decoration-slate-400 underline-offset-2 hover:text-slate-700"
                      >
                        M4A (audio asli)
                      </button>{' '}
                      atau{' '}
                      <button
                        type="button"
                        onClick={() => setBitrate('128')}
                        className="font-semibold text-[#111827] underline decoration-slate-400 underline-offset-2 hover:text-slate-700"
                      >
                        MP3 128 kbps
                      </button>{' '}
                      selesai jauh lebih cepat dengan suara tetap jernih.
                    </p>
                  )}

                  <div className="rounded-lg bg-[#F6F7F9] px-4 py-3">
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-xs font-medium text-slate-600">
                        Nama file hasil ({format.toUpperCase()} · {qualityLabel}
                        {quickEstimate ? ` · est. ~${formatBytes(quickEstimate.estimatedBytes)}` : ''})
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleCopy(previewFilename, 'filename')}
                        className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 hover:text-slate-950 whitespace-nowrap shrink-0"
                      >
                        {copiedKey === 'filename' ? (
                          <>
                            <Check className="h-3.5 w-3.5 text-emerald-600" />
                            Disalin
                          </>
                        ) : (
                          <>
                            <Copy className="h-3.5 w-3.5" />
                            Salin Nama
                          </>
                        )}
                      </button>
                    </div>
                    <p className="mt-1 break-words font-mono-tabular text-xs font-medium text-slate-900">
                      {previewFilename}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      onClick={() => void handleDirectDownload()}
                      disabled={downloading}
                      className="inline-flex h-11 items-center gap-2 rounded-lg bg-[#0F172A] px-5 text-sm font-semibold text-white transition-colors hover:bg-slate-800 disabled:opacity-70 whitespace-nowrap shrink-0"
                    >
                      {downloading ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" />
                          Memproses{' '}
                          <span className="font-mono-tabular">{jobProgress?.percent ?? 0}%</span>
                        </>
                      ) : (
                        <>
                          <Download className="h-4 w-4" />
                          Unduh {format.toUpperCase()}
                          {quickEstimate ? ` (~${formatBytes(quickEstimate.estimatedBytes)})` : ''}
                        </>
                      )}
                    </button>

                    {downloading ? (
                      <button
                        type="button"
                        onClick={() => void handleCancelDownload()}
                        className="inline-flex h-11 items-center gap-2 rounded-lg border border-red-200 bg-white px-4 text-sm font-medium text-red-700 transition-colors hover:bg-red-50 whitespace-nowrap shrink-0"
                      >
                        <X className="h-4 w-4" />
                        Batalkan
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void handleCopy(`${window.location.origin}${directDownloadUrl}`, 'dl-copy')}
                        className="inline-flex h-11 items-center gap-2 rounded-lg border border-[#D4DAE2] bg-white px-4 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
                      >
                        {copiedKey === 'dl-copy' ? (
                          <>
                            <Check className="h-4 w-4 text-emerald-600" />
                            Disalin
                          </>
                        ) : (
                          <>
                            <Copy className="h-4 w-4" />
                            Salin Tautan
                          </>
                        )}
                      </button>
                    )}
                  </div>

                  {/* Live SSE Conversion Progress Bar */}
                  {downloading && jobProgress && (
                    <div
                      className="rounded-lg border border-[#E2E6EC] bg-[#F8FAFC] p-4"
                      role="progressbar"
                      aria-valuenow={jobProgress.percent}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-label={jobProgress.message}
                    >
                      <div className="flex items-center justify-between gap-3 text-xs">
                        <span className="font-medium text-[#111827]">{jobProgress.message}</span>
                        <span className="font-mono-tabular font-semibold text-[#111827] shrink-0">
                          {jobProgress.percent}%
                        </span>
                      </div>
                      <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-[#E2E6EC]">
                        <div
                          className="h-full rounded-full bg-[#0F172A] transition-[width] duration-300 ease-out"
                          style={{ width: `${Math.max(2, Math.min(100, jobProgress.percent))}%` }}
                        />
                      </div>
                      {(jobProgress.speed || jobProgress.eta || jobProgress.downloaded || jobProgress.total) && (
                        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono-tabular text-[11px] text-slate-600">
                          {jobProgress.downloaded && jobProgress.total && (
                            <span>
                              {jobProgress.downloaded} / {jobProgress.total}
                            </span>
                          )}
                          {jobProgress.speed && <span>Kecepatan: {jobProgress.speed}</span>}
                          {jobProgress.eta && <span>Sisa: {jobProgress.eta}</span>}
                        </div>
                      )}
                    </div>
                  )}

                  {downloadStatus && !downloading && (
                    <p className="text-xs font-medium text-emerald-700" role="status">
                      {downloadStatus}
                    </p>
                  )}

                  {downloadError && (
                    <div
                      role="alert"
                      className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs leading-relaxed text-amber-950"
                    >
                      <p className="font-semibold">
                        {downloadError.code === 'YOUTUBE_BOT_GATE'
                          ? 'YouTube membatasi IP server cloud tanpa cookies'
                          : downloadError.code === 'COOKIES_INVALID'
                            ? 'Cookies YouTube perlu diperbarui'
                            : downloadError.code === 'YOUTUBE_CHALLENGE' || downloadError.code === 'SOURCE_FORBIDDEN'
                              ? 'Akses stream YouTube tertahan di server cloud'
                              : downloadError.code === 'AGE_RESTRICTED'
                                ? 'Video dibatasi usia'
                                : downloadError.code === 'FORMAT_UNAVAILABLE'
                                  ? 'Format tidak tersedia'
                                  : 'Unduhan langsung belum berhasil'}
                      </p>
                      <p className="mt-1">{downloadError.message}</p>
                      {['YOUTUBE_BOT_GATE', 'COOKIES_INVALID', 'YOUTUBE_CHALLENGE', 'SOURCE_FORBIDDEN'].includes(
                        downloadError.code || ''
                      ) && (
                        <details className="mt-2.5 border-t border-amber-200/80 pt-2">
                          <summary className="flex cursor-pointer list-none items-center gap-1 font-medium text-amber-900 hover:text-amber-950">
                            <span>Alternatif situs eksternal (mengandung iklan pihak ketiga)</span>
                            <ChevronDown className="h-3.5 w-3.5" />
                          </summary>
                          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                            <span className="text-[11px] text-amber-900">
                              loader.to bukan bagian dari aplikasi ini dan menampilkan iklan pop-up.
                            </span>
                            <a
                              href={externalFallbackUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-amber-300 bg-white px-3 text-[11px] font-medium text-amber-950 hover:bg-amber-100 whitespace-nowrap"
                            >
                              <ExternalLink className="h-3 w-3" />
                              Buka Cadangan
                            </a>
                          </div>
                        </details>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Automatic size estimator strictly driven by real detected duration */}
          {!isTikTokWithDirect && (
            <SizeEstimatorCard
              durationSec={durationSec}
              format={format}
              audioBitrate={bitrate}
              videoRes={videoRes}
              profile={qualityProfile}
              onProfileChange={setQualityProfile}
              onSelectPreset={(nextFormat, nextRes, nextBitrate) => {
                setFormat(nextFormat);
                if (nextRes) setVideoRes(nextRes);
                if (nextBitrate) setBitrate(nextBitrate);
                setDownloadStatus(null);
              }}
            />
          )}
        </section>
      )}
    </div>
  );
}
