// 코스 생성 로직 자기점검 — 모든 출발지 × 프로필 × 탭 조합을 계산해 이상값과 현실성을 검증한다.
// 실행: npm test

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  buildResult,
  normalizeSelection,
  ageBandsFor,
  genrankBadges,
  profileKeyFor,
  placeProfileKey,
} from '../src/lib/course.js';
import { haversineKm } from '../src/lib/geo.js';
import { editionUrl, editionUrlFor, entityUrl, indexRankings, measureWeekLabel, normalizePlaceId } from '../src/lib/genrank.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const snapshot = JSON.parse(readFileSync(join(root, 'src/data/genrank-snapshot.json'), 'utf8'));
const catalog = JSON.parse(readFileSync(join(root, 'src/data/catalog.json'), 'utf8'));
// 내 동네 동선 이동 예산 — 카탈로그 값 그대로 읽고, 필드가 없으면 기본값을 쓴다.
const routeBudget = { minKm: 1.5, maxKm: 5.5, minMinutes: 15, maxMinutes: 28, ...(catalog.routeBudget ?? {}) };
const indexHtml = readFileSync(join(root, 'index.html'), 'utf8');
const mainJs = readFileSync(join(root, 'src/main.js'), 'utf8');

let failures = 0;
function check(name, cond, detail = '') {
  if (!cond) {
    failures += 1;
    console.error(`x ${name} ${detail}`);
  } else {
    console.log(`v ${name}${detail ? ` (${detail})` : ''}`);
  }
}

const EMOJI_RE = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/u;

/* ── 스냅샷 ─────────────────────────────── */
check(
  '스냅샷은 API로 받은 최신 주 — 측정 주 = 주 시작 날짜 기준 주차 (2026-53)',
  snapshot.meta?.apiConnected === true &&
    snapshot.meta?.collectionMethod === 'api' &&
    snapshot.meta?.measuredWeek === measureWeekLabel(snapshot.meta?.weekStart) &&
    snapshot.meta?.measuredWeek === '2026-53',
  `${snapshot.meta?.measuredWeek} · 주 시작 ${snapshot.meta?.weekStart} · ${snapshot.meta?.collectionMethod}`,
);
check('스냅샷 공개 카테고리 5개', snapshot.categories.length === 5, snapshot.categories.map((c) => c.name).join(', '));
check(
  '모든 카테고리 순위 50개·이름·점수',
  snapshot.categories.every(
    (c) => c.rankings.length === 50 && c.rankings.every((r) => r.name && Number.isFinite(r.score)),
  ),
);
const travelTop3 = snapshot.categories
  .find((c) => c.key === 'places-travel-attractions')
  .rankings.slice(0, 3)
  .map((r) => r.name);
check(
  'GenRank 관광 명소 1~3위 = N서울타워·서울숲·국립중앙박물관',
  [...travelTop3].sort().join(',') === ['N서울타워', '서울숲', '국립중앙박물관'].sort().join(','),
  travelTop3.join(' > '),
);
check(
  'editionUrlPattern은 주차 라벨(measuredWeek) — weekStart 날짜 404 패턴 아님',
  snapshot.meta?.editionUrlPattern === 'https://www.genrank.com/ko-kr/w/{measuredWeek}/c/{categoryKey}' &&
    !snapshot.meta?.editionUrlPattern.includes('{weekStart}') &&
    editionUrlFor(snapshot, 'places-shopping') === `https://www.genrank.com/ko-kr/w/${snapshot.meta?.measuredWeek}/c/places-shopping`,
  editionUrlFor(snapshot, 'places-shopping') ?? '-',
);
check(
  'entityUrlPattern은 /ko-kr/e/{slug}',
  snapshot.meta?.entityUrlPattern === 'https://www.genrank.com/ko-kr/e/{slug}' &&
    entityUrl('명동') === 'https://www.genrank.com/ko-kr/e/%EB%AA%85%EB%8F%99',
);
check(
  'v8 출처 스트립: 첫 화면 판독 카드·칩 앞에 출처: GenRank.com + 측정 주 2026-53 + Open-Meteo (측정 주 에디션 링크)',
  indexHtml.indexOf('id="source-strip"') > 0 &&
    indexHtml.indexOf('id="source-strip"') < indexHtml.indexOf('id="region-tabs"') &&
    indexHtml.indexOf('id="region-tabs"') < indexHtml.indexOf('id="scenario-tabs"') &&
    indexHtml.indexOf('id="scenario-tabs"') < indexHtml.indexOf('id="wx-decision-wrap"') &&
    /<a id="source-link" href="https:\/\/www\.genrank\.com\/ko-kr\/w\/2026-53\/c\/places-travel-attractions"[^>]*target="_blank"[^>]*rel="noopener noreferrer">GenRank\.com<\/a>/.test(indexHtml) &&
    indexHtml.includes('>GenRank.com</a>') &&
    indexHtml.includes('Open-Meteo'),
);
check(
  'v7 기준 주차·하단 출처 줄이 최신 주(2026-53)와 일치',
  indexHtml.includes('<span id="foot-week">2026-53</span>') &&
    indexHtml.includes('<span id="source-strip-week">측정 주 2026-53</span>') &&
    !indexHtml.includes('2026-52') &&
    !mainJs.includes('2026-52'),
);
check(
  'GenRank 링크(카테고리 배지·장소 카드)는 새 창 + rel=noopener noreferrer',
  mainJs.includes('editionUrl(week, g.categoryKey)') &&
    mainJs.includes('entityUrl(stop.genrankSlug') &&
    mainJs.includes('target="_blank" rel="noopener noreferrer">GenRank.com</a>'),
);
check(
  'editionUrl 함수는 주차 라벨을 쓰고 빈 값은 null',
  editionUrl('2026-53', 'places-cultural') === 'https://www.genrank.com/ko-kr/w/2026-53/c/places-cultural' &&
    editionUrl('2026-53', '') === null,
);

