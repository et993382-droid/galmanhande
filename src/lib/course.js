// 코스 생성 로직 — AI가 막 고른 코스(순위만 보고 이어 붙임) vs 집 근처 현실 코스(출발지 기준 거리 페널티).
// GenRank 순위(스냅샷)는 실제 공개 값이고, 좌표·이동시간·점수·동행·연령대 가중치는 추정/기획 값이다.

import { haversineKm, offsetCoord, estimateTravel } from './geo.js';
import { formatKm, formatMinutes, mapLinks } from './format.js';

export const SLOT_LABEL = { morning: '오전', lunch: '점심', afternoon: '오후' };

/** 순위 점수: 1위 100, 2위 80, 3위 60, 4위 40, 5위 20 (6위 이하는 0). */
export function rankScore(rank) {
  if (!Number.isFinite(rank) || rank < 1 || rank > 5) return 0;
  return (6 - rank) * 20;
}

/** '갈 만한 점수'(0~100) — 거리·이동시간이 짧을수록 높다. 앱 자체 추정 공식. */
export function realismScore(totalKm, totalMinutes) {
  const raw = 100 - totalKm * 1.2 - totalMinutes * 0.25;
  return Math.max(3, Math.min(98, Math.round(raw)));
}

export function entityKey(categoryKey, name) {
  return `${categoryKey}::${name}`;
}

/** 동행이 쓸 수 있는 아이 연령대 목록(카탈로그 순서 유지). */
export function ageBandsFor(catalog, companion) {
  const ids = companion?.ageBands;
  if (!Array.isArray(ids) || ids.length === 0) return [];
  const all = catalog.ageBands ?? [];
  return ids.map((id) => all.find((b) => b.id === id)).filter(Boolean);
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
  ageBandId,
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
    ageNote: ageBandId ? (place.ageNotes?.[ageBandId] ?? null) : null,
    fromLabel: anchorLabel,
    leg,
    mapLinks: links,
    note: anchorKindNote ?? null,
  };
}

/** 아이와 함께일 때 연령대에 맞지 않는 장소는 후보에서 거른다. */
function allowedForAge(entity, ageBandId) {
  if (!ageBandId) return true;
  const bands = entity.place?.ageBands;
  return Array.isArray(bands) && bands.includes(ageBandId);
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
  ageBandId,
}) {
  const candidates = [];
  for (const entity of entities) {
    if (used.has(entity.key)) continue;
    if (!pool.categories.includes(entity.categoryKey)) continue;
    if (!entity.place) continue;
    if (!allowedForAge(entity, ageBandId)) continue;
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

const SAMPLE_BRANCH_NOTE = '앞 장소 인근의 예시 지점으로 표시했어요.';

/** AI가 막 고른 코스 — 출발지와 무관하게 카테고리 1위만 이어 붙인다. */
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
      anchorKindNote: picked.coordMeta.kind === 'sample-branch' ? SAMPLE_BRANCH_NOTE : null,
    });
    stops.push(stop);
    used.add(picked.entity.key);
    prevCoord = picked.coordMeta.coord;
    prevLabel = picked.entity.name;
  }

  if (stops.length < 3) return null;

  return finishCourse({
    kind: 'fantasy',
    title: 'AI가 막 고른 코스',
    subtitle: '어디서 출발하는지 안 묻고, AI 추천 1위만 모았어요.',
    stops,
    departureCoord: { lat: departure.lat, lng: departure.lng },
    snapshot,
  });
}

