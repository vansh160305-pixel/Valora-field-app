import React, { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

export default function RouteMapView({ points = [] }) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);

  useEffect(() => {
    if (!containerRef.current) return;

    if (mapRef.current) {
      mapRef.current.remove();
      mapRef.current = null;
    }

    if (!points.length) return;

    const map = L.map(containerRef.current, { zoomControl: true });
    mapRef.current = map;

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    }).addTo(map);

    const latLngs = points.map((p) => [p.lat, p.lng]);

    if (latLngs.length >= 2) {
      L.polyline(latLngs, { color: '#6d28d9', weight: 4, opacity: 0.85 }).addTo(map);
    }

    points.forEach((p, idx) => {
      const color =
        p.source === 'punch_in'
          ? '#059669'
          : p.source === 'punch_out'
            ? '#0f172a'
            : p.source === 'visit'
              ? '#7c3aed'
              : '#2563eb';
      const radius = p.source === 'shift_watch' ? 4 : 8;

      L.circleMarker([p.lat, p.lng], {
        radius,
        color: '#ffffff',
        weight: 2,
        fillColor: color,
        fillOpacity: 0.95,
      })
        .bindPopup(
          `<div style="font-size:12px">
            <strong>#${idx + 1} ${p.label || p.source}</strong><br/>
            <span>${p.recorded_at ? String(p.recorded_at).slice(11, 19) : ''} IST</span><br/>
            <span>${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}${p.accuracy ? ` (±${Math.round(p.accuracy)}m)` : ''}</span>
          </div>`
        )
        .addTo(map);
    });

    if (latLngs.length === 1) {
      map.setView(latLngs[0], 15);
    } else {
      map.fitBounds(L.latLngBounds(latLngs), { padding: [32, 32] });
    }

    return () => {
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
      }
    };
  }, [points]);

  if (!points.length) {
    return (
      <div className="h-72 rounded-2xl border border-dashed border-slate-300 bg-slate-50 flex items-center justify-center text-xs text-slate-500 p-6 text-center">
        No GPS route points recorded for this employee on the selected date.
      </div>
    );
  }

  return <div ref={containerRef} className="h-96 w-full rounded-2xl border border-slate-200 z-0 overflow-hidden" />;
}
