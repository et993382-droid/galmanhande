// 코스 생성 로직 — 환상 코스(순위만 보고 이어 붙임) vs 현실 동선 코스(출발지 기준 거리 페널티).
// GenRank 순위(스냅샷)는 실제 공개 값이고, 좌표·이동시간·현실성 점수·동행 가중치는 추정/기획 값이다.

import { haversineKm, offsetCoord, estimateTravel } from './geo.js';
import { formatKm, formatMinutes, mapLinks } from './format.js';

export const SLOT_LABEL = { morning: '오전', lunch: '점심', afternoon: '오후' };

/** 순위 점수: 1위 100, 2위 80, 3위 60, 4위 40, 5위 20 (6위 이하는 0). */
export function rankScore(rank) {
  if (!Number.isFinite(rank) || rank < 1 || rank > 5) return 0;
  return (6 - rank) * 20;
}

/** 동선 현실성 점수(0~100) — 거리·이동시간이 짧을수록 높다. 앱 자체 추정 공식. */
export function realismScore(totalKm, totalMinutes) {
  const raw = 100 - totalKm * 1.2 - totalMinutes * 0.25;
  return Math.max(3, Math.min(98, Math.round(raw)));
}

export function entityKey(categoryKey, name) {
  return `${categoryKey}::${name}`;
}

/** 스냅샷 카테고리 순위표를 엔티티 목록으로 펼친다. */
export function listEntities(snapshot, catalog) {
  const out = [];
  const excluded = [];
  for (const category of snapshot.categories ?? []) {
    for (const item of category.rankings ?? []) {
      const key = entityKey(category.key, item.name);
      const place = catalog.places?.[key];
      const entity = {
        key,
        categoryKey: category.key,
        categoryName: category.name,
        rank: item.rank,
        name: item.name,
        place: place ?? null,
      };
      if (!place) excluded.push(entity);
      out.push(entity);
    }
  }
  return { entities: out, excluded };
}

function coordinateFor(place, anchorCoord) {
  if (place?.coordinate) {
    return {
      coord: place.coordinate,
      kind: 'landmark-approx',
      label: '실제 좌표 근사치',
    };
  }
  if (place?.coordinateKind === 'sample-branch' && anchorCoord && place.offsetKm) {
    return {
      coord: offsetCoord(anchorCoord, place.offsetKm),
      kind: 'sample-branch',
      label: '앞 장소 인근 지점 · 예시 좌표',
    };
  }
  return null;
}

function makeLeg(from, to) {
  const km = haversineKm(from, to);
  const est = estimateTravel(km);
  return { km, mode: est.mode, minutes: est.minutes };
}

function buildStop({
  slot,
  slotKey,
  entity,
  coord,
  coordMeta,
  anchorLabel,
  prevCoord,
  snapshot,
  anchorKindNote,
}) {
  const leg = makeLeg(prevCoord, coord);
  const place = entity.place;
  const links = mapLinks(place.searchName ?? entity.name, coord.lat, coord.lng);
  const category = snapshot.categories.find((c) => c.key === entity.categoryKey);
  return {
    slot,
    slotKey,
    entityKey: entity.key,
    name: entity.name,
    categoryKey: entity.categoryKey,
    categoryName: entity.categoryName,
    rank: entity.rank,
    leaders: (category?.rankings ?? []).map((r) => ({ rank: r.rank, name: r.name })),
    coord,
    coordinateKind: coordMeta.kind,
    coordinateLabel: coordMeta.label,
    areaHint: place.areaHint ?? null,
    searchName: place.searchName ?? entity.name,
    fromLabel: anchorLabel,
    leg,
    mapLinks: links,
    note: anchorKindNote ?? null,
  };
}

function maxBy(list, scoreFn) {
  let best = null;
  let bestScore = -Infinity;
  for (const item of list) {
    const score = scoreFn(item);
    if (score > bestScore) {
      bestScore = score;
      best = item;
    }
  }
  return best ? { ...best, score: bestScore } : null;
}

