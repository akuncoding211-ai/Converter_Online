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
  durationSec: number | null;
  format: ApiFormat;
  audioBitrate: AudioBitrate;
  videoRes: string;
  profile: QualityProfile;
  onProfileChange: (profile: QualityProfile) => void;
  onSelectPreset: (nextFormat: ApiFormat, nextRes?: string, nextBitrate?: AudioBitrate) => void;
}

export function SizeEstimatorCard({
  durationSec,
  format,
  audioBitrate,
  videoRes,
  profile,
  onProfileChange,
  onSelectPreset,
}: SizeEstimatorCardProps) {
  if (!durationSec || durationSec <= 0) {
    return (
      <div className="mt-6 border-t border-[#ECEFF4] pt-5">
        <p className="text-xs text-slate-500">
          Durasi video tidak tersedia dari sumber ini, sehingga perkiraan ukuran file belum dapat dihitung otomatis. Anda tetap dapat mengunduh langsung dengan format dan kualitas pilihan di atas.
        </p>
      </div>
    );
  }

  const safeSec = Math.max(1, Math.round(durationSec));
  const current = estimateDownloadSize({
    durationSec: safeSec,
    format,
    audioBitrate,
    videoResolution: videoRes,
    profile,
  });

  const rows = buildFormatComparisonRows(safeSec, profile);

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
            {format === 'mp3'
              ? `${audioBitrate} kbps (VBR jernih)`
              : format === 'm4a'
                ? 'Audio asli tanpa konversi ulang'
                : `${videoRes} (${profile === 'hemat' ? 'Ringan Jernih' : profile === 'tinggi' ? 'Kualitas Tinggi' : 'Seimbang'})`}
            {' · '}
            <span className="font-mono-tabular font-medium text-[#111827]">
              Durasi {formatDurationLong(safeSec)}
            </span>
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

      {/* Quality Profile Selector (no duration presets or manual limits) */}
      <div className="mt-5 flex flex-col justify-between gap-3 rounded-lg bg-[#F8FAFC] p-4 sm:flex-row sm:items-center">
        <div>
          <p className="text-xs font-medium text-slate-700">Profil Kualitas &amp; Ukuran</p>
          <p className="mt-0.5 text-xs text-slate-500">
            {QUALITY_PROFILES.find((p) => p.id === profile)?.hint}
          </p>
        </div>
        <div className="grid grid-cols-3 gap-1 rounded-lg bg-[#E9EDF2] p-1 sm:w-auto sm:min-w-[300px]">
          {QUALITY_PROFILES.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => onProfileChange(p.id)}
              className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-all whitespace-nowrap ${
                profile === p.id
                  ? 'bg-white text-[#111827] shadow-xs'
                  : 'text-slate-600 hover:text-[#111827]'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      {/* Automatic Advisor for 1h+ / 5h+ Videos */}
      {current.isLongVideo && (
        <div className="mt-4 flex flex-col justify-between gap-3 rounded-lg border border-slate-300 bg-[#F6F7F9] px-4 py-3.5 sm:flex-row sm:items-center">
          <div className="text-xs leading-relaxed text-slate-700">
            <span className="font-semibold text-[#111827]">
              {current.isUltraLongVideo
                ? 'Rekomendasi Video Panjang (5+ Jam):'
                : 'Rekomendasi Video Durasi Panjang:'}
            </span>{' '}
            Agar cepat selesai dan ukuran tetap hemat, pilih{' '}
            <strong>M4A Audio Asli</strong> (tanpa konversi ulang) atau <strong>MP4 720p (Ringan Jernih)</strong>.
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onSelectPreset('m4a')}
              className="rounded-md bg-[#0F172A] px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap"
            >
              M4A Cepat
            </button>
            <button
              type="button"
              onClick={() => {
                onProfileChange('hemat');
                onSelectPreset('mp4', '720p');
              }}
              className="rounded-md border border-[#CBD2DC] bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap"
            >
              MP4 720p
            </button>
          </div>
        </div>
      )}

      {/* Format Comparison Table */}
      <div className="mt-5">
        <p className="mb-2 text-xs font-medium text-slate-600">
          Perbandingan Perkiraan Ukuran Format (klik baris untuk memilih)
        </p>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[520px] border-y border-[#ECEFF4] text-left text-xs">
            <thead>
              <tr className="border-b border-[#ECEFF4] text-slate-500">
                <th className="py-2 font-medium">Format &amp; Kualitas</th>
                <th className="py-2 font-medium">Keterangan</th>
                <th className="py-2 text-right font-medium">Perkiraan Ukuran</th>
                <th className="py-2 text-right font-medium">Unduh (50 Mbps)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#ECEFF4]">
              {rows.map((row) => {
                const isSelected =
                  row.format === format &&
                  (row.format === 'mp3'
                    ? row.audioBitrate === audioBitrate
                    : row.format === 'm4a'
                      ? true
                      : row.resolution === videoRes);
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
