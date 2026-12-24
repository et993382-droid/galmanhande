// 코스 생성 로직
// - 일반 AI 추천 코스: 출발지를 묻지 않았을 때 흔히 나오는 서울 인기 장소 조합(예시, 프로필별).
// - 동선 정리 코스: 출발지 반경 routeMaxKm 안의 실제 장소 중 프로필에 맞는 곳을
//   오전 → 점심 → 오후 순서로, 총 도로 이동거리가 가장 짧은 조합으로 고른다.
// GenRank 2026-52 주간 순위(스냅샷)는 실제 공개 값이고, 좌표·이동시간은 추정치다.

import { haversineKm, estimateLeg, round1 } from './geo.js';
import { formatKm, formatMinutes, mapLinks } from './format.js';

export const SLOTS = ['morning', 'lunch', 'afternoon'];
export const SLOT_LABEL = { morning: '오전', lunch: '점심', afternoon: '오후' };
export const MODES = ['both', 'route', 'ai'];

/** 동행이 쓸 수 있는 아이 연령대 목록(카탈로그 순서 유지). */
export function ageBandsFor(catalog, companion) {
  const ids = companion?.ageBands;
  if (!Array.isArray(ids) || ids.length === 0) return [];
  const all = catalog.ageBands ?? [];
  return ids.map((id) => all.find((b) => b.id === id)).filter(Boolean);
}

/** 프로필 키: 아이랑이면 `family:toddler` 처럼 연령대까지 붙인다. */
export function profileKeyFor(catalog, companionId, age) {
  const companion = catalog.companions.find((c) => c.id === companionId);
  if (!companion) return null;
  const bands = ageBandsFor(catalog, companion);
  if (bands.length === 0) return companion.id;
  const band = bands.find((b) => b.id === age) ?? bands[0];
  return `${companion.id}:${band.id}`;
}

/** 프로필 표시 이름: "아이랑 · 유치·초등저 (5~9세)" / "커플" */
export function profileLabelFor(catalog, companionId, age) {
  const companion = catalog.companions.find((c) => c.id === companionId);
  if (!companion) return '';
  const bands = ageBandsFor(catalog, companion);
  if (bands.length === 0) return companion.name;
  const band = bands.find((b) => b.id === age) ?? bands[0];
  return `${companion.name} · ${band.name}`;
}

/** 장소에 붙은 GenRank 순위를 스냅샷에서 확인해 배지로 돌려준다. */
export function genrankBadges(snapshot, place) {
  const out = [];
  for (const g of place?.genrank ?? []) {
    const category = snapshot?.categories?.find((c) => c.key === g.categoryKey);
    if (!category) continue;
    const item = (category.rankings ?? []).find((r) => r.rank === g.rank);
    if (!item) continue;
    out.push({ categoryKey: g.categoryKey, categoryName: category.name, rank: g.rank, name: item.name });
  }
  return out;
}

/** 장소 프로필 키: `family:toddler` → `toddler`, `couple` → `couple`. */
export function placeProfileKey(profileKey) {
  return String(profileKey ?? '').includes(':') ? profileKey.split(':')[1] : profileKey;
}

function makeStop({
  placeId,
  place,
  slot,
  leg,
  fromLabel,
  profileKey,
  transitHint = null,
  snapshot,
}) {
  const profile = place.profiles?.[placeProfileKey(profileKey)] ?? {};
  return {
    placeId,
    name: place.name,
    category: place.category,
    area: place.area,
    region: place.region,
    slot,
    coord: { lat: place.lat, lng: place.lng },
    searchName: place.searchName,
    note: profile.note ?? null,
    caution: place.caution ?? null,
    genrank: genrankBadges(snapshot, place),
    leg,
    transitHint: transitHint ?? null,
    fromLabel,
    mapLinks: mapLinks(place.searchName ?? place.name, place.lat, place.lng),
  };
}

