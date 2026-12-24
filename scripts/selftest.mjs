// 코스 생성 로직 자기점검 — 모든 출발지 × 동행 × 모드 × 아이 연령대 조합을 계산해 이상값을 잡는다.
// 실행: npm test

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { buildResult, normalizeSelection, ageBandsFor, listEntities } from '../src/lib/course.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const snapshot = JSON.parse(readFileSync(join(root, 'src/data/genrank-snapshot.json'), 'utf8'));
const catalog = JSON.parse(readFileSync(join(root, 'src/data/catalog.json'), 'utf8'));

let failures = 0;
function check(name, cond, detail = '') {
  if (!cond) {
    failures += 1;
    console.error(`✗ ${name} ${detail}`);
  } else {
    console.log(`✓ ${name}`);
  }
}

check('스냅샷 측정 주', snapshot.meta?.measuredWeek === '2026-52');
check('카테고리 6개', snapshot.categories.length === 6);
check('출발지 6곳', catalog.departures.length === 6);
check('동행 3종', catalog.companions.length === 3);
check('아이 연령대 3단계', catalog.ageBands?.length === 3);
check(
  '아이 연령대 이름',
  catalog.ageBands.map((b) => b.id).join(',') === 'toddler,young,older' &&
    catalog.ageBands[0].name === '유아 (0~4세)' &&
    catalog.ageBands[1].name === '유치·초등저 (5~9세)' &&
    catalog.ageBands[2].name === '초등고+ (10세+)',
);
const family = catalog.companions.find((c) => c.id === 'family');
check('아이랑 동행에 연령대 3단계 연결', ageBandsFor(catalog, family).length === 3);
check(
  '아이랑 외 동행은 연령대 없음',
  catalog.companions
    .filter((c) => c.id !== 'family')
    .every((c) => ageBandsFor(catalog, c).length === 0),
);

// 스냅샷의 모든 항목에 좌표 설정이 있는지
const { entities } = listEntities(snapshot, catalog);
check('모든 순위 항목에 좌표 규칙 존재', entities.every((e) => e.place), `${entities.length}개`);

// 모든 장소에 ageBands 배열이 있고, ageNotes 키는 ageBands 안에서만 쓰이는지
const placeEntries = Object.entries(catalog.places);
check(
  '모든 장소에 ageBands 배열 존재',
  placeEntries.every(([, p]) => Array.isArray(p.ageBands)),
);
check(
  'ageNotes는 허용된 연령대만',
  placeEntries.every(([, p]) =>
    Object.keys(p.ageNotes ?? {}).every((id) => p.ageBands.includes(id)),
  ),
);
check(
  '연령대별로 다른 장소가 걸러짐(전체 공통 아님)',
  placeEntries.some(([, p]) => p.ageBands.length === 0) &&
    placeEntries.some(([, p]) => !p.ageBands.includes('toddler')),
);

let combos = 0;
for (const d of catalog.departures) {
  for (const c of catalog.companions) {
    const bands = ageBandsFor(catalog, c);
    const ages = bands.length ? bands.map((b) => b.id) : [null];
    for (const age of ages) {
      for (const mode of ['compare', 'safe']) {
        combos += 1;
        const label = `${d.name}·${c.name}${age ? `·${age}` : ''}·${mode}`;
        const res = buildResult({
          snapshot,
          catalog,
          departureId: d.id,
          companionId: c.id,
          mode,
          age,
        });
        check(
          `${label} 결과 생성`,
          !res.error && res.reality && res.reality.stops.length === 3,
          res.error?.message ?? '',
        );
        if (res.error) continue;
        const r = res.reality;
        check(
          `${label} 수치 유효`,
          [r.totalKm, r.totalMinutes, r.realismScore].every((n) => Number.isFinite(n)) &&
            r.realismScore >= 3 &&
            r.realismScore <= 98,
        );
        check(
          `${label} 장소 3곳 중복 없음`,
          new Set(r.stops.map((s) => s.name)).size === 3,
        );
        if (age) {
          check(
            `${label} 연령대 허용 장소만`,
            r.stops.every((s) => {
              const place = catalog.places[s.entityKey];
              return place.ageBands.includes(age);
            }),
          );
          check(
            `${label} 연령대 한 줄 이유 표시`,
            Boolean(res.ageBand) && r.stops.every((s) => typeof s.ageNote === 'string' && s.ageNote.length > 0),
          );
        }
        if (mode === 'compare') {
          check(
            `${label} AI 코스 존재`,
            Boolean(res.fantasy) && res.fantasy.stops.length === 3,
          );
          check(
            `${label} AI 코스가 현실보다 멀다`,
            res.fantasy.totalKm > r.totalKm,
            `${res.fantasy.totalKm.toFixed(1)} vs ${r.totalKm.toFixed(1)}`,
          );
          check(
            `${d.name}${c.name}${age ?? ''} AI 코스는 연령대와 무관하게 동일`,
            res.fantasy.stops.map((s) => s.name).join(' > ') ===
              '설악산 > 맘스터치 > 화천 산천어축제',
          );
        }
      }
    }
  }
}

