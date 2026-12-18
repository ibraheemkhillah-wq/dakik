// The Dakik mark: a "D" whose bowl is a magnifying glass over three rising bars.
// markSVG({ size, tile }) returns SVG markup. tile: 'dark' (navy tile), 'glass' (for dark backgrounds), 'none'.
let seq = 0;
export function markSVG({ size = 64, tile = 'dark', id } = {}) {
  const k = id || 'dk' + (++seq);
  const bg = tile === 'dark' ? `<rect width="64" height="64" rx="16" fill="url(#${k}b)"/>`
    : tile === 'glass' ? `<rect x=".75" y=".75" width="62.5" height="62.5" rx="15.5" fill="#fff" fill-opacity=".07" stroke="#fff" stroke-opacity=".18" stroke-width="1.5"/>` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="${size}" height="${size}" fill="none" role="img" aria-label="Dakik">
<defs>
<linearGradient id="${k}b" x1="0" y1="0" x2="64" y2="64" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#14406C"/><stop offset="1" stop-color="#081B31"/></linearGradient>
<linearGradient id="${k}g" x1="18" y1="14" x2="44" y2="46" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#5FD4C2" stop-opacity=".42"/><stop offset="1" stop-color="#5FD4C2" stop-opacity=".06"/></linearGradient>
<linearGradient id="${k}h" x1="40" y1="43" x2="50" y2="53" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#FFCB63"/><stop offset="1" stop-color="#EE9B1C"/></linearGradient>
</defs>
${bg}
<g transform="translate(-2 -1)">
<path d="M39.7 42.7L49 52" stroke="url(#${k}h)" stroke-width="7" stroke-linecap="round"/>
<path d="M19 14h8a16 16 0 0 1 0 32h-8z" fill="url(#${k}g)" stroke="#fff" stroke-width="5.5" stroke-linejoin="round"/>
<path d="M25 37v-3M29.5 37v-6.5M34 37v-10" stroke="#5FD4C2" stroke-width="3" stroke-linecap="round"/>
<path d="M31.4 20.9a9.5 9.5 0 0 1 4.4 3.7" stroke="#fff" stroke-opacity=".55" stroke-width="2" stroke-linecap="round"/>
</g>
</svg>`;
}
