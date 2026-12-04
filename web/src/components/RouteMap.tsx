import { useEffect, useRef, useState } from "react";
import { strings } from "../strings";
import { Card } from "./ui";
import { MAPS_KEY as KEY, DARK_STYLE, loadMaps } from "../lib/maps";

/**
 * The route map.
 *
 * Uses the Maps JavaScript API with a SEPARATE browser key — referrer-restricted
 * and restricted to Maps JS alone, so it cannot call Places or Routes and
 * cannot spend money. That is the one documented exception to CLAUDE.md rule 3
 * (PRD D-25).
 *
 * When the key is absent the component says so plainly instead of rendering a
 * broken grey box. Everything the map conveys is also present as text beside
 * it, which the UI standards require anyway — so a missing key degrades the
 * screen rather than breaking it.
 *
 * Optional interactivity (used by the planning wizard to drop start/end pins):
 * `onMapClick` reports a clicked point, `onMarkerDrag` makes the origin and
 * destination markers draggable and reports where they were dropped. Without
 * those props the map behaves exactly as a read-only route map.
 */

export interface MapMarker {
  lat: number;
  lng: number;
  label: string;
  kind: "origin" | "destination" | "stop";
}

export interface LatLngPoint {
  lat: number;
  lng: number;
}

/** India, roughly centred — runs are India-only (ticket 4). */
const DEFAULT_CENTER = { lat: 22.5, lng: 79 };
const DEFAULT_ZOOM = 5;

export function RouteMap({
  polylines,
  markers,
  className = "",
  onMapClick,
  onMarkerDrag,
}: {
  /** Selected route last, so it draws on top. */
  polylines: Array<{ encoded: string; selected: boolean }>;
  markers: MapMarker[];
  className?: string;
  /** When set, clicking the map reports the clicked point. */
  onMapClick?: (point: LatLngPoint) => void;
  /** When set, origin and destination markers are draggable. */
  onMarkerDrag?: (kind: "origin" | "destination", point: LatLngPoint) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(!KEY);
  // deno-lint-ignore no-explicit-any
  const mapRef = useRef<any>(null);
  // deno-lint-ignore no-explicit-any
  const overlaysRef = useRef<any[]>([]);
  const [ready, setReady] = useState(false);

  // Callbacks in refs so the map's listeners never see a stale closure.
  const clickRef = useRef(onMapClick);
  const dragRef = useRef(onMarkerDrag);
  clickRef.current = onMapClick;
  dragRef.current = onMarkerDrag;
  const interactive = Boolean(onMapClick || onMarkerDrag);

  // Create the map once.
  useEffect(() => {
    if (!KEY || !ref.current) return;
    let cancelled = false;

    loadMaps()
      .then(() => {
        if (cancelled || !ref.current) return;
        // deno-lint-ignore no-explicit-any
        const g = (window as any).google;
        const map = new g.maps.Map(ref.current, {
          // colorScheme is the current way to get a dark map (Maps JS 3.60+)
          // and it works on both the raster and vector renderers. The JSON
          // `styles` array below only applies to raster maps, and is silently
          // ignored on vector ones — which is why the map came back light
          // despite the styles being correct.
          colorScheme: "DARK",
          styles: DARK_STYLE,
          disableDefaultUI: true,
          zoomControl: true,
          center: DEFAULT_CENTER,
          zoom: DEFAULT_ZOOM,
          clickableIcons: false,
        });
        // deno-lint-ignore no-explicit-any
        map.addListener("click", (e: any) => {
          if (!clickRef.current || !e?.latLng) return;
          clickRef.current({ lat: e.latLng.lat(), lng: e.latLng.lng() });
        });
        mapRef.current = map;
        setReady(true);
      })
      .catch(() => !cancelled && setFailed(true));

    return () => {
      cancelled = true;
      for (const o of overlaysRef.current) o.setMap(null);
      overlaysRef.current = [];
      mapRef.current = null;
    };
  }, []);

  // Crosshair cursor only while a click would do something.
  useEffect(() => {
    if (!ready || !mapRef.current) return;
    mapRef.current.setOptions({ draggableCursor: onMapClick ? "crosshair" : null });
  }, [ready, onMapClick]);

  // Redraw overlays whenever the route or markers change.
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    // deno-lint-ignore no-explicit-any
    const g = (window as any).google;

    for (const o of overlaysRef.current) o.setMap(null);
    overlaysRef.current = [];

    const bounds = new g.maps.LatLngBounds();
    let points = 0;

    for (const line of polylines) {
      const path = g.maps.geometry.encoding.decodePath(line.encoded);
      overlaysRef.current.push(
        new g.maps.Polyline({
          path,
          map,
          strokeColor: line.selected ? "#5b7cc4" : "#4263a6",
          strokeOpacity: line.selected ? 1 : 0.35,
          strokeWeight: line.selected ? 5 : 3,
          zIndex: line.selected ? 2 : 1,
        }),
      );
      for (const p of path) {
        bounds.extend(p);
        points++;
      }
    }

    const draggable = Boolean(onMarkerDrag);
    for (const m of markers) {
      const canDrag = draggable && m.kind !== "stop";
      // google.maps.Marker is deprecated in favour of AdvancedMarkerElement,
      // which needs a Map ID and therefore cloud-side configuration. Marker
      // still works and is not scheduled for removal; revisit when the
      // project has a Map ID (ticket 15).
      const marker = new g.maps.Marker({
        position: { lat: m.lat, lng: m.lng },
        map,
        title: m.label,
        draggable: canDrag,
        ...(interactive && m.kind !== "stop"
          ? { label: m.kind === "origin" ? strings.plan.pinStartLabel : strings.plan.pinEndLabel }
          : {}),
      });
      if (canDrag) {
        const kind = m.kind as "origin" | "destination";
        // deno-lint-ignore no-explicit-any
        marker.addListener("dragend", (e: any) => {
          if (!dragRef.current || !e?.latLng) return;
          dragRef.current(kind, { lat: e.latLng.lat(), lng: e.latLng.lng() });
        });
      }
      overlaysRef.current.push(marker);
      bounds.extend({ lat: m.lat, lng: m.lng });
      points++;
    }

    if (bounds.isEmpty()) return;

    if (interactive) {
      // While the supervisor is placing pins, don't yank the view around if
      // everything is already on screen.
      const view = map.getBounds();
      const allVisible = view && markers.every((m) => view.contains({ lat: m.lat, lng: m.lng }))
        && polylines.length === 0;
      if (allVisible && map.getZoom() > DEFAULT_ZOOM) return;
    }

    if (points === 1) {
      map.setCenter(bounds.getCenter());
      map.setZoom(12);
    } else {
      map.fitBounds(bounds, 48);
    }
  }, [ready, polylines, markers, interactive, onMarkerDrag]);

  if (failed) {
    return (
      <Card className={`flex min-h-64 flex-col items-center justify-center gap-2 text-center ${className}`}>
        <p className="text-sm font-medium">{strings.map.unavailable}</p>
        <p className="max-w-xs text-sm text-muted-text">{strings.map.unavailableBody}</p>
      </Card>
    );
  }

  return (
    <div
      ref={ref}
      role="img"
      aria-label={strings.plan.routesTitle}
      className={`min-h-64 overflow-hidden rounded-[var(--radius-token)] border border-edge ${className}`}
    />
  );
}
