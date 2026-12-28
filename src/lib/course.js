// 코스 생성 로직
// - 서울 인기 명소 코스: 출발지를 묻지 않았을 때 AI가 흔히 추천하는 서울 인기 명소를
//   한 권역 안에서 실제로 하루에 갈 만한 오전 → 점심 → 오후 순서로 엮은 예시(프로필별, 출발지 미고려).
// - 내 동네 권역 동선 코스: 출발지 반경 routeMaxKm 안의 실제 장소 중 프로필에 맞는 곳을
//   오전 → 점심 → 오후 순서로, 총 도로 이동거리가 가장 짧은 조합으로 고른다.
// GenRank 순위(스냅샷/API 응답)는 장소 ID(placeId, GenRank slug)로 장소와 연결한다.
// 좌표·이동시간은 추정치다.

import { haversineKm, estimateLeg, round1 } from './geo.js';
import { formatKm, formatMinutes, mapLinks } from './format.js';
import {
  genrankBadges,
  genrankSignal,
  categoryMaxScores,
  indexRankings,
  normalizePlaceId,
} from './genrank.js';
import {
  CUSTOM_DEPARTURE_ID,
  normalizeCustom,
  resolveCustomDeparture,
  zoneLabelFor,
} from './departure.js';

export { genrankBadges, CUSTOM_DEPARTURE_ID };
export const DEPARTURE_BASIS_LABEL = {
  'custom-near-direct': '권역 안 · 선택한 출발지 기준',
  'custom-near-anchor': '권역 기준 조합 · 선택한 출발지 기준 재계산',
  'custom-zone-direct': '가까운 권역 장소 · 선택한 출발지 기준',
  'custom-zone-anchor': '가까운 권역 장소 기준 · 선택한 출발지 기준 재계산',
};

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

/** 장소 프로필 키: `family:toddler` → `toddler`, `couple` → `couple`. */
export function placeProfileKey(profileKey) {
  return String(profileKey ?? '').includes(':') ? profileKey.split(':')[1] : profileKey;
}

/**
 * GenRank 가중치 — GenRank API v2 스냅샷의 순위(rank)·점수(score)·이전 순위(previousRank)를
 * 코스 후보 점수·정렬·추천 이유의 실제 입력으로 쓴다.
 * - 서울 인기 코스: 슬롯 후보(카탈로그 aiCandidates) 중
 *   `0.1 × 프로필 적합도 + 1.0 × GenRank 정규화 점수 + 0.05 × 변동 가중` 이 가장 높은 곳.
 * - 내 동네 동선: 조합 점수에서
 *   `총 도로km − 0.55 × 적합도 합 − (3곳 0.9) − 1.0 × GenRank 정규화 점수 합 − 0.1 × 변동 가중` 이 가장 낮은 조합.
 */
export const AI_FIT_WEIGHT = 0.1;
export const AI_GENRANK_WEIGHT = 1.0;
export const AI_MOMENTUM_WEIGHT = 0.05;
export const ROUTE_GENRANK_WEIGHT = 1.0;
export const ROUTE_MOMENTUM_WEIGHT = 0.1;
export const AI_SELECTION_FORMULA =
  '0.1 × 프로필 적합도 + 1.0 × GenRank 정규화 점수(카테고리 최고 점수 대비) + 0.05 × 변동 가중((지난주 순위 − 이번 주 순위) ÷ 10)';
export const ROUTE_SELECTION_FORMULA =
  '총 도로km − 0.55 × 적합도 합 − (3곳이면 0.9) − 1.0 × GenRank 정규화 점수 합 − 0.1 × 변동 가중 합';

/** 스냅샷 색인·카테고리 최고 점수·장소별 GenRank 신호 캐시. */
function createSelectionContext(snapshot) {
  const { index } = indexRankings(snapshot);
  const categories = new Map((snapshot?.categories ?? []).map((c) => [c.key, c]));
  const maxScores = categoryMaxScores(snapshot);
  return { index, categories, maxScores, cache: new Map() };
}

