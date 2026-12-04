import { useEffect, useRef, useState } from "react";
import { strings } from "../strings";
import { Card } from "./ui";
import { DARK_STYLE, MAPS_KEY, MONITOR_COLORS, loadMaps } from "../lib/maps";
import type { LatLng } from "../lib/monitor";

/**
 * Map for live trip monitoring: the planned route and its stops are drawn
 * once (and the view fitted to them); the driver's cleaned path and current
 * position are updated in place on every change, so polling never flickers
 * or resets the supervisor's zoom.
 */

// deno-lint-ignore no-explicit-any
type Google = any;

export interface MonitorMarker extends LatLng {
  label: string;
  kind: "origin" | "stop" | "destination";
}

/** Pulsing DOM marker for the current position (reuses .live-marker CSS). */
function makePulseMarker(g: Google, position: LatLng) {
  const Base = g.maps.OverlayView as { new (): Google };
  class PulseMarker extends Base {
    pos: LatLng;
    el: HTMLDivElement | null = null;
    constructor(p: LatLng) {
      super();
      this.pos = p;
    }
    onAdd() {
      const el = document.createElement("div");
      el.className = "live-marker";
      el.innerHTML = '<span class="live-marker__pulse"></span><span class="live-marker__dot"></span>';
      this.el = el;
      this.getPanes().overlayMouseTarget.appendChild(el);
    }
    draw() {
      if (!this.el) return;
      const point = this.getProjection()?.fromLatLngToDivPixel(new g.maps.LatLng(this.pos));
      if (!point) return;
      this.el.style.left = `${point.x}px`;
      this.el.style.top = `${point.y}px`;
    }
    onRemove() {
      this.el?.remove();
      this.el = null;
    }
    setPosition(p: LatLng) {
      this.pos = p;
      this.draw();
    }
  }
  return new PulseMarker(position);
}

export function TripMonitorMap({
  routePath,
  markers,
  drawn,
  current,
  className = "",
}: {
  routePath: LatLng[];
  markers: MonitorMarker[];
  drawn: LatLng[];
  current: LatLng | null;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const mapRef = useRef<Google>(null);
  const pathRef = useRef<Google>(null);
  const currentRef = useRef<Google>(null);
  const staticRef = useRef<Google[]>([]);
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
        mapRef.current = new g.maps.Map(ref.current, {
          styles: DARK_STYLE,
          disableDefaultUI: true,
          zoomControl: true,
          fullscreenControl: true,
          gestureHandling: "greedy",
          clickableIcons: false,
          center: { lat: 22.6, lng: 79.0 },
          zoom: 5,
        });
        pathRef.current = new g.maps.Polyline({
          map: mapRef.current,
          strokeColor: MONITOR_COLORS.path,
          strokeOpacity: 0.95,
          strokeWeight: 4,
          zIndex: 3,
        });
        setReady(true);
      })
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
      currentRef.current?.setMap(null);
    };
  }, []);

  // Planned route + markers; fit bounds to the route.
  useEffect(() => {
    if (!ready || !mapRef.current) return;
    const g = (window as Google).google;
    const map = mapRef.current;
    for (const o of staticRef.current) o.setMap(null);
    staticRef.current = [];

    staticRef.current.push(
      new g.maps.Polyline({
        map,
        path: routePath,
        strokeColor: MONITOR_COLORS.route,
        strokeOpacity: 0.9,
        strokeWeight: 6,
        zIndex: 1,
      }),
    );
    for (const m of markers) {
      const fill =
        m.kind === "origin" ? MONITOR_COLORS.origin
          : m.kind === "destination" ? MONITOR_COLORS.destination
            : MONITOR_COLORS.stop;
      staticRef.current.push(
        new g.maps.Marker({
          map,
          position: { lat: m.lat, lng: m.lng },
          title: m.label,
          zIndex: 2,
          icon: {
            path: g.maps.SymbolPath.CIRCLE,
            scale: m.kind === "stop" ? 6 : 8,
            fillColor: fill,
            fillOpacity: 1,
            strokeColor: MONITOR_COLORS.stroke,
            strokeWeight: 2,
          },
        }),
      );
    }

    const bounds = new g.maps.LatLngBounds();
    for (const p of routePath) bounds.extend(p);
    for (const m of markers) bounds.extend(m);
    if (!bounds.isEmpty()) map.fitBounds(bounds, 48);
  }, [ready, routePath, markers]);

  // Driver path.
  useEffect(() => {
    if (!ready || !pathRef.current) return;
    pathRef.current.setPath(drawn);
  }, [ready, drawn]);

  // Current position.
  useEffect(() => {
    if (!ready || !mapRef.current) return;
    const g = (window as Google).google;
    if (!current) {
      currentRef.current?.setMap(null);
      currentRef.current = null;
      return;
    }
    if (!currentRef.current) {
      currentRef.current = makePulseMarker(g, current);
      currentRef.current.setMap(mapRef.current);
    } else {
      currentRef.current.setPosition(current);
    }
  }, [ready, current]);

  if (failed) {
    return (
      <Card className={`flex min-h-64 flex-col items-center justify-center gap-2 text-center ${className}`}>
        <p className="text-sm font-medium">{strings.map.unavailable}</p>
        <p className="max-w-xs text-sm text-muted-text">{strings.map.unavailableBody}</p>
      </Card>
    );
  }

  return (
    <div className={`relative min-h-72 overflow-hidden rounded-[var(--radius-token)] border border-edge ${className}`}>
      <div ref={ref} role="img" aria-label={strings.monitor.mapLabel} className="absolute inset-0" />
    </div>
  );
}
