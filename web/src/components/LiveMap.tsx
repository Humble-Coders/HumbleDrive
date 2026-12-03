import { useEffect, useRef, useState } from "react";
import { strings } from "../strings";
import { Card } from "./ui";
import { LIVE_COLORS, LIVE_STYLE, MAPS_KEY, loadMaps } from "../lib/maps";

/**
 * A map that shows where one tracker is right now.
 *
 * Only the current position is drawn — a pulsing marker plus a soft circle for
 * how sure the GPS is — because the question this screen answers is "where is
 * it?", and a trail of jittery indoor fixes buries the answer.
 *
 * The map is built once and then moved, so a poll every few seconds never
 * flickers or throws away the supervisor's zoom. It follows the tracker until
 * the supervisor drags the map to look around; "Re-centre" hands control back.
 */

export interface LatLng {
  lat: number;
  lng: number;
}

type View = "map" | "satellite";

// deno-lint-ignore no-explicit-any
type Google = any;

interface Parts {
  map: Google;
  marker: Google;
  circle: Google;
}

/** A DOM marker, so it can pulse with CSS. Defined after the API loads,
 *  because google.maps.OverlayView does not exist before that. */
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
    setLive(live: boolean) {
      this.el?.classList.toggle("is-stale", !live);
    }
  }
  return new PulseMarker(position);
}

export function LiveMap({
  position,
  accuracyM,
  live,
  className = "",
}: {
  position: LatLng;
  /** Rough radius in metres the fix could be off by; null hides the circle. */
  accuracyM: number | null;
  /** False when the fix is old: the marker stops pulsing and greys out. */
  live: boolean;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const parts = useRef<Parts | null>(null);
  const centred = useRef(false);
  const followRef = useRef(true);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(!MAPS_KEY);
  const [following, setFollowing] = useState(true);
  const [view, setView] = useState<View>("map");

  // Build the map once.
  useEffect(() => {
    if (!MAPS_KEY || !ref.current) return;
    let cancelled = false;

    loadMaps()
      .then(() => {
        if (cancelled || !ref.current) return;
        const g = (window as Google).google;
        const map = new g.maps.Map(ref.current, {
          styles: LIVE_STYLE,
          backgroundColor: LIVE_COLORS.background,
          disableDefaultUI: true,
          zoomControl: true,
          fullscreenControl: true,
          gestureHandling: "greedy",
          clickableIcons: false,
          center: { lat: 22.6, lng: 79.0 }, // India, until the first fix arrives
          zoom: 5,
        });
        const circle = new g.maps.Circle({
          map,
          clickable: false,
          strokeColor: LIVE_COLORS.accuracy,
          strokeOpacity: 0.55,
          strokeWeight: 1,
          fillColor: LIVE_COLORS.accuracy,
          fillOpacity: 0.12,
        });
        const marker = makePulseMarker(g, { lat: 22.6, lng: 79.0 });
        marker.setMap(map);
        // Dragging means "let me look around": stop following until re-centred.
        map.addListener("dragstart", () => {
          followRef.current = false;
          setFollowing(false);
        });
        parts.current = { map, marker, circle };
        setReady(true);
      })
      .catch(() => !cancelled && setFailed(true));

    return () => {
      cancelled = true;
      parts.current?.marker.setMap(null);
    };
  }, []);

  // Move on every update.
  useEffect(() => {
    if (!ready || !parts.current) return;
    const { map, marker, circle } = parts.current;

    marker.setPosition(position);
    marker.setLive(live);
    circle.setCenter(position);
    circle.setRadius(accuracyM ?? 0);
    circle.setVisible(accuracyM != null);

    if (!centred.current) {
      map.setCenter(position);
      map.setZoom(18);
      centred.current = true;
    } else if (followRef.current) {
      map.panTo(position);
    }
  }, [ready, position, accuracyM, live]);

  // Map / satellite. Satellite drops the custom style so Google's own labels
  // stay readable on top of the imagery.
  useEffect(() => {
    if (!ready || !parts.current) return;
    parts.current.map.setOptions(
      view === "satellite" ? { mapTypeId: "hybrid", styles: [] } : { mapTypeId: "roadmap", styles: LIVE_STYLE },
    );
  }, [ready, view]);

  const recentre = () => {
    const map = parts.current?.map;
    if (!map) return;
    followRef.current = true;
    setFollowing(true);
    map.panTo(position);
    if ((map.getZoom() ?? 0) < 16) map.setZoom(18);
  };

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
      <div ref={ref} role="img" aria-label={strings.tracker.mapLabel} className="absolute inset-0" />

      {ready && (
        <>
          {/* Map / satellite switch */}
          <div
            role="group"
            aria-label={strings.tracker.viewLabel}
            className="absolute left-3 top-3 flex rounded-full border border-edge bg-bg/85 p-1 text-xs font-medium shadow-lg shadow-black/30 backdrop-blur"
          >
            {(["map", "satellite"] as const).map((v) => (
              <button
                key={v}
                type="button"
                aria-pressed={view === v}
                onClick={() => setView(v)}
                className={`rounded-full px-3 py-1.5 transition-colors ${
                  view === v ? "bg-brand text-text" : "text-muted-text hover:text-text"
                }`}
              >
                {v === "map" ? strings.tracker.viewMap : strings.tracker.viewSatellite}
              </button>
            ))}
          </div>

          {/* Re-centre, shown once the supervisor has dragged away */}
          {!following && (
            <button
              type="button"
              onClick={recentre}
              className="absolute bottom-6 left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-full border border-gold/50 bg-bg/90 px-4 py-2 text-sm font-medium text-gold shadow-lg shadow-black/40 backdrop-blur transition-colors hover:bg-bg"
            >
              <span aria-hidden="true" className="h-2 w-2 rounded-full bg-gold" />
              {strings.tracker.recentre}
            </button>
          )}
        </>
      )}
    </div>
  );
}
