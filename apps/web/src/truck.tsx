/**
 * One original long-nose tractor with a 53' dry van, drawn here (no brand, no logo).
 * Side view for the panel (loading, trip bar, save), top view for the map.
 * Colours come from CSS: the cab uses the accent, the trailer a light neutral.
 */

/** Side view, facing right. Wheels are <g class="wh"> so CSS can spin them while loading. */
export function TruckSide({ className }: { className?: string }) {
  return (
    <svg className={`truckSide ${className ?? ''}`} viewBox="0 0 132 40" aria-hidden="true">
      {/* trailer */}
      <rect className="tTrailer" x="2" y="5" width="74" height="24" rx="1.5" />
      <path className="tLine" d="M8 9.5h62M8 24.5h62" />
      <rect className="tDark" x="62" y="29" width="12" height="2.2" />
      {/* fifth wheel + frame */}
      <rect className="tDark" x="76" y="27.5" width="44" height="3" rx="1" />
      {/* sleeper + cab + hood */}
      <path className="tCab" d="M80 27.5V11.5a2 2 0 0 1 2-2h10.5l2-4.5h7.5a2 2 0 0 1 2 1.8l1.2 9.2h10.3a3 3 0 0 1 2.9 2.3l1.6 6.6v2.6z" />
      <path className="tGlass" d="M96.5 7.5h5.2l1 8h-8.3z" />
      <path className="tDark" d="M119 21.5h4.5v4h-4.5z" />
      <rect className="tStack" x="91" y="1" width="1.8" height="10" rx=".9" />
      <rect className="tLamp" x="125" y="21.5" width="2.5" height="2.2" rx=".6" />
      {/* wheels */}
      {[14, 24, 86, 96, 116].map((x) => (
        <g className="wh" key={x} transform={`translate(${x} 32)`}>
          <circle className="tTire" r="5.2" />
          <circle className="tHub" r="2" />
          <path className="tSpoke" d="M0-2v4M-2 0h4" />
        </g>
      ))}
    </svg>
  );
}

/** Top view for the map, nose up (rotated by the road bearing). 18×46 px. Fixed markup. */
export const TRUCK_TOP_SVG =
  '<svg class="truckTop" viewBox="0 0 18 46" aria-hidden="true">'
  + '<rect class="tTrailer" x="2" y="14" width="14" height="31" rx="1.5"/>'
  + '<path class="tLine" d="M5 18v23M13 18v23"/>'
  + '<path class="tCab" d="M3.5 13.5V6.5Q3.5 1 9 1t5.5 5.5v7z"/>'
  + '<path class="tGlass" d="M5 6.5h8L12 9H6z"/>'
  + '</svg>';

/** Bearing (degrees, 0 = north, clockwise) from a to b, both [lat, lon]. */
export function bearing(a: [number, number], b: [number, number]): number {
  const r = Math.PI / 180;
  const y = Math.sin((b[1] - a[1]) * r) * Math.cos(b[0] * r);
  const x = Math.cos(a[0] * r) * Math.sin(b[0] * r) - Math.sin(a[0] * r) * Math.cos(b[0] * r) * Math.cos((b[1] - a[1]) * r);
  return (Math.atan2(y, x) / r + 360) % 360;
}

/** Shortest turn from `from` to `to`, eased by k (0..1): no 350° spins at north. */
export function turnToward(from: number, to: number, k: number): number {
  const d = ((to - from + 540) % 360) - 180;
  return (from + d * k + 360) % 360;
}

export const reducedMotion = () => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