// 대표 예시: 상도동 · 아이(기본 연령대 = 유치·초등저) · 비교
const sample = buildResult({
  snapshot,
  catalog,
  departureId: 'sangdo',
  companionId: 'family',
  mode: 'compare',
});
check('상도동 기본 아이 연령대 = 유치·초등저', sample.ageBand?.id === 'young');
console.log('\n[상도동 · 아이랑 · 유치·초등저 · 비교]');
console.log(
  'AI 코스:',
  sample.fantasy.stops.map((s) => `${s.name}(${s.rank}위)`).join(' → '),
  `| ${sample.fantasy.totalKmLabel} · ${sample.fantasy.totalTimeLabel} · 점수 ${sample.fantasy.realismScore}`,
);
console.log(
  '현실 코스:',
  sample.reality.stops.map((s) => `${s.name}(${s.rank}위)`).join(' → '),
  `| ${sample.reality.totalKmLabel} · ${sample.reality.totalTimeLabel} · 점수 ${sample.reality.realismScore}`,
);
console.log('비교:', sample.compare);

check(
  '상도동 AI 코스 = 설악산 → 맘스터치 → 화천 산천어축제',
  sample.fantasy.stops.map((s) => s.name).join(' > ') === '설악산 > 맘스터치 > 화천 산천어축제',
);
check(
  '상도동 현실 코스(유치·초등저) = 서울숲 → 맘스터치 → 보드게임 카페',
  sample.reality.stops.map((s) => s.name).join(' > ') === '서울숲 > 맘스터치 > 보드게임 카페',
  sample.reality.stops.map((s) => s.name).join(' > '),
);
check(
  '상도동 현실 코스 이동 15km 미만',
  sample.reality.totalKm < 15,
  sample.reality.totalKm.toFixed(1),
);
check(
  '상도동 현실 코스 한 줄 이유 = 유치·초등저 맞춤',
  sample.ageBand.fitLine.length > 0 &&
    sample.reality.stops.every((s) => s.ageNote),
);

// 연령대 3단계가 실제로 서로 다른 코스를 만든다
const byAge = Object.fromEntries(
  ['toddler', 'young', 'older'].map((age) => [
    age,
    buildResult({ snapshot, catalog, departureId: 'sangdo', companionId: 'family', mode: 'compare', age }),
  ]),
);
console.log('\n[상도동 · 아이랑 · 연령대별 현실 코스]');
for (const [age, res] of Object.entries(byAge)) {
  console.log(`- ${res.ageBand.name}: ${res.reality.stops.map((s) => `${s.name}(${s.ageNote})`).join(' → ')}`);
}
check(
  '유아(0~4세) 코스 = 국립중앙박물관 → 맘스터치 → 서울숲',
  byAge.toddler.reality.stops.map((s) => s.name).join(' > ') === '국립중앙박물관 > 맘스터치 > 서울숲',
  byAge.toddler.reality.stops.map((s) => s.name).join(' > '),
);
check(
  '초등고+(10세+) 코스 = N서울타워 → 샐러디 → 방탈출',
  byAge.older.reality.stops.map((s) => s.name).join(' > ') === 'N서울타워 > 샐러디 > 방탈출',
  byAge.older.reality.stops.map((s) => s.name).join(' > '),
);
const signatures = new Set(
  Object.values(byAge).map((r) => r.reality.stops.map((s) => s.name).join('>')),
);
check('연령대 3단계 코스가 모두 다름', signatures.size === 3, [...signatures].join(' / '));
check(
  '유아 코스에 방탈출·볼링 없음',
  byAge.toddler.reality.stops.every((s) => !['방탈출', '볼링'].includes(s.name)),
);

// 잘못된 선택값은 기본값으로 / 기존 URL(age 없음) 호환
const fixed = normalizeSelection(catalog, { from: 'nowhere', with: 'x', mode: 'y' });
check(
  '잘못된 선택값 → 기본값',
  fixed.departureId === 'sangdo' &&
    fixed.companionId === 'family' &&
    fixed.mode === 'compare' &&
    fixed.age === 'young',
);
const legacyUrl = normalizeSelection(catalog, { from: 'sangdo', with: 'family', mode: 'compare' });
check('기존 URL(age 없음) → 기본 연령대 young', legacyUrl.age === 'young');
const validAge = normalizeSelection(catalog, {
  from: 'gangnam',
  with: 'family',
  mode: 'compare',
  age: 'toddler',
});
check('age=toddler URL 반영', validAge.age === 'toddler' && validAge.departureId === 'gangnam');
const badAge = normalizeSelection(catalog, { from: 'sangdo', with: 'family', mode: 'compare', age: 'nope' });
check('잘못된 age → 기본 연령대 young', badAge.age === 'young');
const coupleAge = normalizeSelection(catalog, { from: 'sangdo', with: 'couple', mode: 'compare', age: 'toddler' });
check('아이랑 외 동행이면 age 무시', coupleAge.age === null);

// 데이터 누락 대비
const broken = buildResult({ snapshot: { categories: [] }, catalog, departureId: 'sangdo', companionId: 'family', mode: 'compare' });
check('빈 스냅샷 → NO_DATA 오류', broken.error?.code === 'NO_DATA');

console.log(`\n조합 ${combos}개 점검 완료 · 실패 ${failures}건`);
process.exit(failures === 0 ? 0 : 1);
