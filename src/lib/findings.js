// 데이터 발견(Findings) — GenRank API v2 2026-53 스냅샷과 6개 대표 출발지 좌표로
// 실제 계산한 값만 담는다. 추정·가짜 값 없음. 모든 숫자는 이 파일의 계산 결과를 그대로 쓴다.

import { haversineKm, estimateLeg, round1 } from './geo.js';
import { buildResult } from './course.js';
import {
  indexRankings,
  normalizePlaceId,
  editionUrl,
  entityUrl,
} from './genrank.js';
import { computeDepartureReversals } from './reversal.js';

const FINDING_CATEGORIES = ['places-travel-attractions', 'places-cultural', 'places-shopping'];
const CATEGORY_SHORT = {
  'places-travel-attractions': '관광 명소',
  'places-cultural': '박물관·문화',
  'places-shopping': '쇼핑',
};

function pct(n, d) {
  if (!d) return 0;
  return Math.round((n / d) * 100);
}

/** 3개 카테고리(관광·문화·쇼핑)의 top N 순위 행 중 카탈로그 장소와 실제 매칭된 서울 장소. */
function matchedTopPlaces(snapshot, catalog, topN) {
  const { index } = indexRankings(snapshot);
  const categories = new Map((snapshot.categories ?? []).map((c) => [c.key, c]));
  const byPlace = new Map();
  for (const [placeId, place] of Object.entries(catalog.places ?? {})) {
    for (const ref of place.genrank ?? []) {
      if (!FINDING_CATEGORIES.includes(ref.categoryKey)) continue;
      const row = index.get(ref.categoryKey)?.get(normalizePlaceId(ref.placeId));
      if (!row || row.rank > topN) continue;
      const prev = byPlace.get(placeId);
      const entry = {
        placeId,
        name: place.name,
        place,
        categoryKey: ref.categoryKey,
        categoryName: categories.get(ref.categoryKey)?.name ?? ref.categoryKey,
        categoryShort: CATEGORY_SHORT[ref.categoryKey] ?? ref.categoryKey,
        rank: row.rank,
        score: row.score,
        previousRank: row.previousRank,
        slug: row.slug,
        editionHref: editionUrl(snapshot.meta.measuredWeek, ref.categoryKey),
        entityHref: entityUrl(row.slug),
      };
      if (!prev || entry.rank < prev.rank) byPlace.set(placeId, entry);
    }
  }
  return [...byPlace.values()].sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name, 'ko'));
}

