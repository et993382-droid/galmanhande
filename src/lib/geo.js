// 직선거리(Haversine)·좌표 오프셋·이동시간 추정 — 모두 추정치 계산용 순수 함수 모음.

const EARTH_RADIUS_KM = 6371.0088;
const DEG = Math.PI / 180;

/** 두 좌표 사이의 직선거리(km). */
export function haversineKm(a, b) {
  const dLat = (b.lat - a.lat) * DEG;
  const dLng = (b.lng - a.lng) * DEG;
  const lat1 = a.lat * DEG;
  const lat2 = b.lat * DEG;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * 앞 장소(anchor)에서 북쪽 north km, 동쪽 east km 떨어진 예시 좌표.
 * 프랜차이즈·활동처럼 고정 매장이 없는 항목의 '인근 지점 예시 좌표'를 만들 때만 쓴다.
 */
export function offsetCoord(anchor, { north = 0, east = 0 } = {}) {
  const dLat = north / 111.32;
  const dLng = east / (111.32 * Math.cos(anchor.lat * DEG));
  return {
    lat: Math.round((anchor.lat + dLat) * 1e6) / 1e6,
    lng: Math.round((anchor.lng + dLng) * 1e6) / 1e6,
  };
}

/**
 * 직선거리 기반 대략 이동시간 추정.
 * 실제 도로·대중교통 소요시간이 아니라 화면용 추정치다.
 */
export function estimateTravel(km) {
  if (km < 0.8) {
    return { mode: '도보', minutes: Math.max(3, Math.round(km * 14)) };
  }
  if (km < 10) {
    return { mode: '대중교통', minutes: Math.round(7 + km * 3.4) };
  }
  return { mode: '광역 대중교통·차량', minutes: Math.round(10 + km * 1.25) };
}
