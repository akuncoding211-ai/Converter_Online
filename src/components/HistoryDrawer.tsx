import { useState } from 'react';
import { ExternalLink, Trash2, X } from 'lucide-react';
import { formatRelativeTime } from '../lib/converterApi';
import type { HistoryItem } from '../types';

interface HistoryDrawerProps {
  open: boolean;
  items: HistoryItem[];
  onClose: () => void;
  onRemove: (id: string) => void;
  onClearAll: () => void;
}

type SourceFilter = 'all' | 'youtube' | 'facebook' | 'tiktok' | 'file';

export function HistoryDrawer({ open, items, onClose, onRemove, onClearAll }: HistoryDrawerProps) {
  const [filter, setFilter] = useState<SourceFilter>('all');

  if (!open) return null;

  const filtered = filter === 'all' ? items : items.filter((i) => i.source === filter);

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div
        className="absolute inset-0 bg-slate-900/35 backdrop-blur-[1px]"
        onClick={onClose}
        aria-hidden="true"
      />
      <aside
        role="dialog"
        aria-label="Riwayat Konversi"
        className="relative z-10 flex h-full w-full max-w-md flex-col border-l border-[#E2E6EC] bg-white shadow-xl"
      >
        <div className="flex items-center justify-between border-b border-[#ECEFF4] px-6 py-4">
          <div>
            <h2 className="text-base font-semibold text-[#111827]">Riwayat Konversi</h2>
            <p className="font-mono-tabular text-xs text-slate-500">{items.length} item tersimpan lokal</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup riwayat"
            className="rounded-lg p-2 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="border-b border-[#ECEFF4] px-6 py-3">
          <div className="grid grid-cols-5 gap-1 rounded-lg bg-[#F1F4F8] p-1">
            {[
              { id: 'all', label: 'Semua' },
              { id: 'youtube', label: 'YT' },
              { id: 'facebook', label: 'FB' },
              { id: 'tiktok', label: 'TikTok' },
              { id: 'file', label: 'File' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id as SourceFilter)}
                className={`rounded-md py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  filter === tab.id ? 'bg-white text-[#111827] shadow-xs' : 'text-slate-600 hover:text-[#111827]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-4">
          {filtered.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center py-12 text-center">
              <p className="text-sm font-medium text-slate-800">Belum ada riwayat pada kategori ini</p>
              <p className="mt-1 max-w-xs text-xs text-slate-500">
                Hasil analisis tautan YouTube, Facebook, TikTok, atau konversi file FFmpeg akan tersimpan otomatis di browser Anda.
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-[#ECEFF4]">
              {filtered.map((item) => (
                <li key={item.id} className="flex items-start justify-between gap-3 py-3.5">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-slate-500">
                      <span className="font-semibold uppercase text-slate-700">{item.source}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-tabular">{item.format}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-tabular">{item.quality}</span>
                      {item.estimatedSize && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono-tabular text-slate-700">{item.estimatedSize}</span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-tabular">{formatRelativeTime(item.createdAt)}</span>
                    </div>
                    <p className="mt-1 truncate text-sm font-medium text-[#111827]">{item.title}</p>
                    <p className="truncate font-mono-tabular text-xs text-slate-500">{item.urlOrName}</p>
                    {item.downloadUrl && (
                      <a
                        href={item.downloadUrl}
                        target={item.downloadUrl.startsWith('/api/') ? undefined : '_blank'}
                        rel={item.downloadUrl.startsWith('/api/') ? undefined : 'noopener noreferrer'}
                        className="mt-1.5 inline-flex items-center gap-1 text-xs font-medium text-slate-800 underline decoration-slate-300 underline-offset-4 hover:decoration-slate-900"
                      >
                        {item.downloadUrl.startsWith('/api/') ? 'Unduh langsung' : 'Buka tautan API'}
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => onRemove(item.id)}
                    aria-label="Hapus item"
                    className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-800 shrink-0"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {items.length > 0 && (
          <div className="border-t border-[#ECEFF4] px-6 py-3">
            <button
              type="button"
              onClick={onClearAll}
              className="w-full rounded-lg border border-[#D4DAE2] bg-white py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50"
            >
              Bersihkan Semua Riwayat
            </button>
          </div>
        )}
      </aside>
    </div>
  );
}
