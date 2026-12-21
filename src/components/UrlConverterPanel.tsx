import { useState } from 'react';
import {
  ArrowRight,
  Check,
  Clipboard,
  Copy,
  ExternalLink,
  HelpCircle,
  Loader2,
  Play,
  RefreshCw,
  X,
} from 'lucide-react';
import {
  API_MODES,
  AUDIO_BITRATES,
  buildActiveConverterUrl,
  formatBytes,
} from '../lib/converterApi';
import { estimateDownloadSize } from '../lib/sizeEstimator';
import type {
  ApiFormat,
  ApiMode,
  ApiStatusResult,
  AudioBitrate,
  HistoryItem,
  InspectedMedia,
  QualityProfile,
} from '../types';
import { MediaThumbnail } from './MediaThumbnail';
import { SizeEstimatorCard } from './SizeEstimatorCard';

interface UrlConverterPanelProps {
  variant: 'youtube' | 'facebook';
  apiStatus: ApiStatusResult | null;
  checkingStatus: boolean;
  onCheckStatus: () => void;
  onAddHistory: (item: HistoryItem) => void;
  onOpenFileConverter: () => void;
}

const SAMPLE_URLS = {
  youtube: 'https://www.youtube.com/watch?v=pRpeEdMmmQ0',
  facebook: 'https://www.facebook.com/watch/?v=10153231379946729',
};

const FORMAT_OPTIONS: { value: ApiFormat; label: string }[] = [
  { value: 'mp3', label: 'MP3' },
  { value: 'mp4', label: 'MP4' },
  { value: 'webm', label: 'WEBM' },
];

const VIDEO_RES_OPTIONS = [
  { value: '1080p', label: '1080p' },
  { value: '720p', label: '720p' },
  { value: '480p', label: '480p' },
  { value: '360p', label: '360p' },
];

