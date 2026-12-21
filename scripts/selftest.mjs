// 코스 생성 로직 자기점검 — 모든 출발지 × 동행 × 모드 조합을 계산해 이상값을 잡는다.
// 실행: npm test

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { buildResult, normalizeSelection } from '../src/lib/course.js';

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

// 스냅샷의 모든 항목에 좌표 설정이 있는지
const { entities } = await import('../src/lib/course.js').then((m) => m.listEntities(snapshot, catalog));
check('모든 순위 항목에 좌표 규칙 존재', entities.every((e) => e.place), `${entities.length}개`);

let combos = 0;
for (const d of catalog.departures) {
  for (const c of catalog.companions) {
    for (const mode of ['compare', 'safe']) {
      combos += 1;
      const res = buildResult({
        snapshot,
        catalog,
        departureId: d.id,
        companionId: c.id,
        mode,
      });
      check(
        `${d.name}·${c.name}·${mode} 결과 생성`,
        !res.error && res.reality && res.reality.stops.length === 3,
        res.error?.message ?? '',
      );
      if (res.error) continue;
      const r = res.reality;
      check(
        `${d.name}·${c.name}·${mode} 수치 유효`,
        [r.totalKm, r.totalMinutes, r.realismScore].every((n) => Number.isFinite(n)) &&
          r.realismScore >= 3 &&
          r.realismScore <= 98,
      );
      if (mode === 'compare') {
        check(
          `${d.name}·${c.name} 환상 코스 존재`,
          Boolean(res.fantasy) && res.fantasy.stops.length === 3,
        );
        check(
          `${d.name}·${c.name} 환상 코스가 현실보다 멀다`,
          res.fantasy.totalKm > r.totalKm,
          `${res.fantasy.totalKm.toFixed(1)} vs ${r.totalKm.toFixed(1)}`,
        );
      }
    }
  }
}

// 대표 예시: 상도동 · 아이·가족 · 비교
const sample = buildResult({
  snapshot,
  catalog,
  departureId: 'sangdo',
  companionId: 'family',
  mode: 'compare',
});
console.log('\n[상도동 · 아이·가족 · 비교]');
console.log(
  '환상:',
  sample.fantasy.stops.map((s) => `${s.name}(${s.rank}위)`).join(' → '),
  `| ${sample.fantasy.totalKmLabel} · ${sample.fantasy.totalTimeLabel} · 현실성 ${sample.fantasy.realismScore}`,
);
console.log(
  '현실:',
  sample.reality.stops.map((s) => `${s.name}(${s.rank}위)`).join(' → '),
  `| ${sample.reality.totalKmLabel} · ${sample.reality.totalTimeLabel} · 현실성 ${sample.reality.realismScore}`,
);
console.log('비교:', sample.compare);

check(
  '상도동 환상 코스 = 설악산 → 맘스터치 → 화천 산천어축제',
  sample.fantasy.stops.map((s) => s.name).join(' > ') === '설악산 > 맘스터치 > 화천 산천어축제',
);
check(
  '상도동 현실 코스 오전 = N서울타워',
  sample.reality.stops[0].name === 'N서울타워',
);
check(
  '상도동 현실 코스 이동 15km 미만',
  sample.reality.totalKm < 15,
  sample.reality.totalKm.toFixed(1),
);

// 잘못된 선택값은 기본값으로
const fixed = normalizeSelection(catalog, { from: 'nowhere', with: 'x', mode: 'y' });
check(
  '잘못된 선택값 → 기본값',
  fixed.departureId === 'sangdo' && fixed.companionId === 'family' && fixed.mode === 'compare',
);

// 데이터 누락 대비
const broken = buildResult({ snapshot: { categories: [] }, catalog, departureId: 'sangdo', companionId: 'family', mode: 'compare' });
check('빈 스냅샷 → NO_DATA 오류', broken.error?.code === 'NO_DATA');

console.log(`\n조합 ${combos}개 점검 완료 · 실패 ${failures}건`);
process.exit(failures === 0 ? 0 : 1);