/** 주어진 슬롯 설정에서 후보를 점수화해 가장 좋은 곳 하나를 고른다. */
function pickStop({
  pool,
  entities,
  departureCoord,
  anchorCoord,
  used,
  distanceWeight,
  snapshot,
}) {
  const candidates = [];
  for (const entity of entities) {
    if (used.has(entity.key)) continue;
    if (!pool.categories.includes(entity.categoryKey)) continue;
    if (!entity.place) continue;
    const coordMeta = coordinateFor(entity.place, anchorCoord ?? departureCoord);
    if (!coordMeta) continue;
    const catBias = pool.categoryBias?.[entity.categoryKey] ?? 1;
    const entBias = pool.entityBias?.[entity.name] ?? 1;
    const dist = haversineKm(anchorCoord ?? departureCoord, coordMeta.coord);
    const score = rankScore(entity.rank) * catBias * entBias - dist * distanceWeight;
    candidates.push({ entity, coord: coordMeta.coord, coordMeta, dist, score });
  }
  candidates.sort((a, b) => b.score - a.score || a.entity.rank - b.entity.rank);
  return { best: candidates[0] ?? null, runnersUp: candidates.slice(1, 4) };
}

function finishCourse({ kind, title, subtitle, stops, departureCoord, snapshot }) {
  const legs = stops.map((s) => s.leg);
  const totalKm = legs.reduce((sum, l) => sum + l.km, 0);
  const totalMinutes = legs.reduce((sum, l) => sum + l.minutes, 0);
  const maxFromDeparture = Math.max(
    ...stops.map((s) => haversineKm(departureCoord, s.coord)),
  );
  return {
    kind,
    title,
    subtitle,
    week: snapshot.meta?.measuredWeek ?? null,
    stops,
    totalKm,
    totalMinutes,
    totalKmLabel: formatKm(totalKm),
    totalTimeLabel: formatMinutes(totalMinutes),
    realismScore: realismScore(totalKm, totalMinutes),
    maxFromDepartureKm: maxFromDeparture,
  };
}

/** AI 환상 코스 — 출발지와 무관하게 카테고리 1위만 이어 붙인다. */
export function buildFantasyCourse({ snapshot, catalog, departure, entities }) {
  const slots = catalog.placeRules?.fantasySlots ?? [];
  const stops = [];
  const used = new Set();
  let prevCoord = { lat: departure.lat, lng: departure.lng };
  let prevLabel = departure.name;

  for (const cfg of slots) {
    const poolEntities = entities.filter((e) => e.categoryKey === cfg.categoryKey);
    const sorted = [...poolEntities].sort((a, b) => a.rank - b.rank);
    let picked = null;
    for (const entity of sorted) {
      if (used.has(entity.key) || !entity.place) continue;
      const coordMeta = coordinateFor(entity.place, prevCoord);
      if (!coordMeta) continue;
      picked = { entity, coordMeta };
      break;
    }
    if (!picked) continue;
    const slotKey = cfg.slot === '오전' ? 'morning' : cfg.slot === '점심' ? 'lunch' : 'afternoon';
    const stop = buildStop({
      slot: cfg.slot,
      slotKey,
      entity: picked.entity,
      coord: picked.coordMeta.coord,
      coordMeta: picked.coordMeta,
      anchorLabel: prevLabel,
      prevCoord,
      snapshot,
      anchorKindNote:
        picked.coordMeta.kind === 'sample-branch'
          ? 'AI는 어느 지점인지 말하지 않아서, 앞 장소 인근 지점을 예시로 찍었어요.'
          : null,
    });
    stops.push(stop);
    used.add(picked.entity.key);
    prevCoord = picked.coordMeta.coord;
    prevLabel = picked.entity.name;
  }

  if (stops.length < 3) return null;

  return finishCourse({
    kind: 'fantasy',
    title: '순위만 보고 이어 붙인 코스',
    subtitle: '출발지를 묻지 않고 GenRank 1위만 모았어요.',
    stops,
    departureCoord: { lat: departure.lat, lng: departure.lng },
    snapshot,
  });
}

/** 현실 동선 코스 — 출발지에서 가깝고 순위가 높은 곳을 슬롯별로 고른다. */
export function buildRealityCourse({ snapshot, catalog, departure, companion, entities }) {
  const w = catalog.placeRules?.realityDistanceWeight ?? 4;
  const departureCoord = { lat: departure.lat, lng: departure.lng };
  const used = new Set();
  const stops = [];
  const runnersUp = {};
  let prevCoord = departureCoord;
  let prevLabel = departure.name;

  for (const slotKey of ['morning', 'lunch', 'afternoon']) {
    const pool = companion[slotKey];
    const { best, runnersUp: rest } = pickStop({
      pool,
      entities,
      departureCoord,
      anchorCoord: prevCoord,
      used,
      distanceWeight: w,
      snapshot,
    });
    if (!best) return { course: null, runnersUp, missingSlot: slotKey };
    const stop = buildStop({
      slot: SLOT_LABEL[slotKey],
      slotKey,
      entity: best.entity,
      coord: best.coord,
      coordMeta: best.coordMeta,
      anchorLabel: prevLabel,
      prevCoord,
      snapshot,
    });
    stops.push(stop);
    used.add(best.entity.key);
    runnersUp[slotKey] = rest.map((r) => ({
      name: r.entity.name,
      categoryName: r.entity.categoryName,
      rank: r.entity.rank,
    }));
    prevCoord = best.coord;
    prevLabel = best.entity.name;
  }

  const course = finishCourse({
    kind: 'reality',
    title: `${departure.name}에서 실제로 돌 수 있는 코스`,
    subtitle: '출발지에서 가깝고 순위가 높은 곳을 슬롯마다 골랐어요.',
    stops,
    departureCoord,
    snapshot,
  });
  return { course, runnersUp: mapRunnersUp(runnersUp), missingSlot: null };
}