function signalFor(ctx, snapshot, placeId, place) {
  if (!ctx.cache.has(placeId)) {
    ctx.cache.set(
      placeId,
      genrankSignal(snapshot, place, {
        index: ctx.index,
        categories: ctx.categories,
        maxScores: ctx.maxScores,
      }),
    );
  }
  return ctx.cache.get(placeId);
}

export function signalForPlace(ctx, snapshot, placeId, place) {
  return signalFor(ctx, snapshot, placeId, place);
}

export { createSelectionContext };

export function formatRankChange(signal) {
  if (!signal || signal.rankChange === null || signal.rankChange === undefined) return '지난주 순위 없음';
  if (signal.rankChange > 0) return `지난주 ${signal.previousRank}위 → ${signal.rank}위 (▲${signal.rankChange})`;
  if (signal.rankChange < 0) return `지난주 ${signal.previousRank}위 → ${signal.rank}위 (▼${Math.abs(signal.rankChange)})`;
  return `지난주 ${signal.previousRank}위 → ${signal.rank}위 (변동 없음)`;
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
  ctx = null,
  selectionReason = null,
}) {
  const profile = place.profiles?.[placeProfileKey(profileKey)] ?? {};
  const signal = ctx ? signalFor(ctx, snapshot, placeId, place) : null;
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
    genrankSignal: signal,
    // GenRank 장소(브랜드) 페이지(/ko-kr/e/{slug}) 링크용 slug — 순위권(top 50) 밖이어도 참조가 있으면 남긴다.
    genrankSlug: (place.genrank ?? []).map((r) => normalizePlaceId(r?.placeId)).find(Boolean) ?? null,
    leg,
    transitHint: transitHint ?? null,
    fromLabel,
    selectionReason,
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

/** 서울 인기 명소 코스 — 프로필별 후보 슬롯(aiCandidates)에서 GenRank 가중 점수가 가장 높은 장소를 고른다. */
export function buildAiCourse({ snapshot, catalog, departure, profileKey, ctx = null }) {
  const cfg = catalog.aiCourses?.[profileKey];
  if (!cfg) return null;
  const context = ctx ?? createSelectionContext(snapshot);
  const departureCoord = { lat: departure.lat, lng: departure.lng };
  const slate = catalog.aiCandidates?.[profileKey] ?? null;
  const fitKey = placeProfileKey(profileKey);
  const chosenSlots = [];

  for (let i = 0; i < SLOTS.length; i += 1) {
    const slot = SLOTS[i];
    const curatedStep = cfg.stops[i] ?? null;
    const candidateIds = Array.isArray(slate?.[slot]) && slate[slot].length > 0
      ? slate[slot]
      : curatedStep
        ? [curatedStep.placeId]
        : [];
    const evaluated = [];
    candidateIds.forEach((id, order) => {
      const place = catalog.places?.[id];
      if (!place) return;
      const fit = place.profiles?.[fitKey]?.fit ?? 0;
      const signal = signalFor(context, snapshot, id, place);
      const norm = signal?.norm ?? 0;
      const momentum = signal?.momentum ?? 0;
      const score = round3(
        AI_FIT_WEIGHT * fit + AI_GENRANK_WEIGHT * norm + AI_MOMENTUM_WEIGHT * momentum,
      );
      evaluated.push({ placeId: id, place, name: place.name, fit, signal, norm, momentum, score, order });
    });
    if (evaluated.length === 0) continue;
    const byScore = [...evaluated].sort((a, b) => {
      if (Math.abs(a.score - b.score) > 1e-9) return b.score - a.score;
      return a.order - b.order;
    });
    const byFit = [...evaluated].sort((a, b) => b.fit - a.fit || a.order - b.order);
    chosenSlots.push({
      slot,
      slotLabel: SLOT_LABEL[slot],
      curatedStep,
      winner: byScore[0],
      fitOnly: byFit[0],
      candidates: byScore,
    });
  }
  if (chosenSlots.length < 3) return null;

  let prevCoord = departureCoord;
  let prevLabel = departure.name;
  const stops = [];
  for (const { slot, slotLabel, curatedStep, winner, candidates } of chosenSlots) {
    const place = winner.place;
    const coord = { lat: place.lat, lng: place.lng };
    const leg = estimateLeg(prevCoord, coord);
    const transitHint =
      curatedStep?.placeId === winner.placeId
        ? curatedStep.transitHint
        : `대중교통 이동 · ${place.area}`;
    const signal = winner.signal;
    const genrankPhrase = signal
      ? `GenRank ${signal.categoryName} ${signal.rank}위·${signal.score}점(정규화 ${signal.norm.toFixed(2)}, ${formatRankChange(signal)})`
      : 'GenRank 순위권 밖(0점 가정) 가능';
    const reason = `후보 ${candidates.length}곳 중 GenRank 가중 1위 — 적합도 ${winner.fit}×${AI_FIT_WEIGHT} + ${genrankPhrase}×${AI_GENRANK_WEIGHT} + 변동 ${winner.momentum.toFixed(2)}×${AI_MOMENTUM_WEIGHT} = ${winner.score.toFixed(3)}점`;
    stops.push(
      makeStop({
        placeId: winner.placeId,
        place,
        slot: slotLabel,
        leg,
        fromLabel: prevLabel,
        profileKey,
        transitHint,
        snapshot,
        ctx: context,
        selectionReason: reason,
      }),
    );
    prevCoord = coord;
    prevLabel = place.name;
  }

  const subtitle = cfg.area
    ? `출발지 미고려 · ${cfg.area} · ${cfg.title}`
    : `출발지 미고려 · ${cfg.title}`;
  const course = finishCourse({
    kind: 'ai',
    title: '서울 인기 명소 코스',
    subtitle,
    stops,
    departureCoord,
  });
  course.selection = {
    method: 'ai-genrank-weighted-slate',
    formula: AI_SELECTION_FORMULA,
    weights: { fit: AI_FIT_WEIGHT, genrank: AI_GENRANK_WEIGHT, momentum: AI_MOMENTUM_WEIGHT },
    week: snapshot?.meta?.measuredWeek ?? null,
    source: 'GenRank.com API v2 /api/v2/categories/{categoryKey}/rankings (2026-53 스냅샷)',
    slots: chosenSlots.map(({ slot, slotLabel, winner, fitOnly, candidates, curatedStep }) => ({
      slot: slotLabel,
      slotKey: slot,
      curatedPlaceId: curatedStep?.placeId ?? null,
      chosen: serializeCandidate(winner),
      fitOnly: serializeCandidate(fitOnly),
      genrankFlip: winner.placeId !== fitOnly.placeId,
      candidates: candidates.map(serializeCandidate),
    })),
    genrankFlips: chosenSlots
      .filter((s) => s.winner.placeId !== s.fitOnly.placeId)
      .map(({ slotLabel, winner, fitOnly }) => ({
        slot: slotLabel,
        chosen: { placeId: winner.placeId, name: winner.name, score: winner.score, fit: winner.fit },
        fitOnly: { placeId: fitOnly.placeId, name: fitOnly.name, score: fitOnly.score, fit: fitOnly.fit },
      })),
    genrankWeightedScore: round3(
      chosenSlots.reduce((sum, s) => sum + s.winner.score, 0),
    ),
  };
  return course;
}

function round3(n) {
  return Math.round(n * 1000) / 1000;
}

function serializeCandidate(c) {
  return {
    placeId: c.placeId,
    name: c.name,
    fit: c.fit,
    score: c.score,
    norm: round3(c.norm),
    momentum: round3(c.momentum),
    genrank: c.signal
      ? {
          categoryKey: c.signal.categoryKey,
          categoryName: c.signal.categoryName,
          placeId: c.signal.placeId,
          rank: c.signal.rank,
          score: c.signal.score,
          previousRank: c.signal.previousRank,
          rankChange: c.signal.rankChange,
        }
      : null,
  };
}

function routeCandidates(catalog, departure, profileKey, slot, snapshot = null, ctx = null) {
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
    const signal = snapshot && ctx ? signalFor(ctx, snapshot, id, place) : null;
    out.push({ id, place, coord, dist, fit: profile.fit ?? 1, signal });
  }
  return out;
}

