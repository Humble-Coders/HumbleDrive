import { useEffect, useRef, useState } from "react";
import { strings } from "../strings";
import { Card } from "./ui";
import { DARK_STYLE, MAP_COLORS, MAPS_KEY, loadMaps } from "../lib/maps";

/**
 * A map that follows one moving tracker.
 *
 * Unlike RouteMap, which draws a fixed plan once, this is updated every few
 * seconds. Rebuilding the map on each update would flicker and throw away the
 * supervisor's zoom, so the map, marker and trail line are created once and
 * then moved. The view centres on the first fix and afterwards only pans when
 * the tracker leaves the visible area, so zooming in to look stays put.
 */

export interface LatLng {
  lat: number;
  lng: number;
}

// deno-lint-ignore no-explicit-any
type Google = any;

export function LiveMap({
  position,
  trail,
  className = "",
}: {
  position: LatLng;
  /** Oldest first, ending at `position`. */
  trail: LatLng[];
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const parts = useRef<{ map: Google; marker: Google; line: Google } | null>(null);
  const centred = useRef(false);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(!MAPS_KEY);

  // Build the map once.
  useEffect(() => {
    if (!MAPS_KEY || !ref.current) return;
    let cancelled = false;

    loadMaps()
      .then(() => {
        if (cancelled || !ref.current) return;
        const g = (window as Google).google;
        const map = new g.maps.Map(ref.current, {
          colorScheme: "DARK",
          styles: DARK_STYLE,
          disableDefaultUI: true,
          zoomControl: true,
          fullscreenControl: true,
          center: { lat: 22.6, lng: 79.0 }, // India, until the first fix arrives
          zoom: 5,
        });
        const line = new g.maps.Polyline({
          map,
          strokeColor: MAP_COLORS.trail,
          strokeOpacity: 0.9,
          strokeWeight: 4,
        });
        // See RouteMap on why this is Marker and not AdvancedMarkerElement.
        const marker = new g.maps.Marker({
          map,
          icon: {
            path: g.maps.SymbolPath.CIRCLE,
            scale: 9,
            fillColor: MAP_COLORS.marker,
            fillOpacity: 1,
            strokeColor: MAP_COLORS.markerStroke,
            strokeWeight: 3,
          },
          zIndex: 2,
        });
        parts.current = { map, marker, line };
        setReady(true);
      })
      .catch(() => !cancelled && setFailed(true));

    return () => {
      cancelled = true;
    };
  }, []);

  // Move it on every update.
  useEffect(() => {
    if (!ready || !parts.current) return;
    const { map, marker, line } = parts.current;

    line.setPath(trail);
    marker.setPosition(position);

    if (!centred.current) {
      map.setCenter(position);
      map.setZoom(16);
      centred.current = true;
    } else {
      const bounds = map.getBounds();
      if (bounds && !bounds.contains(position)) map.panTo(position);
    }
  }, [ready, position, trail]);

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
      aria-label={strings.tracker.mapLabel}
      className={`min-h-64 overflow-hidden rounded-[var(--radius-token)] border border-edge ${className}`}
    />
  );
}
