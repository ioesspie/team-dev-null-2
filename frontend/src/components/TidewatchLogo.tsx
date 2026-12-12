interface LogoProps {
  className?: string;
}

/**
 * TIDEWATCH precision schematic emblem:
 * Architectural framing brackets enclosing twin crowd-flow wave contours & focal beacon.
 */
export function TidewatchLogo({ className = 'w-5 h-5' }: LogoProps) {
  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-label="TIDEWATCH logo"
    >
      {/* Outer CAD corner brackets */}
      <path
        d="M3 9V4.5C3 3.67 3.67 3 4.5 3H9M23 3H27.5C28.33 3 29 3.67 29 4.5V9M29 23V27.5C29 28.33 28.33 29 27.5 29H23M9 29H4.5C3.67 29 3 28.33 3 27.5V23"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="square"
        opacity="0.55"
      />
      {/* Precision radar / sightline ring */}
      <circle cx="16" cy="16" r="9.5" stroke="currentColor" strokeWidth="1.1" opacity="0.28" />
      {/* Twin schematic crowd-tide contours */}
      <path
        d="M6.5 14.5C9.5 11 12.5 11 16 14.5C19.5 18 22.5 18 25.5 14.5"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <path
        d="M6.5 19.5C9.5 16.5 12.5 16.5 16 19.5C19.5 22.5 22.5 22.5 25.5 19.5"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        opacity="0.6"
      />
      {/* Focal watchpoint node */}
      <circle cx="16" cy="9.5" r="1.8" fill="currentColor" />
    </svg>
  );
}