/* ── 카탈로그 기본 ───────────────────────── */
check('출발지 6곳', catalog.departures.length === 6);
check(
  '내 동네 동선 탐색 반경 3km · 이동 예산 1.5~5.5km · 15~28분',
  catalog.routeMaxKm === 3 &&
    routeBudget.minKm === 1.5 &&
    routeBudget.maxKm === 5.5 &&
    routeBudget.minMinutes === 15 &&
    routeBudget.maxMinutes === 28,
  `반경 ${catalog.routeMaxKm}km · ${routeBudget.minKm}~${routeBudget.maxKm}km · ${routeBudget.minMinutes}~${routeBudget.maxMinutes}분`,
);
check('동행 3종', catalog.companions.length === 3);
check('아이 연령대 3단계 유지', catalog.ageBands?.map((b) => b.name).join('|') === '유아 (0~4세)|유치·초등저 (5~9세)|초등고+ (10세+)');
const family = catalog.companions.find((c) => c.id === 'family');
check('아이랑 동행에 연령대 3단계 연결', ageBandsFor(catalog, family).length === 3);
check(
  '아이랑 외 동행은 연령대 없음',
  catalog.companions.filter((c) => c.id !== 'family').every((c) => ageBandsFor(catalog, c).length === 0),
);

const placeEntries = Object.entries(catalog.places);
check('장소 데이터 30곳 이상', placeEntries.length >= 30, `${placeEntries.length}곳`);
check(
  '모든 장소에 좌표·지역·카테고리·주의 메모',
  placeEntries.every(
    ([, p]) =>
      Number.isFinite(p.lat) &&
      Number.isFinite(p.lng) &&
      p.region &&
      p.category &&
      typeof p.caution === 'string' &&
      p.caution.length > 0,
  ),
);
check(
  '모든 장소가 서울·경기 권역',
  placeEntries.every(([, p]) => ['서울', '경기', '인천'].includes(p.region) && p.lat > 37.0 && p.lat < 37.8 && p.lng > 126.6 && p.lng < 127.4),
);
const catalogText = JSON.stringify(catalog);
for (const banned of ['설악산', '화천', '맘스터치', '옐로스톤', '덕유산', '지리산', '진해', '부산국제영화제', '보드게임 카페', '방탈출']) {
  check(`억지 개그 코스 장소·표현 제거: ${banned}`, !catalogText.includes(banned));
}
check('카탈로그에 이모지 없음', !EMOJI_RE.test(catalogText));
check('화면 셸(index.html)에 이모지 없음', !EMOJI_RE.test(indexHtml));
check('메인 스크립트에 이모지 없음', !EMOJI_RE.test(mainJs));
check(
  '장소 GenRank 배지가 스냅샷 순위와 일치 (top 50 안 참조만)',
  (() => {
    const { index } = indexRankings(snapshot);
    const inTop50 = (ref) => index.get(ref.categoryKey)?.has(normalizePlaceId(ref.placeId));
    return placeEntries.every(([, p]) => {
      const refs = p.genrank ?? [];
      const badges = genrankBadges(snapshot, p);
      return (
        badges.length === refs.filter(inTop50).length &&
        badges.every((b) => index.get(b.categoryKey)?.get(b.placeId)?.rank === b.rank)
      );
    });
  })(),
);
check(
  '카탈로그 GenRank 참조는 순위 번호가 아니라 장소 ID(placeId)로만 연결',
  placeEntries.every(([, p]) =>
    (p.genrank ?? []).every(
      (g) => typeof g.placeId === 'string' && g.placeId.length > 0 && !('rank' in g),
    ),
  ),
);
check(
  '스냅샷 모든 순위 행에 장소 slug(placeId) 있음',
  snapshot.categories.every((c) => c.rankings.every((r) => typeof r.slug === 'string' && r.slug.length > 0)),
);
check(
  'GenRank 배지 붙은 장소 20곳 이상',
  placeEntries.filter(([, p]) => genrankBadges(snapshot, p).length > 0).length >= 20,
  `${placeEntries.filter(([, p]) => genrankBadges(snapshot, p).length > 0).length}곳`,
);