function mapRunnersUp(raw) {
  const out = {};
  for (const [key, list] of Object.entries(raw)) out[key] = list;
  return out;
}

export function defaultSelection(catalog) {
  return {
    departureId: catalog.departures[0]?.id ?? 'sangdo',
    companionId: catalog.companions[0]?.id ?? 'family',
    mode: 'compare',
  };
}

/** 선택값이 카탈로그에 없으면 기본값으로 되돌린다. */
export function normalizeSelection(catalog, raw) {
  const base = defaultSelection(catalog);
  const departureId = catalog.departures.some((d) => d.id === raw?.from)
    ? raw.from
    : base.departureId;
  const companionId = catalog.companions.some((c) => c.id === raw?.with)
    ? raw.with
    : base.companionId;
  const mode = raw?.mode === 'safe' || raw?.mode === 'compare' ? raw.mode : base.mode;
  return { departureId, companionId, mode };
}

/**
 * 전체 결과를 만든다.
 * 데이터가 비었거나 후보가 없으면 { error: { code, message } }를 돌려준다.
 */
export function buildResult({ snapshot, catalog, departureId, companionId, mode }) {
  if (!snapshot?.categories?.length || !catalog?.departures?.length) {
    return {
      error: {
        code: 'NO_DATA',
        message: 'GenRank 순위 스냅샷을 읽지 못했어요. 잠시 후 다시 시도해 주세요.',
      },
    };
  }
  const { departureId: fromId, companionId: withId, mode: safeMode } = normalizeSelection(
    catalog,
    { from: departureId, with: companionId, mode },
  );
  const departure = catalog.departures.find((d) => d.id === fromId);
  const companion = catalog.companions.find((c) => c.id === withId);

  const { entities, excluded } = listEntities(snapshot, catalog);

  const realityResult = buildRealityCourse({
    snapshot,
    catalog,
    departure,
    companion,
    entities,
  });
  if (!realityResult.course) {
    return {
      error: {
        code: 'NO_CANDIDATE',
        message: `${departure.name} 출발 · ${companion.name} 조건에 맞는 장소를 찾지 못했어요. 다른 동네나 동행을 골라 보세요.`,
        missingSlot: realityResult.missingSlot,
      },
    };
  }

  const fantasy = safeMode === 'compare'
    ? buildFantasyCourse({ snapshot, catalog, departure, entities })
    : null;

  const compare = fantasy
    ? {
        kmSaved: Math.max(0, fantasy.totalKm - realityResult.course.totalKm),
        kmRatio: realityResult.course.totalKm > 0
          ? fantasy.totalKm / realityResult.course.totalKm
          : 0,
        minutesSaved: Math.max(0, fantasy.totalMinutes - realityResult.course.totalMinutes),
        scoreGap: realityResult.course.realismScore - fantasy.realismScore,
      }
    : null;

  const notices = [];
  if (excluded.length > 0) {
    notices.push(`좌표 정보가 없는 장소 ${excluded.length}곳은 코스 후보에서 제외했어요.`);
  }
  if (snapshot.meta?.apiConnected === false) {
    notices.push('공개 API 미연동 — 순위는 공개 페이지 스냅샷, 좌표·이동시간은 예시·추정치예요.');
  }

  return {
    selection: { departureId: fromId, companionId: withId, mode: safeMode },
    departure,
    companion,
    mode: safeMode,
    week: snapshot.meta?.measuredWeek ?? null,
    meta: snapshot.meta ?? {},
    fantasy,
    reality: realityResult.course,
    runnersUp: realityResult.runnersUp,
    compare,
    notices,
    error: null,
  };
}