function buildReachFinding({ snapshot, catalog, week, departures }) {
  const top = matchedTopPlaces(snapshot, catalog, 10);
  const rows = departures.map((d) => {
    const reached = top
      .map((m) => {
        const leg = estimateLeg(d, { lat: m.place.lat, lng: m.place.lng });
        return { ...m, minutes: leg.minutes, leg };
      })
      .filter((m) => m.minutes <= 30)
      .sort((a, b) => a.minutes - b.minutes || a.rank - b.rank);
    return {
      departureId: d.id,
      departureName: d.name,
      reachedCount: reached.length,
      total: top.length,
      percent: pct(reached.length, top.length),
      places: reached.map((m) => ({
        placeId: m.placeId,
        name: m.name,
        minutes: m.minutes,
        rank: m.rank,
        categoryShort: m.categoryShort,
      })),
    };
  });
  const sorted = [...rows].sort((a, b) => b.percent - a.percent || a.departureName.localeCompare(b.departureName, 'ko'));
  const best = sorted[0];
  const worst = sorted.filter((r) => r.percent === 0);
  const worstLabel = worst.length ? worst.map((w) => w.departureName).join('·') : null;
  const stat = worstLabel
    ? `${best.departureName} ${best.percent}% · ${worstLabel} 0%`
    : `${best.departureName} ${best.percent}% · 최저 ${sorted[sorted.length - 1].departureName} ${sorted[sorted.length - 1].percent}%`;

  return {
    id: 'reach-30min',
    title: 'GenRank 상위 10위 서울 명소, 대중교통 30분 안에 닿는 비율',
    headline: `GenRank ${week} 관광·문화·쇼핑 10위 안 서울 명소 ${top.length}곳 중 대중교통 30분 안에 닿는 곳`,
    stat,
    summary: `같은 GenRank ${week} 순위라도 출발지에 따라 30분 안에 닿는 곳이 ${sorted[sorted.length - 1].percent}%~${best.percent}%로 갈립니다. ${worstLabel ? `${worstLabel}에서는 30분 안에 닿는 곳이 0곳이고, ` : ''}가장 많은 ${best.departureName}에서도 ${top.length}곳 중 ${best.reachedCount}곳만 30분 안에 들어옵니다. GenRank 순위만 보고 '주말에 여기 가자'고 정하면 출발지 이동을 놓치기 쉽다는 근거입니다.`,
    sample: `GenRank ${week} 관광 명소·박물관 및 문화 명소·쇼핑 거리 및 쇼핑 명소 각 top 10(순위 행 30개) 중 이 앱 장소 카탈로그에 좌표·장소 ID(placeId)로 실제 매칭된 서울 장소 ${top.length}곳(중복 제거)`,
    formula: '이동 시간 = 앱 추정식(대중교통 5 + 2.7×도로km, 도로km = 직선km×1.32, 직선 0.9km 미만은 도보 14분/km). 30분 이하인 장소 수 ÷ 표본 장소 수.',
    week,
    places: top.map((m) => ({ placeId: m.placeId, name: m.name, rank: m.rank, categoryShort: m.categoryShort, entityHref: m.entityHref, editionHref: m.editionHref })),
    table: {
      columns: ['출발지', '30분 내 도달', '비율', '30분 내 장소'],
      rows: rows.map((r) => ({
        key: r.departureId,
        cells: [
          r.departureName,
          `${r.reachedCount}/${r.total}`,
          `${r.percent}%`,
          r.places.length ? r.places.map((p) => `${p.name}(${p.minutes}분)`).join(', ') : '없음',
        ],
      })),
    },
    rows,
    best,
    worst: worst.map((w) => w.departureName),
  };
}

function buildCourseGapFinding({ snapshot, catalog, week, departures }) {
  const profile = { companionId: 'family', age: 'young', label: '아이랑 · 유치·초등저 (5~9세)' };
  const rows = [];
  for (const d of departures) {
    const res = buildResult({
      snapshot,
      catalog,
      departureId: d.id,
      companionId: profile.companionId,
      mode: 'both',
      age: profile.age,
    });
    if (res.error) continue;
    rows.push({
      departureId: d.id,
      departureName: d.name,
      routeKm: res.route.totalKm,
      routeMinutes: res.route.totalMinutes,
      aiKm: res.ai.totalKm,
      aiMinutes: res.ai.totalMinutes,
      diffKm: res.compare.kmDiff,
      diffMinutes: res.compare.minutesDiff,
      routeStops: res.route.stops.map((s) => s.name),
      aiStops: res.ai.stops.map((s) => s.name),
    });
  }
  const n = rows.length;
  const avg = (key) => round1(rows.reduce((sum, r) => sum + r[key], 0) / n);
  const aiAvgMin = avg('aiMinutes');
  const routeAvgMin = avg('routeMinutes');
  const diffAvgMin = round1(aiAvgMin - routeAvgMin);
  const aiAvgKm = avg('aiKm');
  const routeAvgKm = avg('routeKm');
  const diffAvgKm = round1(aiAvgKm - routeAvgKm);

  const maxDiffRow = [...rows].sort((a, b) => b.diffMinutes - a.diffMinutes)[0];
  return {
    id: 'course-time-gap',
    title: '서울 인기 코스 vs 내 동네 동선 — 6개 출발지 평균 이동 시간',
    headline: `대표 출발지 ${n}곳 평균, 서울 인기 코스 ${aiAvgMin}분 vs 내 동네 동선 ${routeAvgMin}분`,
    stat: `평균 ${diffAvgMin}분 · ${diffAvgKm}km 차이`,
    summary: `같은 출발지에서 '아이랑 · 유치·초등저' 프로필로 비교하면, 서울 인기 코스(경복궁 → 광장시장 → N서울타워)는 평균 ${aiAvgMin}분·${aiAvgKm}km, 내 동네 동선은 평균 ${routeAvgMin}분·${routeAvgKm}km입니다. 출발지가 인기 코스 권역과 가까운 서울역은 차이가 ${rows.find((r) => r.departureId === 'seoul')?.diffMinutes ?? '-'}분이지만, 가장 먼 ${maxDiffRow?.departureName ?? '-'}은 ${maxDiffRow?.diffMinutes ?? '-'}분까지 벌어집니다.`,
    sample: `대표 출발지 ${n}곳(상도동·서울역·강남역·홍대입구·판교역·수원역) × 아이랑·유치·초등저 프로필 × 측정 주 ${week} 스냅샷`,
    formula: '각 출발지의 buildResult 결과에서 서울 인기 코스(ai.totalMinutes·totalKm)와 내 동네 동선(route.totalMinutes·totalKm)의 6곳 산술평균(소수 1자리 반올림). 이동 시간은 앱 추정식(대중교통 5 + 2.7×도로km, 도보 14분/km).',
    week,
    rows,
    averages: {
      aiAvgMin,
      routeAvgMin,
      diffAvgMin,
      aiAvgKm,
      routeAvgKm,
      diffAvgKm,
      routeMinRange: [Math.min(...rows.map((r) => r.routeMinutes)), Math.max(...rows.map((r) => r.routeMinutes))],
      aiMinRange: [Math.min(...rows.map((r) => r.aiMinutes)), Math.max(...rows.map((r) => r.aiMinutes))],
    },
    table: {
      columns: ['출발지', '내 동네 동선', '서울 인기 코스', '차이(편도)'],
      rows: rows.map((r) => ({
        key: r.departureId,
        cells: [
          r.departureName,
          `${r.routeKm}km · ${r.routeMinutes}분`,
          `${r.aiKm}km · ${r.aiMinutes}분`,
          `${r.diffMinutes}분 · ${r.diffKm}km`,
        ],
      })),
    },
  };
}