// 서울 인기 명소 코스는 프로필마다 존재하고, 3곳 모두 실제 서울 인기 장소
const profileList = [
  { companionId: 'family', age: 'toddler', key: 'family:toddler' },
  { companionId: 'family', age: 'young', key: 'family:young' },
  { companionId: 'family', age: 'older', key: 'family:older' },
  { companionId: 'couple', age: null, key: 'couple' },
  { companionId: 'friends', age: null, key: 'friends' },
];
check(
  '프로필 키 5종',
  profileList.every((p) => profileKeyFor(catalog, p.companionId, p.age) === p.key),
);
const expectedAiCourses = {
  'family:toddler': '덕수궁 돌담길 > 명동 > 남산골 한옥마을',
  'family:young': '경복궁 > 광장시장 > N서울타워',
  'family:older': '국립중앙박물관 > 여의도 더현대 서울 > 여의도 한강공원',
  couple: '청계천 > 광장시장 > N서울타워',
  friends: '경의선 숲길 > 연남동 > 홍대',
};
check(
  '서울 인기 명소 코스 5종 모두 3곳·실제 장소',
  Object.values(catalog.aiCourses).every((c) => c.stops.length === 3 && c.stops.every((s) => catalog.places[s.placeId])),
);
check(
  '서울 인기 명소 코스에서 종일 테마파크(롯데월드) 오전 슬롯 제거',
  Object.values(catalog.aiCourses).every((c) =>
    c.stops.every((s) => !['lotte-world-adventure', 'lotte-world-mall'].includes(s.placeId)),
  ),
);
for (const prof of profileList) {
  const cfg = catalog.aiCourses[prof.key];
  const names = cfg.stops.map((s) => catalog.places[s.placeId]?.name).join(' > ');
  check(`서울 인기 명소 코스 ${prof.key} = ${expectedAiCourses[prof.key]}`, names === expectedAiCourses[prof.key], names);
  check(
    `서울 인기 명소 코스 ${prof.key} 오전>점심>오후 순서·3곳 중복 없음`,
    cfg.stops.map((s) => s.slot).join('>') === '오전>점심>오후' &&
      new Set(cfg.stops.map((s) => s.placeId)).size === 3,
    cfg.stops.map((s) => s.slot).join('>'),
  );
  check(
    `서울 인기 명소 코스 ${prof.key} 모든 장소에 프로필 설명·주의 메모·이동 안내 있음`,
    cfg.stops.every((s) => {
      const place = catalog.places[s.placeId];
      return (
        typeof place.profiles?.[placeProfileKey(prof.key)]?.note === 'string' &&
        place.profiles[placeProfileKey(prof.key)].note.length > 0 &&
        typeof place.caution === 'string' &&
        place.caution.length > 0 &&
        typeof s.transitHint === 'string' &&
        s.transitHint.length > 0
      );
    }),
  );
}
const aiCourseSet = new Set(Object.values(expectedAiCourses));
check('프로필 5종의 서울 인기 명소 코스가 모두 다름', aiCourseSet.size === 5);
for (const prof of profileList) {
  const ai = buildResult({
    snapshot,
    catalog,
    departureId: 'sangdo',
    companionId: prof.companionId,
    mode: 'ai',
    age: prof.age,
  }).ai;
  const intra = ai.stops.slice(1);
  const intraKm = intra.reduce((sum, s) => sum + s.leg.km, 0);
  check(
    `서울 인기 명소 코스 ${prof.key}는 한 권역 안 현실 동선(구간 도로 ≤ 8km · 코스 내 총 ≤ 10km)`,
    intra.every((s) => s.leg.km <= 8) && intraKm <= 10.01,
    `코스 내 ${intraKm.toFixed(1)}km`,
  );
}