function finishCourse({ kind, title, subtitle, stops, departureCoord }) {
  const legs = stops.map((s) => s.leg);
  const totalKm = round1(legs.reduce((sum, l) => sum + l.km, 0));
  const totalStraightKm = round1(legs.reduce((sum, l) => sum + l.straightKm, 0));
  const totalMinutes = legs.reduce((sum, l) => sum + l.minutes, 0);
  const totalTransfers = legs.reduce((sum, l) => sum + (l.transfers ?? 0), 0);
  const carLegs = legs.filter((l) => Number.isFinite(l.carMinutes));
  const totalCarMinutes = carLegs.length
    ? carLegs.reduce((sum, l) => sum + l.carMinutes, 0) + (legs.length - carLegs.length) * 5
    : null;
  const maxFromDepartureKm = round1(
    Math.max(...stops.map((s) => haversineKm(departureCoord, s.coord))),
  );
  return {
    kind,
    title,
    subtitle,
    stops,
    totalKm,
    totalStraightKm,
    totalMinutes,
    totalCarMinutes,
    totalTransfers,
    totalKmLabel: formatKm(totalKm),
    totalTimeLabel: formatMinutes(totalMinutes),
    maxFromDepartureKm,
  };
}

/** 일반 AI 추천 코스 — 출발지와 무관하게, 프로필별 서울 인기 장소 3곳을 이어 붙인다. */
export function buildAiCourse({ snapshot, catalog, departure, profileKey }) {
  const cfg = catalog.aiCourses?.[profileKey];
  if (!cfg) return null;
  const departureCoord = { lat: departure.lat, lng: departure.lng };
  let prevCoord = departureCoord;
  let prevLabel = departure.name;
  const stops = [];
  for (const step of cfg.stops) {
    const place = catalog.places?.[step.placeId];
    if (!place) return null;
    const coord = { lat: place.lat, lng: place.lng };
    const leg = estimateLeg(prevCoord, coord);
    stops.push(
      makeStop({
        placeId: step.placeId,
        place,
        slot: step.slot,
        leg,
        fromLabel: prevLabel,
        profileKey,
        transitHint: step.transitHint ?? null,
        snapshot,
      }),
    );
    prevCoord = coord;
    prevLabel = place.name;
  }
  if (stops.length < 3) return null;
  return finishCourse({
    kind: 'ai',
    title: '일반 AI 추천 코스',
    subtitle: cfg.title,
    stops,
    departureCoord,
  });
}

function routeCandidates(catalog, departure, profileKey, slot) {
  const maxKm = catalog.routeMaxKm ?? 3;
  const fitKey = placeProfileKey(profileKey);
  const out = [];
  const zone = departure.zone ?? departure.id;
  for (const [id, place] of Object.entries(catalog.places ?? {})) {
    const profile = place.profiles?.[fitKey];
    if (!profile) continue;
    if (!Array.isArray(place.zones) || !place.zones.includes(zone)) continue;
    const slots = Array.isArray(profile.slots) ? profile.slots : place.slots;
    if (!Array.isArray(slots) || !slots.includes(slot)) continue;
    const coord = { lat: place.lat, lng: place.lng };
    const dist = haversineKm(departure, coord);
    if (dist > maxKm) continue;
    out.push({ id, place, coord, dist, fit: profile.fit ?? 1 });
  }
  return out;
}

/** 동선 정리 코스의 이동 예산 기본값 — 반경(직선) 안에서 총 도로 이동거리·시간이 이 범위에 드는 조합만 고른다. */
export const ROUTE_BUDGET_DEFAULT = { minKm: 1.5, maxKm: 5.5, minMinutes: 15, maxMinutes: 28 };
/** 적합도(fit) 1점을 이동거리 몇 km를 아끼는 것과 같이 볼지. */
export const ROUTE_FIT_WEIGHT = 0.55;
/** 같은 예산 안에 들면 2곳보다 3곳(오전·점심·오후) 코스를 살짝 우선한다. */
export const ROUTE_THIRD_STOP_BONUS = 0.9;

