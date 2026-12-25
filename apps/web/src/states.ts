/** Label anchor for every state: a visually central point inside it (not the geometric centroid). */
export const STATE_LABELS: [code: string, name: string, lat: number, lon: number][] = [
  ['AL', 'Alabama', 32.8, -86.8], ['AK', 'Alaska', 64.0, -152.0], ['AZ', 'Arizona', 34.3, -111.7],
  ['AR', 'Arkansas', 34.9, -92.4], ['CA', 'California', 37.2, -119.6], ['CO', 'Colorado', 39.0, -105.5],
  ['CT', 'Connecticut', 41.6, -72.7], ['DE', 'Delaware', 39.0, -75.5], ['FL', 'Florida', 28.4, -81.7],
  ['GA', 'Georgia', 32.7, -83.4], ['HI', 'Hawaii', 20.8, -156.3], ['ID', 'Idaho', 44.2, -114.6],
  ['IL', 'Illinois', 40.2, -89.4], ['IN', 'Indiana', 39.8, -86.1], ['IA', 'Iowa', 42.0, -93.5],
  ['KS', 'Kansas', 38.5, -98.4], ['KY', 'Kentucky', 37.5, -85.3], ['LA', 'Louisiana', 31.0, -92.4],
  ['ME', 'Maine', 45.3, -69.2], ['MD', 'Maryland', 39.1, -76.8], ['MA', 'Massachusetts', 42.3, -71.8],
  ['MI', 'Michigan', 43.6, -84.7], ['MN', 'Minnesota', 46.3, -94.3], ['MS', 'Mississippi', 32.7, -89.7],
  ['MO', 'Missouri', 38.4, -92.5], ['MT', 'Montana', 47.0, -109.6], ['NE', 'Nebraska', 41.5, -99.8],
  ['NV', 'Nevada', 39.3, -116.6], ['NH', 'New Hampshire', 43.7, -71.6], ['NJ', 'New Jersey', 40.1, -74.5],
  ['NM', 'New Mexico', 34.4, -106.1], ['NY', 'New York', 42.9, -75.5], ['NC', 'North Carolina', 35.5, -79.4],
  ['ND', 'North Dakota', 47.5, -100.5], ['OH', 'Ohio', 40.3, -82.8], ['OK', 'Oklahoma', 35.6, -97.5],
  ['OR', 'Oregon', 43.9, -120.6], ['PA', 'Pennsylvania', 40.9, -77.8], ['RI', 'Rhode Island', 41.7, -71.5],
  ['SC', 'South Carolina', 33.9, -80.9], ['SD', 'South Dakota', 44.4, -100.2], ['TN', 'Tennessee', 35.8, -86.4],
  ['TX', 'Texas', 31.3, -99.3], ['UT', 'Utah', 39.3, -111.7], ['VT', 'Vermont', 44.0, -72.7],
  ['VA', 'Virginia', 37.5, -78.8], ['WA', 'Washington', 47.4, -120.5], ['WV', 'West Virginia', 38.6, -80.6],
  ['WI', 'Wisconsin', 44.6, -89.9], ['WY', 'Wyoming', 43.0, -107.5],
];

/** Small north-eastern states: only the abbreviation until zoomed in, so they do not pile up. */
export const SMALL_STATES = new Set(['CT', 'DE', 'MD', 'MA', 'NH', 'NJ', 'RI', 'VT']);

/** Big freight hubs shown on the zoomed-out map (where the detailed map labels are hidden). [name, lat, lon] */
/**
 * Cities labelled on the zoomed-out map, biggest first (earlier ones win when labels collide).
 * rank 0-1: always shown; 2: from zoom ~4.6; 3: from zoom ~5.2. Freight towns are ranked up.
 */
