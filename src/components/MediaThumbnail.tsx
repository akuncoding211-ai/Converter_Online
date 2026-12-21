import { useEffect, useState } from 'react';
import { Film, Music } from 'lucide-react';
import { FALLBACK_COVER_IMAGE } from '../lib/converterApi';

interface MediaThumbnailProps {
  src: string | null;
  alt: string;
  isAudio?: boolean;
  durationLabel?: string | null;
  className?: string;
}

export function MediaThumbnail({
  src,
  alt,
  isAudio = false,
  durationLabel = null,
  className = '',
}: MediaThumbnailProps) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  const showReal = Boolean(src) && !failed;

  return (
    <div className={`relative overflow-hidden bg-[#E8ECF1] ${className}`}>
      {showReal ? (
        <img
          src={src!}
          alt={alt}
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="h-full w-full object-cover transition-transform duration-300"
        />
      ) : (
        <div className="relative h-full w-full">
          <img
            src={FALLBACK_COVER_IMAGE}
            alt={alt}
            referrerPolicy="no-referrer"
            className="h-full w-full object-cover"
          />
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-slate-900/10 text-slate-700">
            {isAudio ? <Music className="h-7 w-7 stroke-[1.5]" /> : <Film className="h-7 w-7 stroke-[1.5]" />}
            <span className="text-xs font-medium tracking-tight text-slate-800">
              {isAudio ? 'Pratinjau Audio' : 'Pratinjau Video'}
            </span>
          </div>
        </div>
      )}

      {durationLabel && (
        <span className="absolute bottom-2.5 right-2.5 rounded bg-slate-950/85 px-2 py-0.5 font-mono-tabular text-[11px] font-semibold tracking-wide text-white shadow-xs">
          {durationLabel}
        </span>
      )}
    </div>
  );
}