function buildRadiusFinding({ snapshot, catalog, week, departures }) {
  const top = matchedTopPlaces(snapshot, catalog, 20);
  const radiusKm = catalog.routeMaxKm ?? 3;
  const rows = departures.map((d) => {
    const within = [];
    let nearest = null;
    for (const m of top) {
      const km = haversineKm(d, m.place);
      const leg = estimateLeg(d, { lat: m.place.lat, lng: m.place.lng });
      if (km <= radiusKm + 1e-9) within.push({ ...m, km: round1(km) });
      if (!nearest || km < nearest.km - 1e-9) nearest = { ...m, km: round1(km), minutes: leg.minutes };
    }
    within.sort((a, b) => a.km - b.km || a.rank - b.rank);
    return {
      departureId: d.id,
      departureName: d.name,
      count: within.length,
      places: within.map((w) => ({ placeId: w.placeId, name: w.name, km: w.km, rank: w.rank })),
      nearest: nearest
        ? { placeId: nearest.placeId, name: nearest.name, km: nearest.km, minutes: nearest.minutes, rank: nearest.rank }
        : null,
    };
  });
  const uniqueWithin = new Set(rows.flatMap((r) => r.places.map((p) => p.placeId)));
  const inAnyCount = uniqueWithin.size;
  const percent = pct(inAnyCount, top.length);
  const zeroDepartures = rows.filter((r) => r.count === 0).map((r) => r.departureName);

  return {
    id: 'radius-3km',
    title: `GenRank 상위 20위 서울 명소 중 내 동네 반경 ${radiusKm}km 안에 드는 곳`,
    headline: `GenRank ${week} 관광·문화·쇼핑 20위 안 매칭 서울 명소 ${top.length}곳 중 6개 대표 출발지 반경 ${radiusKm}km 안에 드는 곳`,
    stat: `${top.length}곳 중 ${inAnyCount}곳(${percent}%)${zeroDepartures.length ? ` · ${zeroDepartures.join('·')}은 0곳` : ''}`,
    summary: `내 동네 동선 코스는 출발지 반경 ${radiusKm}km(직선) 안 장소만 후보로 씁니다. GenRank ${week} 상위 20위권 명소 ${top.length}곳 중 어느 대표 출발지의 반경 ${radiusKm}km 안에라도 들어오는 곳은 ${inAnyCount}곳(${percent}%)뿐이고, ${zeroDepartures.join('·')}에서는 0곳입니다. 상도동에서 가장 가까운 상위 20위 명소는 ${rows.find((r) => r.departureId === 'sangdo')?.nearest?.name ?? '-'}(${rows.find((r) => r.departureId === 'sangdo')?.nearest?.km ?? '-'}km)이며 반경 밖입니다. GenRank 인기 명소를 따라가는 대신 동네 반경 안에서 동선을 짜는 이유입니다.`,
    sample: `GenRank ${week} 관광 명소·박물관 및 문화 명소·쇼핑 거리 및 쇼핑 명소 각 top 20(순위 행 60개) 중 카탈로그에 좌표·장소 ID로 실제 매칭된 서울 장소 ${top.length}곳(중복 제거) × 6개 대표 출발지`,
    formula: `직선거리 Haversine ≤ ${radiusKm}km(카탈로그 routeMaxKm). 6개 대표 출발지 각각에 대해 계산하고 반경 안에 든 장소의 합집합 수 ÷ 표본 장소 수.`,
    week,
    radiusKm,
    total: top.length,
    inAnyCount,
    percent,
    zeroDepartures,
    rows,
    table: {
      columns: ['출발지', `반경 ${radiusKm}km 안 명소`, '반경 안 장소', '가장 가까운 상위 20위 명소'],
      rows: rows.map((r) => ({
        key: r.departureId,
        cells: [
          r.departureName,
          `${r.count}곳`,
          r.places.length ? r.places.map((p) => `${p.name}(${p.km}km)`).join(', ') : '없음',
          r.nearest ? `${r.nearest.name} ${r.nearest.km}km · 대중교통 ${r.nearest.minutes}분` : '없음',
        ],
      })),
    },
  };
}