export const HUB_CITIES: [string, number, number, number][] = [
  ['New York', 40.71, -74.01, 0], ['Los Angeles', 34.05, -118.24, 0], ['Chicago', 41.88, -87.63, 0], ['Houston', 29.76, -95.37, 0],
  ['Dallas', 32.78, -96.8, 0], ['Atlanta', 33.75, -84.39, 0], ['Phoenix', 33.45, -112.07, 0], ['Las Vegas', 36.17, -115.14, 0],
  ['Salt Lake City', 40.76, -111.89, 0], ['Denver', 39.74, -104.99, 0], ['Seattle', 47.61, -122.33, 0], ['Miami', 25.76, -80.19, 0],
  ['San Francisco', 37.77, -122.42, 0], ['Philadelphia', 39.95, -75.17, 1], ['Washington', 38.91, -77.04, 1], ['Boston', 42.36, -71.06, 1],
  ['Detroit', 42.33, -83.05, 1], ['Minneapolis', 44.98, -93.27, 1], ['St. Louis', 38.63, -90.2, 1], ['Kansas City', 39.1, -94.58, 1],
  ['Memphis', 35.15, -90.05, 1], ['Nashville', 36.16, -86.78, 1], ['Charlotte', 35.23, -80.84, 1], ['Indianapolis', 39.77, -86.16, 1],
  ['San Antonio', 29.42, -98.49, 1], ['El Paso', 31.76, -106.49, 1], ['Albuquerque', 35.08, -106.65, 1], ['Oklahoma City', 35.47, -97.52, 1],
  ['New Orleans', 29.95, -90.07, 1], ['Jacksonville', 30.33, -81.66, 1], ['Portland', 45.52, -122.68, 1], ['Boise', 43.62, -116.2, 1],
  ['Lewiston', 46.42, -117.02, 1], ['Billings', 45.78, -108.5, 1], ['Omaha', 41.26, -95.93, 1], ['Laredo', 27.51, -99.51, 1],
  ['Sacramento', 38.58, -121.49, 1], ['Columbus', 39.96, -83.0, 1], ['Pittsburgh', 40.44, -79.99, 1], ['Fargo', 46.88, -96.79, 1],
  ['Spokane', 47.66, -117.43, 2], ['Reno', 39.53, -119.81, 2], ['Tucson', 32.22, -110.97, 2], ['Amarillo', 35.22, -101.83, 2],
  ['Tulsa', 36.15, -95.99, 2], ['Little Rock', 34.75, -92.29, 2], ['Birmingham', 33.52, -86.8, 2], ['Louisville', 38.25, -85.76, 2],
  ['Cleveland', 41.5, -81.69, 2], ['Buffalo', 42.89, -78.88, 2], ['Richmond', 37.54, -77.44, 2], ['Tampa', 27.95, -82.46, 2],
  ['Orlando', 28.54, -81.38, 2], ['Fresno', 36.74, -119.79, 2], ['San Diego', 32.72, -117.16, 2], ['Austin', 30.27, -97.74, 2],
  ['Cheyenne', 41.14, -104.82, 2], ['Rapid City', 44.08, -103.23, 2], ['Wichita', 37.69, -97.34, 2], ['Des Moines', 41.59, -93.62, 2],
  ['Milwaukee', 43.04, -87.91, 2], ['Cincinnati', 39.1, -84.51, 2], ['Raleigh', 35.78, -78.64, 2], ['Savannah', 32.08, -81.09, 2],
  ['Flagstaff', 35.2, -111.65, 3], ['Kingman', 35.19, -114.05, 3], ['Barstow', 34.9, -117.02, 3], ['Ontario', 34.06, -117.65, 3],
  ['Bakersfield', 35.37, -119.02, 3], ['Medford', 42.33, -122.87, 3], ['Missoula', 46.87, -113.99, 3], ['Pocatello', 42.87, -112.45, 3],
  ['Twin Falls', 42.56, -114.46, 3], ['Elko', 40.83, -115.76, 3], ['Grand Junction', 39.06, -108.55, 3], ['Lubbock', 33.58, -101.86, 3],
  ['Midland', 31.99, -102.08, 3], ['Shreveport', 32.53, -93.75, 3], ['Jackson', 32.3, -90.18, 3], ['Knoxville', 35.96, -83.92, 3],
  ['Chattanooga', 35.05, -85.31, 3], ['Sioux Falls', 43.55, -96.73, 3], ['Bismarck', 46.81, -100.78, 3], ['Great Falls', 47.5, -111.3, 3],
  ['Yakima', 46.6, -120.51, 3], ['Pendleton', 45.67, -118.79, 3], ['St. George', 37.1, -113.58, 3], ['Corpus Christi', 27.8, -97.4, 3],
];

/** Main time zone of each lower-48 state (split states: the zone most of the state uses). */
const ZONE: Record<string, 'pt' | 'mt' | 'ct' | 'et'> = {
  WA: 'pt', OR: 'pt', CA: 'pt', NV: 'pt',
  ID: 'mt', MT: 'mt', WY: 'mt', UT: 'mt', CO: 'mt', AZ: 'mt', NM: 'mt',
  ND: 'ct', SD: 'ct', NE: 'ct', KS: 'ct', OK: 'ct', TX: 'ct', MN: 'ct', IA: 'ct', MO: 'ct', AR: 'ct', LA: 'ct',
  WI: 'ct', IL: 'ct', MS: 'ct', AL: 'ct', TN: 'ct',
  MI: 'et', IN: 'et', OH: 'et', KY: 'et', GA: 'et', FL: 'et', SC: 'et', NC: 'et', VA: 'et', WV: 'et', MD: 'et', DE: 'et',
  PA: 'et', NJ: 'et', NY: 'et', CT: 'et', RI: 'et', MA: 'et', VT: 'et', NH: 'et', ME: 'et',
};

/** Guess the time zone of a place from the state in its name ("Atlanta, Georgia" / "Laredo, TX"). */
export function zoneOfPlace(label: string): 'pt' | 'mt' | 'ct' | 'et' | null {
  const parts = label.split(',').map((x) => x.trim()).reverse();
  for (const part of parts) {
    for (const [code, name] of STATE_LABELS) {
      if (part === code || part.toLowerCase() === name.toLowerCase()) return ZONE[code] ?? null;
    }
  }
  return null;
}
