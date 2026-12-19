const SVG_NS = "http://www.w3.org/2000/svg";
const FILTER_ID = "liquid-refract";
const MAP_SIZE = 192;
const CORNER_RADIUS = 0.34;
const BEZEL_DEPTH = 0.28;

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

const smoothstep = (edge0: number, edge1: number, x: number) => {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
};

/**
 * Generate a rounded-rect convex meniscus displacement map (PNG data URI).
 * Vectors point strictly inward so `feDisplacementMap` magnifies/bends the
 * wallpaper around the curved rim without ever sampling outside the border,
 * keeping the flat interior sharp for widget typography and dot matrices.
 */
function buildMeniscusMapUrl(): string {
  const canvas = document.createElement("canvas");
  canvas.width = MAP_SIZE;
  canvas.height = MAP_SIZE;
  const ctx = canvas.getContext("2d");
  if (!ctx) return "";

  const img = ctx.createImageData(MAP_SIZE, MAP_SIZE);
  const data = img.data;
  const half = 1 - CORNER_RADIUS;
  const magRaw = new Float32Array(MAP_SIZE * MAP_SIZE);
  const nxs = new Float32Array(MAP_SIZE * MAP_SIZE);
  const nys = new Float32Array(MAP_SIZE * MAP_SIZE);
  let maxMag = 0;

  for (let py = 0; py < MAP_SIZE; py++) {
    const v = ((py + 0.5) / MAP_SIZE) * 2 - 1;
    const av = Math.abs(v);
    const qy = av - half;
    const oy = Math.max(qy, 0);

    for (let px = 0; px < MAP_SIZE; px++) {
      const i = py * MAP_SIZE + px;
      const u = ((px + 0.5) / MAP_SIZE) * 2 - 1;
      const au = Math.abs(u);
      const qx = au - half;
      const ox = Math.max(qx, 0);

      const outside = Math.hypot(ox, oy);
      const inside = Math.min(Math.max(qx, qy), 0);
      const depth = -(outside + inside - CORNER_RADIUS);

      if (depth <= 0 || depth >= BEZEL_DEPTH) continue;

      let nx = 0;
      let ny = 0;
      if (outside > 0.0001) {
        nx = (Math.sign(u) * ox) / outside;
        ny = (Math.sign(v) * oy) / outside;
      } else if (qx > qy) {
        nx = Math.sign(u);
      } else {
        ny = Math.sign(v);
      }

      const t = depth / BEZEL_DEPTH;
      // Gentle outer feather keeps the 1px border free of seams; quadratic drop
      // concentrates optical curvature along the bevel and flattens the center.
      const mag = smoothstep(0, 0.035, t) * Math.pow(1 - t, 2.0);
      if (mag > maxMag) maxMag = mag;
      magRaw[i] = mag;
      nxs[i] = nx;
      nys[i] = ny;
    }
  }

  const norm = maxMag > 0 ? 127.5 / maxMag : 0;
  for (let i = 0; i < MAP_SIZE * MAP_SIZE; i++) {
    const o = i * 4;
    const m = magRaw[i] * norm;
    data[o] = Math.round(127.5 - nxs[i] * m);
    data[o + 1] = Math.round(127.5 - nys[i] * m);
    data[o + 2] = 128;
    data[o + 3] = 255;
  }

  ctx.putImageData(img, 0, 0);
  return canvas.toDataURL("image/png");
}

/** Inject the shared `#liquid-refract` SVG backdrop filter once per document. */
export function ensureLiquidRefractFilter(): void {
  if (typeof document === "undefined" || document.getElementById(FILTER_ID)) return;

  const mapUrl = buildMeniscusMapUrl();
  if (!mapUrl) return;

  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("width", "0");
  svg.setAttribute("height", "0");
  svg.setAttribute("aria-hidden", "true");
  svg.style.position = "fixed";
  svg.style.left = "0";
  svg.style.top = "0";
  svg.style.pointerEvents = "none";
  svg.innerHTML = `<filter id="${FILTER_ID}" x="0%" y="0%" width="100%" height="100%" color-interpolation-filters="sRGB">
    <feImage href="${mapUrl}" x="0%" y="0%" width="100%" height="100%" preserveAspectRatio="none" result="lens" />
    <feDisplacementMap in="SourceGraphic" in2="lens" scale="38" xChannelSelector="R" yChannelSelector="G" result="bent" />
  </filter>`;
  document.body?.prepend(svg);
}