/* ── 60조합 + 탭별 검증 ─────────────────── */
let combos = 0;
let routeKmMin = Infinity;
let routeKmMax = 0;
let routeMinMin = Infinity;
let routeMinMax = 0;
let aiKmMin = Infinity;
let aiKmMax = 0;
let aiMinMin = Infinity;
let aiMinMax = 0;

const aiSignaturesByProfile = {};
const routeSignaturesByDeparture = {};
const stopCounts = {};

for (const d of catalog.departures) {
  routeSignaturesByDeparture[d.id] = new Set();
  for (const prof of profileList) {
    for (const mode of ['route', 'ai', 'both']) {
      combos += 1;
      const label = `${d.name}·${prof.key}·${mode}`;
      const res = buildResult({
        snapshot,
        catalog,
        departureId: d.id,
        companionId: prof.companionId,
        mode,
        age: prof.age,
      });
      check(`${label} 결과 생성`, !res.error && Boolean(res.route) && Boolean(res.ai), res.error?.message ?? '');
      if (res.error) continue;

      const route = res.route;
      const ai = res.ai;

      // 내 동네 동선 코스 — 3곳(오전·점심·오후) 또는 2곳(반나절), 예산(거리·시간) 안
      check(`${label} 내 동네 동선 2~3곳·중복 없음`, route.stops.length >= 2 && route.stops.length <= 3 && new Set(route.stops.map((s) => s.placeId)).size === route.stops.length);
      check(
        `${label} 내 동네 동선 슬롯 순서`,
        ['오전>점심>오후', '오전>점심', '오전>오후', '점심>오후'].includes(route.stops.map((s) => s.slot).join('>')),
      );
      check(
        `${label} 내 동네 동선 수치 유효(반경 ${catalog.routeMaxKm}km · ${routeBudget.minKm}~${routeBudget.maxKm}km · ${routeBudget.minMinutes}~${routeBudget.maxMinutes}분)`,
        route.totalKm >= routeBudget.minKm &&
          route.totalKm <= routeBudget.maxKm &&
          route.totalMinutes >= routeBudget.minMinutes &&
          route.totalMinutes <= routeBudget.maxMinutes &&
          route.maxFromDepartureKm <= (catalog.routeMaxKm ?? 3) + 0.05,
        `${route.totalKmLabel} · ${route.totalTimeLabel} · 최대 ${route.maxFromDepartureKm}km`,
      );
      check(
        `${label} 내 동네 동선 장소가 ${d.name} 권역(zone) 안`,
        route.stops.every((s) => catalog.places[s.placeId].zones?.includes(d.zone ?? d.id)),
      );
      check(
        `${label} 내 동네 동선 모든 장소가 프로필·연령대에 맞음`,
        route.stops.every((s) => {
          const place = catalog.places[s.placeId];
          const note = place.profiles?.[placeProfileKey(prof.key)]?.note;
          return typeof note === 'string' && note.length > 0 && Boolean(s.note);
        }),
      );
      check(
        `${label} 내 동네 동선 구간마다 도로거리·대중교통/차량 시간·주의 메모`,
        route.stops.every(
          (s) =>
            s.leg.km > 0 &&
            Number.isFinite(s.leg.minutes) &&
            (s.leg.mode === '도보' || (Number.isFinite(s.leg.carMinutes) && Number.isFinite(s.leg.transitMinutes))) &&
            typeof s.caution === 'string' &&
            s.caution.length > 0,
        ),
      );
      check(`${label} 첫 구간 출발지 = ${d.name}`, route.stops[0].fromLabel === d.name);

      // 서울 인기 명소 코스(출발지 미고려)
      check(
        `${label} 서울 인기 코스 3곳 모두 서울 인기 장소`,
        ai.stops.length === 3 &&
          ai.stops.every((s) => catalog.places[s.placeId].region === '서울') &&
          new Set(ai.stops.map((s) => s.placeId)).size === 3,
      );
      check(
        `${label} 서울 인기 코스 장소가 출발지에서 45km 이내(수도권)`,
        ai.stops.every((s) => haversineKm(d, s.coord) <= 45),
      );
      check(
        `${label} 서울 인기 코스 수치 유효`,
        ai.totalKm > 0 && ai.totalMinutes > 0 && ai.totalKm <= 80 && ai.stops.every((s) => s.transitHint && s.caution),
        `${ai.totalKmLabel} · ${ai.totalTimeLabel}`,
      );
      check(
        `${label} 서울 인기 코스 코스 내부 이동은 현실적(구간 ≤ 8km · 코스 내 총 ≤ 10km)`,
        ai.stops.slice(1).every((s) => s.leg.km <= 8) &&
          ai.stops.slice(1).reduce((sum, s) => sum + s.leg.km, 0) <= 10.01,
      );
      check(
        `${label} 내 동네 동선 코스가 서울 인기 코스보다 길지 않음`,
        ai.totalKm >= route.totalKm - 1e-9 && ai.totalMinutes >= route.totalMinutes - 1e-9,
        `${ai.totalKmLabel}/${ai.totalTimeLabel} vs ${route.totalKmLabel}/${route.totalTimeLabel}`,
      );
      check(
        `${label} 서울 인기 코스는 출발지와 무관하게 같은 코스`,
        (() => {
          const sig = ai.stops.map((s) => s.placeId).join('>');
          if (mode === 'route') {
            aiSignaturesByProfile[prof.key] = aiSignaturesByProfile[prof.key] ?? new Set();
            aiSignaturesByProfile[prof.key].add(sig);
          }
          return true;
        })(),
      );

      if (mode === 'both') {
        check(
          `${label} 비교 수치 일관`,
          res.compare &&
            Math.abs(res.compare.minutesDiff - (ai.totalMinutes - route.totalMinutes)) < 1e-6 &&
            Math.abs(res.compare.kmDiff - (ai.totalKm - route.totalKm)) < 1e-6 &&
            res.compare.roundTripMinutesDiff === res.compare.minutesDiff * 2,
        );
      }

      routeKmMin = Math.min(routeKmMin, route.totalKm);
      routeKmMax = Math.max(routeKmMax, route.totalKm);
      routeMinMin = Math.min(routeMinMin, route.totalMinutes);
      routeMinMax = Math.max(routeMinMax, route.totalMinutes);
      aiKmMin = Math.min(aiKmMin, ai.totalKm);
      aiKmMax = Math.max(aiKmMax, ai.totalKm);
      aiMinMin = Math.min(aiMinMin, ai.totalMinutes);
      aiMinMax = Math.max(aiMinMax, ai.totalMinutes);

      if (mode === 'both') {
        routeSignaturesByDeparture[d.id].add(route.stops.map((s) => s.placeId).join('>'));
        stopCounts[route.stops.length] = (stopCounts[route.stops.length] ?? 0) + 1;
      }
    }
  }
}

