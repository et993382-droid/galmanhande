// 커스텀 출발지(검색·내 위치) 해석 — 순수 함수 모음.
// - 6개 프리셋(상도동·서울역·강남역·홍대입구·판교역·수원역) 직선 3km 이내면 해당 프리셋의 권역(zone)을 그대로 쓴다.
// - 6개 권역 밖이라도 catalog.places 중 가장 가까운 권역(zone) 장소가 20km 이내면 그 권역 장소를 기준으로 삼는다.
// - 그보다 멀면(부산·해외 등) 지원 범위 밖으로 보고 가까운 프리셋을 제안한다.
// 어느 경우든 결과 화면에서 어떤 기준으로 계산했는지 솔직하게 표시한다.

import { haversineKm, round1 } from './geo.js';

export const CUSTOM_DEPARTURE_ID = 'custom';
/** 선택 좌표가 프리셋에서 이 직선거리(km) 안이면 해당 프리셋 권역을 그대로 사용한다. */
export const NEAR_PRESET_KM = 3;
/** 6개 권역 밖일 때 가장 가까운 권역 장소가 이 거리(km) 안이면 그 권역을 기준으로 삼는다. 밖이면 지원 범위 밖 안내. */
export const CUSTOM_ZONE_MAX_KM = 20;
export const LABEL_MAX_LEN = 24;
export const DEFAULT_CUSTOM_LABEL = '선택한 위치';

