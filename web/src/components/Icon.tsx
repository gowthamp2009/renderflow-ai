// Tiny inline SVG icon set (no icon-font dependency).
import type { CSSProperties } from 'react';

const P: Record<string, string> = {
  play: 'M8 5.5v13l11-6.5z',
  arrow: 'M5 12h14M13 6l6 6-6 6',
  spark: 'M12 2l1.9 6.1L20 10l-6.1 1.9L12 18l-1.9-6.1L4 10l6.1-1.9zM19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z',
  check: 'M4.5 12.5l5 5 10-11',
  x: 'M6 6l12 12M18 6L6 18',
  upload: 'M12 16V4M7 9l5-5 5 5M4 20h16',
  download: 'M12 4v12M7 11l5 5 5-5M4 20h16',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6',
  copy: 'M9 9h11v11H9zM4 15V4h11',
  refresh: 'M20 11a8 8 0 10-2.3 6.3M20 5v6h-6',
  film: 'M4 5h16v14H4zM8 5v14M16 5v14M4 9h4M4 15h4M16 9h4M16 15h4',
  wand: 'M4 20L15 9M14 4l1 3 3 1-3 1-1 3-1-3-3-1 3-1zM19 13l.6 1.8 1.8.6-1.8.6L19 18l-.6-1.8-1.8-.6 1.8-.6z',
  shield: 'M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6zM9 12l2.2 2.2L15.5 10',
  cpu: 'M7 7h10v10H7zM4 9V7h3M4 15v2h3M17 9V7h3M17 17v-2h3M9 4h2M13 4h2M9 20h2M13 20h2',
  key: 'M14 10a4 4 0 10-3.5 4L8 16.5V19h2.5l2.5-2.5V15l1-1a4 4 0 003.5-4zM16.5 7.5h.01',
  chevron: 'M6 9l6 6 6-6',
  alert: 'M12 4l9 16H3zM12 10v4M12 17h.01',
  clock: 'M12 4a8 8 0 100 16 8 8 0 000-16zM12 8v4l3 2',
  volume: 'M5 10v4h3l4 3V7L8 10zM16 9a4 4 0 010 6M18.5 6.5a7.5 7.5 0 010 11',
  expand: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  close: 'M6 6l12 12M18 6L6 18',
  menu: 'M4 7h16M4 12h16M4 17h16',
  layers: 'M12 3l9 5-9 5-9-5zM3 13l9 5 9-5',
  zap: 'M13 2L4 14h7l-1 8 9-12h-7z',
  folder: 'M3 6h6l2 2h10v10H3z',
  plus: 'M12 5v14M5 12h14',
  external: 'M14 4h6v6M20 4l-9 9M9 5H5v14h14v-4',
  stop: 'M6 6h12v12H6z',
  globe: 'M12 3a9 9 0 100 18 9 9 0 000-18zM3 12h18M12 3c3 3.5 3 14.5 0 18M12 3c-3 3.5-3 14.5 0 18',
  robot: 'M8 8h8v8H8zM5 11v2M19 11v2M12 4v4M9.5 11.5h.01M14.5 11.5h.01',
  sliders: 'M4 7h10M18 7h2M4 17h2M10 17h10M16 5v4M8 15v4',
  image: 'M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15 9h.01',
  text: 'M5 6h14M12 6v13M9 19h6',
};

export function Icon({ name, size = 18, className, style, strokeWidth = 1.8 }: { name: string; size?: number; className?: string; style?: CSSProperties; strokeWidth?: number }) {
  const d = P[name] || P.spark;
  const filled = name === 'play' || name === 'stop' || name === 'spark' || name === 'zap';
  return (
    <svg className={className} style={style} width={size} height={size} viewBox="0 0 24 24" fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor" strokeWidth={filled ? 1.2 : strokeWidth} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

export function Logo({ compact = false }: { compact?: boolean }) {
  return (
    <span className="logo" aria-label="RenderFlow AI">
      <span className="logo-mark" aria-hidden="true">
        <svg viewBox="0 0 32 32" width="26" height="26"><defs><linearGradient id="lg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#ff8a3d" /><stop offset="1" stopColor="#ffd166" /></linearGradient></defs><rect x="2" y="2" width="28" height="28" rx="8" fill="url(#lg)" /><path d="M13 10.5l9 5.5-9 5.5z" fill="#0a0b0f" /></svg>
      </span>
      {!compact && <span className="logo-word">RenderFlow<span className="logo-ai">AI</span></span>}
    </span>
  );
}