check('조합 90개(60조합 이상) 점검', combos === 90, `${combos}개`);
check(
  '내 동네 동선에 3곳 알찬 코스와 2곳 반나절 코스가 둘 다 있음',
  (stopCounts[3] ?? 0) > 0 && (stopCounts[2] ?? 0) > 0,
  `3곳 ${stopCounts[3] ?? 0}조합 · 2곳 ${stopCounts[2] ?? 0}조합`,
);
check(
  '프로필별 서울 인기 명소 코스는 출발지가 달라도 동일',
  Object.values(aiSignaturesByProfile).every((set) => set.size === 1),
);

/* ── 대표 예시: 상도동 · 아이랑 · 유치·초등저 ── */
const sample = buildResult({
  snapshot,
  catalog,
  departureId: 'sangdo',
  companionId: 'family',
  mode: 'both',
  age: 'young',
});
console.log('\n[상도동 · 아이랑 · 유치·초등저 · 둘 다 보기]');
console.log('내 동네 동선:', sample.route.stops.map((s) => `${s.name}(${s.leg.minutes}분)`).join(' → '), `| ${sample.route.totalKmLabel} · ${sample.route.totalTimeLabel}`);
console.log('서울 인기 코스:', sample.ai.stops.map((s) => `${s.name}(${s.leg.minutes}분)`).join(' → '), `| ${sample.ai.totalKmLabel} · ${sample.ai.totalTimeLabel}`);
console.log('차이:', sample.compare);

