import { useState } from 'react';
import { Check, Copy, ExternalLink } from 'lucide-react';
import {
  API_MODES,
  buildActiveConverterUrl,
  buildCodeSnippet,
  buildLegacyConvert2Mp3Url,
  GITHUB_REPO_SOURCE,
  SUPPORTED_PLATFORMS,
} from '../lib/converterApi';
import type { ApiFormat, ApiMode } from '../types';

type CodeLang = 'html' | 'js' | 'node' | 'python' | 'php' | 'curl';

const LANG_TABS: { id: CodeLang; label: string }[] = [
  { id: 'html', label: 'HTML' },
  { id: 'js', label: 'JavaScript' },
  { id: 'node', label: 'Node.js' },
  { id: 'python', label: 'Python' },
  { id: 'php', label: 'PHP' },
  { id: 'curl', label: 'cURL' },
];

export function ApiDocsPanel() {
  const [provider, setProvider] = useState<'loader' | 'legacy'>('loader');
  const [mode, setMode] = useState<ApiMode>('button');
  const [format, setFormat] = useState<ApiFormat>('mp3');
  const [sampleUrl, setSampleUrl] = useState('https://www.youtube.com/watch?v=pRpeEdMmmQ0');
  const [lang, setLang] = useState<CodeLang>('html');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const liveEndpoint =
    provider === 'loader'
      ? buildActiveConverterUrl(mode, format, sampleUrl, '720p')
      : buildLegacyConvert2Mp3Url(mode, format, sampleUrl);

  const snippet = buildCodeSnippet(provider, lang, mode, format, sampleUrl);

  async function handleCopy(text: string, key: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // Clipboard blocked
    }
  }

  return (
    <div className="space-y-8">
      <section className="rounded-xl border border-[#E2E6EC] bg-white p-6 md:p-8">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
          <div className="max-w-2xl">
            <p className="text-xs font-semibold text-slate-700">Dokumentasi &amp; Generator API</p>
            <h2 className="mt-1.5 text-2xl font-semibold tracking-tight text-[#111827] md:text-3xl text-balance">
              Panduan Mode Endpoint API &amp; Generator Kode
            </h2>
            <p className="mt-2 text-sm text-slate-600">
              Gunakan <strong>API Aktif (loader.to)</strong> untuk tautan YouTube &amp; Facebook yang dapat dijangkau saat ini, atau beralih ke referensi repo lama jika ingin melihat format asli dari GitHub.
            </p>
          </div>
          <a
            href={GITHUB_REPO_SOURCE}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 self-start text-xs font-semibold text-slate-800 underline decoration-slate-300 underline-offset-4 hover:decoration-slate-900 whitespace-nowrap shrink-0 sm:self-auto"
          >
            Lihat Repo GitHub
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        </div>

        {/* Provider switch */}
        <div className="mt-6 flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg bg-[#F1F4F8] p-1">
            <button
              type="button"
              onClick={() => setProvider('loader')}
              className={`rounded-md px-3.5 py-2 text-xs font-semibold transition-all whitespace-nowrap ${
                provider === 'loader' ? 'bg-white text-[#111827] shadow-xs' : 'text-slate-600 hover:text-[#111827]'
              }`}
            >
              API Aktif (loader.to)
            </button>
            <button
              type="button"
              onClick={() => setProvider('legacy')}
              className={`rounded-md px-3.5 py-2 text-xs font-semibold transition-all whitespace-nowrap ${
                provider === 'legacy' ? 'bg-white text-[#111827] shadow-xs' : 'text-slate-600 hover:text-[#111827]'
              }`}
            >
              Referensi Repo Lama (convert2mp3s.com)
            </button>
          </div>
        </div>

        {provider === 'legacy' && (
          <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50/70 px-4 py-3 text-xs leading-relaxed text-amber-950">
            <span className="font-semibold">Catatan status domain lama:</span> Saat diperiksa dari server,{' '}
            <span className="font-mono-tabular">convert2mp3s.com</span> mengalami kendala sertifikat SSL / koneksi HTTP/2 sehingga tidak digunakan sebagai default aplikasi ini. Kode di bawah disediakan khusus sebagai arsip referensi dari repositori GitHub sumber.
          </div>
        )}

        {/* Interactive Mode Selector with clear purpose explanations */}
        <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {API_MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => setMode(m.id)}
              className={`rounded-lg border p-4 text-left transition-colors ${
                mode === m.id
                  ? 'border-slate-900 bg-[#F8FAFC]'
                  : 'border-[#E2E6EC] bg-white hover:border-slate-300'
              }`}
            >
              <p className="text-sm font-semibold text-[#111827]">{m.name}</p>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-600">{m.summary}</p>
              <p className="mt-2 text-[11px] font-medium text-slate-500">{m.whenToUse}</p>
            </button>
          ))}
        </div>

        {/* Config Inputs */}
        <div className="mt-6 grid grid-cols-1 gap-5 border-t border-[#ECEFF4] pt-6 md:grid-cols-12">
          <div className="md:col-span-8">
            <label className="mb-1.5 block text-xs font-medium text-slate-600">
              URL Video Target (<span className="font-mono-tabular">VIDEO_URL</span>)
            </label>
            <input
              type="url"
              value={sampleUrl}
              onChange={(e) => setSampleUrl(e.target.value)}
              className="h-10 w-full rounded-lg border border-[#D4DAE2] bg-[#F8FAFC] px-3 font-mono-tabular text-xs text-[#111827] focus:border-slate-900 focus:bg-white focus:outline-none"
            />
          </div>

          <div className="md:col-span-4">
            <label className="mb-1.5 block text-xs font-medium text-slate-600">
              Format (<span className="font-mono-tabular">FTYPE</span>)
            </label>
            <div className="grid grid-cols-3 gap-1 rounded-lg bg-[#F1F4F8] p-1">
              {(['mp3', 'mp4', 'webm'] as ApiFormat[]).map((f) => (
                <button
                  key={f}
                  type="button"
                  disabled={mode === 'widget' || mode === 'widgetv2'}
                  onClick={() => setFormat(f)}
                  className={`rounded-md py-1.5 text-xs font-semibold uppercase transition-all disabled:opacity-40 ${
                    format === f ? 'bg-white text-[#111827] shadow-xs' : 'text-slate-600'
                  }`}
                >
                  {f}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Live Endpoint Bar */}
        <div className="mt-5 rounded-lg border border-[#E2E6EC] bg-[#F8FAFC] px-4 py-3">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              <span className="font-mono-tabular text-xs font-semibold text-slate-900">GET</span>
              <span className="text-slate-300" aria-hidden="true">|</span>
              <span className="truncate font-mono-tabular text-xs text-slate-700">{liveEndpoint}</span>
            </div>
            <div className="flex items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={() => void handleCopy(liveEndpoint, 'endpoint')}
                className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 hover:text-slate-950 whitespace-nowrap"
              >
                {copiedKey === 'endpoint' ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                {copiedKey === 'endpoint' ? 'Disalin' : 'Salin'}
              </button>
              <a
                href={liveEndpoint}
                target="_blank"
                rel="noopener noreferrer"
                className="text-xs font-semibold text-slate-900 underline decoration-slate-300 underline-offset-4 hover:decoration-slate-900 whitespace-nowrap"
              >
                Uji URL
              </a>
            </div>
          </div>
        </div>

        {/* Code Snippet Viewer */}
        <div className="mt-6 overflow-hidden rounded-xl border border-[#1E293B] bg-[#0F172A]">
          <div className="flex items-center justify-between border-b border-slate-800 px-4 py-2.5">
            <div className="flex items-center gap-1 overflow-x-auto">
              {LANG_TABS.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setLang(t.id)}
                  className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    lang === t.id ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => void handleCopy(snippet, 'snippet')}
              className="ml-3 inline-flex items-center gap-1.5 rounded-md bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-700 whitespace-nowrap shrink-0"
            >
              {copiedKey === 'snippet' ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                  Tersalin
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  Salin Kode
                </>
              )}
            </button>
          </div>
          <pre className="overflow-x-auto p-5 font-mono-tabular text-xs leading-relaxed text-slate-200">
            <code>{snippet}</code>
          </pre>
        </div>

        {/* Built-in TikTok API endpoint summary */}
        <div className="mt-6 border-t border-[#ECEFF4] pt-5">
          <h3 className="text-sm font-semibold text-[#111827]">Endpoint TikTok Langsung (Server Internal)</h3>
          <p className="mt-1 text-xs text-slate-600">
            Aplikasi ini juga menyediakan endpoint proxy aman untuk mengunduh video TikTok tanpa watermark maupun audio MP3 secara langsung:
          </p>
          <div className="mt-3 rounded-lg bg-[#F8FAFC] px-4 py-3 font-mono-tabular text-xs text-slate-800 space-y-1.5 overflow-x-auto">
            <p>GET /api/tiktok-download?url={'{TIKTOK_URL}'}&amp;type=hdplay | play | wmplay | music</p>
            <p>GET /api/tiktok-download?url={'{TIKTOK_URL}'}&amp;type=music&amp;bitrate=128 | 192 | 256 | 320</p>
          </div>
        </div>
      </section>

      {/* Supported Platforms Directory */}
      <section className="rounded-xl border border-[#E2E6EC] bg-white p-6 md:p-8">
        <h3 className="text-lg font-semibold tracking-tight text-[#111827]">
          Platform yang Didukung (10 Layanan)
        </h3>
        <p className="mt-1 text-sm text-slate-600">
          Kombinasi endpoint aktif (loader.to, TikWM) serta dukungan metadata resmi oEmbed.
        </p>

        <div className="mt-5 grid grid-cols-1 divide-y divide-[#ECEFF4] border-y border-[#ECEFF4] sm:grid-cols-2 sm:divide-y-0">
          {SUPPORTED_PLATFORMS.map((p, idx) => (
            <div
              key={p.id}
              className={`flex items-center justify-between gap-4 py-3 text-sm ${
                idx < SUPPORTED_PLATFORMS.length - 2 ? 'sm:border-b sm:border-[#ECEFF4]' : ''
              } ${idx % 2 === 0 ? 'sm:pr-6' : 'sm:pl-6'}`}
            >
              <span className="font-medium text-[#111827]">{p.name}</span>
              <span className="text-xs text-slate-500 text-right">{p.note}</span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
