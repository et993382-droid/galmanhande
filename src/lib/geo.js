// 좌표 거리(Haversine)와 도로 거리·이동시간 추정 — 모두 추정치 계산용 순수 함수 모음.
// 실제 내비게이션 경로가 아니라 "같은 권역인지 / 얼마나 멀어지는지"를 재는 용도다.

const EARTH_RADIUS_KM = 6371.0088;
const DEG = Math.PI / 180;

/** 직선거리(km)를 도로 거리로 환산하는 계수 (서울 도심 평균 우회율 근사). */
export const ROAD_FACTOR = 1.32;

/** 대중교통: 승차·환승 대기 4분 + 도로 1km당 2.8분. */
export const TRANSIT_BASE_MIN = 5;
export const TRANSIT_PER_KM = 2.7;

/** 차량: 주차·출발 준비 3분 + 도로 1km당 1.9분 (주말 정체 미반영). */
export const CAR_BASE_MIN = 3;
export const CAR_PER_KM = 1.9;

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

export function round1(n) {
  return Math.round(n * 10) / 10;
}

export function roadKmFrom(straightKm) {
  return Math.max(0.1, round1(straightKm * ROAD_FACTOR));
}

/**
 * 한 구간의 예상 이동 정보.
 * - 가까우면(직선 0.9km 미만) 도보
 * - 그 외에는 대중교통을 기본 값(minutes)으로, 차량 시간을 함께 돌려준다.
 */
export function estimateLeg(from, to) {
  const straightKm = haversineKm(from, to);
  const km = roadKmFrom(straightKm);
  if (straightKm < 0.9) {
    return {
      straightKm: round1(straightKm),
      km,
      mode: '도보',
      minutes: Math.max(3, Math.round(straightKm * 14)),
      transitMinutes: null,
      carMinutes: null,
      transfers: 0,
    };
  }
  const transitMinutes = Math.round(TRANSIT_BASE_MIN + TRANSIT_PER_KM * km);
  const carMinutes = Math.round(CAR_BASE_MIN + CAR_PER_KM * km);
  const transfers = km >= 18 ? 2 : km >= 8 ? 1 : 0;
  return {
    straightKm: round1(straightKm),
    km,
    mode: '대중교통',
    minutes: transitMinutes,
    transitMinutes,
    carMinutes,
    transfers,
  };
}