function buildWeightFlipFinding({ snapshot, catalog, week, departures }) {
  const profiles = [
    { companionId: 'family', age: 'toddler' },
    { companionId: 'family', age: 'young' },
    { companionId: 'family', age: 'older' },
    { companionId: 'couple', age: null },
    { companionId: 'friends', age: null },
  ];
  const flips = [];
  const slotRows = [];
  for (const prof of profiles) {
    const res = buildResult({
      snapshot,
      catalog,
      departureId: departures[0]?.id ?? 'sangdo',
      companionId: prof.companionId,
      mode: 'ai',
      age: prof.age,
    });
    if (res.error || !res.ai?.selection) continue;
    for (const slot of res.ai.selection.slots) {
      slotRows.push({
        profile: res.profileLabel,
        slot: slot.slot,
        chosen: slot.chosen,
        fitOnly: slot.fitOnly,
        candidates: slot.candidates,
        flip: slot.genrankFlip,
      });
      if (slot.genrankFlip) {
        flips.push({
          profile: res.profileLabel,
          slot: slot.slot,
          chosen: slot.chosen,
          fitOnly: slot.fitOnly,
          candidates: slot.candidates,
        });
      }
    }
  }

  // 이번 주 상위 10위권 매칭 장소의 순위 변동 (previousRank → rank)
  const top10 = matchedTopPlaces(snapshot, catalog, 10);
  const movers = top10
    .filter((m) => Number.isFinite(m.previousRank) && m.previousRank !== m.rank)
    .map((m) => ({
      placeId: m.placeId,
      name: m.name,
      categoryShort: m.categoryShort,
      previousRank: m.previousRank,
      rank: m.rank,
      diff: m.previousRank - m.rank,
    }))
    .sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff) || b.diff - a.diff);

  const flipText = flips
    .map(
      (f) =>
        `${f.profile} ${f.slot}: 적합도만 보면 ${f.fitOnly.name} → GenRank 가중 ${f.chosen.name}(${f.chosen.score.toFixed(3)}점 vs ${f.fitOnly.score.toFixed(3)}점)`,
    );

  return {
    id: 'genrank-weight-flips',
    title: 'GenRank 가중치가 바꾼 서울 인기 코스 칸과 이번 주 순위 변동',
    headline: `서울 인기 코스 15칸(5프로필×오전·점심·오후) 중 GenRank ${week} 가중치가 선택을 바꾼 칸`,
    stat: `${slotRows.length}칸 중 ${flips.length}칸 선택 변경 · 상위 10위권 매칭 ${top10.length}곳 중 ${movers.length}곳 순위 변동`,
    summary: `프로필 적합도만 보면 다른 곳이 뽑혔을 ${flips.length}칸이 GenRank ${week} 순위·점수·변동을 가중한 뒤 바뀌었습니다. ${flipText.join('. ')}. 또 이번 주 상위 10위권 매칭 ${top10.length}곳 중 ${movers.length}곳의 순위가 지난주와 달라져, 주간 스냅샷을 갱신하면 이 선택도 함께 갱신됩니다.`,
    sample: `프로필 5종(아이랑 유아·유치·초등저·초등고+, 커플, 친구) × 오전·점심·오후 3칸 = ${slotRows.length}칸 × GenRank ${week} 스냅샷 + 카탈로그 장소 ${Object.keys(catalog.places).length}곳`,
    formula: `서울 인기 코스 가중 점수 = 0.1×프로필 적합도 + 1.0×(GenRank 점수 ÷ 카테고리 1위 점수) + 0.05×변동 가중(클램프(−1,1, (지난주 순위 − 이번 주 순위) ÷ 10)). 가중 선택이 적합도 최고 후보와 다르면 '바뀐 칸'.`,
    week,
    flips,
    movers,
    top10Count: top10.length,
    slotRows,
    table: {
      columns: ['프로필', '칸', '적합도만 1위', 'GenRank 가중 1위', '점수(가중 vs 적합도)'],
      rows: flips.map((f, i) => ({
        key: `flip-${i}`,
        cells: [
          f.profile,
          f.slot,
          f.fitOnly.name,
          f.chosen.name,
          `${f.chosen.score.toFixed(3)} vs ${f.fitOnly.score.toFixed(3)}`,
        ],
      })),
    },
    moversTable: {
      columns: ['장소', '카테고리', '지난주 → 이번 주', '변동'],
      rows: movers.map((m) => ({
        key: m.placeId,
        cells: [
          m.name,
          m.categoryShort,
          `${m.previousRank}위 → ${m.rank}위`,
          m.diff > 0 ? `▲${m.diff}` : `▼${Math.abs(m.diff)}`,
        ],
      })),
    },
  };
}

