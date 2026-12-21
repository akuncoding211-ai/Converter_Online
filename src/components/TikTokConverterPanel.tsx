import { useState } from 'react';
import {
  ArrowRight,
  Clipboard,
  Download,
  ExternalLink,
  Loader2,
  Music,
  Play,
  Video,
  X,
} from 'lucide-react';
import {
  AUDIO_BITRATES,
  formatBytes,
  formatCompactNumber,
  formatDuration,
} from '../lib/converterApi';
import { estimateDownloadSize } from '../lib/sizeEstimator';
import type { AudioBitrate, HistoryItem, InspectedMedia } from '../types';
import { MediaThumbnail } from './MediaThumbnail';

interface TikTokConverterPanelProps {
  onAddHistory: (item: HistoryItem) => void;
}

const SAMPLE_TIKTOK_URL = 'https://www.tiktok.com/@tiktok/video/7106594312292453675';

export function TikTokConverterPanel({ onAddHistory }: TikTokConverterPanelProps) {
  const [urlInput, setUrlInput] = useState('');
  const [mp3Bitrate, setMp3Bitrate] = useState<AudioBitrate | 'original'>('original');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [media, setMedia] = useState<InspectedMedia | null>(null);
  const [showEmbedPreview, setShowEmbedPreview] = useState(false);

  async function handleInspect(targetUrl?: string) {
    const raw = (targetUrl ?? urlInput).trim();
    if (!raw) {
      setError('Tempel tautan video TikTok terlebih dahulu.');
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
        setError(data?.error || 'Tautan TikTok tidak dapat diproses.');
        setMedia(null);
        return;
      }

      const inspected = data as InspectedMedia;
      if (inspected.platform !== 'tiktok') {
        setError('Tautan ini bukan berasal dari TikTok. Gunakan tab YouTube atau Facebook untuk platform tersebut.');
        setMedia(null);
        return;
      }

      setMedia(inspected);
      const bestSize = inspected.tiktok?.hdSizeBytes ?? inspected.tiktok?.playSizeBytes ?? null;
      onAddHistory({
        id: crypto.randomUUID(),
        source: 'tiktok',
        title: inspected.title,
        urlOrName: inspected.url,
        format: 'MP4 / MP3',
        quality: inspected.tiktok?.hasHd ? 'HD Tanpa WM' : 'Tanpa WM',
        estimatedSize: bestSize ? formatBytes(bestSize) : undefined,
        createdAt: inspected.inspectedAt,
        downloadUrl: inspected.tiktok?.downloadUrls.play,
        thumbnailUrl: inspected.thumbnailUrl,
      });
    } catch {
      setError('Gagal mengambil data video TikTok. Pastikan koneksi internet aktif dan video bersifat publik.');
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

  const tiktok = media?.tiktok;
  const musicHref = tiktok
    ? mp3Bitrate === 'original'
      ? tiktok.downloadUrls.music
      : `${tiktok.downloadUrls.music}&bitrate=${mp3Bitrate}`
    : '';

  const mp3EstimatedBytes = tiktok
    ? mp3Bitrate === 'original'
      ? tiktok.musicSizeBytes
      : estimateDownloadSize({
          durationSec: tiktok.durationSec || 30,
          format: 'mp3',
          audioBitrate: mp3Bitrate,
        }).estimatedBytes
    : null;

  return (
    <div className="space-y-8">
      <section className="rounded-xl border border-[#E2E6EC] bg-white p-6 md:p-8">
        <div className="flex flex-col gap-6">
          <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
            <div className="max-w-xl">
              <p className="text-xs font-semibold text-[#111827]">Konverter TikTok</p>
              <h2 className="mt-1.5 text-2xl font-semibold tracking-tight text-[#111827] md:text-3xl text-balance">
                Unduh video TikTok tanpa watermark &amp; audio MP3 langsung
              </h2>
            </div>
            <button
              type="button"
              onClick={() => {
                setUrlInput(SAMPLE_TIKTOK_URL);
                void handleInspect(SAMPLE_TIKTOK_URL);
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
                placeholder="https://www.tiktok.com/@username/video/... atau https://vm.tiktok.com/..."
                aria-label="Tautan video TikTok"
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
                  Mengambil Data...
                </>
              ) : (
                <>
                  Ambil Video
                  <ArrowRight className="h-4 w-4" />
                </>
              )}
            </button>
          </form>

          <p className="text-xs text-slate-500">
            Menampilkan <strong>ukuran file asli</strong> langsung dari CDN TikTok untuk setiap pilihan kualitas (HD, Tanpa Watermark, Watermark, dan MP3).
          </p>

          {error && (
            <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
              {error}
            </div>
          )}
        </div>
      </section>

      {media && (
        <section className="rounded-xl border border-[#E2E6EC] bg-white p-6 md:p-8">
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
            <div className="lg:col-span-4">
              {showEmbedPreview && media.embedUrl ? (
                <div className="mx-auto aspect-[9/14] max-h-[420px] w-full overflow-hidden rounded-lg bg-slate-950">
                  <iframe
                    src={media.embedUrl}
                    title={media.title}
                    className="h-full w-full border-0"
                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; fullscreen"
                    allowFullScreen
                  />
                </div>
              ) : (
                <MediaThumbnail
                  src={media.thumbnailUrl}
                  alt={media.title}
                  className="mx-auto aspect-[3/4] max-h-[380px] w-full rounded-lg"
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
                    {showEmbedPreview ? 'Tampilkan sampul' : 'Putar pratinjau TikTok'}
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

            <div className="flex flex-col gap-6 lg:col-span-8">
              <div>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
                  <span className="font-semibold text-slate-800">TikTok</span>
                  {tiktok && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-tabular">@{tiktok.authorHandle}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-tabular">{formatDuration(tiktok.durationSec)}</span>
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
                {tiktok && (
                  <p className="mt-1.5 inline-flex items-center gap-1.5 text-xs text-slate-600">
                    <Music className="h-3.5 w-3.5 shrink-0" />
                    <span>
                      {tiktok.musicTitle} — {tiktok.musicAuthor}
                    </span>
                  </p>
                )}
              </div>

              {tiktok ? (
                <div className="space-y-5">
                  <div>
                    <p className="mb-2.5 flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                      <Video className="h-3.5 w-3.5" />
                      Unduhan Video MP4 (Ukuran Asli dari Server)
                    </p>
                    <div className="divide-y divide-[#ECEFF4] border-y border-[#ECEFF4]">
                      {tiktok.hasHd && (
                        <div className="flex flex-wrap items-center justify-between gap-3 py-3">
                          <div>
                            <p className="text-sm font-semibold text-[#111827]">MP4 HD Tanpa Watermark</p>
                            <p className="font-mono-tabular text-xs text-slate-500">
                              Kualitas tertinggi · Ukuran asli: {tiktok.hdSizeBytes ? formatBytes(tiktok.hdSizeBytes) : '—'}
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
                              Ukuran seimbang · Ukuran asli: {tiktok.playSizeBytes ? formatBytes(tiktok.playSizeBytes) : '—'}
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
                              Versi asli TikTok · Ukuran asli: {tiktok.wmSizeBytes ? formatBytes(tiktok.wmSizeBytes) : '—'}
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
                    <div className="pt-1">
                      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
                        <div>
                          <p className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                            <Music className="h-3.5 w-3.5" />
                            Unduhan Audio MP3
                            {mp3EstimatedBytes && (
                              <span className="font-mono-tabular font-normal text-slate-500">
                                · {mp3Bitrate === 'original' ? 'ukuran asli' : 'perkiraan'} {formatBytes(mp3EstimatedBytes)}
                              </span>
                            )}
                          </p>
                          <div className="mt-2 flex flex-wrap items-center gap-1 rounded-lg bg-[#F1F4F8] p-1">
                            <button
                              type="button"
                              onClick={() => setMp3Bitrate('original')}
                              className={`rounded-md px-2.5 py-1.5 text-xs font-semibold transition-all whitespace-nowrap shrink-0 ${
                                mp3Bitrate === 'original'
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
                                onClick={() => setMp3Bitrate(b.value)}
                                className={`rounded-md px-2.5 py-1.5 font-mono-tabular text-xs font-semibold transition-all whitespace-nowrap shrink-0 ${
                                  mp3Bitrate === b.value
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
                          Unduh MP3
                          {mp3EstimatedBytes ? ` (${formatBytes(mp3EstimatedBytes)})` : ''}
                        </a>
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="rounded-lg border border-[#E2E6EC] bg-[#F8FAFC] p-4">
                  <p className="text-sm text-slate-700">
                    Tautan langsung sedang tidak tersedia dari TikWM untuk video ini. Anda tetap dapat mengonversi melalui endpoint alternatif aktif di bawah.
                  </p>
                  <div className="mt-3 flex flex-wrap gap-3">
                    <a
                      href={media.endpoints.singleMp4}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex h-10 items-center gap-2 rounded-lg bg-[#0F172A] px-4 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      Buka Unduhan MP4
                    </a>
                    <a
                      href={media.endpoints.singleMp3}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex h-10 items-center gap-2 rounded-lg border border-[#D4DAE2] bg-white px-4 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      Buka Unduhan MP3
                    </a>
                  </div>
                </div>
              )}
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
