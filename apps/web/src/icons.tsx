/**
 * One icon set for the whole app: 24×24 grid, 1.75 stroke, round joins, currentColor.
 * The markup is fixed text written here (never data), so it may go into innerHTML.
 */
const P = {
  truck: '<path d="M2.5 7h11v8.5h-11z"/><path d="M13.5 10h4l3 3.2v2.3h-7z"/><circle cx="6.5" cy="17" r="1.8"/><circle cx="16.5" cy="17" r="1.8"/>',
  pickup: '<path d="M4 9.5 12 5l8 4.5v9.5H4z"/><path d="M12 9v6M9.5 12.5 12 15l2.5-2.5"/>',
  delivery: '<path d="M4 9.5 12 5l8 4.5v9.5H4z"/><path d="M12 15V9M9.5 11.5 12 9l2.5 2.5"/>',
  building: '<path d="M5 20V5.5h9V20M14 9.5h5V20M3.5 20h17"/><path d="M8 9h3M8 12.5h3M8 16h3M16.5 13h0M16.5 16.5h0"/>',
  fuel: '<path d="M5 20V5.5A1.5 1.5 0 0 1 6.5 4h6A1.5 1.5 0 0 1 14 5.5V20M3.5 20h12"/><path d="M5 10h9"/><path d="M14 8l3 2.5v6.5a1.5 1.5 0 0 0 3 0V9l-2.5-3"/>',
  parking: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M10 16.5v-9h3a2.6 2.6 0 0 1 0 5.2h-3"/>',
  rest: '<path d="M12 4 4 9.5h16z"/><path d="M6 9.5V20M18 9.5V20M3.5 20h17M9 14h6M9 14v6M15 14v6"/>',
  bed: '<path d="M3 18.5V7M3 15h18v3.5M21 15v-2.5a3 3 0 0 0-3-3h-7.5V15"/><circle cx="7" cy="11.5" r="1.8"/>',
  wheel: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="2"/><path d="M12 14v6.5M10 11.4 3.8 9.6M14 11.4l6.2-1.8"/>',
  coffee: '<path d="M5 9.5h11v4.5a5 5 0 0 1-5 5h-1a5 5 0 0 1-5-5z"/><path d="M16 10.5h1.5a2.5 2.5 0 0 1 0 5H16M8.5 3.5v3M12 3.5v3"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  bolt: '<path d="M13 3 5 13.5h6L10 21l8-10.5h-6z"/>',
  traffic: '<rect x="8" y="3" width="8" height="18" rx="3"/><circle cx="12" cy="7.5" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="12" cy="16.5" r="1.3"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4"/>',
  cloud: '<path d="M7 18.5a4.5 4.5 0 0 1-.6-9A6 6 0 0 1 18 10a4.3 4.3 0 0 1-.5 8.5z"/>',
  partly: '<path d="M8.5 6.5V5M4.5 10H3M5.6 7.1l-1-1M13 7l1-1"/><path d="M6.7 11.6A3.5 3.5 0 0 1 12.3 8"/><path d="M9 19.5a3.8 3.8 0 0 1-.4-7.6 5 5 0 0 1 9.6.9 3.4 3.4 0 0 1-.5 6.7z"/>',
  rain: '<path d="M7 15a4.5 4.5 0 0 1-.6-9A6 6 0 0 1 18 6.5 4.3 4.3 0 0 1 17.5 15z"/><path d="M8.5 18 7.5 20.5M12.5 18l-1 2.5M16.5 18l-1 2.5"/>',
  snow: '<path d="M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9"/><path d="M10 4.5 12 6l2-1.5M10 19.5l2-1.5 2 1.5"/>',
  ice: '<path d="M7 13a4.5 4.5 0 0 1-.6-9A6 6 0 0 1 18 4.5 4.3 4.3 0 0 1 17.5 13z"/><path d="M8 16.5v.01M12 16v4M16 16.5v.01M8 20v.01M16 20v.01"/>',
  storm: '<path d="M7 14a4.5 4.5 0 0 1-.6-9A6 6 0 0 1 18 5.5 4.3 4.3 0 0 1 17.5 14H16"/><path d="m12.5 11-3 5h4l-2.5 4.5"/>',
  fog: '<path d="M4 8h16M3 12h18M5 16h14M8 20h8"/>',
  wind: '<path d="M3 9h11a3 3 0 1 0-3-3M3 13h15a3 3 0 1 1-3 3M3 17h7"/>',
  satellite: '<path d="M13 7.5 16.5 4 20 7.5 16.5 11z"/><path d="M4 16.5 7.5 13 11 16.5 7.5 20z"/><path d="m9.5 10.5 4 4M11.5 8.5l4 4-3 3-4-4z"/><path d="M17 15.5a3 3 0 0 1-1.5 2.6M19.5 15.5a5.5 5.5 0 0 1-3 4.9"/>',
  map: '<path d="M9 4 3.5 6.3v13.2L9 17.2l6 2.3 5.5-2.3V4L15 6.3z"/><path d="M9 4v13.2M15 6.3v13.2"/>',
  layers: '<path d="m12 4 9 4.5-9 4.5-9-4.5z"/><path d="m3 12.5 9 4.5 9-4.5M3 16.5l9 4.5 9-4.5"/>',
  locate: '<circle cx="12" cy="12" r="6.5"/><circle cx="12" cy="12" r="2"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3"/>',
  fit: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/><path d="M8 14.5 11 10l2.5 3 2.5-3.5"/>',
  swap: '<path d="M8 20V5M4.5 8.5 8 5l3.5 3.5M16 4v15M12.5 15.5 16 19l3.5-3.5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  close: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
  trash: '<path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13M10.5 11v5M13.5 11v5"/>',
  save: '<path d="M6.5 3.5h11v17l-5.5-4-5.5 4z"/>',
  check: '<path d="M5 12.5 9.5 17 19 7.5"/>',
  copy: '<rect x="8.5" y="8.5" width="11" height="11" rx="2"/><path d="M15.5 8.5V5.5a1.5 1.5 0 0 0-1.5-1.5H6A1.5 1.5 0 0 0 4.5 5.5V14A1.5 1.5 0 0 0 6 15.5h2.5"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  message: '<path d="M4 5.5h16v11H9.5L5 20v-3.5H4z"/><path d="M8 9.5h8M8 12.5h5"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.5 5.5l1.7 1.7M16.8 16.8l1.7 1.7M5.5 18.5l1.7-1.7M16.8 7.2l1.7-1.7"/>',
  retry: '<path d="M19.5 11.5A7.5 7.5 0 1 1 17 6"/><path d="M19.5 3.5V8H15"/>',
  play: '<path d="M7.5 5v14l11-7z"/>',
  pause: '<path d="M8 5v14M16 5v14"/>',
  chevron: '<path d="m9 6 6 6-6 6"/>',
  chevronDown: '<path d="m6 9 6 6 6-6"/>',
  back: '<path d="m15 6-6 6 6 6"/>',
  panel: '<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="M9.5 4.5v15"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/>',
  pin: '<path d="M12 21s7-6.2 7-11.5a7 7 0 0 0-14 0C5 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.4"/>',
  target: '<circle cx="12" cy="12" r="7"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/><circle cx="12" cy="12" r="1.5"/>',
  warn: '<path d="M12 4 2.5 20h19z"/><path d="M12 10v4.5M12 17.3v.01"/>',
  info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5.5M12 7.8v.01"/>',
  shower: '<path d="M5 20V7a3 3 0 0 1 6 0M8.5 9.5h6"/><path d="M11 13v.01M14 13v.01M17 13v.01M12.5 16v.01M15.5 16v.01"/>',
  offline: '<path d="M3 3l18 18"/><path d="M8.5 16.5a5 5 0 0 1 7 0M5 13a10 10 0 0 1 4.5-2.5M19 13a10 10 0 0 0-3-2M2 9.5a15 15 0 0 1 4-2.5M22 9.5A15 15 0 0 0 10.5 6"/><path d="M12 20v.01"/>',
  route: '<circle cx="6" cy="18" r="2"/><circle cx="18" cy="6" r="2"/><path d="M8 18h7.5a3.5 3.5 0 0 0 0-7h-7a3.5 3.5 0 0 1 0-7H16"/>',
} as const;

export type IconName = keyof typeof P;

/** For map markers / tooltips built as strings (MapLibre DOM). */
export function iconSvg(name: IconName, cls = 'ic'): string {
  return `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true">${P[name]}</svg>`;
}

/** Inline icon. Decorative by default: the button or text next to it carries the meaning. */
export function Icon({ name, className }: { name: IconName; className?: string }) {
  return <svg className={className ? `ic ${className}` : 'ic'} viewBox="0 0 24 24" aria-hidden="true" dangerouslySetInnerHTML={{ __html: P[name] }} />;
}