/** 내 동네 권역 동선 코스의 이동 예산 기본값 — 반경(직선) 안에서 총 도로 이동거리·시간이 이 범위에 드는 조합만 고른다. */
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
 * 출발지 권역(zone) + 반경 안의 장소로 오전·점심·오후 2~3곳 조합을 고른다(점수 계산만).
 * 후보가 없거나 이동 예산(1.5~5.5km · 15~28분)을 만족하는 조합이 없으면 null.
 */
function selectRouteCombo({ catalog, departure, profileKey, snapshot = null, ctx = null }) {
  const departureCoord = { lat: departure.lat, lng: departure.lng };
  const budget = { ...ROUTE_BUDGET_DEFAULT, ...(catalog.routeBudget ?? {}) };
  const pools = Object.fromEntries(
    SLOTS.map((slot) => [
      slot,
      routeCandidates(catalog, departure, profileKey, slot, snapshot, ctx),
    ]),
  );
  const combos = routeCombos(pools);
  if (combos.length === 0) return null;

  const valid = [];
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
    // GenRank API 응답(순위·점수·이전 순위)을 조합 점수의 실제 입력으로 쓴다.
    const genrankNormSum = round3(combo.reduce((sum, { item }) => sum + (item.signal?.norm ?? 0), 0));
    const momentumSum = round3(combo.reduce((sum, { item }) => sum + (item.signal?.momentum ?? 0), 0));
    const genrankWeighted = round3(
      ROUTE_GENRANK_WEIGHT * genrankNormSum + ROUTE_MOMENTUM_WEIGHT * momentumSum,
    );
    const baseScore = round3(
      totalKm - ROUTE_FIT_WEIGHT * fitSum - (combo.length === 3 ? ROUTE_THIRD_STOP_BONUS : 0),
    );
    const score = round3(baseScore - genrankWeighted);
    const tieKey = combo.map(({ item }) => item.id).join('>');
    valid.push({
      combo,
      legs,
      totalKm,
      totalMinutes,
      fitSum,
      genrankNormSum,
      momentumSum,
      genrankWeighted,
      baseScore,
      score,
      tieKey,
    });
  }
  if (valid.length === 0) return null;
  valid.sort(
    (a, b) =>
      a.score - b.score ||
      a.totalKm - b.totalKm ||
      a.totalMinutes - b.totalMinutes ||
      a.tieKey.localeCompare(b.tieKey),
  );
  const best = valid[0];
  best.alternatives = valid.slice(1, 4);
  best.evaluatedCount = valid.length;
  best.budget = budget;
  return best;
}