export function UrlConverterPanel({
  variant,
  apiStatus,
  checkingStatus,
  onCheckStatus,
  onAddHistory,
  onOpenFileConverter,
}: UrlConverterPanelProps) {
  const isFacebook = variant === 'facebook';
  const [urlInput, setUrlInput] = useState('');
  const [format, setFormat] = useState<ApiFormat>(isFacebook ? 'mp4' : 'mp3');
  const [bitrate, setBitrate] = useState<AudioBitrate>('192');
  const [videoRes, setVideoRes] = useState('720p');
  const [qualityProfile, setQualityProfile] = useState<QualityProfile>('seimbang');
  const [durationSec, setDurationSec] = useState<number>(240);
  const [durationSource, setDurationSource] = useState<'tikwm' | 'oembed' | 'page' | 'manual' | 'none'>('none');
  const [apiMode, setApiMode] = useState<ApiMode>('button');
  const [showModeHelp, setShowModeHelp] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [media, setMedia] = useState<InspectedMedia | null>(null);
  const [showEmbedPreview, setShowEmbedPreview] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const accentBg = isFacebook ? 'bg-[#1877F2] hover:bg-[#1565D8]' : 'bg-[#DC2626] hover:bg-[#B91C1C]';
  const accentText = isFacebook ? 'text-[#1877F2]' : 'text-[#DC2626]';
  const qualityLabel = format === 'mp3' ? `${bitrate} kbps` : videoRes;
  const currentModeInfo = API_MODES.find((m) => m.id === apiMode) ?? API_MODES[1];

  const activeApiUrl = media ? buildActiveConverterUrl(apiMode, format, media.url, videoRes) : '';
  const quickEstimate = estimateDownloadSize({
    durationSec,
    format,
    audioBitrate: bitrate,
    videoResolution: videoRes,
    profile: qualityProfile,
  });

  async function handleInspect(targetUrl?: string) {
    const raw = (targetUrl ?? urlInput).trim();
    if (!raw) {
      setError(
        isFacebook
          ? 'Tempel tautan video atau Reels Facebook terlebih dahulu.'
          : 'Tempel tautan video YouTube terlebih dahulu.'
      );
      return;
    }

    setLoading(true);
    setError(null);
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
      const detectedDur = inspected.durationSec && inspected.durationSec > 0 ? inspected.durationSec : 240;
      const nextDurationSource = inspected.durationSec && inspected.durationSec > 0 ? inspected.durationSource : 'none';
      const nextProfile: QualityProfile = detectedDur >= 3600 ? 'hemat' : qualityProfile;

      setMedia(inspected);
      setDurationSec(detectedDur);
      setDurationSource(nextDurationSource);
      if (detectedDur >= 3600) {
        setQualityProfile('hemat');
      }

      const est = estimateDownloadSize({
        durationSec: detectedDur,
        format,
        audioBitrate: bitrate,
        videoResolution: videoRes,
        profile: nextProfile,
      });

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
        format: format.toUpperCase(),
        quality: qualityLabel,
        estimatedSize: `~${formatBytes(est.estimatedBytes)}`,
        createdAt: inspected.inspectedAt,
        downloadUrl: buildActiveConverterUrl(apiMode, format, inspected.url, videoRes),
        thumbnailUrl: inspected.thumbnailUrl,
      });
    } catch {
      setError('Gagal menghubungi server inspeksi. Silakan coba lagi.');
    } finally {
      setLoading(false);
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
      setError('Browser memblokir akses papan klip. Silakan tempel manual dengan Ctrl+V / Cmd+V.');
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

  return (
    <div className="space-y-8">
      {/* Main Converter Input Surface */}
      <section className="rounded-xl border border-[#E2E6EC] bg-white p-6 md:p-8">
        <div className="flex flex-col gap-6">
          <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
            <div className="max-w-xl">
              <p className={`text-xs font-semibold ${accentText}`}>
                {isFacebook ? 'Konverter Facebook' : 'Konverter YouTube'}
              </p>
              <h2 className="mt-1.5 text-2xl font-semibold tracking-tight text-[#111827] md:text-3xl text-balance">
                {isFacebook
                  ? 'Ubah video dan Reels Facebook ke MP3 atau MP4'
                  : 'Konversi tautan YouTube ke MP3, MP4, atau WEBM'}
              </h2>
            </div>
            <button
              type="button"
              onClick={() => {
                const sample = SAMPLE_URLS[variant];
                setUrlInput(sample);
                void handleInspect(sample);
              }}
              className="self-start whitespace-nowrap shrink-0 text-xs font-medium text-slate-600 underline decoration-slate-300 underline-offset-4 transition-colors hover:text-slate-900 sm:self-auto"
            >
              Coba tautan contoh
            </button>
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
                placeholder={
                  isFacebook
                    ? 'https://www.facebook.com/watch/?v=... atau https://fb.watch/...'
                    : 'https://www.youtube.com/watch?v=... atau https://youtu.be/...'
                }
                aria-label={isFacebook ? 'Tautan video Facebook' : 'Tautan video YouTube'}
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
              className={`inline-flex h-12 items-center justify-center gap-2 rounded-lg px-6 text-sm font-semibold text-white transition-colors disabled:opacity-60 whitespace-nowrap shrink-0 ${accentBg}`}
            >
              {loading ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Memproses...
                </>
              ) : (
                <>
                  Analisis &amp; Siapkan
                  <ArrowRight className="h-4 w-4" />
                </>
              )}
            </button>
          </form>

          {/* Controls Row */}
          <div className="grid grid-cols-1 gap-6 border-t border-[#ECEFF4] pt-6 md:grid-cols-3">
            <div>
              <label className="mb-2 block text-xs font-medium text-slate-600">Format Keluaran</label>
              <div className="grid grid-cols-3 gap-1 rounded-lg bg-[#F1F4F8] p-1">
                {FORMAT_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setFormat(opt.value)}
                    className={`rounded-md px-3 py-2 text-xs font-semibold transition-all whitespace-nowrap shrink-0 ${
                      format === opt.value
                        ? 'bg-white text-[#111827] shadow-xs'
                        : 'text-slate-600 hover:text-[#111827]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <p className="mt-1.5 text-xs text-slate-500">
                {format === 'mp3'
                  ? 'Ekstraksi audio murni'
                  : format === 'mp4'
                    ? 'Video kompatibel semua perangkat'
                    : 'VP9 · ~25% lebih hemat untuk 5+ jam'}
              </p>
            </div>

            <div>
              <label className="mb-2 block text-xs font-medium text-slate-600">
                {format === 'mp3' ? 'Bitrate Audio' : 'Target Resolusi'}
              </label>
              {format === 'mp3' ? (
                <div className="grid grid-cols-4 gap-1 rounded-lg bg-[#F1F4F8] p-1">
                  {AUDIO_BITRATES.map((b) => (
                    <button
                      key={b.value}
                      type="button"
                      onClick={() => setBitrate(b.value)}
                      className={`rounded-md px-2 py-2 font-mono-tabular text-xs font-semibold transition-all whitespace-nowrap shrink-0 ${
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
                      onClick={() => setVideoRes(resOpt.value)}
                      className={`rounded-md px-2 py-2 font-mono-tabular text-xs font-semibold transition-all whitespace-nowrap shrink-0 ${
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
              <p className="mt-1.5 text-xs text-slate-500">
                {format === 'mp3'
                  ? AUDIO_BITRATES.find((b) => b.value === bitrate)?.hint
                  : 'Resolusi dikirim ke parameter endpoint unduhan'}
              </p>
            </div>

            <div>
              <div className="mb-2 flex items-center justify-between gap-2">
                <label className="text-xs font-medium text-slate-600">Mode Endpoint API</label>
                <button
                  type="button"
                  onClick={() => setShowModeHelp((prev) => !prev)}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-slate-900 whitespace-nowrap"
                >
                  <HelpCircle className="h-3.5 w-3.5" />
                  {showModeHelp ? 'Tutup info' : 'Apa fungsinya?'}
                </button>
              </div>
              <select
                value={apiMode}
                onChange={(e) => setApiMode(e.target.value as ApiMode)}
                aria-label="Mode endpoint API"
                className="h-[40px] w-full rounded-lg border border-[#D4DAE2] bg-[#F8FAFC] px-3 text-xs font-medium text-[#111827] focus:border-slate-900 focus:bg-white focus:outline-none"
              >
                {API_MODES.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
              <p className="mt-1.5 text-xs text-slate-500">{currentModeInfo.whenToUse}</p>
            </div>
          </div>

          {showModeHelp && (
            <div className="rounded-lg border border-[#E2E6EC] bg-[#F8FAFC] p-4">
              <p className="text-xs font-semibold text-[#111827]">Fungsi Mode Endpoint API</p>
              <p className="mt-1 text-xs leading-relaxed text-slate-600">
                Mode Endpoint API menentukan <strong>bentuk halaman unduhan</strong> yang akan dibuka dari layanan konverter (<span className="font-mono-tabular">loader.to</span>). Pilih sesuai kebutuhan Anda:
              </p>
              <ul className="mt-3 divide-y divide-[#E2E6EC] text-xs">
                {API_MODES.map((m) => (
                  <li key={m.id} className="flex flex-col gap-0.5 py-2 sm:flex-row sm:gap-3">
                    <span className="font-semibold text-[#111827] sm:w-56 sm:shrink-0">{m.name}</span>
                    <span className="text-slate-600">{m.summary}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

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

      {/* Result Area + Full Size Estimator & 5h+ Long Video Advisor */}
      {media && (
        <section className="rounded-xl border border-[#E2E6EC] bg-white p-6 md:p-8">
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
            <div className="lg:col-span-5">
              {showEmbedPreview && media.embedUrl ? (
                <div className="aspect-video w-full overflow-hidden rounded-lg bg-slate-950">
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
                  isAudio={format === 'mp3'}
                  className="aspect-video w-full rounded-lg"
                />
              )}

              {media.embedUrl && (
                <div className="mt-3 flex items-center justify-between text-xs">
                  <button
                    type="button"
                    onClick={() => setShowEmbedPreview((prev) => !prev)}
                    className="inline-flex items-center gap-1.5 font-medium text-slate-700 hover:text-slate-950 whitespace-nowrap shrink-0"
                  >
                    <Play className="h-3.5 w-3.5" />
                    {showEmbedPreview ? 'Tampilkan sampul' : 'Putar pratinjau sumber'}
                  </button>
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
              )}
            </div>

            <div className="flex flex-col justify-between gap-5 lg:col-span-7">
              <div>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
                  <span className="font-semibold text-slate-800">{media.platformLabel}</span>
                  <span aria-hidden="true">·</span>
                  <span>{media.mediaKind}</span>
                  {media.videoId && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-tabular">ID: {media.videoId}</span>
                    </>
                  )}
                  <span aria-hidden="true">·</span>
                  <span>
                    {media.metadataSource === 'oembed'
                      ? 'Metadata oEmbed'
                      : media.metadataSource === 'opengraph'
                        ? 'Metadata OpenGraph'
                        : 'Tautan tervalidasi'}
                  </span>
                </div>

                <h3 className="mt-2 text-xl font-semibold tracking-tight text-[#111827]">
                  {media.title}
                </h3>
                <p className="mt-1 text-sm text-slate-600">{media.author}</p>

                <div className="mt-4 rounded-lg bg-[#F6F7F9] px-4 py-3">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-xs font-medium text-slate-600">
                      Endpoint aktif ({format.toUpperCase()} · {qualityLabel} · est.{' '}
                      <span className="font-mono-tabular font-semibold text-[#111827]">
                        ~{formatBytes(quickEstimate.estimatedBytes)}
                      </span>
                      )
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopy(activeApiUrl, 'api-url')}
                      className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 hover:text-slate-950 whitespace-nowrap shrink-0"
                    >
                      {copiedKey === 'api-url' ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-emerald-600" />
                          Disalin
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" />
                          Salin URL
                        </>
                      )}
                    </button>
                  </div>
                  <p className="mt-1.5 break-all font-mono-tabular text-xs text-slate-800">
                    {activeApiUrl}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <a
                  href={activeApiUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`inline-flex h-11 items-center gap-2 rounded-lg px-5 text-sm font-semibold text-white transition-colors whitespace-nowrap shrink-0 ${accentBg}`}
                >
                  <ExternalLink className="h-4 w-4" />
                  Buka Unduhan {format.toUpperCase()} (~{formatBytes(quickEstimate.estimatedBytes)})
                </a>

                <button
                  type="button"
                  onClick={() => void handleCopy(activeApiUrl, 'btn-copy')}
                  className="inline-flex h-11 items-center gap-2 rounded-lg border border-[#D4DAE2] bg-white px-4 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
                >
                  {copiedKey === 'btn-copy' ? (
                    <>
                      <Check className="h-4 w-4 text-emerald-600" />
                      Tautan Disalin
                    </>
                  ) : (
                    <>
                      <Copy className="h-4 w-4" />
                      Salin Tautan
                    </>
                  )}
                </button>
              </div>
              <p className="text-xs text-slate-500">
                Halaman unduhan <span className="font-mono-tabular">loader.to</span> mendukung video berdurasi panjang (termasuk 5+ jam) dan dibuka di tab baru agar bebas kendala bingkai iframe.
              </p>
            </div>
          </div>

          <SizeEstimatorCard
            durationSec={durationSec}
            durationSource={durationSource}
            format={format}
            audioBitrate={bitrate}
            videoRes={videoRes}
            profile={qualityProfile}
            onDurationChange={(sec) => {
              setDurationSec(sec);
              setDurationSource('manual');
            }}
            onProfileChange={setQualityProfile}
            onSelectPreset={(nextFormat, nextRes, nextBitrate) => {
              setFormat(nextFormat);
              if (nextRes) setVideoRes(nextRes);
              if (nextBitrate) setBitrate(nextBitrate);
            }}
          />
        </section>
      )}

      {/* Honest multi-provider status card */}
      <section className="rounded-xl border border-[#E2E6EC] bg-white px-6 py-4">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
              <span className="font-semibold text-[#111827]">Status Layanan API Aktif</span>
              <span aria-hidden="true" className="text-slate-300">·</span>
              <span
                className={
                  checkingStatus
                    ? 'text-slate-500'
                    : apiStatus?.allHealthy
                      ? 'font-medium text-emerald-700'
                      : apiStatus
                        ? 'font-medium text-amber-700'
                        : 'text-slate-500'
                }
              >
                {checkingStatus
                  ? 'Memeriksa...'
                  : apiStatus?.allHealthy
                    ? 'Semua layanan siap digunakan'
                    : apiStatus
                      ? 'Sebagian layanan perlu diperiksa'
                      : 'Belum diperiksa'}
              </span>
            </div>
            <p className="mt-1 text-xs text-slate-500">
              {apiStatus?.message ||
                'Menggunakan API aktif loader.to, TikWM (TikTok), YouTube oEmbed, dan FFmpeg lokal (hingga 250 MB / 15 menit).'}
            </p>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={onCheckStatus}
              disabled={checkingStatus}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#D4DAE2] bg-white px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${checkingStatus ? 'animate-spin' : ''}`} />
              Cek Status
            </button>
            <button
              type="button"
              onClick={onOpenFileConverter}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F172A] px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              Konversi File Lokal
            </button>
          </div>
        </div>

        {apiStatus?.providers && apiStatus.providers.length > 0 && (
          <div className="mt-4 grid grid-cols-1 gap-x-8 gap-y-2 border-t border-[#ECEFF4] pt-3 text-xs sm:grid-cols-2">
            {apiStatus.providers.map((p) => (
              <div key={p.id} className="flex items-center justify-between gap-2">
                <span className="text-slate-700">
                  <strong className="font-medium text-[#111827]">{p.name}</strong>
                  <span className="text-slate-400"> · {p.purpose}</span>
                </span>
                <span className={`font-medium shrink-0 ${p.reachable ? 'text-emerald-700' : 'text-red-700'}`}>
                  {p.reachable ? 'Aktif' : 'Gagal'}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