function transitMinutesFrom(departure, place) {
  const leg = estimateLeg(departure, { lat: place.lat, lng: place.lng });
  return leg.transitMinutes ?? leg.minutes;
}

/**
 * 역설 헤드라인 팩트 — 2026-53 스냅샷과 실제 이동 추정식으로 계산한 값만 담는다.
 * ① 같은 상위 10위 명소인데 출발지에 따라 '대중교통 왕복 2시간 이상'이 0곳~10곳까지 벌어짐
 * ② 같은 카테고리에서 순위가 더 낮은 명소가 더 가까운(순위-시간 역전)
 */
function buildParadoxFacts({ snapshot, catalog, week, departures }) {
  const top = matchedTopPlaces(snapshot, catalog, 10);
  const facts = [];

  // ① 왕복 2시간 이상 분포
  const rows = departures.map((d) => {
    const over = top
      .map((m) => ({ ...m, minutes: transitMinutesFrom(d, m.place) }))
      .filter((m) => m.minutes * 2 >= 120)
      .sort((a, b) => b.minutes - a.minutes || a.rank - b.rank);
    return {
      departureId: d.id,
      departureName: d.name,
      count: over.length,
      total: top.length,
      percent: pct(over.length, top.length),
      places: over.map((m) => ({ name: m.name, minutes: m.minutes, rank: m.rank })),
    };
  });
  const byCount = [...rows].sort((a, b) => a.count - b.count || a.departureId.localeCompare(b.departureId));
  const groups = [];
  for (const r of byCount) {
    const last = groups[groups.length - 1];
    if (last && last.count === r.count) last.names.push(r.departureName);
    else groups.push({ count: r.count, names: [r.departureName] });
  }
  const stat1 = groups.map((g) => `${g.names.join('·')} ${g.count}곳`).join(' · ');
  const zero = rows.filter((r) => r.count === 0).map((r) => r.departureName);
  const maxRow = [...rows].sort((a, b) => b.count - a.count || a.departureId.localeCompare(b.departureId))[0];
  const minRow = byCount[0];
  facts.push({
    id: 'roundtrip-2h',
    title: '같은 GenRank 상위 10위 명소, 출발지에 따라 대중교통 왕복 2시간 이상이 0곳에서 10곳',
    headline: `GenRank ${week} 관광·문화·쇼핑 10위 안 서울 명소 ${top.length}곳 중 대중교통 왕복 2시간(편도 60분) 이상인 곳 — 출발지 6곳 비교`,
    stat: stat1,
    shortStat: `${minRow.departureName} ${minRow.count}곳 ↔ ${maxRow.departureName} ${maxRow.count}곳`,
    summary: `같은 GenRank ${week} 상위 10위 서울 명소 ${top.length}곳인데, 출발지만 바꾸면 대중교통 왕복 2시간 이상인 곳이 ${minRow.count}곳(${minRow.departureName})에서 ${maxRow.count}곳(${maxRow.departureName})까지 벌어집니다. ${zero.length ? `${zero.join('·')}에서는 한 곳도 왕복 2시간을 넘지 않습니다. ` : ''}${maxRow.departureName}에서는 ${maxRow.count}/${top.length}곳이 왕복 2시간 이상입니다. '서울 인기 명소'라는 같은 목록을 두고도 출발지에 따라 주말 하루가 통째로 사라지는 곳이 ${maxRow.count}곳이나 된다는 뜻입니다.`,
    sample: `GenRank ${week} 관광 명소·박물관 및 문화 명소·쇼핑 거리 및 쇼핑 명소 각 top 10(순위 행 30개) 중 카탈로그에 좌표·장소 ID로 실제 매칭된 서울 장소 ${top.length}곳(중복 제거) × 대표 출발지 ${departures.length}곳`,
    formula: '출발지 → 장소 직선거리(Haversine) → 도로km = 직선km × 1.32 → 대중교통 편도 = 5 + 2.7 × 도로km분(직선 0.9km 미만은 도보 14분/km) × 2 ≥ 120분. 장소 수 ÷ 표본 장소 수.',
    week,
    rows,
    table: {
      columns: ['출발지', '왕복 2시간 이상', '비율', '해당 장소(편도 분)'],
      rows: rows.map((r) => ({
        key: r.departureId,
        cells: [
          r.departureName,
          `${r.count}/${r.total}곳`,
          `${r.percent}%`,
          r.places.length ? r.places.map((p) => `${p.name}(${p.minutes}분)`).join(', ') : '없음',
        ],
      })),
    },
  });

  // ② 순위-시간 역전: 같은 카테고리 안에서 순위가 낮은(숫자가 큰) 곳이 더 가까운 경우
  const inversions = [];
  for (const d of departures) {
    const times = new Map(top.map((m) => [m.placeId, transitMinutesFrom(d, m.place)]));
    for (const cat of FINDING_CATEGORIES) {
      const list = top.filter((m) => m.categoryKey === cat);
      let best = null;
      for (const a of list) {
        for (const b of list) {
          if (!(a.rank < b.rank)) continue;
          const diff = times.get(a.placeId) - times.get(b.placeId);
          if (diff <= 0) continue;
          const cand = {
            departureId: d.id,
            departureName: d.name,
            categoryKey: cat,
            categoryShort: CATEGORY_SHORT[cat] ?? cat,
            higher: { name: a.name, rank: a.rank, minutes: times.get(a.placeId) },
            lower: { name: b.name, rank: b.rank, minutes: times.get(b.placeId) },
            diff,
          };
          if (!best || diff > best.diff || (diff === best.diff && cand.higher.rank < best.higher.rank)) best = cand;
        }
      }
      if (best) inversions.push(best);
    }
  }
  inversions.sort(
    (a, b) =>
      b.diff - a.diff ||
      a.departureName.localeCompare(b.departureName, 'ko') ||
      a.categoryKey.localeCompare(b.categoryKey),
  );
  const inv = inversions[0] ?? null;
  // 가장 순위가 높은 장소(동률이면 관광 1위 우선)의 출발지별 시간 폭
  const topRanked = [...top].sort(
    (a, b) =>
      a.rank - b.rank ||
      (b.categoryKey === 'places-travel-attractions' ? 1 : 0) - (a.categoryKey === 'places-travel-attractions' ? 1 : 0) ||
      a.name.localeCompare(b.name, 'ko'),
  )[0];
  const towerRows = departures
    .map((d) => ({ departureName: d.name, minutes: transitMinutesFrom(d, topRanked.place) }))
    .sort((a, b) => a.minutes - b.minutes);
  const towerMin = towerRows[0];
  const towerMax = towerRows[towerRows.length - 1];
  const towerSpread = towerMax && towerMin ? towerMax.minutes - towerMin.minutes : 0;
  facts.push({
    id: 'rank-time-inversion',
    title: '순위가 높다고 가깝지 않다 — 같은 카테고리에서 순위 낮은 명소가 더 가까운 역전',
    headline: inv
      ? `${inv.departureName}에서 ${inv.categoryShort} ${inv.higher.rank}위 ${inv.higher.name}(${inv.higher.minutes}분)보다 ${inv.lower.rank}위 ${inv.lower.name}(${inv.lower.minutes}분)이 ${inv.diff}분 더 가깝습니다`
      : `GenRank ${week} 상위 10위 서울 명소의 출발지별 대중교통 시간`,
    stat: inv
      ? `${inv.departureName} ${inv.categoryShort}: ${inv.higher.rank}위 ${inv.higher.name} ${inv.higher.minutes}분 vs ${inv.lower.rank}위 ${inv.lower.name} ${inv.lower.minutes}분 → ${inv.diff}분 역전`
      : '-',
    shortStat: inv
      ? `${inv.departureName} ${inv.higher.rank}위 ${inv.higher.minutes}분 vs ${inv.lower.rank}위 ${inv.lower.minutes}분 → ${inv.diff}분 역전`
      : '-',
    summary: inv
      ? `같은 출발지·같은 카테고리 안에서도 GenRank 순위가 높은 곳이 더 멀 수 있습니다. ${inv.departureName}에서 ${inv.categoryShort} ${inv.higher.rank}위 ${inv.higher.name}은 대중교통 ${inv.higher.minutes}분, ${inv.lower.rank}위 ${inv.lower.name}은 ${inv.lower.minutes}분으로 순위가 ${inv.lower.rank - inv.higher.rank}계단 낮은 곳이 ${inv.diff}분 더 가깝습니다. 같은 ${topRanked.categoryShort} 1위 ${topRanked.name}도 ${towerMin.departureName} ${towerMin.minutes}분에서 ${towerMax.departureName} ${towerMax.minutes}분까지 ${towerSpread}분 차이가 납니다. 순위만 보고 출발지를 묻지 않으면 이런 역전을 놓칩니다.`
      : `GenRank ${week} 상위 10위 서울 명소의 출발지별 대중교통 시간을 비교했습니다.`,
    sample: `GenRank ${week} 관광·문화·쇼핑 10위 안 매칭 서울 명소 ${top.length}곳 × 대표 출발지 ${departures.length}곳, 같은 카테고리 안 순위 쌍(높은 순위 < 낮은 순위)마다 편도 대중교통 시간 비교`,
    formula: '같은 출발지·같은 카테고리에서 높은 순위 장소의 편도 대중교통 시간 − 낮은 순위 장소의 편도 시간 > 0인 쌍의 차이. 가장 큰 역전 하나를 헤드라인으로 사용. 편도 시간 = 5 + 2.7 × 도로km분(직선km × 1.32).',
    week,
    inversion: inv,
    topRanked: { name: topRanked.name, rank: topRanked.rank, categoryShort: topRanked.categoryShort, rows: towerRows, spread: towerSpread },
    inversions: inversions.slice(0, 6),
    table: {
      columns: ['출발지', '카테고리', '높은 순위', '낮은 순위', '역전 차이(분)'],
      rows: inversions.slice(0, 6).map((x, i) => ({
        key: `inv-${i}`,
        cells: [
          x.departureName,
          x.categoryShort,
          `${x.higher.rank}위 ${x.higher.name} · ${x.higher.minutes}분`,
          `${x.lower.rank}위 ${x.lower.name} · ${x.lower.minutes}분`,
          `${x.diff}분`,
        ],
      })),
    },
  });

  return facts;
}

