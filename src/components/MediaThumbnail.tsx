import { useState } from 'react';
import { Film } from 'lucide-react';

interface Props {
  src?: string | null;
  alternatives?: string[];
  alt: string;
  className?: string;
}

export function MediaThumbnail({ src, alternatives, alt, className = '' }: Props) {
  const urls = [...new Set([src, ...(alternatives || [])].flatMap(value => {
    if (!value) return [];
    try {
      const url = new URL(value);
      return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? [url.href] : [];
    } catch { return []; }
  }))];
  return <ThumbnailAttempt key={JSON.stringify(urls)} urls={urls} alt={alt} className={className} />;
}

function ThumbnailAttempt({ urls, alt, className }: { urls: string[]; alt: string; className: string }) {
  const [index, setIndex] = useState(0);
  if (!urls[index]) return (
    <div role="img" aria-label={alt + ' — thumbnail unavailable'} className={`flex items-center justify-center bg-slate-900 text-slate-500 ${className}`}>
      <Film className="w-1/4 h-1/4 max-w-10 max-h-10" aria-hidden="true" />
    </div>
  );
  return <img key={urls[index]} src={urls[index]} alt={alt} className={className}
    referrerPolicy="no-referrer" draggable={false} decoding="async"
    onError={() => setIndex(i => i === index ? i + 1 : i)} />;
}
