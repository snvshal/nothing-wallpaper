export const DEFAULT_WALLPAPER_URL = "/background.png";
export const DEFAULT_LIGHT_WALLPAPER_URL = "/background-light.png";

/**
 * Standard Nothing OS Dot Matrix Grid Tokens (SVG coordinate space based on 140-width baseline)
 */
export const MATRIX_VIEWBOX_WIDTH = 140;
export const MATRIX_DOT_RADIUS = 1.8;

export interface MatrixGrid {
  origin: number;
  spacing: number;
  width: number;
  height: number;
}

/**
 * Compute uniform-pitch dot coordinates whose outermost dot edges sit flush
 * with the SVG viewBox bounds (aligned to DraggableWidget's 1u card padding).
 */
export function matrixGrid(
  cols: number,
  rows: number,
  width: number = MATRIX_VIEWBOX_WIDTH,
): MatrixGrid {
  const origin = MATRIX_DOT_RADIUS;
  const spacing = (width - origin * 2) / (cols - 1);
  return {
    origin,
    spacing,
    width,
    height: origin * 2 + (rows - 1) * spacing,
  };
}
