import { useState } from 'react';
import { Download, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

export function PWAInstallButton() {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className="inline-flex items-center gap-1.5 rounded-lg border border-[#D4DAE2] bg-white px-3 py-2 text-xs font-semibold text-[#111827] transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
      >
        <Download className="h-3.5 w-3.5" />
        Pasang
      </button>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setShowGuide(true)}
        title="Pasang aplikasi di HP atau komputer"
        className="inline-flex items-center gap-1.5 rounded-lg border border-[#D4DAE2] bg-white px-3 py-2 text-xs font-semibold text-[#111827] transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
      >
        <Smartphone className="h-3.5 w-3.5" />
        <span className="hidden sm:inline">Pasang</span>
      </button>

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-[1px]"
          onClick={() => setShowGuide(false)}
        >
          <div
            role="dialog"
            aria-label="Panduan pemasangan aplikasi"
            className="w-full max-w-sm rounded-xl border border-[#E2E6EC] bg-white p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4">
              <h3 className="text-base font-semibold text-[#111827]">
                {isIOS ? 'Pasang di iPhone / iPad' : 'Pasang di HP & Komputer'}
              </h3>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="Tutup"
                className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {isIOS ? (
              <ol className="mt-3 list-decimal space-y-2 pl-4 text-xs leading-relaxed text-slate-600">
                <li>
                  Ketuk tombol <strong>Bagikan (Share)</strong> di bilah bawah/atas Safari.
                </li>
                <li>
                  Gulir ke bawah lalu pilih <strong>Tambahkan ke Layar Utama (Add to Home Screen)</strong>.
                </li>
                <li>
                  Ketuk <strong>Tambah</strong> — KlipKonvert akan tampil seperti aplikasi asli.
                </li>
              </ol>
            ) : (
              <ol className="mt-3 list-decimal space-y-2 pl-4 text-xs leading-relaxed text-slate-600">
                <li>
                  <strong>Android (Chrome):</strong> Buka menu titik tiga (⋮) di kanan atas, lalu pilih{' '}
                  <strong>Tambahkan ke layar utama / Instal aplikasi</strong>.
                </li>
                <li>
                  <strong>Komputer (Chrome / Edge):</strong> Klik ikon <strong>Instal</strong> di ujung kanan kolom alamat browser.
                </li>
              </ol>
            )}

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="mt-5 w-full rounded-lg bg-[#0F172A] py-2.5 text-xs font-semibold text-white transition-colors hover:bg-slate-800"
            >
              Mengerti
            </button>
          </div>
        </div>
      )}
    </>
  );
}