/** 오전·점심·오후 3곳 조합과, 3곳이 예산을 넘을 때를 위한 2곳(반나절) 조합. */
function routeCombos(pools) {
  const combos = [];
  for (const m of pools.morning) {
    for (const l of pools.lunch) {
      if (l.id === m.id) continue;
      for (const a of pools.afternoon) {
        if (a.id === m.id || a.id === l.id) continue;
        combos.push([
          { item: m, slot: 'morning' },
          { item: l, slot: 'lunch' },
          { item: a, slot: 'afternoon' },
        ]);
      }
    }
  }
  const pairs = [
    ['morning', 'lunch'],
    ['morning', 'afternoon'],
    ['lunch', 'afternoon'],
  ];
  for (const [s0, s1] of pairs) {
    for (const x of pools[s0]) {
      for (const y of pools[s1]) {
        if (x.id === y.id) continue;
        combos.push([
          { item: x, slot: s0 },
          { item: y, slot: s1 },
        ]);
      }
    }
  }
  return combos;
}

/**
 * 동선 정리 코스 — 출발지 반경 안의 실제 장소 중 프로필에 맞는 곳을 오전·점심·오후 순서로 이어,
 * 총 이동이 예산(1.5~5.5km · 15~28분) 안에 드는 2~3곳 조합 중
 * `총 이동거리 − 0.55 × 적합도 합 − (3곳이면 0.9)`가 가장 낮은 조합을 고른다.
 */
export function buildRouteCourse({ snapshot, catalog, departure, profileKey }) {
  const departureCoord = { lat: departure.lat, lng: departure.lng };
  const maxKm = catalog.routeMaxKm ?? 3;
  const budget = { ...ROUTE_BUDGET_DEFAULT, ...(catalog.routeBudget ?? {}) };
  const pools = Object.fromEntries(
    SLOTS.map((slot) => [slot, routeCandidates(catalog, departure, profileKey, slot)]),
  );
  const combos = routeCombos(pools);
  if (combos.length === 0) return null;

  let best = null;
  for (const combo of combos) {
    let prev = departureCoord;
    const legs = [];
    for (const { item } of combo) {
      legs.push(estimateLeg(prev, item.coord));
      prev = item.coord;
    }
    const totalKm = round1(legs.reduce((sum, x) => sum + x.km, 0));
    const totalMinutes = legs.reduce((sum, x) => sum + x.minutes, 0);
    if (totalKm < budget.minKm - 1e-9 || totalKm > budget.maxKm + 1e-9) continue;
    if (totalMinutes < budget.minMinutes || totalMinutes > budget.maxMinutes) continue;
    const fitSum = combo.reduce((sum, { item }) => sum + item.fit, 0);
    const score =
      totalKm - ROUTE_FIT_WEIGHT * fitSum - (combo.length === 3 ? ROUTE_THIRD_STOP_BONUS : 0);
    const tieKey = combo.map(({ item }) => item.id).join('>');
    if (
      !best ||
      score < best.score - 1e-9 ||
      (Math.abs(score - best.score) <= 1e-9 &&
        (totalKm < best.totalKm - 1e-9 ||
          (Math.abs(totalKm - best.totalKm) <= 1e-9 &&
            (totalMinutes < best.totalMinutes ||
              (totalMinutes === best.totalMinutes && tieKey < best.tieKey)))))
    ) {
      best = { combo, legs, totalKm, totalMinutes, fitSum, score, tieKey };
    }
  }
  if (!best) return null;

  let prevLabel = departure.name;
  const stops = [];
  best.combo.forEach(({ item, slot }, index) => {
    stops.push(
      makeStop({
        placeId: item.id,
        place: item.place,
        slot: SLOT_LABEL[slot],
        leg: best.legs[index],
        fromLabel: prevLabel,
        profileKey,
        snapshot,
      }),
    );
    prevLabel = item.place.name;
  });

  const stopCount = stops.length;
  return finishCourse({
    kind: 'route',
    title: '동선 정리 코스',
    subtitle: `${departure.name} 출발 · 반경 ${maxKm}km 안 · ${stopCount}곳 ${
      stopCount === 3 ? '알찬 코스' : '반나절 코스'
    }`,
    stops,
    departureCoord,
  });
}