/** 고른 조합의 점수·GenRank 입력을 화면·정적 페이지에 그대로 보여 주기 위한 메타. */
function routeSelectionMeta(best, snapshot) {
  const describe = (rec) => ({
    placeIds: rec.combo.map(({ item }) => item.id),
    names: rec.combo.map(({ item }) => item.place.name),
    slots: rec.combo.map(({ slot }) => SLOT_LABEL[slot]),
    totalKm: rec.totalKm,
    totalMinutes: rec.totalMinutes,
    fitSum: rec.fitSum,
    genrankNormSum: rec.genrankNormSum,
    momentumSum: rec.momentumSum,
    genrankWeighted: rec.genrankWeighted,
    baseScore: rec.baseScore,
    score: rec.score,
  });
  const genrankUsed = [];
  const seen = new Set();
  for (const { item } of best.combo) {
    if (seen.has(item.id) || !item.signal) continue;
    seen.add(item.id);
    genrankUsed.push({
      placeId: item.id,
      name: item.place.name,
      categoryKey: item.signal.categoryKey,
      categoryName: item.signal.categoryName,
      rank: item.signal.rank,
      score: item.signal.score,
      previousRank: item.signal.previousRank,
      rankChange: item.signal.rankChange,
      norm: round3(item.signal.norm),
      momentum: round3(item.signal.momentum),
    });
  }
  return {
    method: 'route-genrank-weighted-combo',
    formula: ROUTE_SELECTION_FORMULA,
    weights: {
      fit: ROUTE_FIT_WEIGHT,
      thirdStopBonus: ROUTE_THIRD_STOP_BONUS,
      genrank: ROUTE_GENRANK_WEIGHT,
      momentum: ROUTE_MOMENTUM_WEIGHT,
    },
    week: snapshot?.meta?.measuredWeek ?? null,
    source: 'GenRank.com API v2 /api/v2/categories/{categoryKey}/rankings (2026-53 스냅샷)',
    budget: best.budget,
    chosen: describe(best),
    evaluatedCount: best.evaluatedCount ?? 1,
    alternatives: (best.alternatives ?? []).map(describe),
    genrankUsed,
  };
}