/** URL·검색·GPS에서 들어온 출발지 이름을 정리한다. 제어문자·태그 문자를 지우고 길이를 제한한다. */
export function sanitizeLabel(value, { maxLen = LABEL_MAX_LEN, fallback = DEFAULT_CUSTOM_LABEL } = {}) {
  let s = String(value ?? '');
  try {
    s = s.normalize('NFC');
  } catch {
    /* 아주 오래된 브라우저는 normalize가 없을 수 있다 */
  }
  s = s
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/[<>"'`\\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const chars = Array.from(s);
  if (chars.length === 0) return fallback;
  if (chars.length > maxLen) s = chars.slice(0, maxLen).join('').trim();
  return s || fallback;
}

/** URL·객체에서 좌표 하나를 읽는다. 유효하지 않으면 null. */
export function parseCoordinate(value, { min, max }) {
  if (value === null || value === undefined || typeof value === 'boolean') return null;
  const text = typeof value === 'string' ? value.trim() : value;
  if (text === '') return null;
  const n = Number(text);
  if (!Number.isFinite(n)) return null;
  if (n < min || n > max) return null;
  return Math.round(n * 1e5) / 1e5;
}

/** 커스텀 출발지 입력 정규화: { lat, lng, label } 또는 null. */
export function normalizeCustom(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const lat = parseCoordinate(raw.lat, { min: -90, max: 90 });
  const lng = parseCoordinate(raw.lng, { min: -180, max: 180 });
  if (lat === null || lng === null) return null;
  // (0, 0)은 좌표 누락·오류 신호로 흔히 쓰이므로 커스텀 출발지로 받지 않는다.
  if (Math.abs(lat) < 0.001 && Math.abs(lng) < 0.001) return null;
  return { lat, lng, label: sanitizeLabel(raw.label) };
}

/** 권역(zone) 표시 이름 — 같은 zone을 쓰는 프리셋 이름(예: sangdo → 상도동). */
export function zoneLabelFor(catalog, zone) {
  const preset = (catalog?.departures ?? []).find((d) => (d.zone ?? d.id) === zone);
  return preset?.name ?? zone ?? '';
}

function nearestZonedPlaces(catalog, coord) {
  const bestByZone = new Map();
  for (const [placeId, place] of Object.entries(catalog?.places ?? {})) {
    if (!Number.isFinite(place.lat) || !Number.isFinite(place.lng)) continue;
    for (const zone of place.zones ?? []) {
      const km = haversineKm(coord, place);
      const prev = bestByZone.get(zone);
      if (
        !prev ||
        km < prev.km - 1e-9 ||
        (Math.abs(km - prev.km) <= 1e-9 && placeId < prev.placeId)
      ) {
        bestByZone.set(zone, {
          zone,
          placeId,
          name: place.name,
          lat: place.lat,
          lng: place.lng,
          km,
        });
      }
    }
  }
  return [...bestByZone.values()].sort((a, b) => a.km - b.km || a.zone.localeCompare(b.zone));
}

/**
 * 커스텀 좌표를 출발지 객체로 해석한다.
 * 반환: { outOfRange: false, departure } 또는 { outOfRange: true, departure, suggestions, nearestPlace }
 * departure: { id:'custom', name:label, lat, lng, zone, detail, custom:true, zoneBasis, nearPreset, anchorPresetId, anchorPlace, nearestZonePlace }
 */
export function resolveCustomDeparture(catalog, custom) {
  const coord = { lat: custom.lat, lng: custom.lng };
  const presets = (catalog?.departures ?? [])
    .map((d) => ({ id: d.id, name: d.name, zone: d.zone ?? d.id, lat: d.lat, lng: d.lng, km: haversineKm(coord, d) }))
    .sort((a, b) => a.km - b.km || a.id.localeCompare(b.id));
  const nearestPreset = presets[0] ?? null;
  const zonePlaces = nearestZonedPlaces(catalog, coord);
  const nearestZone = zonePlaces[0] ?? null;

  const base = {
    id: CUSTOM_DEPARTURE_ID,
    name: custom.label,
    lat: coord.lat,
    lng: coord.lng,
    custom: true,
  };

  if (nearestPreset && nearestPreset.km <= NEAR_PRESET_KM + 1e-9) {
    const zone = nearestPreset.zone;
    return {
      outOfRange: false,
      departure: {
        ...base,
        zone,
        zoneBasis: 'near-preset',
        detail: `${zoneLabelFor(catalog, zone)} 권역 · 직접 선택`,
        nearPreset: { id: nearestPreset.id, name: nearestPreset.name, km: round1(nearestPreset.km) },
        anchorPresetId: nearestPreset.id,
        anchorPlace: null,
        nearestZonePlace: nearestZone
          ? { name: nearestZone.name, zone: nearestZone.zone, km: round1(nearestZone.km) }
          : null,
      },
    };
  }

  if (nearestZone && nearestZone.km <= CUSTOM_ZONE_MAX_KM + 1e-9) {
    const zone = nearestZone.zone;
    const zonePreset = (catalog?.departures ?? []).find((d) => (d.zone ?? d.id) === zone) ?? null;
    return {
      outOfRange: false,
      departure: {
        ...base,
        zone,
        zoneBasis: 'nearest-zone',
        detail: `${zoneLabelFor(catalog, zone)} 권역 기준 · 직접 선택`,
        nearPreset: nearestPreset
          ? { id: nearestPreset.id, name: nearestPreset.name, km: round1(nearestPreset.km) }
          : null,
        anchorPresetId: zonePreset?.id ?? null,
        anchorPlace: {
          placeId: nearestZone.placeId,
          name: nearestZone.name,
          lat: nearestZone.lat,
          lng: nearestZone.lng,
          km: round1(nearestZone.km),
        },
        nearestZonePlace: { name: nearestZone.name, zone, km: round1(nearestZone.km) },
      },
    };
  }

  return {
    outOfRange: true,
    departure: {
      ...base,
      zone: null,
      zoneBasis: 'out-of-range',
      detail: '지원 범위 밖',
      nearPreset: nearestPreset
        ? { id: nearestPreset.id, name: nearestPreset.name, km: round1(nearestPreset.km) }
        : null,
      anchorPresetId: null,
      anchorPlace: null,
      nearestZonePlace: nearestZone
        ? { name: nearestZone.name, zone: nearestZone.zone, km: round1(nearestZone.km) }
        : null,
    },
    suggestions: presets.slice(0, 2).map((p) => ({ id: p.id, name: p.name, km: round1(p.km) })),
    nearestPlace: nearestZone ? { name: nearestZone.name, km: round1(nearestZone.km) } : null,
  };
}

/** GPS 좌표 근처(기본 1km)에 내장 인덱스의 역·동네가 있으면 이름을 덧붙인다. */
export function labelForCoords(entries, lat, lng, { nearKm = 1.0, fallback = '내 위치' } = {}) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return sanitizeLabel(fallback, { fallback });
  let best = null;
  for (const e of entries ?? []) {
    if (!Number.isFinite(e.lat) || !Number.isFinite(e.lng) || !e.name) continue;
    const km = haversineKm({ lat, lng }, e);
    if (km <= nearKm && (!best || km < best.km - 1e-9 || (Math.abs(km - best.km) <= 1e-9 && e.name.length < best.name.length))) {
      best = { name: e.name, km };
    }
  }
  const label = best ? `${fallback} (${best.name} 근처)` : fallback;
  return sanitizeLabel(label, { fallback });
}
