/**
 * Security headers: one list for the local server (vite preview) and for Vercel (vercel.json,
 * kept identical by a test). The CSP allows scripts only from this site, and network access only to
 * the services the app really uses.
 */

/** Map tiles, routing, address search, weather, truck stops. */
export const CONNECT_HOSTS = [
  'https://tiles.openfreemap.org', // street map (vector tiles, style, fonts)
  'https://tiles.maps.eox.at', // satellite base: Sentinel-2 cloudless (CC BY 4.0)
  'https://basemap.nationalmap.gov', // satellite detail: USGS imagery (US public domain)
  'https://api.maptiler.com', // satellite: MapTiler, only used when a key is set
  'https://server.arcgisonline.com', // backup street map if OpenFreeMap is down
  'https://router.project-osrm.org', // routes: browser fallback when /api/route is missing
  'https://nominatim.openstreetmap.org', // address search
  'https://photon.komoot.io', // place search
  'https://geocoding-api.open-meteo.com', // city search backup
  'https://api.open-meteo.com', // weather
  'https://api.weather.gov', // weather alerts
  'https://overpass-api.de', 'https://maps.mail.ru', // truck stops (OpenStreetMap)
];

export const IMG_HOSTS = ['https://tiles.openfreemap.org', 'https://tiles.maps.eox.at', 'https://basemap.nationalmap.gov', 'https://api.maptiler.com', 'https://server.arcgisonline.com'];

export const CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'", // WebAssembly only: the on-device text reader (OCR, PDF images). Never 'unsafe-eval'.
  "style-src 'self'",
  `img-src 'self' data: blob: ${IMG_HOSTS.join(' ')}`,
  `connect-src 'self' ${CONNECT_HOSTS.join(' ')}`,
  "worker-src 'self' blob:",
  "font-src 'self'",
  "manifest-src 'self'",
  "media-src 'none'",
  "object-src 'none'",
  "frame-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

/** Headers for every response. HSTS is added only on HTTPS hosting (see HTTPS_ONLY). */
export const SECURITY_HEADERS = {
  'Content-Security-Policy': CSP,
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'geolocation=(self), microphone=(), camera=(), payment=(), usb=(), serial=(), bluetooth=(), hid=(), midi=(), interest-cohort=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
};

/** Only over HTTPS (Vercel): browsers then refuse plain HTTP to the site for a year. No preload. */
export const HTTPS_ONLY = {
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
};