/** 고른 조합을 실제 출발지(departure) 기준으로 구간·합계를 다시 계산해 코스 객체로 만든다. */
function materializeRoute({ best, departure, profileKey, snapshot, title, subtitle, ctx = null }) {
  const context = ctx ?? createSelectionContext(snapshot);
  const departureCoord = { lat: departure.lat, lng: departure.lng };
  let prevCoord = departureCoord;
  let prevLabel = departure.name;
  const stops = [];
  best.combo.forEach(({ item, slot }) => {
    const leg = estimateLeg(prevCoord, item.coord);
    stops.push(
      makeStop({
        placeId: item.id,
        place: item.place,
        slot: SLOT_LABEL[slot],
        leg,
        fromLabel: prevLabel,
        profileKey,
        snapshot,
        ctx: context,
      }),
    );
    prevCoord = item.coord;
    prevLabel = item.place.name;
  });
  const route = finishCourse({ kind: 'route', title, subtitle, stops, departureCoord });
  route.selection = routeSelectionMeta(best, snapshot);
  return route;
}

function stopKindLabel(stopCount) {
  return `${stopCount}곳 ${stopCount === 3 ? '알찬 코스' : '반나절 코스'}`;
}

function kmPhrase(km) {
  if (!Number.isFinite(km)) return '';
  return km < 0.05 ? '바로 근처' : `직선 ${round1(km)}km`;
}

/** 커스텀 출발지 결과에 붙는 솔직한 기준 안내(프리셋 출발지면 null). */
export function departureNoteFor(catalog, departure, route) {
  if (!departure?.custom) return null;
  const basis = route?.departureBasis;
  if (!basis) return null;
  const maxKm = catalog.routeMaxKm ?? 3;
  const presetName = departure.nearPreset?.name ?? '';
  const presetKm = departure.nearPreset?.km;
  const nearestPlace = departure.nearestZonePlace ?? null;
  const zoneName = basis.zoneName;
  if (basis.kind === 'custom-direct') {
    if (departure.zoneBasis === 'near-preset') {
      return {
        basis: 'custom-near-direct',
        text: `선택한 출발지가 ${presetName} 권역 안(${presetName} 기준 ${kmPhrase(presetKm)})이라 ${zoneName} 권역 장소로 동선을 짰고, 이동 거리·시간은 선택한 출발지 기준으로 계산했습니다.`,
      };
    }
    const near = nearestPlace ?? (departure.anchorPlace ? { name: departure.anchorPlace.name, km: departure.anchorPlace.km } : null);
    return {
      basis: 'custom-zone-direct',
      text: `선택한 출발지는 6개 대표 출발지 권역 밖이지만 가장 가까운 ${zoneName} 권역 장소${near ? `(${near.name} ${kmPhrase(near.km)})` : ''}가 반경 ${maxKm}km 안에 있어, ${zoneName} 권역 장소로 동선을 짰습니다. 이동 거리·시간은 선택한 출발지 기준입니다.`,
    };
  }
  if (departure.zoneBasis === 'near-preset') {
    return {
      basis: 'custom-near-anchor',
      text: `선택한 출발지가 ${presetName} 권역 안(${presetName} 기준 ${kmPhrase(presetKm)})이지만 그 주변 반경 ${maxKm}km 안에서 조건에 맞는 조합을 찾지 못해, ${zoneName} 권역 기준 조합(${basis.anchorName} 기준)에 선택한 출발지에서 첫 장소까지의 실제 이동거리·시간을 더해 다시 계산했습니다.`,
    };
  }
  return {
    basis: 'custom-zone-anchor',
    text: `선택한 출발지는 6개 대표 출발지 권역 밖이라, 장소 데이터가 가장 가까운 ${zoneName} 권역${nearestPlace ? `(${nearestPlace.name} ${kmPhrase(nearestPlace.km)})` : ''} 장소로 동선을 짰습니다(${basis.anchorName} 기준 조합). 이동 거리·시간은 선택한 출발지 기준으로 다시 계산했습니다.`,
  };
}