export function defaultSelection(catalog) {
  const departureId = catalog.departures[0]?.id ?? 'sangdo';
  const companionId = catalog.companions[0]?.id ?? 'family';
  const companion = catalog.companions.find((c) => c.id === companionId);
  const bands = ageBandsFor(catalog, companion);
  const age = bands.length ? (companion.defaultAge ?? bands[0].id) : null;
  return { departureId, companionId, mode: 'both', age };
}

/**
 * 선택값이 카탈로그에 없으면 기본값으로 되돌린다.
 * age는 아이 연령대가 있는 동행(아이랑)일 때만 유지하고, 없거나 잘못되면 기본 연령대로 채운다.
 * mode: both(둘 다 보기) | route(동선 정리) | ai(일반 AI 추천)
 */
export function normalizeSelection(catalog, raw) {
  const base = defaultSelection(catalog);
  const departureId = catalog.departures.some((d) => d.id === raw?.from)
    ? raw.from
    : base.departureId;
  const companionId = catalog.companions.some((c) => c.id === raw?.with)
    ? raw.with
    : base.companionId;
  const mode = MODES.includes(raw?.mode) ? raw.mode : base.mode;
  const companion = catalog.companions.find((c) => c.id === companionId);
  const bands = ageBandsFor(catalog, companion);
  let age = null;
  if (bands.length > 0) {
    const preferred = companion.defaultAge ?? bands[0].id;
    age = bands.some((b) => b.id === raw?.age) ? raw.age : preferred;
  }
  return { departureId, companionId, mode, age };
}

/** 전체 결과를 만든다. 후보가 없으면 { error: { code, message } }. */
export function buildResult({ snapshot, catalog, departureId, companionId, mode, age }) {
  if (!snapshot?.categories?.length || !catalog?.departures?.length) {
    return {
      error: {
        code: 'NO_DATA',
        message: 'GenRank 순위 스냅샷을 읽지 못했습니다. 잠시 후 다시 시도해 주세요.',
      },
    };
  }
  const selection = normalizeSelection(catalog, {
    from: departureId,
    with: companionId,
    mode,
    age,
  });
  const departure = catalog.departures.find((d) => d.id === selection.departureId);
  const companion = catalog.companions.find((c) => c.id === selection.companionId);
  const ageBand = selection.age
    ? (ageBandsFor(catalog, companion).find((b) => b.id === selection.age) ?? null)
    : null;
  const profileKey = profileKeyFor(catalog, selection.companionId, selection.age);

  const route = buildRouteCourse({ snapshot, catalog, departure, profileKey });
  if (!route) {
    return {
      error: {
        code: 'NO_CANDIDATE',
        message: `${departure.name} 출발 · ${profileLabelFor(
          catalog,
          selection.companionId,
          selection.age,
        )} 조건에 맞는 권역 안 장소를 찾지 못했습니다. 다른 동네나 동행을 골라 주세요.`,
      },
    };
  }
  const ai = buildAiCourse({ snapshot, catalog, departure, profileKey });

  const compare =
    ai && route
      ? {
          kmDiff: round1(Math.max(0, ai.totalKm - route.totalKm)),
          minutesDiff: Math.max(0, ai.totalMinutes - route.totalMinutes),
          kmRatio: route.totalKm > 0 ? round1(ai.totalKm / route.totalKm) : 0,
          roundTripMinutesDiff: Math.max(0, ai.totalMinutes - route.totalMinutes) * 2,
        }
      : null;

  return {
    selection: { ...selection },
    departure,
    companion,
    ageBand,
    profileKey,
    profileLabel: profileLabelFor(catalog, selection.companionId, selection.age),
    mode: selection.mode,
    week: snapshot.meta?.measuredWeek ?? null,
    meta: snapshot.meta ?? {},
    ai,
    route,
    compare,
    error: null,
  };
}
