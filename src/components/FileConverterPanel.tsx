import { useEffect, useRef, useState } from 'react';
import { Download, FileAudio, FileVideo, Loader2, Trash2, UploadCloud } from 'lucide-react';
import { AUDIO_BITRATES, formatBytes, VIDEO_QUALITIES } from '../lib/converterApi';
import { estimateDownloadSize, formatDurationLong, QUALITY_PROFILES } from '../lib/sizeEstimator';
import type {
  AudioBitrate,
  FileOutputFormat,
  HistoryItem,
  MediaProbeResult,
  QualityProfile,
  VideoQuality,
} from '../types';

interface FileConverterPanelProps {
  onAddHistory: (item: HistoryItem) => void;
}

const FILE_FORMAT_OPTIONS: { value: FileOutputFormat; label: string; kind: 'audio' | 'video' }[] = [
  { value: 'mp3', label: 'MP3', kind: 'audio' },
  { value: 'm4a', label: 'M4A', kind: 'audio' },
  { value: 'wav', label: 'WAV', kind: 'audio' },
  { value: 'mp4', label: 'MP4', kind: 'video' },
  { value: 'webm', label: 'WEBM', kind: 'video' },
];

interface ConversionResult {
  filename: string;
  size: number;
  originalSize: number;
  format: FileOutputFormat;
  quality: string;
  objectUrl: string;
}