check('상도동 기본 아이 연령대 = 유치·초등저', sample.ageBand?.id === 'young');
check(
  '상도동 내 동네 동선 = 보라매공원 → 보라매공원 카페거리 → 보라매안전체험관 (3곳)',
  sample.route.stops.map((s) => s.name).join(' > ') === '보라매공원 > 보라매공원 카페거리 > 보라매안전체험관',
  sample.route.stops.map((s) => s.name).join(' > '),
);
check('상도동 내 동네 동선 1.5~5.5km · 15~28분', sample.route.totalKm >= 1.5 && sample.route.totalKm <= 5.5 && sample.route.totalMinutes >= 15 && sample.route.totalMinutes <= 28, `${sample.route.totalKmLabel} · ${sample.route.totalTimeLabel}`);
check(
  '상도동 내 동네 동선에 다른 동네(여의도·영등포) 끼워 넣기 없음',
  sample.route.stops.every((s) => !['여의도 더현대 서울', '주렁주렁 동물원 영등포점', '여의도 한강공원', '타임스퀘어 영등포'].includes(s.name)),
  sample.route.stops.map((s) => s.name).join(' > '),
);
check(
  '모든 상도동 내 동네 동선 장소가 반경 3km(직선) 안',
  [
    { companionId: 'family', age: 'toddler' },
    { companionId: 'family', age: 'young' },
    { companionId: 'family', age: 'older' },
    { companionId: 'couple', age: null },
    { companionId: 'friends', age: null },
  ].every((p) => {
    const r = buildResult({ snapshot, catalog, departureId: 'sangdo', companionId: p.companionId, mode: 'route', age: p.age });
    return !r.error && r.route.maxFromDepartureKm <= (catalog.routeMaxKm ?? 3) + 0.05;
  }),
);
check(
  '상도동 서울 인기 코스 = 경복궁 → 광장시장 → N서울타워',
  sample.ai.stops.map((s) => s.name).join(' > ') === '경복궁 > 광장시장 > N서울타워',
  sample.ai.stops.map((s) => s.name).join(' > '),
);
check(
  '상도동 서울 인기 코스 = 17.9km · 1시간 3분 (37+13+13분)',
  sample.ai.totalKm === 17.9 && sample.ai.totalMinutes === 63,
  `${sample.ai.totalKmLabel} · ${sample.ai.totalTimeLabel}`,
);
check('상도동 서울 인기 코스 환승 1회 이상', sample.ai.totalTransfers >= 1, `${sample.ai.totalTransfers}회`);
check('상도동 서울 인기 코스에 유모차·주차·웨이팅 주의 메모', sample.ai.stops.every((s) => /주차|유모차|대기|웨이팅|예약/.test(s.caution)));
check(
  '상도동 서울 인기 코스 vs 내 동네 동선 차이 = 13.3km · 36분 (왕복 1시간 12분)',
  sample.compare.kmDiff === 13.3 && sample.compare.minutesDiff === 36 && sample.compare.roundTripMinutesDiff === 72,
  `${sample.compare.kmDiff}km · ${sample.compare.minutesDiff}분`,
);
const hongdaeFriends = buildResult({ snapshot, catalog, departureId: 'hongdae', companionId: 'friends', mode: 'both', age: null });
check(
  '홍대입구 · 친구는 서울 인기 코스와 내 동네 동선이 같은 권역(이동 차이 0)',
  hongdaeFriends.compare.kmDiff === 0 && hongdaeFriends.compare.minutesDiff === 0,
  `${hongdaeFriends.ai.totalKmLabel} · ${hongdaeFriends.ai.totalTimeLabel} vs ${hongdaeFriends.route.totalKmLabel} · ${hongdaeFriends.route.totalTimeLabel}`,
);

