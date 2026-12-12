// Haversine GPS path distance & odometer cross-check helpers

export function haversineKm(lat1, lng1, lat2, lng2) {
  const R = 6371; // km
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

export function computeRouteStats(rawPoints) {
  const points = (rawPoints || [])
    .filter((p) => Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lng)))
    .map((p) => ({
      ...p,
      lat: Number(p.lat),
      lng: Number(p.lng),
      accuracy: p.accuracy != null ? Number(p.accuracy) : null,
    }))
    .sort((a, b) => String(a.recorded_at || '').localeCompare(String(b.recorded_at || '')));

  if (points.length === 0) {
    return { filteredPoints: [], gpsDistanceKm: 0 };
  }

  // Filter stationary jitter (< 25 meters between consecutive breadcrumbs unless it's a named stop/visit)
  const filteredPoints = [points[0]];
  let gpsDistanceKm = 0;

  for (let i = 1; i < points.length; i++) {
    const prev = filteredPoints[filteredPoints.length - 1];
    const curr = points[i];
    const segKm = haversineKm(prev.lat, prev.lng, curr.lat, curr.lng);
    const isNamedStop = curr.source && curr.source !== 'shift_watch';

    // Ignore very noisy jumps (> 100 km in single step or accuracy > 500m for watch points)
    if (!isNamedStop && curr.accuracy != null && curr.accuracy > 500) {
      continue;
    }

    if (segKm >= 0.025 || isNamedStop) {
      gpsDistanceKm += segKm;
      filteredPoints.push(curr);
    }
  }

  return {
    filteredPoints,
    gpsDistanceKm: Math.round(gpsDistanceKm * 100) / 100,
  };
}

export function evaluateRouteCrossCheck({ gpsDistanceKm, claimedDistanceKm, pointCount, mismatchThresholdPct = 35 }) {
  const claimed = Number(claimedDistanceKm || 0);
  const gps = Number(gpsDistanceKm || 0);
  const diffKm = Math.round((claimed - gps) * 100) / 100;

  if (pointCount === 0) {
    return {
      verdict: 'NO_GPS_POINTS',
      diffKm,
      mismatchPct: null,
      note: 'No GPS breadcrumbs or geotagged visits recorded for this date.',
    };
  }

  if (pointCount < 3) {
    return {
      verdict: 'PARTIAL_GPS_COVERAGE',
      diffKm,
      mismatchPct: claimed > 0 ? Math.round(((claimed - gps) / claimed) * 1000) / 10 : 0,
      note: 'Fewer than 3 GPS points captured (app may have been closed/minimized between visits).',
    };
  }

  if (claimed <= 0) {
    return {
      verdict: 'GPS_ONLY',
      diffKm,
      mismatchPct: 0,
      note: 'No odometer claim recorded for this date yet.',
    };
  }

  const mismatchPct = Math.round(((claimed - gps) / claimed) * 1000) / 10;
  if (mismatchPct > mismatchThresholdPct) {
    return {
      verdict: 'MISMATCH_HIGH_ODOMETER',
      diffKm,
      mismatchPct,
      note: `Claimed odometer (${claimed} km) exceeds tracked GPS path (${gps} km) by ${mismatchPct}% (> ${mismatchThresholdPct}% threshold).`,
    };
  }

  return {
    verdict: 'MATCHED',
    diffKm,
    mismatchPct,
    note: `Claimed odometer (${claimed} km) aligns with tracked GPS path (${gps} km) within ${mismatchThresholdPct}% tolerance.`,
  };
}
