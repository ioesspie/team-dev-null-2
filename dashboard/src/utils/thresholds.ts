import type { AlertSeverity, RiskLevel } from '../types/contracts';

/**
 * Centralized crowd-safety thresholds in people per square metre (ppl/m²).
 * Never silently reinterpret backend `level` classifications; use these helpers
 * for visual styling, legends, and client-side mock evaluation only.
 */
export const DENSITY_THRESHOLDS = {
  WARNING_MIN: 2.0,
  HIGH_RISK_MIN: 4.0,
  CRITICAL_MIN: 5.0,
  /** Maximum scale cap for color ramp saturation */
  MAX_VISUAL: 6.5,
} as const;

export const RISK_COLORS: Record<
  RiskLevel,
  {
    hex: string;
    bg: string;
    border: string;
    text: string;
    label: string;
    rangeLabel: string;
  }
> = {
  safe: {
    hex: '#06B6D4',
    bg: 'rgba(6, 182, 212, 0.14)',
    border: 'rgba(6, 182, 212, 0.35)',
    text: '#22D3EE',
    label: 'Safe',
    rangeLabel: '< 2.0 ppl/m²',
  },
  warning: {
    hex: '#F59E0B',
    bg: 'rgba(245, 158, 11, 0.14)',
    border: 'rgba(245, 158, 11, 0.38)',
    text: '#FBBF24',
    label: 'Warning',
    rangeLabel: '2.0–4.0 ppl/m²',
  },
  high: {
    hex: '#EF4444',
    bg: 'rgba(239, 68, 68, 0.16)',
    border: 'rgba(239, 68, 68, 0.42)',
    text: '#F87171',
    label: 'High Risk',
    rangeLabel: '4.0–5.0 ppl/m²',
  },
  critical: {
    hex: '#DC2626',
    bg: 'rgba(220, 38, 38, 0.22)',
    border: 'rgba(220, 38, 38, 0.6)',
    text: '#FCA5A5',
    label: 'Critical',
    rangeLabel: '≥ 5.0 ppl/m²',
  },
};

export const SEVERITY_STYLES: Record<
  AlertSeverity,
  { badgeBg: string; badgeText: string; border: string; dot: string }
> = {
  low: {
    badgeBg: 'rgba(6, 182, 212, 0.15)',
    badgeText: '#22D3EE',
    border: 'rgba(6, 182, 212, 0.3)',
    dot: '#06B6D4',
  },
  medium: {
    badgeBg: 'rgba(245, 158, 11, 0.15)',
    badgeText: '#FBBF24',
    border: 'rgba(245, 158, 11, 0.35)',
    dot: '#F59E0B',
  },
  high: {
    badgeBg: 'rgba(239, 68, 68, 0.16)',
    badgeText: '#F87171',
    border: 'rgba(239, 68, 68, 0.42)',
    dot: '#EF4444',
  },
  critical: {
    badgeBg: 'rgba(220, 38, 38, 0.24)',
    badgeText: '#FCA5A5',
    border: 'rgba(220, 38, 38, 0.6)',
    dot: '#DC2626',
  },
};

export function classifyDensity(ppm2: number): RiskLevel {
  if (ppm2 >= DENSITY_THRESHOLDS.CRITICAL_MIN) return 'critical';
  if (ppm2 >= DENSITY_THRESHOLDS.HIGH_RISK_MIN) return 'high';
  if (ppm2 >= DENSITY_THRESHOLDS.WARNING_MIN) return 'warning';
  return 'safe';
}

/**
 * Maps density (ppl/m²) to an RGBA tuple [r, g, b, a] for HTML5 Canvas ImageData rendering.
 * Smooth perceptual ramp aligned strictly to semantic safety bands:
 *   0.0 -> transparent
 *   0.25–1.99 -> Cyan / Emerald (#06B6D4 -> #10B981)
 *   2.0–3.99 -> Amber (#F59E0B)
 *   4.0–4.99 -> Red (#EF4444)
 *   >= 5.0 -> Deep Crimson (#DC2626 / #991B1B)
 */
export function densityToRGBA(ppm2: number): [number, number, number, number] {
  if (!Number.isFinite(ppm2) || ppm2 < 0.08) {
    return [0, 0, 0, 0];
  }

  // Clamp at visual ceiling
  const v = Math.min(ppm2, DENSITY_THRESHOLDS.MAX_VISUAL);

  if (v < 1.0) {
    // Faint teal mist -> Cyan (#06B6D4)
    const f = (v - 0.08) / 0.92;
    return [6, 182, 212, Math.round(28 + f * 96)];
  }
  if (v < 2.0) {
    // Cyan (#06B6D4) -> Emerald-Teal (#10B981)
    const f = v - 1.0;
    const r = Math.round(6 + f * (16 - 6));
    const g = Math.round(182 + f * (185 - 182));
    const b = Math.round(212 + f * (129 - 212));
    return [r, g, b, Math.round(124 + f * 48)];
  }
  if (v < 3.0) {
    // Emerald (#10B981) -> Amber (#F59E0B)
    const f = v - 2.0;
    const r = Math.round(16 + f * (245 - 16));
    const g = Math.round(185 + f * (158 - 185));
    const b = Math.round(129 + f * (11 - 129));
    return [r, g, b, Math.round(172 + f * 32)];
  }
  if (v < 4.0) {
    // Amber (#F59E0B) -> Coral-Red (#F97316 -> #EF4444)
    const f = v - 3.0;
    const r = Math.round(245 + f * (239 - 245));
    const g = Math.round(158 + f * (68 - 158));
    const b = Math.round(11 + f * (68 - 11));
    return [r, g, b, Math.round(204 + f * 24)];
  }
  if (v < 5.0) {
    // Red (#EF4444) -> Deep Crimson (#DC2626)
    const f = v - 4.0;
    const r = Math.round(239 + f * (220 - 239));
    const g = Math.round(68 + f * (38 - 68));
    const b = Math.round(68 + f * (38 - 68));
    return [r, g, b, Math.round(228 + f * 18)];
  }
  // >= 5.0 Critical Crimson glow
  const f = Math.min(1, (v - 5.0) / 1.5);
  const r = Math.round(220 + f * (185 - 220));
  const g = Math.round(38 - f * 22);
  const b = Math.round(38 + f * (48 - 38));
  return [r, g, b, 248];
}
