import { useEffect, useState } from 'react';
import { AllInOneConverterPanel } from './components/AllInOneConverterPanel';
import { FileConverterPanel } from './components/FileConverterPanel';
import { HistoryDrawer } from './components/HistoryDrawer';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PWAInstallButton } from './components/PWAInstallButton';
import { STUDIO_BANNER_IMAGE } from './lib/converterApi';
import type { ActiveTab, HistoryItem } from './types';

const HISTORY_STORAGE_KEY = 'klipkonvert_history_v1';

const NAV_ITEMS: { id: ActiveTab; label: string }[] = [
  { id: 'all', label: 'Unduh Link' },
  { id: 'file', label: 'Konversi File' },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('all');
  const [historyOpen, setHistoryOpen] = useState(false);
  const [history, setHistory] = useState<HistoryItem[]>(() => {
    try {
      const raw = localStorage.getItem(HISTORY_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.slice(0, 40) : [];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(history.slice(0, 40)));
    } catch {
      // Ignore storage quota errors
    }
  }, [history]);

  function handleAddHistory(item: HistoryItem) {
    setHistory((prev) =>
      [item, ...prev.filter((x) => x.urlOrName !== item.urlOrName || x.format !== item.format)].slice(0, 40)
    );
  }

  function handleRemoveHistory(id: string) {
    setHistory((prev) => prev.filter((item) => item.id !== id));
  }

  function handleClearHistory() {
    setHistory([]);
  }

  return (
    <div className="min-h-screen bg-[#F6F7F9] text-[#111827] flex flex-col">
      {/* Clean single-row header: Brand | 2 modes | Riwayat */}
      <header className="sticky top-0 z-30 border-b border-[#E2E6EC] bg-white/95 backdrop-blur-xs">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between gap-6 px-4 sm:px-6 lg:px-8">
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('all');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            className="font-display text-lg font-bold tracking-tight text-[#111827] whitespace-nowrap shrink-0"
          >
            KlipKonvert
          </a>

          <nav aria-label="Navigasi utama" className="hidden items-center gap-6 md:flex">
            {NAV_ITEMS.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`relative py-1 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                  activeTab === item.id ? 'text-[#111827]' : 'text-slate-500 hover:text-[#111827]'
                }`}
              >
                {item.label}
                {activeTab === item.id && (
                  <span className="absolute inset-x-0 -bottom-[21px] h-[2px] bg-[#111827]" />
                )}
              </button>
            ))}
          </nav>

          <div className="flex items-center gap-2.5 shrink-0">
            <PWAInstallButton />
            <button
              type="button"
              onClick={() => setHistoryOpen(true)}
              className="rounded-lg bg-[#0F172A] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              Riwayat{history.length > 0 ? ` (${history.length})` : ''}
            </button>
          </div>
        </div>
      </header>

      <main id="top" className="mx-auto w-full max-w-5xl flex-1 px-4 py-8 sm:px-6 md:py-10 lg:px-8">
        {/* Compact Editorial Hero Split */}
        <section className="mb-8 grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-stretch">
          <div className="flex flex-col justify-center lg:col-span-7">
            <h1 className="font-display text-3xl font-bold tracking-tight text-[#111827] sm:text-4xl lg:leading-[1.12] text-balance">
              Konverter video &amp; audio All-in-One bebas iklan
            </h1>
            <p className="mt-3 max-w-xl text-sm leading-relaxed text-slate-600 sm:text-base">
              Satu kolom tautan untuk YouTube, TikTok, Facebook, Instagram, dan lainnya. Lihat gambar serta durasi video asli sebelum mengunduh MP3, MP4, atau WEBM dengan nama file sesuai judul.
            </p>
            <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
              <span>MP3 · MP4 · WEBM · M4A · WAV</span>
              <span aria-hidden="true">/</span>
              <span>TikTok Tanpa Watermark</span>
              <span aria-hidden="true">/</span>
              <span>128–320 kbps</span>
            </div>
          </div>

          <div className="hidden overflow-hidden rounded-xl border border-[#E2E6EC] bg-white lg:block lg:col-span-5">
            <img
              src={STUDIO_BANNER_IMAGE}
              alt="Ilustrasi studio audio minimalis"
              referrerPolicy="no-referrer"
              className="h-full min-h-[190px] w-full object-cover"
            />
          </div>
        </section>

        {/* Mobile Mode Switcher */}
        <div className="mb-6 grid grid-cols-2 gap-1 rounded-lg bg-[#E9EDF2] p-1 md:hidden">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`rounded-md px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                activeTab === item.id ? 'bg-white text-[#111827] shadow-xs' : 'text-slate-600'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {/* Active Workspace */}
        {activeTab === 'all' ? (
          <AllInOneConverterPanel onAddHistory={handleAddHistory} />
        ) : (
          <FileConverterPanel onAddHistory={handleAddHistory} />
        )}
      </main>

      <footer className="mt-12 border-t border-[#E2E6EC] bg-white">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-5 text-xs text-slate-500 sm:px-6 lg:px-8">
          <p>KlipKonvert · Konverter video &amp; audio All-in-One bebas iklan.</p>
          <span className="hidden sm:inline">YouTube · TikTok · Facebook · Instagram · File Lokal</span>
        </div>
      </footer>

      <HistoryDrawer
        open={historyOpen}
        items={history}
        onClose={() => setHistoryOpen(false)}
        onRemove={handleRemoveHistory}
        onClearAll={handleClearHistory}
      />
      <OfflineIndicator />
    </div>
  );
}