/* ── 아이 연령대 3단계: 상도동 ─────────────── */
const byAge = Object.fromEntries(
  ['toddler', 'young', 'older'].map((age) => [
    age,
    buildResult({ snapshot, catalog, departureId: 'sangdo', companionId: 'family', mode: 'both', age }),
  ]),
);
console.log('\n[상도동 · 아이랑 · 연령대별 내 동네 동선]');
for (const res of Object.values(byAge)) {
  console.log(`- ${res.ageBand.name}: ${res.route.stops.map((s) => `${s.name}(${s.note})`).join(' → ')}`);
}
const ageSigs = new Set(Object.values(byAge).map((r) => r.route.stops.map((s) => s.placeId).join('>')));
check('상도동 연령대 3단계 내 동네 동선 코스가 모두 다름', ageSigs.size === 3);
check(
  '유아(0~4세) = 보라매공원 → 보라매공원 카페거리 (2곳 · 15~20분)',
  byAge.toddler.route.stops.map((s) => s.name).join(' > ') === '보라매공원 > 보라매공원 카페거리' &&
    byAge.toddler.route.stops.length === 2 &&
    byAge.toddler.route.totalMinutes >= 15 &&
    byAge.toddler.route.totalMinutes <= 20,
  `${byAge.toddler.route.stops.map((s) => s.name).join(' > ')} · ${byAge.toddler.route.totalKmLabel} · ${byAge.toddler.route.totalTimeLabel}`,
);
check(
  '초등고+(10세+) = 노량진 수산시장 → 노들섬 (2곳 · 15~22분)',
  byAge.older.route.stops.map((s) => s.name).join(' > ') === '노량진 수산시장 > 노들섬' &&
    byAge.older.route.stops.length === 2 &&
    byAge.older.route.totalMinutes >= 15 &&
    byAge.older.route.totalMinutes <= 22,
  `${byAge.older.route.stops.map((s) => s.name).join(' > ')} · ${byAge.older.route.totalKmLabel} · ${byAge.older.route.totalTimeLabel}`,
);
check(
  '유아 코스에 시장·직업체험 등 어른 위주 장소 없음',
  Object.values(byAge.toddler.route.stops).every(
    (s) => !['노량진 수산시장', '광장시장', '망원시장', '수원 통닭거리', '한국잡월드'].includes(s.name),
  ),
);
check(
  '모든 출발지 유아 내 동네 동선에 시장·직업체험 등 어른 위주 장소 없음',
  catalog.departures.every((d) => {
    const r = buildResult({ snapshot, catalog, departureId: d.id, companionId: 'family', mode: 'route', age: 'toddler' });
    return (
      !r.error &&
      r.route.stops.every(
        (s) => !['노량진 수산시장', '광장시장', '망원시장', '남대문시장', '수원 통닭거리', '한국잡월드'].includes(s.name),
      )
    );
  }),
);
check(
  '유아(수유실·유모차) 메모가 코스에 포함',
  byAge.toddler.route.stops.some((s) => /수유실|유모차/.test(`${s.note} ${s.caution}`)),
  byAge.toddler.route.stops.map((s) => s.note).join(' / '),
);

// 출발지별 내 동네 동선가 서로 다른 권역
const allRouteSigs = new Set(Object.values(routeSignaturesByDeparture).flatMap((s) => [...s]));
check('출발지 6곳의 내 동네 동선 코스가 서로 다름', allRouteSigs.size >= 6, `${allRouteSigs.size}종`);

console.log('\n범위 요약:');
console.log(`- 내 동네 동선: ${routeKmMin}~${routeKmMax}km · ${routeMinMin}~${routeMinMax}분`);
console.log(`- 서울 인기 코스: ${aiKmMin}~${aiKmMax}km · ${aiMinMin}~${aiMinMax}분`);

/* ── 선택값 정규화 ────────────────────────── */
const fixed = normalizeSelection(catalog, { from: 'nowhere', with: 'x', mode: 'y' });
check(
  '잘못된 선택값 -> 기본값(상도동·아이랑·둘 다·young)',
  fixed.departureId === 'sangdo' && fixed.companionId === 'family' && fixed.mode === 'both' && fixed.age === 'young',
);
const legacyUrl = normalizeSelection(catalog, { from: 'sangdo', with: 'family', mode: 'compare' });
check('기존 URL(age 없음·mode=compare) -> both·young', legacyUrl.age === 'young' && legacyUrl.mode === 'both');
const safeUrl = normalizeSelection(catalog, { from: 'sangdo', with: 'family', mode: 'safe' });
check('기존 mode=safe -> both', safeUrl.mode === 'both');
const validAge = normalizeSelection(catalog, { from: 'gangnam', with: 'family', mode: 'route', age: 'toddler' });
check('age=toddler·mode=route URL 반영', validAge.age === 'toddler' && validAge.departureId === 'gangnam' && validAge.mode === 'route');
const coupleAge = normalizeSelection(catalog, { from: 'sangdo', with: 'couple', mode: 'ai', age: 'toddler' });
check('아이랑 외 동행이면 age 무시', coupleAge.age === null && coupleAge.mode === 'ai');

