// Leaflet + OpenStreetMap 지도 — 무료·API 키 없음.
// 내 동네 권역 동선 코스: 파랑 실선(#2563EB) / 서울 인기 명소 코스: 오렌지브라운 점선(#C2410C) / 출발지: 딥차콘.

import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { escapeHtml, formatLegSummary } from './format.js';
import { editionUrl, entityUrl } from './genrank.js';

const TILE_URL = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
const ATTR =
  '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors';
const COLORS = { route: '#2563EB', ai: '#C2410C', origin: '#111827' };

function markerIcon(html, className) {
  return L.divIcon({
    className: `g-pin-wrap ${className}`,
    html: `<span class="g-pin ${className}">${html}</span>`,
    iconSize: [26, 26],
    iconAnchor: [13, 13],
    popupAnchor: [0, -14],
  });
}

function popupHtml(stop, kind, fromLabel, week) {
  const kindLabel = kind === 'ai' ? '서울 인기 코스' : '내 동네 동선';
  const badges = (stop.genrank ?? [])
    .slice(0, 2)
    .map((g) => {
      // 장소 원문(/ko-kr/e/{slug}) 우선, slug가 없으면 카테고리 순위표(edition).
      const entity = entityUrl(stop.genrankSlug ?? g.placeId);
      const text = `${escapeHtml(g.categoryName)} ${g.rank}위 ↗`;
      const href = entity ?? editionUrl(week, g.categoryKey);
      return href
        ? `<a class="g-pop-gr" href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer" data-gr-inline="${entity ? 'entity' : 'edition'}">${text}</a>`
        : text;
    })
    .join(' · ');
  const brandHref = entityUrl(stop.genrankSlug ?? stop.genrank?.[0]?.placeId);
  return `
    <div class="g-pop">
      <div class="g-pop-kind g-pop-kind--${kind}">${kindLabel} · ${escapeHtml(stop.slot)}</div>
      <strong class="g-pop-name">${escapeHtml(stop.name)}</strong>
      <div class="g-pop-meta">${escapeHtml(stop.category)} · ${escapeHtml(stop.area)}</div>
      ${badges ? `<div class="g-pop-meta">GenRank ${badges}</div>` : ''}
      <div class="g-pop-meta">${escapeHtml(fromLabel)}에서 ${escapeHtml(formatLegSummary(stop.leg))}</div>
      ${stop.caution ? `<div class="g-pop-caution">주의 · ${escapeHtml(stop.caution)}</div>` : ''}
      <div class="g-pop-links">
        <a href="${stop.mapLinks.naver}" target="_blank" rel="noopener">네이버지도</a>
        <a href="${stop.mapLinks.kakao}" target="_blank" rel="noopener">카카오맵</a>
        <a href="${stop.mapLinks.google}" target="_blank" rel="noopener">구글맵</a>
        ${
          brandHref
            ? `<a href="${escapeHtml(brandHref)}" target="_blank" rel="noopener noreferrer">GenRank.com</a>`
            : ''
        }
      </div>
    </div>`;
}

export function createMapController(el, { onTileError } = {}) {
  let map = null;
  let layers = null;
  let tileErrorCount = 0;
  let failed = false;
  let lastRes = null;

  try {
    map = L.map(el, {
      zoomControl: false,
      scrollWheelZoom: false,
      attributionControl: true,
    });
    L.control.zoom({ position: 'topright' }).addTo(map);
    const tiles = L.tileLayer(TILE_URL, { maxZoom: 19, attribution: ATTR });
    tiles.on('tileerror', () => {
      tileErrorCount += 1;
      if (tileErrorCount === 3) onTileError?.();
    });
    tiles.addTo(map);
    map.setView([37.53, 127.0], 11);
    layers = L.layerGroup().addTo(map);
  } catch (err) {
    failed = true;
    console.warn('지도 초기화 실패', err);
  }

  function drawCourse(course, departureCoord, res, visible) {
    if (!visible || !course) return;
    const kind = course.kind;
    const isAi = kind === 'ai';
    const color = COLORS[kind];
    const points = [departureCoord, ...course.stops.map((s) => [s.coord.lat, s.coord.lng])];

    // 흰 테두리(케이싱) + 본선 — 지도 앱 경로 느낌
    L.polyline(points, {
      color: '#FFFFFF',
      weight: isAi ? 7 : 9,
      opacity: 0.9,
      lineJoin: 'round',
      lineCap: 'round',
    }).addTo(layers);

    L.polyline(points, {
      color,
      weight: isAi ? 3.5 : 4.5,
      opacity: isAi ? 0.95 : 1,
      dashArray: isAi ? '2 9' : null,
      lineCap: isAi ? 'round' : 'round',
      lineJoin: 'round',
    }).addTo(layers);

    course.stops.forEach((stop, index) => {
      L.marker([stop.coord.lat, stop.coord.lng], {
        icon: markerIcon(String(index + 1), isAi ? 'pin--ai' : 'pin--route'),
        zIndexOffset: 200,
      })
        .bindPopup(popupHtml(stop, kind, stop.fromLabel, res?.week ?? res?.meta?.measuredWeek ?? null), {
          // 상단 요약 오버레이·확대 버튼에 팝업이 가리지 않도록 여백을 둔다.
          autoPanPaddingTopLeft: L.point(12, 96),
          autoPanPaddingBottomRight: L.point(12, 16),
        })
        .addTo(layers);
    });
  }

  function render(res) {
    if (failed || !map || !layers) return;
    lastRes = res;
    layers.clearLayers();
    if (!res || res.error) return;

    const mode = res.mode ?? 'both';
    const dep = res.departure;
    const depCoord = [dep.lat, dep.lng];

    L.marker(depCoord, { icon: markerIcon('출', 'pin--origin'), zIndexOffset: 500 })
      .bindPopup(
        `<div class="g-pop"><div class="g-pop-kind">출발지</div><strong class="g-pop-name">${escapeHtml(
          dep.name,
        )}</strong><div class="g-pop-meta">${escapeHtml(dep.detail ?? '')}</div></div>`,
      )
      .addTo(layers);

    drawCourse(res.route, depCoord, res, mode === 'route' || mode === 'both');
    drawCourse(res.ai, depCoord, res, mode === 'ai' || mode === 'both');

    const points = [depCoord];
    if ((mode === 'route' || mode === 'both') && res.route) {
      for (const s of res.route.stops) points.push([s.coord.lat, s.coord.lng]);
    }
    if ((mode === 'ai' || mode === 'both') && res.ai) {
      for (const s of res.ai.stops) points.push([s.coord.lat, s.coord.lng]);
    }
    if (points.length > 1) {
      map.fitBounds(L.latLngBounds(points), {
        paddingTopLeft: [48, 56],
        paddingBottomRight: [48, 48],
        maxZoom: mode === 'route' ? 15 : 13,
      });
    } else {
      map.setView(points[0], 12);
    }
    window.setTimeout(() => map.invalidateSize(), 60);
  }

  return {
    ok: !failed,
    render,
    invalidate: () => map?.invalidateSize(),
    getLast: () => lastRes,
  };
}