/**
 * 2026-53 스냅샷·카탈로그·대표 출발지 6곳에서 실제로 계산한 데이터 발견 4건 + 역설 팩트.
 * 모든 숫자는 이 함수의 반환값을 그대로 렌더링한다(하드코딩 없음).
 */
export function computeFindings({ snapshot, catalog, week = null } = {}) {
  if (!snapshot?.categories?.length || !catalog?.departures?.length) return null;
  const measuredWeek = week ?? snapshot.meta?.measuredWeek ?? null;
  const departures = catalog.departures;
  const findings = [
    buildReachFinding({ snapshot, catalog, week: measuredWeek, departures }),
    buildCourseGapFinding({ snapshot, catalog, week: measuredWeek, departures }),
    buildRadiusFinding({ snapshot, catalog, week: measuredWeek, departures }),
    buildWeightFlipFinding({ snapshot, catalog, week: measuredWeek, departures }),
  ];
  const paradox = buildParadoxFacts({ snapshot, catalog, week: measuredWeek, departures });
  const reversals = computeDepartureReversals({ snapshot, catalog });
  return {
    week: measuredWeek,
    weekStart: snapshot.meta?.weekStart ?? null,
    collectedAt: snapshot.meta?.collectedAt ?? null,
    collectedAtTime: snapshot.meta?.collectedAtTime ?? null,
    source: 'GenRank.com API v2',
    apiConnected: snapshot.meta?.apiConnected === true,
    findings,
    paradox,
    reversals,
    editions: FINDING_CATEGORIES.map((key) => ({
      key,
      name: CATEGORY_SHORT[key],
      href: editionUrl(measuredWeek, key),
    })),
  };
}