const broken = buildResult({ snapshot: { categories: [] }, catalog, departureId: 'sangdo', companionId: 'family', mode: 'both' });
check('빈 스냅샷 -> NO_DATA 오류', broken.error?.code === 'NO_DATA');

/* ── 출발지 검색·커스텀 출발지(검색·GPS) ──────── */
const departureIndex = JSON.parse(readFileSync(join(root, 'src/data/departure-index.json'), 'utf8'));
check(
  '내장 출발지 검색 인덱스 200곳 이상 · 이모지 없음',
  departureIndex.entries.length >= 200 && !EMOJI_RE.test(JSON.stringify(departureIndex)),
  `${departureIndex.entries.length}곳`,
);
const customNear = buildResult({
  snapshot,
  catalog,
  departureId: 'custom',
  custom: { lat: 37.50281, lng: 126.94801, label: '내 위치 (상도동 근처)' },
  companionId: 'family',
  mode: 'both',
  age: 'young',
});
check(
  '커스텀 출발지(상도동 권역 안) 결과 생성 · 권역 유지 · 표시명은 선택한 곳',
  !customNear.error &&
    customNear.departure.zone === 'sangdo' &&
    customNear.departure.name === '내 위치 (상도동 근처)' &&
    customNear.route.stops.every((s) => catalog.places[s.placeId].zones.includes('sangdo')),
  customNear.error?.message ?? '',
);
check(
  '커스텀 출발지 결과에 기준 안내(선택한 출발지 기준) 표시',
  Boolean(customNear.departureNote?.text?.includes('선택한 출발지')),
);
const customFar = buildResult({
  snapshot,
  catalog,
  departureId: 'custom',
  custom: { lat: 37.5127, lng: 127.0973, label: '잠실역' },
  companionId: 'family',
  mode: 'both',
  age: 'young',
});
check(
  '권역 밖(잠실역) 커스텀 출발지도 오류 없이 가까운 권역 장소 기준으로 계산',
  !customFar.error &&
    customFar.departure.zoneBasis === 'nearest-zone' &&
    /가까운 .* 권역/.test(customFar.route.subtitle) &&
    customFar.departureNote.text.includes('선택한 출발지 기준'),
  customFar.error?.message ?? customFar.route?.subtitle,
);
check(
  '커스텀 출발지에서도 코스 제목·GenRank 배지 라벨 유지',
  customFar.route.title === '내 동네 권역 동선 코스' &&
    customFar.ai.title === '서울 인기 명소 코스' &&
    customFar.ai.stops.some((s) => s.genrank.length > 0),
);
const customOut = buildResult({
  snapshot,
  catalog,
  departureId: 'custom',
  custom: { lat: 35.1587, lng: 129.1604, label: '부산 해운대' },
  companionId: 'family',
  mode: 'both',
  age: 'young',
});
check(
  '수도권 밖(부산) 커스텀 출발지는 지원 범위 안내 + 가까운 출발지 제안',
  customOut.error?.code === 'OUT_OF_RANGE' &&
    customOut.error.message.includes('현재 서울·수도권 장소 데이터만 지원합니다') &&
    customOut.error.suggestions?.length === 2,
);
const customBadUrl = normalizeSelection(catalog, { from: 'custom', lat: '999', lng: 'x', label: 'X' });
check(
  '잘못된 커스텀 URL 좌표는 기본 출발지로 안전하게 되돌림',
  customBadUrl.departureId === 'sangdo' && customBadUrl.custom === null,
);
const customXss = normalizeSelection(catalog, {
  from: 'custom',
  lat: 37.5127,
  lng: 127.0973,
  label: '<img src=x onerror=1>',
});
check(
  '커스텀 URL 라벨 XSS 문자 제거·길이 제한',
  !/[<>"']/.test(customXss.custom.label) && Array.from(customXss.custom.label).length <= 24,
);

console.log(`\n조합 ${combos}개 점검 완료 · 실패 ${failures}건`);
process.exit(failures === 0 ? 0 : 1);
