/**
 * Loading the Google Maps JavaScript API, shared by every map on the site.
 *
 * Uses the SEPARATE browser key: referrer-restricted and limited to Maps JS
 * alone, so it can draw maps but cannot call Places or Routes or spend money.
 * That is the one documented exception to CLAUDE.md rule 3 (PRD D-25).
 */

export const MAPS_KEY = import.meta.env.VITE_GOOGLE_MAPS_BROWSER_KEY as string | undefined;

/** Dark style, so the map doesn't glare against #07090f. */
export const DARK_STYLE = [
  // Dark enough not to glare beside the app, light enough to still read as a
  // map: roads and place labels stay visible, because a route drawn over a
  // featureless void tells a supervisor nothing about where it goes.
  { elementType: "geometry", stylers: [{ color: "#131826" }] },
  { elementType: "labels.text.fill", stylers: [{ color: "#94a0b8" }] },
  { elementType: "labels.text.stroke", stylers: [{ color: "#07090f" }] },
  { featureType: "administrative", elementType: "geometry.stroke", stylers: [{ color: "#2a3448" }] },
  { featureType: "landscape", elementType: "geometry", stylers: [{ color: "#0f131c" }] },
  { featureType: "road", elementType: "geometry", stylers: [{ color: "#242c3d" }] },
  { featureType: "road.highway", elementType: "geometry", stylers: [{ color: "#33405a" }] },
  { featureType: "road.highway", elementType: "labels.text.fill", stylers: [{ color: "#aab6cc" }] },
  { featureType: "road.local", elementType: "labels", stylers: [{ visibility: "off" }] },
  { featureType: "water", elementType: "geometry", stylers: [{ color: "#0a1320" }] },
  { featureType: "poi", stylers: [{ visibility: "off" }] },
  { featureType: "transit", stylers: [{ visibility: "off" }] },
];

let loader: Promise<void> | null = null;

/**
 * Load the Maps JS API once.
 *
 * `loading=async` is what Google asks for, but it changes the contract:
 * script.onload fires before `google.maps` is populated, so waiting on onload
 * gives you a script that has loaded and an API that is not there yet. The
 * documented answer is a callback parameter, which is what this uses.
 *
 * The cached promise is cleared on failure — otherwise one transient network
 * error would poison every later mount for the life of the page, and the map
 * would claim to be unconfigured when it was merely unlucky.
 */
export function loadMaps(): Promise<void> {
  if (!MAPS_KEY) return Promise.reject(new Error("no key"));
  if (loader) return loader;

  loader = new Promise<void>((resolve, reject) => {
    const callbackName = "__humbleDriveMapsReady";
    // deno-lint-ignore no-explicit-any
    (window as any)[callbackName] = () => resolve();

    const script = document.createElement("script");
    script.src =
      `https://maps.googleapis.com/maps/api/js?key=${MAPS_KEY}&libraries=geometry&loading=async&callback=${callbackName}`;
    script.async = true;
    script.onerror = () => reject(new Error("maps failed to load"));
    document.head.appendChild(script);
  }).catch((err) => {
    loader = null;
    throw err;
  });

  return loader;
}


/** Colours drawn by the Maps API, which takes hex rather than CSS variables.
 *  Kept here, beside DARK_STYLE, so no component carries a literal hex. All
 *  three are theme tokens: brand-2, gold and bg. */
export const MAP_COLORS = {
  trail: "#5b7cc4",
  marker: "#f5c451",
  markerStroke: "#07090f",
} as const;

/**
 * Style for the Live tracker, where the supervisor zooms right in to see which
 * building or gate the tracker is at. DARK_STYLE is tuned for a whole route at
 * city zoom and is too low-contrast up close: side streets vanish and building
 * names are hidden. This keeps the dark look but lifts roads, buildings and
 * labels a few steps, and shows the place names that locate a point on a
 * campus or street. Every shade is a step on the theme's own blue-grey ramp.
 */
export const LIVE_STYLE = [
  { elementType: "geometry", stylers: [{ color: "#1a2131" }] },
  { elementType: "labels.text.fill", stylers: [{ color: "#c3ccdc" }] },
  { elementType: "labels.text.stroke", stylers: [{ color: "#0f131c" }, { weight: 3 }] },
  { featureType: "administrative", elementType: "geometry.stroke", stylers: [{ color: "#3a4762" }] },
  { featureType: "landscape.natural", elementType: "geometry", stylers: [{ color: "#171e2c" }] },
  { featureType: "landscape.man_made", elementType: "geometry.fill", stylers: [{ color: "#232c40" }] },
  { featureType: "landscape.man_made", elementType: "geometry.stroke", stylers: [{ color: "#34405a" }] },
  { featureType: "poi", elementType: "geometry", stylers: [{ color: "#1e2738" }] },
  { featureType: "poi", elementType: "labels.icon", stylers: [{ visibility: "off" }] },
  { featureType: "poi", elementType: "labels.text.fill", stylers: [{ color: "#a9b4c8" }] },
  { featureType: "poi.business", stylers: [{ visibility: "off" }] },
  { featureType: "road", elementType: "geometry.fill", stylers: [{ color: "#3a4762" }] },
  { featureType: "road", elementType: "geometry.stroke", stylers: [{ color: "#141a27" }] },
  { featureType: "road.arterial", elementType: "geometry.fill", stylers: [{ color: "#4a5a7c" }] },
  { featureType: "road.highway", elementType: "geometry.fill", stylers: [{ color: "#5b7cc4" }] },
  { featureType: "road.highway", elementType: "geometry.stroke", stylers: [{ color: "#24314f" }] },
  { featureType: "road", elementType: "labels.text.fill", stylers: [{ color: "#dfe5f0" }] },
  { featureType: "transit", stylers: [{ visibility: "off" }] },
  { featureType: "water", elementType: "geometry", stylers: [{ color: "#0d2036" }] },
  { featureType: "water", elementType: "labels.text.fill", stylers: [{ color: "#5b7cc4" }] },
];

/** Live tracker overlay colours: the accuracy circle is the gold marker
 *  colour at low opacity, so it reads as "somewhere in here". */
export const LIVE_COLORS = {
  accuracy: "#f5c451",
  /** Shown while tiles load; matches LIVE_STYLE's base geometry. */
  background: "#1a2131",
} as const;

/** Trip monitoring map colours, all theme tokens: brand for the planned
 *  route, gold for the driver's cleaned path, positive for the origin,
 *  muted-text for planned stops, bg for marker outlines. */
export const MONITOR_COLORS = {
  route: "#4263a6",
  path: "#f5c451",
  origin: "#6fb28a",
  stop: "#94a0b8",
  destination: "#f5c451",
  stroke: "#07090f",
} as const;