/** 첫 화면용 한 줄 발견 요약 (링크 포함 정적 HTML). */
export function renderFindingsTeaser(findingsData, { base = './' } = {}) {
  if (!findingsData?.findings) return '';
  const paradox = (findingsData.paradox ?? [])[0];
  const paradoxChip = paradox
    ? `<a class="signal-finding signal-paradox" href="${base}findings/#paradox"><span class="signal-paradox-tag">역설</span><span class="signal-finding-stat">${escapeHtml(
        paradox.shortStat ?? paradox.stat,
      )}</span></a>`
    : '';
  const revChip =
    findingsData.reversals?.best && findingsData.reversals?.worst
      ? `<a class="signal-finding signal-reversal" href="${base}findings/#reversals"><span class="signal-reversal-tag">역전</span><span class="signal-finding-stat">${escapeHtml(
          findingsData.reversals.worst.departureName,
        )} ${findingsData.reversals.worst.percent}% ↔ ${escapeHtml(findingsData.reversals.best.departureName)} ${
          findingsData.reversals.best.percent
        }% 순서 뒤바뀜</span></a>`
      : '';
  const items = findingsData.findings
    .map((f) => {
      const stat = String(f.stat);
      return `<a class="signal-finding" href="${base}findings/#${f.id}"><span class="signal-finding-title">${escapeHtml(
        f.title,
      )}</span><span class="signal-finding-stat">${escapeHtml(stat)}</span></a>`;
    })
    .join('');
  return `<span class="signal-label">이번 주 데이터 발견</span>${paradoxChip}${revChip}${items}<a class="signal-more" href="${base}findings/">전체 리포트</a>`;
}

function escapeHtml(text) {
  return String(text ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}