export function FileConverterPanel({ onAddHistory }: FileConverterPanelProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [probe, setProbe] = useState<MediaProbeResult | null>(null);
  const [probing, setProbing] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [format, setFormat] = useState<FileOutputFormat>('mp3');
  const [bitrate, setBitrate] = useState<AudioBitrate>('192');
  const [quality, setQuality] = useState<VideoQuality>('720p');
  const [profile, setProfile] = useState<QualityProfile>('seimbang');
  const [converting, setConverting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ConversionResult | null>(null);
  const [maxUploadMb, setMaxUploadMb] = useState(250);
  const [freeTierSafe, setFreeTierSafe] = useState(false);

  const isVideoTarget = format === 'mp4' || format === 'webm';

  useEffect(() => {
    fetch('/api/health')
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { maxUploadMb?: number; freeTierSafe?: boolean } | null) => {
        if (d && typeof d.maxUploadMb === 'number' && d.maxUploadMb > 0) {
          setMaxUploadMb(d.maxUploadMb);
        }
        if (d && typeof d.freeTierSafe === 'boolean') {
          setFreeTierSafe(d.freeTierSafe);
        }
      })
      .catch(() => {
        // Keep defaults
      });
  }, []);

  useEffect(() => {
    return () => {
      if (result?.objectUrl) {
        URL.revokeObjectURL(result.objectUrl);
      }
    };
  }, [result?.objectUrl]);

  async function probeSelectedFile(file: File) {
    setProbing(true);
    setProbe(null);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const resp = await fetch('/api/probe-file', { method: 'POST', body: fd });
      if (resp.ok) {
        const info = (await resp.json()) as MediaProbeResult;
        setProbe(info);
        if (info.durationSec >= 3600) {
          setProfile('hemat');
        }
      }
    } catch {
      // Optional pre-probe; conversion still works without it
    } finally {
      setProbing(false);
    }
  }

  function chooseFile(file: File | null) {
    setError(null);
    setProbe(null);
    if (result?.objectUrl) {
      URL.revokeObjectURL(result.objectUrl);
      setResult(null);
    }
    if (!file) {
      setSelectedFile(null);
      return;
    }
    if (file.size > maxUploadMb * 1024 * 1024) {
      setError(`Ukuran file melebihi batas ${maxUploadMb} MB.`);
      return;
    }
    setSelectedFile(file);
    void probeSelectedFile(file);
  }

  const estimate = probe && probe.durationSec > 0
    ? estimateDownloadSize({
        durationSec: probe.durationSec,
        format,
        audioBitrate: bitrate,
        videoResolution: quality,
        profile,
      })
    : null;

  async function handleConvert() {
    if (!selectedFile) {
      setError('Pilih file audio atau video terlebih dahulu.');
      return;
    }

    setConverting(true);
    setError(null);
    if (result?.objectUrl) {
      URL.revokeObjectURL(result.objectUrl);
      setResult(null);
    }

    const formData = new FormData();
    formData.append('file', selectedFile);
    formData.append('format', format);
    formData.append('bitrate', bitrate);
    formData.append('quality', quality);
    formData.append('profile', profile);

    try {
      const response = await fetch('/api/convert-file', {
        method: 'POST',
        body: formData,
      });

      if (!response.ok) {
        const errBody = await response.json().catch(() => null);
        setError(errBody?.error || 'Konversi gagal diproses.');
        return;
      }

      const blob = await response.blob();
      const outputName =
        response.headers.get('X-Converted-Filename') ||
        `${selectedFile.name.replace(/\.[^/.]+$/, '')}.${format}`;
      const sizeHeader = Number(response.headers.get('X-Converted-Size')) || blob.size;
      const objectUrl = URL.createObjectURL(blob);
      const specLabel = format === 'wav' ? 'PCM 44.1kHz' : isVideoTarget ? `${quality} · ${profile}` : `${bitrate} kbps`;

      setResult({
        filename: outputName,
        size: sizeHeader,
        originalSize: selectedFile.size,
        format,
        quality: specLabel,
        objectUrl,
      });

      onAddHistory({
        id: crypto.randomUUID(),
        source: 'file',
        title: outputName,
        urlOrName: selectedFile.name,
        format: format.toUpperCase(),
        quality: specLabel,
        estimatedSize: formatBytes(sizeHeader),
        createdAt: new Date().toISOString(),
      });
    } catch {
      setError('Koneksi ke server konversi terputus. Coba ulangi.');
    } finally {
      setConverting(false);
    }
  }

  return (
    <div className="space-y-8">
      <section className="rounded-xl border border-[#E2E6EC] bg-white p-6 md:p-8">
        <div className="max-w-2xl">
          <p className="text-xs font-semibold text-slate-700">Konversi File Langsung (FFmpeg)</p>
          <h2 className="mt-1.5 text-2xl font-semibold tracking-tight text-[#111827] md:text-3xl text-balance">
            Ubah file audio atau video hingga {maxUploadMb} MB
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-slate-600">
            Unggah rekaman atau video Anda (MP4, MOV, MKV, WEBM, AVI, MP3, WAV, M4A, OGG) untuk membaca durasi serta perkiraan ukuran keluaran sebelum konversi nyata via FFmpeg
            {freeTierSafe ? ' (mode hemat RAM aktif: 1 antrean konversi).' : '.'}
          </p>
        </div>

        {/* Dropzone */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            chooseFile(e.dataTransfer.files?.[0] || null);
          }}
          className={`mt-6 rounded-xl border border-dashed p-8 text-center transition-colors ${
            dragging
              ? 'border-slate-900 bg-slate-100'
              : 'border-[#CBD2DC] bg-[#F8FAFC] hover:border-slate-400'
          }`}
        >
          <input
            ref={inputRef}
            type="file"
            accept="audio/*,video/*,.mkv,.flv,.m4a,.opus"
            className="sr-only"
            onChange={(e) => chooseFile(e.target.files?.[0] || null)}
          />

          {selectedFile ? (
            <div className="flex flex-col items-center justify-between gap-4 sm:flex-row sm:text-left">
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-[#E2E6EC] bg-white text-slate-700">
                  {selectedFile.type.startsWith('audio/') ? (
                    <FileAudio className="h-5 w-5" />
                  ) : (
                    <FileVideo className="h-5 w-5" />
                  )}
                </div>
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-[#111827]">{selectedFile.name}</p>
                  <p className="font-mono-tabular text-xs text-slate-500">
                    {formatBytes(selectedFile.size)}
                    {probing && ' · Membaca durasi & codec...'}
                    {probe && probe.durationSec > 0 && ` · ${formatDurationLong(probe.durationSec)}`}
                    {probe?.width && probe?.height ? ` · ${probe.width}×${probe.height}` : ''}
                    {probe?.videoCodec ? ` · ${probe.videoCodec}` : ''}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => inputRef.current?.click()}
                  className="rounded-lg border border-[#D4DAE2] bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                >
                  Ganti File
                </button>
                <button
                  type="button"
                  onClick={() => chooseFile(null)}
                  title="Hapus file"
                  className="rounded-lg p-2 text-slate-400 hover:bg-slate-200/60 hover:text-slate-800"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-3">
              <UploadCloud className="h-8 w-8 stroke-[1.5] text-slate-500" />
              <div>
                <button
                  type="button"
                  onClick={() => inputRef.current?.click()}
                  className="text-sm font-semibold text-[#111827] underline decoration-slate-400 underline-offset-4 hover:decoration-slate-900"
                >
                  Pilih file media
                </button>
                <span className="text-sm text-slate-600"> atau seret &amp; lepas ke area ini</span>
              </div>
              <p className="text-xs text-slate-500">
                Maksimal {maxUploadMb} MB · {freeTierSafe ? 'batas proses 8 menit (Render Free)' : 'batas proses 15 menit'} · file sementara dihapus otomatis
              </p>
            </div>
          )}
        </div>

        {/* Format, Quality/Bitrate, and Profile */}
        <div className="mt-6 grid grid-cols-1 gap-6 md:grid-cols-3">
          <div>
            <label className="mb-2 block text-xs font-medium text-slate-600">Format Tujuan</label>
            <div className="grid grid-cols-5 gap-1 rounded-lg bg-[#F1F4F8] p-1">
              {FILE_FORMAT_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setFormat(opt.value)}
                  className={`rounded-md px-2 py-2 text-xs font-semibold transition-all whitespace-nowrap shrink-0 ${
                    format === opt.value ? 'bg-white text-[#111827] shadow-xs' : 'text-slate-600 hover:text-[#111827]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="mb-2 block text-xs font-medium text-slate-600">
              {format === 'wav' ? 'Kualitas Audio' : isVideoTarget ? 'Resolusi Video' : 'Bitrate Audio'}
            </label>
            {format === 'wav' ? (
              <div className="flex h-[40px] items-center rounded-lg border border-[#E2E6EC] bg-[#F8FAFC] px-4 font-mono-tabular text-xs text-slate-700">
                PCM 16-bit · 44.1 kHz
              </div>
            ) : isVideoTarget ? (
              <div className="grid grid-cols-5 gap-1 rounded-lg bg-[#F1F4F8] p-1">
                {VIDEO_QUALITIES.map((q) => (
                  <button
                    key={q.value}
                    type="button"
                    onClick={() => setQuality(q.value)}
                    className={`rounded-md px-1.5 py-2 text-[11px] font-semibold transition-all whitespace-nowrap shrink-0 ${
                      quality === q.value ? 'bg-white text-[#111827] shadow-xs' : 'text-slate-600 hover:text-[#111827]'
                    }`}
                  >
                    {q.label.replace(' HD', '').replace(' SD', '')}
                  </button>
                ))}
              </div>
            ) : (
              <div className="grid grid-cols-4 gap-1 rounded-lg bg-[#F1F4F8] p-1">
                {AUDIO_BITRATES.map((b) => (
                  <button
                    key={b.value}
                    type="button"
                    onClick={() => setBitrate(b.value)}
                    className={`rounded-md px-2 py-2 font-mono-tabular text-xs font-semibold transition-all whitespace-nowrap shrink-0 ${
                      bitrate === b.value ? 'bg-white text-[#111827] shadow-xs' : 'text-slate-600 hover:text-[#111827]'
                    }`}
                  >
                    {b.value}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div>
            <label className="mb-2 block text-xs font-medium text-slate-600">
              Profil Kualitas &amp; Ukuran
            </label>
            <div className="grid grid-cols-3 gap-1 rounded-lg bg-[#F1F4F8] p-1">
              {QUALITY_PROFILES.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  disabled={!isVideoTarget}
                  onClick={() => setProfile(p.id)}
                  className={`rounded-md px-2 py-2 text-[11px] font-semibold transition-all disabled:opacity-45 whitespace-nowrap shrink-0 ${
                    profile === p.id ? 'bg-white text-[#111827] shadow-xs' : 'text-slate-600 hover:text-[#111827]'
                  }`}
                >
                  {p.label.split(' ')[0]}
                </button>
              ))}
            </div>
            <p className="mt-1.5 text-[11px] text-slate-500">
              {isVideoTarget
                ? QUALITY_PROFILES.find((p) => p.id === profile)?.hint
                : 'Berlaku untuk konversi video MP4/WEBM'}
            </p>
          </div>
        </div>

        {/* Pre-conversion estimated size summary */}
        {estimate && selectedFile && (
          <div className="mt-5 flex flex-col justify-between gap-2 rounded-lg bg-[#F6F7F9] px-4 py-3 text-xs sm:flex-row sm:items-center">
            <span className="text-slate-700">
              Perkiraan ukuran hasil konversi ({format.toUpperCase()}):{' '}
              <strong className="font-mono-tabular text-[#111827]">~{formatBytes(estimate.estimatedBytes)}</strong>{' '}
              <span className="font-mono-tabular text-slate-500">
                (rentang {formatBytes(estimate.minBytes)} – {formatBytes(estimate.maxBytes)})
              </span>
            </span>
            <span className="font-mono-tabular text-slate-500">
              Asli: {formatBytes(selectedFile.size)}
            </span>
          </div>
        )}

        <div className="mt-6 flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={!selectedFile || converting}
            onClick={() => void handleConvert()}
            className="inline-flex h-11 items-center gap-2 rounded-lg bg-[#0F172A] px-6 text-sm font-semibold text-white transition-colors hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {converting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Mengonversi dengan FFmpeg...
              </>
            ) : (
              `Konversi ke ${format.toUpperCase()}${estimate ? ` (~${formatBytes(estimate.estimatedBytes)})` : ''}`
            )}
          </button>
        </div>

        {error && (
          <div role="alert" className="mt-5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            {error}
          </div>
        )}

        {result && (
          <div className="mt-6 flex flex-col justify-between gap-4 rounded-xl border border-emerald-200 bg-emerald-50/60 p-5 sm:flex-row sm:items-center">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-emerald-800">Konversi selesai</p>
              <p className="mt-0.5 truncate text-sm font-semibold text-[#111827]">{result.filename}</p>
              <p className="mt-0.5 font-mono-tabular text-xs text-slate-600">
                {result.format.toUpperCase()} · {result.quality} · {formatBytes(result.originalSize)} → {formatBytes(result.size)}
              </p>
            </div>
            <a
              href={result.objectUrl}
              download={result.filename}
              className="inline-flex h-11 items-center gap-2 rounded-lg bg-emerald-700 px-5 text-sm font-semibold text-white transition-colors hover:bg-emerald-800 whitespace-nowrap shrink-0"
            >
              <Download className="h-4 w-4" />
              Unduh Hasil ({formatBytes(result.size)})
            </a>
          </div>
        )}
      </section>
    </div>
  );
}
