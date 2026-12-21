import { formatBytes } from '../lib/converterApi';
import {
  buildFormatComparisonRows,
  estimateDownloadSize,
  formatDurationLong,
  formatEta,
  QUALITY_PROFILES,
} from '../lib/sizeEstimator';
import type { ApiFormat, AudioBitrate, QualityProfile } from '../types';

interface SizeEstimatorCardProps {
  durationSec: number;
  durationSource: 'tikwm' | 'oembed' | 'page' | 'manual' | 'none';
  format: ApiFormat;
  audioBitrate: AudioBitrate;
  videoRes: string;
  profile: QualityProfile;
  onDurationChange: (seconds: number) => void;
  onProfileChange: (profile: QualityProfile) => void;
  onSelectPreset: (nextFormat: ApiFormat, nextRes?: string, nextBitrate?: AudioBitrate) => void;
}

const DURATION_PRESETS = [
  { label: '4 mnt', sec: 240 },
  { label: '30 mnt', sec: 1800 },
  { label: '1 jam', sec: 3600 },
  { label: '3 jam', sec: 10800 },
  { label: '5 jam', sec: 18000 },
  { label: '8 jam', sec: 28800 },
  { label: '10 jam', sec: 36000 },
];

export function SizeEstimatorCard({
  durationSec,
  durationSource,
  format,
  audioBitrate,
  videoRes,
  profile,
  onDurationChange,
  onProfileChange,
  onSelectPreset,
}: SizeEstimatorCardProps) {
  const safeSec = Math.max(1, Math.min(86_400 * 3, Math.round(durationSec || 240)));
  const hours = Math.floor(safeSec / 3600);
  const mins = Math.floor((safeSec % 3600) / 60);
  const secs = safeSec % 60;

  const current = estimateDownloadSize({
    durationSec: safeSec,
    format,
    audioBitrate,
    videoResolution: videoRes,
    profile,
  });

  const rows = buildFormatComparisonRows(safeSec, profile);

  function updateHms(nextH: number, nextM: number, nextS: number) {
    const h = Math.max(0, Math.min(72, Math.floor(nextH || 0)));
    const m = Math.max(0, Math.min(59, Math.floor(nextM || 0)));
    const s = Math.max(0, Math.min(59, Math.floor(nextS || 0)));
    const total = h * 3600 + m * 60 + s;
    onDurationChange(Math.max(1, total));
  }

  return (
    <div className="mt-6 border-t border-[#ECEFF4] pt-6">
      <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-end">
        <div>
          <p className="text-xs font-semibold text-slate-600">
            Perkiraan Ukuran Setelah Diunduh
          </p>
          <div className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className="font-display font-mono-tabular text-3xl font-bold tracking-tight text-[#111827]">
              ~{formatBytes(current.estimatedBytes)}
            </span>
            <span className="font-mono-tabular text-xs text-slate-500">
              rentang {formatBytes(current.minBytes)} – {formatBytes(current.maxBytes)}
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-600">
            {format.toUpperCase()}
            {' · '}
            {format === 'mp3' ? `${audioBitrate} kbps` : `${videoRes} (${profile === 'hemat' ? 'Hemat Pintar' : profile === 'tinggi' ? 'Kualitas Tinggi' : 'Seimbang'})`}
            {' · '}
            <span className="font-mono-tabular">{formatDurationLong(safeSec)}</span>
            {' · '}
            {current.qualityNote}
          </p>
        </div>

        <div className="flex flex-col items-start gap-1 text-xs text-slate-500 lg:items-end">
          <span className="font-medium text-slate-700">Perkiraan Waktu Unduh</span>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono-tabular">
            <span>10 Mbps: {formatEta(current.downloadTime10MbpsSec)}</span>
            <span aria-hidden="true" className="text-slate-300">·</span>
            <span>50 Mbps: {formatEta(current.downloadTime50MbpsSec)}</span>
            <span aria-hidden="true" className="text-slate-300">·</span>
            <span>100 Mbps: {formatEta(current.downloadTime100MbpsSec)}</span>
          </div>
        </div>
      </div>

      {/* Duration Input & Quality Profile Controls */}
      <div className="mt-5 grid grid-cols-1 gap-5 rounded-lg bg-[#F8FAFC] p-4 lg:grid-cols-12">
        <div className="lg:col-span-6">
          <div className="mb-2 flex items-center justify-between gap-2">
            <label className="text-xs font-medium text-slate-700">
              Durasi Video (mendukung 5+ jam hingga 72 jam)
            </label>
            <span className="text-[11px] text-slate-500">
              {durationSource === 'page' || durationSource === 'oembed' || durationSource === 'tikwm'
                ? 'Terdeteksi otomatis'
                : 'Sesuaikan manual'}
            </span>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <label className="flex items-center justify-between rounded-md border border-[#D4DAE2] bg-white px-3 py-1.5 text-xs">
              <span className="text-slate-500">Jam</span>
              <input
                type="number"
                min={0}
                max={72}
                value={hours}
                onChange={(e) => updateHms(Number(e.target.value), mins, secs)}
                className="w-12 bg-transparent text-right font-mono-tabular font-semibold text-[#111827] focus:outline-none"
              />
            </label>
            <label className="flex items-center justify-between rounded-md border border-[#D4DAE2] bg-white px-3 py-1.5 text-xs">
              <span className="text-slate-500">Menit</span>
              <input
                type="number"
                min={0}
                max={59}
                value={mins}
                onChange={(e) => updateHms(hours, Number(e.target.value), secs)}
                className="w-12 bg-transparent text-right font-mono-tabular font-semibold text-[#111827] focus:outline-none"
              />
            </label>
            <label className="flex items-center justify-between rounded-md border border-[#D4DAE2] bg-white px-3 py-1.5 text-xs">
              <span className="text-slate-500">Detik</span>
              <input
                type="number"
                min={0}
                max={59}
                value={secs}
                onChange={(e) => updateHms(hours, mins, Number(e.target.value))}
                className="w-12 bg-transparent text-right font-mono-tabular font-semibold text-[#111827] focus:outline-none"
              />
            </label>
          </div>

          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {DURATION_PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => onDurationChange(preset.sec)}
                className={`rounded-md px-2.5 py-1 font-mono-tabular text-[11px] font-medium transition-colors whitespace-nowrap ${
                  safeSec === preset.sec
                    ? 'bg-slate-900 text-white'
                    : 'bg-white text-slate-600 border border-[#E2E6EC] hover:border-slate-400 hover:text-[#111827]'
                }`}
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>

        <div className="lg:col-span-6">
          <label className="mb-2 block text-xs font-medium text-slate-700">
            Profil Kualitas &amp; Ukuran File
          </label>
          <div className="grid grid-cols-3 gap-1 rounded-lg bg-[#E9EDF2] p-1">
            {QUALITY_PROFILES.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => onProfileChange(p.id)}
                className={`rounded-md px-2.5 py-2 text-xs font-semibold transition-all whitespace-nowrap ${
                  profile === p.id
                    ? 'bg-white text-[#111827] shadow-xs'
                    : 'text-slate-600 hover:text-[#111827]'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
          <p className="mt-2 text-xs text-slate-600">
            {QUALITY_PROFILES.find((p) => p.id === profile)?.hint}
          </p>
        </div>
      </div>

      {/* Automatic Advisor for 1h+ / 5h+ Videos */}
      {current.isLongVideo && (
        <div className="mt-4 flex flex-col justify-between gap-3 rounded-lg border border-slate-300 bg-[#F6F7F9] px-4 py-3.5 sm:flex-row sm:items-center">
          <div className="text-xs leading-relaxed text-slate-700">
            <span className="font-semibold text-[#111827]">
              {current.isUltraLongVideo
                ? 'Mode Video Panjang (5+ Jam) Aktif:'
                : 'Tips Video Durasi Panjang (1+ Jam):'}
            </span>{' '}
            Untuk menjaga gambar tetap tajam tanpa membengkakkan ukuran file, kami menyarankan{' '}
            <strong>WEBM 720p HD (Hemat Pintar)</strong> atau <strong>MP4 720p HD (Hemat Pintar)</strong>. Bila hanya butuh suara, <strong>MP3 192 kbps</strong> sangat jernih dan ringan.
            {current.estimatedBytes > 4 * 1024 * 1024 * 1024 && (
              <> Pastikan sisa ruang penyimpanan Anda minimal <strong>{formatBytes(Math.round(current.estimatedBytes * 1.2))}</strong> dan gunakan Wi-Fi stabil.</>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                onProfileChange('hemat');
                onSelectPreset('mp4', '720p');
              }}
              className="rounded-md bg-[#0F172A] px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap"
            >
              MP4 720p Hemat
            </button>
            <button
              type="button"
              onClick={() => onSelectPreset('mp3', undefined, '192')}
              className="rounded-md border border-[#CBD2DC] bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap"
            >
              MP3 192k
            </button>
          </div>
        </div>
      )}

      {/* Full Comparison Table */}
      <div className="mt-5">
        <p className="mb-2 text-xs font-medium text-slate-600">
          Perbandingan Perkiraan Ukuran Semua Format (klik baris untuk memilih)
        </p>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[540px] border-y border-[#ECEFF4] text-left text-xs">
            <thead>
              <tr className="border-b border-[#ECEFF4] text-slate-500">
                <th className="py-2 font-medium">Format &amp; Kualitas</th>
                <th className="py-2 font-medium">Keterangan</th>
                <th className="py-2 text-right font-medium">Bitrate Est.</th>
                <th className="py-2 text-right font-medium">Perkiraan Ukuran</th>
                <th className="py-2 text-right font-medium">Unduh (50 Mbps)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#ECEFF4]">
              {rows.map((row) => {
                const isSelected =
                  row.format === format &&
                  (row.format === 'mp3' ? row.audioBitrate === audioBitrate : row.resolution === videoRes);
                return (
                  <tr
                    key={row.key}
                    onClick={() => onSelectPreset(row.format, row.resolution, row.audioBitrate)}
                    className={`cursor-pointer transition-colors ${
                      isSelected ? 'bg-[#F1F4F8] font-medium text-[#111827]' : 'text-slate-700 hover:bg-[#F8FAFC]'
                    }`}
                  >
                    <td className="py-2.5 pr-3">
                      <span className="font-semibold text-[#111827]">{row.label}</span>
                      {row.recommendedForLong && (
                        <span className="ml-2 text-[11px] font-medium text-emerald-700">
                          · Disarankan
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 pr-3 text-slate-500">{row.spec}</td>
                    <td className="py-2.5 pr-3 text-right font-mono-tabular text-slate-600">
                      {row.estimate.totalKbps.toLocaleString('id-ID')} kbps
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono-tabular font-semibold text-[#111827]">
                      ~{formatBytes(row.estimate.estimatedBytes)}
                    </td>
                    <td className="py-2.5 text-right font-mono-tabular text-slate-600">
                      {formatEta(row.estimate.downloadTime50MbpsSec)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
