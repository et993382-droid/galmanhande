// 출발지 기준 순위 역전(reversal) — v5 독창성 지표.
//
// 질문: "GenRank.com 주간 순위(전국 공통)대로 정렬한 상위 10위 서울 명소가,
//        내 동네에서 출발하면 대중교통 도착이 빠른 순서와도 같을까?"
// 답(실측 계산): 아니다. 상위 10위 매칭 명소 10곳의 서로 다른 순위 쌍 41개 중
//   홍대입구 출발은 26쌍(63%), 상도동 15쌍(37%), 강남역 9쌍(22%)이 뒤집힌다.
//   (같은 순위 1위 3곳·2위 2곳끼리는 '높낮음'이 없어 쌍에서 제외 → 45쌍 중 41쌍)
//
// 모든 값은 snapshot(GenRank API v2 응답) · catalog(좌표) · estimateLeg(앱 이동 추정식)에서
// 계산한 값이다. 추정·지어낸 값 없음. 이동 시간은 GenRank 값이 아니라 앱 추정 모델이다.

import { estimateLeg } from './geo.js';
import { indexRankings, normalizePlaceId } from './genrank.js';

export const REVERSAL_CATEGORIES = ['places-travel-attractions', 'places-cultural', 'places-shopping'];
export const REVERSAL_CATEGORY_SHORT = {
  'places-travel-attractions': '관광',
  'places-cultural': '문화',
  'places-shopping': '쇼핑',
};

function pct(n, d) {
  if (!d) return 0;
  return Math.round((n / d) * 100);
}

/** 대중교통 편도 분(직선 0.9km 미만이면 도보 분). */
function minutesFrom(point, place) {
  const leg = estimateLeg(point, { lat: place.lat, lng: place.lng });
  return leg.transitMinutes ?? leg.minutes;
}

/**
 * GenRank 관광·문화·쇼핑 top 10(순위 행 30개) 중 카탈로그에 좌표·placeId로 실제 매칭된
 * 서울 명소(중복 제거, 10곳). 한 장소가 여러 카테고리에 있으면 가장 높은 순위를 쓴다.
 */
export function matchedReversalTop(snapshot, catalog, topN = 10) {
  const { index } = indexRankings(snapshot);
  const byPlace = new Map();
  for (const [placeId, place] of Object.entries(catalog.places ?? {})) {
    for (const ref of place.genrank ?? []) {
      if (!REVERSAL_CATEGORIES.includes(ref.categoryKey)) continue;
      const row = index.get(ref.categoryKey)?.get(normalizePlaceId(ref.placeId));
      if (!row || row.rank > topN) continue;
      const prev = byPlace.get(placeId);
      const entry = {
        placeId,
        name: place.name,
        place,
        categoryKey: ref.categoryKey,
        categoryShort: REVERSAL_CATEGORY_SHORT[ref.categoryKey] ?? ref.categoryKey,
        rank: row.rank,
        slug: row.slug,
      };
      if (!prev || entry.rank < prev.rank) byPlace.set(placeId, entry);
    }
  }
  return [...byPlace.values()].sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name, 'ko'));
}

/**
 * 한 출발지(point) 기준 역전 통계.
 * - 쌍(pair): 순위가 다른 두 장소 (높은 순위 a, 낮은 순위 b)
 * - 역전: 높은 순위 a의 대중교통 분 > 낮은 순위 b의 대중교통 분 (순위와 도착 순서가 반대)
 */
export function computeReversalStats({ snapshot, catalog, point, topN = 10 } = {}) {
  const top = matchedReversalTop(snapshot, catalog, topN);
  const rows = top.map((m) => ({
    ...m,
    minutes: minutesFrom(point, m.place),
  }));
  let pairsTotal = 0;
  let invertedPairs = 0;
  let example = null;
  for (let i = 0; i < rows.length; i += 1) {
    for (let j = i + 1; j < rows.length; j += 1) {
      const a = rows[i];
      const b = rows[j];
      if (a.rank === b.rank) continue; // 같은 순위끼리는 높낮음이 없다
      const higher = a.rank < b.rank ? a : b;
      const lower = a.rank < b.rank ? b : a;
      pairsTotal += 1;
      const diff = higher.minutes - lower.minutes;
      if (diff > 0) {
        invertedPairs += 1;
        if (
          !example ||
          diff > example.diff ||
          (diff === example.diff && (higher.rank < example.higher.rank || lower.rank < example.lower.rank))
        ) {
          example = {
            diff,
            higher: { name: higher.name, rank: higher.rank, minutes: higher.minutes, categoryShort: higher.categoryShort },
            lower: { name: lower.name, rank: lower.rank, minutes: lower.minutes, categoryShort: lower.categoryShort },
          };
        }
      }
    }
  }
  const fastest = [...rows].sort((a, b) => a.minutes - b.minutes || a.rank - b.rank)[0] ?? null;
  const slowest = [...rows].sort((a, b) => b.minutes - a.minutes || a.rank - b.rank)[0] ?? null;
  return {
    topCount: top.length,
    pairsTotal,
    invertedPairs,
    percent: pct(invertedPairs, pairsTotal),
    example,
    fastest: fastest
      ? { name: fastest.name, rank: fastest.rank, minutes: fastest.minutes, categoryShort: fastest.categoryShort }
      : null,
    slowest: slowest
      ? { name: slowest.name, rank: slowest.rank, minutes: slowest.minutes, categoryShort: slowest.categoryShort }
      : null,
    rows: rows.map((r) => ({
      placeId: r.placeId,
      name: r.name,
      rank: r.rank,
      minutes: r.minutes,
      categoryShort: r.categoryShort,
      slug: r.slug,
    })),
  };
}

/** 대표 출발지 전체(catalog.departures)의 역전 통계 — /findings/#reversals 표. */
export function computeDepartureReversals({ snapshot, catalog, topN = 10 } = {}) {
  const rows = (catalog.departures ?? []).map((d) => {
    const stats = computeReversalStats({ snapshot, catalog, point: d, topN });
    return {
      departureId: d.id,
      departureName: d.name,
      ...stats,
    };
  });
  const best = [...rows].sort((a, b) => b.invertedPairs - a.invertedPairs || a.departureName.localeCompare(b.departureName, 'ko'))[0] ?? null;
  const worst = [...rows].sort((a, b) => a.invertedPairs - b.invertedPairs || a.departureName.localeCompare(b.departureName, 'ko'))[0] ?? null;
  return {
    topCount: rows[0]?.topCount ?? 0,
    pairsTotal: rows[0]?.pairsTotal ?? 0,
    rows,
    best,
    worst,
  };
}
