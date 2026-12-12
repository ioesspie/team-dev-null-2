import { useId } from 'react';

interface BrandLogoProps {
  variant?: 'topbar' | 'hero' | 'mark-only';
  className?: string;
}

/**
 * Official Tidewatch SVG lockup:
 * Minimalist boom microphone stand intersected by a sweeping teal-to-coral heatmap wave
 * (#06B6D4 -> #F97316), separated by a crisp vertical hairline from tracked uppercase T I D E W A T C H.
 */
export function BrandLogo({ variant = 'topbar', className = '' }: BrandLogoProps) {
  const gradId = useId();

  const markSize = variant === 'hero' ? 'w-11 h-11' : 'w-6 h-6';

  const mark = (
    <svg
      viewBox="0 0 36 36"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={`${markSize} shrink-0`}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gradId} x1="3" y1="24" x2="33" y2="12" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#06B6D4" />
          <stop offset="52%" stopColor="#38BDF8" />
          <stop offset="100%" stopColor="#F97316" />
        </linearGradient>
      </defs>
      {/* Minimalist boom microphone stand */}
      <line
        x1="18"
        y1="11.5"
        x2="18"
        y2="29.5"
        stroke="#F4F4F5"
        strokeWidth="1.9"
        strokeLinecap="round"
      />
      <line
        x1="12"
        y1="29.5"
        x2="24"
        y2="29.5"
        stroke="#F4F4F5"
        strokeWidth="1.9"
        strokeLinecap="round"
      />
      {/* Boom arm & angled capsule */}
      <line
        x1="10.5"
        y1="13.5"
        x2="24.5"
        y2="8.2"
        stroke="#F4F4F5"
        strokeWidth="1.9"
        strokeLinecap="round"
      />
      <ellipse
        cx="26.4"
        cy="7.5"
        rx="2.9"
        ry="1.85"
        transform="rotate(-21 26.4 7.5)"
        fill="#F4F4F5"
      />
      {/* Stand clutch node */}
      <circle cx="18" cy="10.8" r="1.5" fill="#0C0C0E" stroke="#F4F4F5" strokeWidth="1.4" />

      {/* Sweeping teal-to-coral crowd heatmap wave intersecting stand */}
      <path
        d="M3.5 23.2C8.5 16.2 13 16.2 18 20.4C23 24.6 27.5 21 32.5 14.8"
        stroke={`url(#${gradId})`}
        strokeWidth="2.8"
        strokeLinecap="round"
      />
    </svg>
  );

  if (variant === 'mark-only') {
    return <span className={`inline-flex items-center ${className}`}>{mark}</span>;
  }

  if (variant === 'hero') {
    return (
      <div className={`inline-flex items-center gap-4 select-none ${className}`}>
        {mark}
        <span className="h-9 w-px bg-white/15" aria-hidden="true" />
        <div className="flex flex-col">
          <span className="text-2xl sm:text-3xl font-semibold tracking-[0.34em] text-[#F4F4F5] leading-none">
            TIDEWATCH
          </span>
          <span className="mt-1.5 text-[10px] font-mono uppercase tracking-[0.2em] text-zinc-400">
            SPATIAL CROWD INTELLIGENCE
          </span>
        </div>
      </div>
    );
  }

  return (
    <div className={`inline-flex items-center gap-2.5 select-none ${className}`}>
      {mark}
      <span className="h-4 w-px bg-white/15" aria-hidden="true" />
      <span className="text-[12px] font-semibold tracking-[0.28em] text-[#F4F4F5] leading-none">
        TIDEWATCH
      </span>
    </div>
  );
}