/** 집 근처 현실 코스 — 출발지에서 가깝고 순위가 높은 곳을 슬롯별로 고른다. */
export function buildRealityCourse({
  snapshot,
  catalog,
  departure,
  companion,
  entities,
  ageBand = null,
}) {
  const w = catalog.placeRules?.realityDistanceWeight ?? 4;
  const departureCoord = { lat: departure.lat, lng: departure.lng };
  const ageBandId = ageBand?.id ?? null;
  const pools = (ageBandId && companion.ageSlots?.[ageBandId]) || companion;
  const used = new Set();
  const stops = [];
  const runnersUp = {};
  let prevCoord = departureCoord;
  let prevLabel = departure.name;

  for (const slotKey of ['morning', 'lunch', 'afternoon']) {
    const pool = pools[slotKey];
    if (!pool) return { course: null, runnersUp, missingSlot: slotKey };
    const { best, runnersUp: rest } = pickStop({
      pool,
      entities,
      departureCoord,
      anchorCoord: prevCoord,
      used,
      distanceWeight: w,
      snapshot,
      ageBandId,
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
      anchorKindNote: best.coordMeta.kind === 'sample-branch' ? SAMPLE_BRANCH_NOTE : null,
      ageBandId,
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
    title: `${departure.name}에서 돌 수 있는 하루 코스`,
    subtitle: ageBand
      ? `${ageBand.name} 기준 · 가깝고 순위 높은 곳을 오전·점심·오후 순서로 골랐어요.`
      : '가깝고 순위 높은 곳을 오전·점심·오후 순서로 골랐어요.',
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
  const departureId = catalog.departures[0]?.id ?? 'sangdo';
  const companionId = catalog.companions[0]?.id ?? 'family';
  const companion = catalog.companions.find((c) => c.id === companionId);
  const bands = ageBandsFor(catalog, companion);
  const age = bands.length ? (companion.defaultAge ?? bands[0].id) : null;
  return { departureId, companionId, mode: 'compare', age };
}

/**
 * 선택값이 카탈로그에 없으면 기본값으로 되돌린다.
 * age는 아이 연령대가 있는 동행(아이랑)일 때만 유지하고, 없거나 잘못되면 기본 연령대로 채운다.
 * 기존 URL(?from=&with=&mode=)에 age가 없어도 그대로 동작한다.
 */
export function normalizeSelection(catalog, raw) {
  const base = defaultSelection(catalog);
  const departureId = catalog.departures.some((d) => d.id === raw?.from)
    ? raw.from
    : base.departureId;
  const companionId = catalog.companions.some((c) => c.id === raw?.with)
    ? raw.with
    : base.companionId;
  const mode = raw?.mode === 'safe' || raw?.mode === 'compare' ? raw.mode : base.mode;
  const companion = catalog.companions.find((c) => c.id === companionId);
  const bands = ageBandsFor(catalog, companion);
  let age = null;
  if (bands.length > 0) {
    const preferred = companion.defaultAge ?? bands[0].id;
    age = bands.some((b) => b.id === raw?.age) ? raw.age : preferred;
  }
  return { departureId, companionId, mode, age };
}

/**
 * 전체 결과를 만든다.
 * 데이터가 비었거나 후보가 없으면 { error: { code, message } }를 돌려준다.
 */
export function buildResult({ snapshot, catalog, departureId, companionId, mode, age }) {
  if (!snapshot?.categories?.length || !catalog?.departures?.length) {
    return {
      error: {
        code: 'NO_DATA',
        message: 'GenRank 순위 스냅샷을 읽지 못했어요. 잠시 후 다시 시도해 주세요.',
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

  const { entities, excluded } = listEntities(snapshot, catalog);

  const realityResult = buildRealityCourse({
    snapshot,
    catalog,
    departure,
    companion,
    entities,
    ageBand,
  });
  if (!realityResult.course) {
    return {
      error: {
        code: 'NO_CANDIDATE',
        message: `${departure.name} 출발 · ${companion.name}${
          ageBand ? ` · ${ageBand.short}` : ''
        } 조건에 맞는 장소를 찾지 못했어요. 다른 동네나 동행, 연령대를 골라 보세요.`,
        missingSlot: realityResult.missingSlot,
      },
    };
  }

  const fantasy = selection.mode === 'compare'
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
    selection: { ...selection },
    departure,
    companion,
    ageBand,
    mode: selection.mode,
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