/**
 * 내 동네 권역 동선 코스 — 출발지 반경 안의 실제 장소 중 프로필에 맞는 곳을 오전·점심·오후 순서로 이어,
 * 총 이동이 예산(1.5~5.5km · 15~28분) 안에 드는 2~3곳 조합 중
 * `총 이동거리 − 0.55 × 적합도 합 − (3곳이면 0.9)`가 가장 낮은 조합을 고른다.
 * 커스텀 출발지: ① 선택한 좌표 기준으로 먼저 찾고, ② 없으면 권역 기준 조합을 골라 실제 출발지 기준으로 다시 계산한다.
 */
export function buildRouteCourse({ snapshot, catalog, departure, profileKey, ctx = null }) {
  const maxKm = catalog.routeMaxKm ?? 3;
  const title = '내 동네 권역 동선 코스';
  const context = ctx ?? createSelectionContext(snapshot);

  if (!departure.custom) {
    const best = selectRouteCombo({ catalog, departure, profileKey, snapshot, ctx: context });
    if (!best) return null;
    return materializeRoute({
      best,
      departure,
      profileKey,
      snapshot,
      title,
      subtitle: `${departure.name} 출발 · 반경 ${maxKm}km 안 · ${stopKindLabel(best.combo.length)}`,
      ctx: context,
    });
  }

  const zone = departure.zone;
  const zoneName = zoneLabelFor(catalog, zone);
  const isNear = departure.zoneBasis === 'near-preset';

  // ① 선택한 출발지 주변 반경 안에서 바로 조합을 찾는다.
  const direct = selectRouteCombo({ catalog, departure, profileKey, snapshot, ctx: context });
  if (direct) {
    const scope = isNear
      ? `${zoneName} 권역 반경 ${maxKm}km 안`
      : `가까운 ${zoneName} 권역 장소 중 반경 ${maxKm}km 안`;
    const route = materializeRoute({
      best: direct,
      departure,
      profileKey,
      snapshot,
      title,
      subtitle: `${departure.name} 출발 · ${scope} · ${stopKindLabel(direct.combo.length)}`,
      ctx: context,
    });
    route.departureBasis = { kind: 'custom-direct', zone, zoneName, anchorKind: null, anchorId: null, anchorName: null, anchorKm: null };
    return route;
  }

  // ② 권역 기준(가까운 권역 장소 → 그 권역 프리셋) 조합을 골라 실제 출발지 기준으로 다시 계산한다.
  const anchors = [];
  if (departure.anchorPlace) {
    anchors.push({
      id: `anchor-place:${departure.anchorPlace.placeId}`,
      name: departure.anchorPlace.name,
      lat: departure.anchorPlace.lat,
      lng: departure.anchorPlace.lng,
      zone,
      anchorKind: 'place',
    });
  }
  const preset = catalog.departures.find((d) => d.id === departure.anchorPresetId) ?? null;
  if (preset) anchors.push({ ...preset, anchorKind: 'preset' });

  for (const anchor of anchors) {
    const best = selectRouteCombo({ catalog, departure: anchor, profileKey, snapshot, ctx: context });
    if (!best) continue;
    const route = materializeRoute({
      best,
      departure,
      profileKey,
      snapshot,
      title,
      subtitle: `${departure.name} 출발 · 가까운 ${zoneName} 권역 장소 기준 · ${stopKindLabel(best.combo.length)}`,
      ctx: context,
    });
    route.departureBasis = {
      kind: 'custom-anchor',
      zone,
      zoneName,
      anchorKind: anchor.anchorKind,
      anchorId: anchor.id,
      anchorName: anchor.name,
      anchorKm: round1(haversineKm({ lat: departure.lat, lng: departure.lng }, { lat: anchor.lat, lng: anchor.lng })),
    };
    return route;
  }
  return null;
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
 * mode: both(둘 다 보기) | route(내 동네 동선) | ai(서울 인기 코스)
 */
export function normalizeSelection(catalog, raw) {
  const base = defaultSelection(catalog);
  let departureId = base.departureId;
  let custom = null;
  if (raw?.from === CUSTOM_DEPARTURE_ID) {
    custom = normalizeCustom({ lat: raw?.lat, lng: raw?.lng, label: raw?.label });
    if (custom) departureId = CUSTOM_DEPARTURE_ID;
  } else if (catalog.departures.some((d) => d.id === raw?.from)) {
    departureId = raw.from;
  }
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
  return { departureId, companionId, mode, age, custom };
}

/** 전체 결과를 만든다. 후보가 없거나 지원 범위 밖이면 { error: { code, message, ... } }. */
export function buildResult({ snapshot, catalog, departureId, companionId, mode, age, custom }) {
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
    lat: custom?.lat,
    lng: custom?.lng,
    label: custom?.label,
  });
  const companion = catalog.companions.find((c) => c.id === selection.companionId);
  const ageBand = selection.age
    ? (ageBandsFor(catalog, companion).find((b) => b.id === selection.age) ?? null)
    : null;
  const profileKey = profileKeyFor(catalog, selection.companionId, selection.age);
  const profileLabel = profileLabelFor(catalog, selection.companionId, selection.age);
  const week = snapshot.meta?.measuredWeek ?? null;
  const meta = snapshot.meta ?? {};

  let departure;
  if (selection.departureId === CUSTOM_DEPARTURE_ID && selection.custom) {
    const resolved = resolveCustomDeparture(catalog, selection.custom);
    departure = resolved.departure;
    if (resolved.outOfRange) {
      return {
        selection: { ...selection },
        departure,
        companion,
        ageBand,
        profileKey,
        profileLabel,
        mode: selection.mode,
        week,
        meta,
        ai: null,
        route: null,
        compare: null,
        departureNote: null,
        error: {
          code: 'OUT_OF_RANGE',
          message: `현재 서울·수도권 장소 데이터만 지원합니다. 서울·판교·수원 권역 장소만 담고 있어 선택한 위치(${departure.name}) 근처에는 코스 장소가 없습니다. 가까운 출발지를 골라 주세요.`,
          suggestions: resolved.suggestions,
          nearestPlace: resolved.nearestPlace,
        },
      };
    }
  } else {
    departure = catalog.departures.find((d) => d.id === selection.departureId);
  }

  const ctx = createSelectionContext(snapshot);
  const route = buildRouteCourse({ snapshot, catalog, departure, profileKey, ctx });
  if (!route) {
    return {
      error: {
        code: 'NO_CANDIDATE',
        message: `${departure.name} 출발 · ${profileLabel} 조건에 맞는 권역 안 장소를 찾지 못했습니다. 다른 동네나 동행을 골라 주세요.`,
      },
    };
  }
  const ai = buildAiCourse({ snapshot, catalog, departure, profileKey, ctx });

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
    profileLabel,
    mode: selection.mode,
    week,
    meta,
    ai,
    route,
    compare,
    departureNote: departureNoteFor(catalog, departure, route),
    error: null,
  };
}
