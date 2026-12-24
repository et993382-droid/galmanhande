// Leaflet + OpenStreetMap 지도 — 무료·API 키 없음.
// AI가 막 고른 코스: 클린 레드 점선 / 집 근처 현실 코스: 토스 블루 실선 / 출발지: 딥차콘 핀.

import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { escapeHtml } from './format.js';

const TILE_URL = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
const ATTR =
  '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors';

function pinIcon(html, className) {
  return L.divIcon({
    className: `g-pin-wrap ${className}`,
    html: `<span class="g-pin ${className}">${html}</span>`,
    iconSize: [28, 28],
    iconAnchor: [14, 14],
    popupAnchor: [0, -14],
  });
}

function popupHtml(stop, courseKind, week) {
  const kindLabel = courseKind === 'fantasy' ? 'AI가 막 고른 코스' : '집 근처 현실 코스';
  return `
    <div class="g-pop">
      <div class="g-pop-kind g-pop-kind--${courseKind}">${kindLabel} · ${escapeHtml(stop.slot)}</div>
      <strong class="g-pop-name">${escapeHtml(stop.name)}</strong>
      <div class="g-pop-meta">${escapeHtml(stop.categoryName)} ${stop.rank}위 · 측정 주 ${escapeHtml(week ?? '')}</div>
      <div class="g-pop-meta">${escapeHtml(stop.coordinateLabel)}</div>
      <div class="g-pop-links">
        <a href="${stop.mapLinks.naver}" target="_blank" rel="noopener">네이버지도</a>
        <a href="${stop.mapLinks.kakao}" target="_blank" rel="noopener">카카오맵</a>
        <a href="${stop.mapLinks.google}" target="_blank" rel="noopener">구글맵</a>
      </div>
    </div>`;
}

export function createMapController(el, { onTileError } = {}) {
  let map = null;
  let layers = null;
  let tileErrorCount = 0;
  let failed = false;
  let lastRes = null;
  let lastFocus = 'all';

  try {
    map = L.map(el, {
      zoomControl: true,
      scrollWheelZoom: false,
      attributionControl: true,
    });
    const tiles = L.tileLayer(TILE_URL, { maxZoom: 19, attribution: ATTR });
    tiles.on('tileerror', () => {
      tileErrorCount += 1;
      if (tileErrorCount === 3) onTileError?.();
    });
    tiles.addTo(map);
    map.setView([37.55, 127.0], 11);
    layers = L.layerGroup().addTo(map);
  } catch (err) {
    failed = true;
    console.warn('지도 초기화 실패', err);
  }

  function coordsForFocus(res, focus) {
    const dep = res.departure;
    const depCoord = [dep.lat, dep.lng];
    const points = [depCoord];
    if ((focus === 'all' || focus === 'fantasy') && res.fantasy) {
      for (const s of res.fantasy.stops) points.push([s.coord.lat, s.coord.lng]);
    }
    if ((focus === 'all' || focus === 'reality') && res.reality) {
      for (const s of res.reality.stops) points.push([s.coord.lat, s.coord.lng]);
    }
    return points;
  }

  function fit(res, focus) {
    if (failed || !map) return;
    const points = coordsForFocus(res, focus);
    if (points.length > 1) {
      map.fitBounds(L.latLngBounds(points), {
        padding: [40, 40],
        maxZoom: focus === 'all' ? 13 : 15,
      });
    } else {
      map.setView(points[0], 12);
    }
    window.setTimeout(() => map.invalidateSize(), 60);
  }

  function render(res) {
    if (failed || !map || !layers) return;
    lastRes = res;
    lastFocus = 'all';
    layers.clearLayers();
    if (!res || res.error) return;

    const dep = res.departure;
    const depCoord = [dep.lat, dep.lng];

    L.marker(depCoord, { icon: pinIcon('출', 'pin--departure'), zIndexOffset: 500 })
      .bindPopup(
        `<div class="g-pop"><div class="g-pop-kind">출발지</div><strong class="g-pop-name">${escapeHtml(
          dep.name,
        )}</strong><div class="g-pop-meta">${escapeHtml(dep.detail ?? '')}</div></div>`,
      )
      .addTo(layers);

    const courses = [];
    if (res.fantasy) courses.push(res.fantasy);
    if (res.reality) courses.push(res.reality);

    for (const course of courses) {
      const isFantasy = course.kind === 'fantasy';
      const lineColor = isFantasy ? '#F04452' : '#3182F6';
      const points = [depCoord, ...course.stops.map((s) => [s.coord.lat, s.coord.lng])];

      L.polyline(points, {
        color: lineColor,
        weight: isFantasy ? 3.5 : 4.5,
        opacity: isFantasy ? 0.9 : 0.95,
        dashArray: isFantasy ? '8 10' : null,
        lineJoin: 'round',
      }).addTo(layers);

      course.stops.forEach((stop, index) => {
        L.marker([stop.coord.lat, stop.coord.lng], {
          icon: pinIcon(String(index + 1), isFantasy ? 'pin--fantasy' : 'pin--reality'),
        })
          .bindPopup(popupHtml(stop, course.kind, res.week))
          .addTo(layers);
      });
    }

    fit(res, 'all');
  }

  function focus(kind) {
    if (!lastRes || lastRes.error) return;
    lastFocus = kind;
    fit(lastRes, kind);
  }

  return {
    ok: !failed,
    render,
    focus,
    getFocus: () => lastFocus,
    invalidate: () => map?.invalidateSize(),
  };
}
