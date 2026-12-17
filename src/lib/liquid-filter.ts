const SVG_NS = "http://www.w3.org/2000/svg";

/** Inject the shared `#liquid-refract` SVG backdrop filter once per document. */
export function ensureLiquidRefractFilter(): void {
  if (typeof document === "undefined" || document.getElementById("liquid-refract")) return;
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("width", "0");
  svg.setAttribute("height", "0");
  svg.setAttribute("aria-hidden", "true");
  svg.style.position = "absolute";
  svg.innerHTML = `<filter id="liquid-refract" x="-8%" y="-8%" width="116%" height="116%" color-interpolation-filters="sRGB">
    <feTurbulence type="fractalNoise" baseFrequency="0.006 0.009" numOctaves="2" seed="4" stitchTiles="stitch" result="ripple" />
    <feGaussianBlur in="ripple" stdDeviation="2" result="smooth" />
    <feDisplacementMap in="SourceGraphic" in2="smooth" scale="16" xChannelSelector="R" yChannelSelector="G" />
  </filter>`;
  document.body?.prepend(svg);
}
