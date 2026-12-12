export interface ViewportCamera {
  /** Screen X offset of grid origin (0,0) in CSS px */
  panX: number;
  /** Screen Y offset of grid origin (0,0) in CSS px */
  panY: number;
  /** Zoom scale in CSS pixels per grid cell */
  scale: number;
}

export const MIN_ZOOM_SCALE = 1.2;
export const MAX_ZOOM_SCALE = 28;

/**
 * Authoritative coordinate conversion: grid-cell coordinates -> viewport CSS pixels.
 * X increases right, Y increases downward.
 */
export function gridToScreen(
  gx: number,
  gy: number,
  camera: ViewportCamera,
): { x: number; y: number } {
  return {
    x: gx * camera.scale + camera.panX,
    y: gy * camera.scale + camera.panY,
  };
}

/**
 * Authoritative coordinate conversion: viewport CSS pixels -> grid-cell coordinates.
 */
export function screenToGrid(
  sx: number,
  sy: number,
  camera: ViewportCamera,
): { x: number; y: number } {
  return {
    x: (sx - camera.panX) / camera.scale,
    y: (sy - camera.panY) / camera.scale,
  };
}

/**
 * Computes a fitted camera centering any dynamic venue (width x height cells) inside the viewport.
 * Never hardcodes venue dimensions.
 */
export function computeFitCamera(
  venueWidth: number,
  venueHeight: number,
  viewportWidth: number,
  viewportHeight: number,
  paddingPx = 44,
): ViewportCamera {
  const usableW = Math.max(100, viewportWidth - paddingPx * 2);
  const usableH = Math.max(100, viewportHeight - paddingPx * 2);
  const scale = Math.max(
    MIN_ZOOM_SCALE,
    Math.min(MAX_ZOOM_SCALE, Math.min(usableW / venueWidth, usableH / venueHeight)),
  );
  const panX = (viewportWidth - venueWidth * scale) / 2;
  const panY = (viewportHeight - venueHeight * scale) / 2;
  return { panX, panY, scale };
}

/**
 * Zooms smoothly toward a specific screen point (cursor or viewport center).
 */
export function zoomCameraAt(
  camera: ViewportCamera,
  screenX: number,
  screenY: number,
  factor: number,
): ViewportCamera {
  const nextScale = Math.max(MIN_ZOOM_SCALE, Math.min(MAX_ZOOM_SCALE, camera.scale * factor));
  const worldX = (screenX - camera.panX) / camera.scale;
  const worldY = (screenY - camera.panY) / camera.scale;
  return {
    scale: nextScale,
    panX: screenX - worldX * nextScale,
    panY: screenY - worldY * nextScale,
  };
}

/**
 * Centers the viewport on a target grid-cell coordinate (used when clicking an alert or zone).
 */
export function focusCameraOnGrid(
  camera: ViewportCamera,
  gx: number,
  gy: number,
  viewportWidth: number,
  viewportHeight: number,
  minScale?: number,
): ViewportCamera {
  const scale = minScale ? Math.max(camera.scale, Math.min(MAX_ZOOM_SCALE, minScale)) : camera.scale;
  return {
    scale,
    panX: viewportWidth / 2 - gx * scale,
    panY: viewportHeight / 2 - gy * scale,
  };
}
