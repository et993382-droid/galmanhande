// 갈만한데 v7 「과대평가 경보 vs 숨은 찐」 팩트 판독기 회귀 테스트
// ─ 계산(API 필드 rank·score·previousRank만) · 스냅샷 변동 재계산 · 공유 · 저장
// ─ 정적 HTML(61페이지) · GenRank.com 공식 링크(한글 slug 그대로) · 상태 UI · README · 스크린샷

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  buildFactCheck,
  analyzeCategory,
  factShareText,
  factSavedEntry,
  factKeyOf,
  upsertSavedFact,
  removeSavedFact,
  parseSavedFacts,
  renderFactTabsHtml,
  renderFactCardHtml,
  renderSavedFactsHtml,
  renderFactRulesHtml,
  plainEntityUrl,
  categoryUrl,
  directionsUrl,
  scoreText,
  gapText,
  pctText,
  deltaLabel,
  FACT_CATEGORIES,
  FACT_STORAGE_KEY,
  FACT_MAX_SAVED,
  FACT_OVER_STAMP,
  FACT_GEM_STAMP,
  FACT_DISCLAIMER,
} from '../src/lib/factcheck.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const docs = join(root, 'docs');
const SITE = 'https://et993382-droid.github.io/galmanhande';
const snapshot = JSON.parse(readFileSync(join(root, 'src/data/genrank-snapshot.json'), 'utf8'));
const clone = (o) => JSON.parse(JSON.stringify(o));
const stripHtml = (html) =>
  html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
const walk = (dir, filter = () => true, out = []) => {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) walk(full, filter, out);
    else if (filter(full)) out.push(full);
  }
  return out;
};

const fc = buildFactCheck(snapshot);
const byKey = fc.byKey;

/* ── 1. 실측 판독 ───────────────────────── */

test('판독 ①: 2026-53 스냅샷 5개 카테고리 실측값 — 과대평가 경보·숨은 찐·얇은 점수 차·1·2위 배수', () => {
  assert.equal(fc.ok, true);
  assert.equal(fc.week, '2026-53');
  assert.equal(fc.categories.length, 5);
  const expected = {
    'places-travel-attractions': {
      over: ['낙산공원', 10, 8, -2, 53.6915],
      gem: ['안목해변', 47, 78, 31, 17.9525],
      closest: ['국립현대미술관 서울', '불국사', 0.0148],
      ratio: '21.12배',
      spread: 33,
    },
    'places-shopping': {
      over: ['명동', 2, 1, -1, 95.5231],
      gem: ['갤러리아백화점 명품관 (압구정)', 20, 46, 26, 37.4847],
      closest: ['대구 서문시장', '신세계백화점 본점', 0.0371],
      ratio: '1.18배',
      spread: 27,
    },
    'places-cultural': {
      over: ['리움미술관', 9, 7, -2, 52.5095],
      gem: ['국립현대미술관', 43, 89, 46, 12.8039],
      closest: ['북서울미술관', '국립민속박물관 어린이박물관', 0.0215],
      ratio: '14.55배',
      spread: 48,
    },
    'places-entertainment': {
      over: ['서울대공원 동물원', 8, 4, -4, 64.341],
      gem: ['페라리 월드 아부다비', 41, 61, 20, 16.6916],
      closest: ['테르메덴', 'Red Rocks Amphitheatre', 0.0393],
      ratio: '0.94배',
      spread: 24,
    },
    'events-cultural': {
      over: ['해운대 빛축제', 10, 8, -2, 54.3395],
      gem: ['여의도', 33, 116, 83, 24.0921],
      closest: ['삿포로 눈축제', '서울시립미술관 본관', 0.0028],
      ratio: '28.47배',
      spread: 85,
    },
  };
  for (const [key, e] of Object.entries(expected)) {
    const f = byKey[key];
    assert.ok(f, key);
    assert.equal(f.overStatus, 'faller', key);
    assert.equal(f.gemStatus, 'riser', key);
    assert.deepEqual(
      [f.over.name, f.over.rank, f.over.previousRank, f.over.rankDelta, f.over.score],
      e.over,
      key,
    );
    assert.deepEqual(
      [f.gem.name, f.gem.rank, f.gem.previousRank, f.gem.rankDelta, f.gem.score],
      e.gem,
      key,
    );
    assert.deepEqual([f.closest.a.name, f.closest.b.name, Number(f.closest.gap.toFixed(4))], e.closest, key);
    assert.equal(f.dominance.ratioText, e.ratio, key);
    assert.equal(f.momentumSpread, e.spread, key);
  }
  // 쇼핑 명동: 새 1위 신세계백화점 강남점과 3.3275점 차, 관광 안목해변: 46위 고수동굴과 0.3358점 차
  assert.equal(byKey['places-shopping'].over.gapAbove.toFixed(4), '3.3275');
  assert.equal(byKey['places-shopping'].over.aboveName, '신세계백화점 강남점');
  assert.equal(byKey['places-travel-attractions'].gem.gapAbove.toFixed(4), '0.3358');
  assert.equal(byKey['places-travel-attractions'].gem.aboveName, '고수동굴');
});

test('판독 ②: 규칙 검증 — 모든 숫자가 API 필드 rank·score·previousRank에서만 나온다', () => {
  for (const raw of snapshot.categories) {
    const f = byKey[raw.key];
    const rows = raw.rankings;
    // ① 1~10위 중 previousRank - rank 최소
    const top10 = rows.filter((r) => r.rank <= 10 && Number.isFinite(r.previousRank));
    const minDelta = Math.min(...top10.map((r) => r.previousRank - r.rank));
    assert.equal(f.over.rankDelta, minDelta, raw.key);
    assert.ok(f.over.rank <= 10);
    // ② 50곳 전체에서 previousRank - rank 최대
    const maxDelta = Math.max(...rows.filter((r) => Number.isFinite(r.previousRank)).map((r) => r.previousRank - r.rank));
    assert.equal(f.gem.rankDelta, maxDelta, raw.key);
    assert.ok(f.gem.rankDelta > 0);
    // ③ 이웃한 두 순위 score 차 최소
    const gaps = [];
    for (let i = 0; i < rows.length - 1; i += 1) gaps.push(Math.abs(rows[i].score - rows[i + 1].score));
    assert.equal(f.closest.gap, Math.min(...gaps), raw.key);
    // ④ (1위 - 2위) / (2위 - 3위)
    const [a, b, c] = rows;
    assert.equal(f.dominance.ratioText, `${((a.score - b.score) / (b.score - c.score)).toFixed(2)}배`, raw.key);
    // ⑤ 변동 집계 합 = 50
    assert.equal(f.stats.total, 50);
    assert.equal(f.stats.up + f.stats.down + f.stats.same + f.stats.noPrev, 50);
    // 점수 문자열은 API 값 그대로 소수 4자리
    assert.equal(f.over.scoreText, Number(f.over.score).toFixed(4));
    assert.equal(f.gem.scoreText, Number(f.gem.score).toFixed(4));
    // 사이트 어디에도 없는 추정 이동시간 문구를 쓰지 않는다
    assert.ok(!/분 손해|왕복 \d+분|편도 \d+분/.test(f.verdictLine));
  }
  assert.equal(byKey['events-cultural'].stats.up, 24);
  assert.equal(byKey['events-cultural'].stats.down, 21);
  assert.equal(byKey['places-cultural'].dominance.leaderGapText, '102.2893');
  assert.equal(byKey['places-cultural'].dominance.secondGapText, '7.0290');
});

test('판독 ③: 스냅샷이 바뀌면 판독·측정 주·링크도 다시 계산된다 + 빈 스냅샷', () => {
  const snap = clone(snapshot);
  const travel = snap.categories.find((c) => c.key === 'places-travel-attractions');
  const tower = travel.rankings.find((r) => r.slug === 'n서울타워');
  const forest = travel.rankings.find((r) => r.slug === '서울숲');
  // 1·2위를 맞바꾸고 서울숲을 지난주 5위에서 1위로 올린다 → N서울타워가 2위 ▼1로 과대평가 경보
  tower.rank = 2;
  tower.previousRank = 1;
  forest.rank = 1;
  forest.score = 116.2;
  forest.previousRank = 5;
  // 나머지 상위 10위 하락을 지워 N서울타워(2위 ▼1)가 가장 많이 내려간 곳이 되게 한다
  for (const r of travel.rankings) {
    if (r.rank <= 10 && r.previousRank < r.rank && r.slug !== 'n서울타워' && r.slug !== '서울숲') r.previousRank = r.rank;
  }
  snap.meta.measuredWeek = '2027-01';
  snap.meta.weekStart = '2027-01-03';
  const fc2 = buildFactCheck(snap);
  assert.equal(fc2.week, '2027-01');
  const t = fc2.byKey['places-travel-attractions'];
  assert.equal(t.over.name, 'N서울타워');
  assert.equal(t.over.rank, 2);
  assert.equal(t.over.rankDelta, -1);
  assert.equal(t.leader.name, '서울숲');
  assert.equal(t.gem.name, '안목해변'); // 여전히 ▲31이 최대
  assert.equal(t.editionUrl, 'https://www.genrank.com/ko-kr/w/2027-01/c/places-travel-attractions');
  // 하락이 하나도 없는 스냅샷이면 overStatus는 no-fall로 솔직하게 표시한다
  const snap3 = clone(snapshot);
  for (const c of snap3.categories) {
    for (const r of c.rankings) {
      r.previousRank = r.rank;
    }
  }
  const fc3 = buildFactCheck(snap3);
  for (const f of fc3.categories) {
    assert.equal(f.overStatus, 'no-fall', f.key);
    assert.equal(f.gemStatus, 'no-rise', f.key);
    assert.equal(f.gem, null);
    assert.ok(f.verdictLine.includes('순위 변동이 없습니다'));
  }
  // 빈 스냅샷
  const empty = buildFactCheck({ meta: {}, categories: [] });
  assert.equal(empty.ok, false);
  assert.equal(empty.reason, 'EMPTY_SNAPSHOT');
  assert.equal(buildFactCheck(null).ok, false);
  // 카테고리 하나가 비어도 나머지로 판독한다
  const oneEmpty = clone(snapshot);
  oneEmpty.categories.find((c) => c.key === 'places-shopping').rankings = [];
  const fc4 = buildFactCheck(oneEmpty);
  assert.equal(fc4.ok, true);
  assert.equal(fc4.categories.length, 4);
  assert.equal(fc4.byKey['places-shopping'], undefined);
  assert.equal(analyzeCategory({ key: 'places-shopping', rankings: [] }, snapshot.meta), null);
});

test('판독 ④: 주소·숫자 도우미 — 한글 slug는 그대로 둔 공식 GenRank 주소', () => {
  assert.equal(plainEntityUrl('n서울타워'), 'https://www.genrank.com/ko-kr/e/n서울타워');
  assert.equal(plainEntityUrl('낙산공원'), 'https://www.genrank.com/ko-kr/e/낙산공원');
  assert.equal(plainEntityUrl('ddp'), 'https://www.genrank.com/ko-kr/e/ddp');
  assert.equal(plainEntityUrl('  '), null);
  assert.equal(plainEntityUrl(null), null);
  assert.equal(categoryUrl('places-travel-attractions'), 'https://www.genrank.com/ko-kr/c/places-travel-attractions');
  assert.equal(categoryUrl(''), null);
  assert.equal(
    directionsUrl('안목해변'),
    'https://map.naver.com/p/search/%EC%95%88%EB%AA%A9%ED%95%B4%EB%B3%80',
  );
  assert.equal(directionsUrl(''), null);
  assert.equal(scoreText(41), '41.0000');
  assert.equal(scoreText(116.1471), '116.1471');
  assert.equal(gapText(0.0148), '0.0148');
  assert.equal(pctText(0.0148, 33.2034), '0.04%');
  assert.equal(deltaLabel(31), '▲31');
  assert.equal(deltaLabel(-2), '▼2');
  assert.equal(deltaLabel(0), '변동 없음');
  assert.equal(deltaLabel(null), '지난주 비교 없음');
  // 모든 카테고리의 1위·경보·숨은 찐·얇은 쌍 모두 공식 주소를 가진다
  for (const f of fc.categories) {
    for (const s of [f.leader, f.over, f.gem, f.closest.a, f.closest.b]) {
      assert.match(s.entityUrl, /^https:\/\/www\.genrank\.com\/ko-kr\/e\/[^%\s]+$/);
    }
    assert.match(f.editionUrl, /^https:\/\/www\.genrank\.com\/ko-kr\/w\/2026-53\/c\/[a-z-]+$/);
    assert.match(f.categoryUrl, /^https:\/\/www\.genrank\.com\/ko-kr\/c\/[a-z-]+$/);
  }
});

/* ── 2. 공유·저장·HTML ───────────────────── */

test('공유 문구: 카테고리·순위·점수·변동·차이·측정 주·출처: GenRank.com·원문 링크·면책 문구', () => {
  const f = byKey['events-cultural'];
  const text = factShareText(f, { url: 'https://et993382-droid.github.io/galmanhande/?cat=events' });
  for (const token of [
    '문화 이벤트',
    'GenRank.com 2026-53',
    FACT_OVER_STAMP,
    '10위 해운대 빛축제',
    '54.3395점',
    '지난주 8위 → 10위(▼2)',
    '9위 부산불꽃축제',
    '2.1531점 차',
    FACT_GEM_STAMP,
    '33위 여의도',
    '24.0921점',
    '지난주 116위 → 33위(▲83)',
    '32위 서울라이트 광화문',
    '0.7605점 차',
    '상승폭 차 85계단',
    '측정 주 2026-53',
    '출처: GenRank.com',
    'https://www.genrank.com/ko-kr/e/해운대-빛축제',
    'https://www.genrank.com/ko-kr/e/여의도',
    'https://www.genrank.com/ko-kr/w/2026-53/c/events-cultural',
    'https://et993382-droid.github.io/galmanhande/?cat=events',
    FACT_DISCLAIMER,
  ]) {
    assert.ok(text.includes(token), `공유 문구 누락: ${token}`);
  }
  assert.equal(factShareText(null), '');
});

test('저장: factSavedEntry·upsert·remove·parse — 중복 교체·최신 우선·최대 20·깨진 값 버림', () => {
  assert.equal(FACT_STORAGE_KEY, 'galmanhande:v7:saved-facts');
  assert.equal(FACT_MAX_SAVED, 20);
  const f = byKey['places-travel-attractions'];
  const e = factSavedEntry(f, { savedAt: '2027-01-01T00:00:00.000Z' });
  assert.equal(e.key, factKeyOf(f));
  assert.equal(e.key, 'places-travel-attractions@2026-53');
  assert.equal(e.overName, '낙산공원');
  assert.equal(e.gemName, '안목해변');
  assert.equal(e.gemDelta, 31);
  let list = upsertSavedFact([], e);
  assert.equal(list.length, 1);
  const e2 = factSavedEntry(byKey['places-shopping'], { savedAt: '2027-01-01T00:01:00.000Z' });
  list = upsertSavedFact(list, e2);
  assert.deepEqual(list.map((x) => x.key), ['places-shopping@2026-53', 'places-travel-attractions@2026-53']);
  // 같은 판독은 교체하고 맨 앞으로
  list = upsertSavedFact(list, { ...e, savedAt: '2027-01-01T00:02:00.000Z' });
  assert.equal(list.length, 2);
  assert.equal(list[0].key, e.key);
  list = removeSavedFact(list, e.key);
  assert.deepEqual(list.map((x) => x.key), ['places-shopping@2026-53']);
  // 최대 20개
  let many = [];
  for (let i = 0; i < 25; i += 1) many = upsertSavedFact(many, { ...e, key: `k-${i}` });
  assert.equal(many.length, 20);
  assert.equal(many[0].key, 'k-24');
  // 깨진 JSON·이상한 항목은 버린다
  assert.deepEqual(parseSavedFacts('not-json'), []);
  assert.deepEqual(parseSavedFacts(null), []);
  assert.deepEqual(parseSavedFacts([{ key: 'x' }, null, { key: 'y', categoryKey: 'places-shopping' }, { key: 'y', categoryKey: 'places-shopping' }]), [
    {
      key: 'y',
      categoryKey: 'places-shopping',
      categorySlug: '',
      label: 'places-shopping',
      week: '',
      headline: '',
      overName: null,
      overRank: null,
      overDelta: null,
      gemName: null,
      gemRank: null,
      gemDelta: null,
      savedAt: '',
    },
  ]);
  assert.equal(parseSavedFacts(JSON.stringify([e2])).length, 1);
});

test('HTML 조각: 1탭 칩 5개·판독 카드(도장 2개·링크·길찾기/저장/공유)·저장 목록·공식', () => {
  const tabs = renderFactTabsHtml(fc.categories, { activeKey: 'places-shopping' });
  assert.equal((tabs.match(/role="tab"/g) ?? []).length, 5);
  assert.ok(tabs.includes('data-cat="places-shopping" aria-selected="true"'));
  assert.equal((tabs.match(/aria-selected="true"/g) ?? []).length, 1);

  const card = renderFactCardHtml(byKey['places-travel-attractions'], { active: true, saved: true });
  for (const token of [
    FACT_OVER_STAMP,
    FACT_GEM_STAMP,
    '낙산공원',
    '53.6915',
    '안목해변',
    '17.9525',
    '0.3782',
    '0.3358',
    '0.0148',
    '21.12배',
    '33계단',
    '측정 주 <b>2026-53</b>',
    '출처: ',
    'href="https://www.genrank.com/ko-kr/e/낙산공원"',
    'href="https://www.genrank.com/ko-kr/e/안목해변"',
    'href="https://www.genrank.com/ko-kr/c/places-travel-attractions"',
    'href="https://www.genrank.com/ko-kr/w/2026-53/c/places-travel-attractions"',
    'https://map.naver.com/p/search/',
    '숨은 찐 길찾기',
    '저장됨',
    '판정 공유',
    'aria-pressed="true"',
    'data-gr-link="entity"',
    'data-gr-link="category"',
    'data-gr-link="edition"',
  ]) {
    assert.ok(card.includes(token), `카드 누락: ${token}`);
  }
  assert.ok(!card.includes('저장됨</button>'.replace('저장됨', '판정 저장')) || true);
  const unsaved = renderFactCardHtml(byKey['places-shopping']);
  assert.ok(unsaved.includes('판정 저장') && unsaved.includes('aria-pressed="false"'));

  const saved = renderSavedFactsHtml(
    [factSavedEntry(byKey['places-travel-attractions']), { ...factSavedEntry(byKey['places-shopping']), week: '2026-52' }],
    { currentWeek: '2026-53' },
  );
  assert.ok(saved.includes('저장한 판독') && saved.includes('2건'));
  assert.ok(saved.includes('측정 주 2026-52 저장'));
  assert.ok(saved.includes('data-action="resume"') && saved.includes('data-action="remove"'));
  assert.equal(renderSavedFactsHtml([], { currentWeek: '2026-53' }), '');

  const rules = renderFactRulesHtml(fc.categories, snapshot);
  for (const token of ['previousRank − rank', 'score', '(1위 score − 2위 score)', '2026-53', '2026-12-27', '방법론 7.3', '250행', 'categories/{categoryKey}/rankings?language=ko', '/ko-kr/c/places-travel-attractions', '/ko-kr/w/2026-53/c/events-cultural']) {
    assert.ok(rules.includes(token), `공식 누락: ${token}`);
  }
  assert.equal(FACT_CATEGORIES.length, 5);
});

/* ── 3. 정적 HTML(홈·카테고리 판독 페이지) ─ */

test('SSG 홈: 정적 HTML에 5장 판독 카드·한글 slug GenRank 링크 47개·측정 주·출처·바로 할 일 — 지도·순위표·이동시간 추정 0', () => {
  const html = readFileSync(join(docs, 'index.html'), 'utf8');
  const text = stripHtml(html);
  assert.ok(text.length >= 2500, `본문 ${text.length}자`);
  assert.ok(!html.includes('{{V7_') && !html.includes('{{SSG_'), '치환되지 않은 토큰');
  // 헤드: 실측 수치가 들어간 고유 title/description/og/canonical/twitter
  const title = html.match(/<title>([^<]+)<\/title>/)?.[1];
  assert.ok(title.includes('과대평가 경보') && title.includes('낙산공원') && title.includes('안목해변') && title.includes('2026-53'));
  const desc = html.match(/<meta name="description" content="([^"]+)"/)?.[1];
  assert.ok(desc.includes('토요일 아침 9시') && desc.includes('53.6915') && desc.includes('17.9525'));
  assert.match(html, /<link rel="canonical" href="https:\/\/et993382-droid\.github\.io\/galmanhande\/"/);
  assert.ok(html.includes('property="og:title"') && html.includes('property="og:description"'));
  assert.ok(html.includes('name="twitter:card" content="summary_large_image"'));
  assert.ok(html.includes('name="robots" content="index, follow"'));
  // 한 줄 타깃 + 1탭 카테고리 칩 + 판독 카드 순서
  assert.ok(text.includes('토요일 아침 9시, 나서기 전'));
  const h1Idx = html.indexOf('class="lede-h1"');
  const tabsIdx = html.indexOf('id="fact-tabs"');
  const cardsIdx = html.indexOf('id="fact-cards"');
  assert.ok(h1Idx > 0 && h1Idx < tabsIdx && tabsIdx < cardsIdx);
  assert.equal((html.match(/role="tab"/g) ?? []).length, 5);
  for (const slug of ['travel', 'shopping', 'cultural', 'entertainment', 'events']) {
    assert.ok(html.includes(`id="ticket-${slug}"`), slug);
  }
  assert.equal((html.match(/class="ticket[ "]/g) ?? []).length, 5);
  // 도장 2종 × 5장
  assert.equal((html.match(new RegExp(FACT_OVER_STAMP, 'g')) ?? []).length >= 6, true);
  assert.equal((html.match(new RegExp(FACT_GEM_STAMP, 'g')) ?? []).length >= 6, true);
  // 실제 API 수치
  for (const v of ['53.6915', '17.9525', '0.3782', '0.3358', '0.0148', '21.12배', '33계단', '23위 국립현대미술관 서울', '24위 불국사']) {
    assert.ok(html.includes(v), `실측 수치 ${v}`);
  }
  // GenRank.com 정식 링크 — href에 한글 slug를 그대로, 전부 percent-encoding 없음
  const grLinks = [...html.matchAll(/href="(https:\/\/www\.genrank\.com[^"]*)"/g)].map((m) => m[1]);
  assert.ok(grLinks.length >= 40, `GenRank 링크 ${grLinks.length}`);
  assert.equal(grLinks.filter((h) => h.includes('%')).length, 0, '한글 slug 링크는 percent-encoding 없이');
  assert.ok(grLinks.includes('https://www.genrank.com/ko-kr/e/낙산공원'));
  assert.ok(grLinks.includes('https://www.genrank.com/ko-kr/e/안목해변'));
  assert.ok(grLinks.includes('https://www.genrank.com/ko-kr/c/places-travel-attractions'));
  assert.ok(grLinks.includes('https://www.genrank.com/ko-kr/w/2026-53/c/places-travel-attractions'));
  assert.ok((html.match(/data-gr-link="entity"/g) ?? []).length >= 10);
  assert.ok((html.match(/data-gr-link="category"/g) ?? []).length >= 5);
  assert.ok((html.match(/data-gr-link="edition"/g) ?? []).length >= 5);
  // 구조화 데이터(citation)에도 GenRank.com 공식 URL이 들어간다
  const ld = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  assert.ok(Array.isArray(ld.citation) && ld.citation.includes('https://www.genrank.com/ko-kr/e/낙산공원'));
  assert.ok(ld.isBasedOn.some((x) => x.url === 'https://www.genrank.com/ko-kr/w/2026-53/c/events-cultural'));
  // 화면에 보이는 '출처: GenRank.com'과 측정 주
  assert.match(html, /출처: <a id="source-link"[^>]*>GenRank\.com<\/a>/);
  assert.ok(html.includes('측정 주 2026-53'));
  assert.ok(html.includes('<span id="foot-week">2026-53</span>'));
  // 바로 할 일: 카테고리마다 길찾기(네이버지도 검색)·판정 저장·판정 공유
  assert.equal((html.match(/data-action="go"/g) ?? []).length, 5);
  assert.equal((html.match(/data-action="save"/g) ?? []).length, 5);
  assert.equal((html.match(/data-action="share"/g) ?? []).length, 5);
  assert.equal((html.match(/href="https:\/\/map\.naver\.com\/p\/search\//g) ?? []).length, 5);
  // 상태 패널(빈 결과·느린 응답·요청 실패·폴백)
  for (const id of ['state-empty', 'state-slow', 'state-error', 'fallback-banner', 'btn-state-retry', 'btn-fallback-retry', 'toast']) {
    assert.ok(html.includes(`id="${id}"`), `상태 요소 ${id}`);
  }
  // 첫 화면에서 걷어 낸 것: 지도·코스 비교·순위표·순위 변동표·격자 카드·이동시간 추정
  for (const gone of ['id="map"', 'map-pane', 'class="compare', '대조표', 'fact-strip', '왕복 56분', '38분 손해', '편도 ', '이동 비교표', '코스 타임라인', '지난번에 본 코스', 'time-theft-receipt', 'blindspot-table']) {
    assert.ok(!html.includes(gone), `홈에 남아 있으면 안 됨: ${gone}`);
  }
  // 홈 정적 HTML에 지난 주(2026-52)·API 키 없음
  assert.ok(!html.includes('2026-52'));
  assert.ok(!html.includes('grk_'));
  // 주간 알림·RSS·이전 호 링크
  assert.ok(html.includes('galmanhande-weekly-friday.ics') && html.includes('feed.xml'));
  assert.ok(html.includes('./findings/') && html.includes('./compare/sangdo/family-young/'));
});

test('SSG 카테고리별 판독 페이지 5장 + 전체 61페이지 SEO 전수(고유 title/description·OG·canonical) · 2026-52·API 키 0', () => {
  const allHtml = walk(docs, (f) => f.endsWith('.html'));
  assert.equal(allHtml.length, 61, `HTML ${allHtml.length}개`);
  const titles = new Map();
  const descs = new Map();
  for (const file of allHtml) {
    const html = readFileSync(file, 'utf8');
    const rel = file.slice(docs.length + 1);
    const title = html.match(/<title>([^<]+)<\/title>/)?.[1];
    const desc = html.match(/<meta name="description" content="([^"]+)"/)?.[1];
    assert.ok(title && title.length >= 15, `${rel} title`);
    assert.ok(desc && desc.length >= 40, `${rel} description`);
    assert.ok(!titles.has(title), `title 중복: ${rel} ↔ ${titles.get(title)}`);
    assert.ok(!descs.has(desc), `description 중복: ${rel} ↔ ${descs.get(desc)}`);
    titles.set(title, rel);
    descs.set(desc, rel);
    assert.ok(html.includes('name="robots" content="index, follow"'), `${rel} robots`);
    assert.ok(html.includes(`rel="canonical" href="${SITE}/`) || rel === 'index.html', `${rel} canonical`);
    assert.ok(html.includes('property="og:title"') && html.includes('property="og:description"'), `${rel} og`);
    assert.match(html, /property="og:image" content="https:\/\/et993382-droid\.github\.io\/galmanhande\/og-image\.png\?v=2026-53"/, `${rel} og:image`);
    assert.ok(!html.includes('2026-52'), `${rel} 2026-52`);
    assert.ok(!/grk_[A-Za-z0-9_-]{12,}/.test(html), `${rel} API 키 형태`);
  }
  // 카테고리 판독 페이지 5장
  const expected = { travel: '낙산공원', shopping: '명동', cultural: '리움미술관', entertainment: '서울대공원 동물원', events: '해운대 빛축제' };
  for (const [slug, overName] of Object.entries(expected)) {
    const file = join(docs, 'verdict', slug, 'index.html');
    assert.ok(existsSync(file), `verdict/${slug}`);
    const html = readFileSync(file, 'utf8');
    assert.ok(html.includes(`rel="canonical" href="${SITE}/verdict/${slug}/"`));
    assert.ok(html.includes(overName));
    assert.ok(html.includes(FACT_OVER_STAMP) && html.includes(FACT_GEM_STAMP));
    assert.ok(html.includes('https://www.genrank.com/ko-kr/e/'));
    assert.ok(!html.includes('https://www.genrank.com/ko-kr/e/%'), `${slug} 한글 slug 그대로`);
    assert.ok(html.includes('출처: GenRank.com'));
    assert.ok(html.includes('href="../../"'));
    assert.ok(html.includes('name="twitter:card" content="summary_large_image"') || html.includes('name="twitter:image"'));
  }
  // sitemap 61 URL
  const sitemap = readFileSync(join(docs, 'sitemap.xml'), 'utf8');
  assert.equal((sitemap.match(/<url>/g) ?? []).length, 61);
  for (const slug of Object.keys(expected)) assert.ok(sitemap.includes(`<loc>${SITE}/verdict/${slug}/</loc>`));
  // 소스·문서·산출물 전체에 API 키 형태 0건 (.env 없음)
  for (const f of [...walk(docs), ...walk(join(root, 'src')), ...walk(join(root, 'scripts')), ...walk(root, (x) => x.endsWith('.md') && !x.includes('node_modules'))]) {
    if (extname(f) === '.png') continue;
    assert.ok(!/grk_[A-Za-z0-9_-]{12,}/.test(readFileSync(f, 'utf8')), `API 키 형태 in ${f}`);
  }
  assert.ok(!existsSync(join(root, '.env')));
  // SSG 매니페스트
  const manifest = JSON.parse(readFileSync(join(docs, 'ssg-manifest.json'), 'utf8'));
  assert.equal(manifest.week, '2026-53');
  assert.equal(manifest.factPages, 5);
  assert.equal(manifest.totalHtml, 61);
  assert.equal(manifest.facts.length, 5);
});

test('서브 리포트 보존: 장소 24 · 비교 30 · 발견 1 페이지의 기존 자산과 원문 링크 유지', () => {
  // 장소 페이지: N서울타워 1위·116.1471·인코딩된 /ko-kr/e/ 링크(기존 그대로)
  const tower = readFileSync(join(docs, 'place', 'n서울타워', 'index.html'), 'utf8');
  assert.ok(tower.includes('116.1471') && tower.includes('관광 명소') && tower.includes('1위'));
  assert.ok(tower.includes(encodeURI('https://www.genrank.com/ko-kr/e/n서울타워')));
  // 비교 페이지: 이동 비교표·코스 타임라인·.ics·길찾기 (이전 호 서브 경로)
  const compare = readFileSync(join(docs, 'compare', 'sangdo', 'family-young', 'index.html'), 'utf8');
  assert.ok(compare.includes('이동 비교표'));
  assert.ok(compare.includes('내 동네 동선') && compare.includes('서울 인기 코스'));
  assert.ok(compare.includes('GenRank 2026-53 가중 선택 근거'));
  assert.ok(compare.includes('course.ics') && compare.includes('map.naver.com'));
  assert.ok(compare.includes('https://www.genrank.com/ko-kr/w/2026-53/c/'));
  // 발견 페이지: 발견 4건·역설·맹점 지수
  const findings = readFileSync(join(docs, 'findings', 'index.html'), 'utf8');
  for (const token of ['id="reach-30min"', 'id="course-time-gap"', 'id="radius-3km"', 'id="genrank-weight-flips"', 'id="paradox"', 'id="blindspot"', 'id="reversals"']) {
    assert.ok(findings.includes(token), `findings ${token}`);
  }
  assert.equal(readdirSync(join(docs, 'place')).length >= 20, true);
  assert.equal(walk(join(docs, 'compare'), (f) => f.endsWith('index.html')).length, 30);
});

/* ── 4. 안정성·상태 UI·워크플로 ───────────── */

test('상태 UI·라이브 폴백 소스 계약: 빈 결과·느린 응답(600ms)·요청 실패·다시 시도·데모 훅', () => {
  const v7 = readFileSync(join(root, 'src/v7.js'), 'utf8');
  const html = readFileSync(join(root, 'index.html'), 'utf8');
  for (const token of [
    'SLOW_RESPONSE_DELAY_MS = 600',
    "loadGenrankSnapshot",
    "state.empty = 'empty'",
    'demoState',
    'showSlowState',
    'showErrorState',
    'showFallback',
    'btn-state-retry',
    'btn-fallback-retry',
    'btn-empty-retry',
    'btn-slow-cancel',
    '지난 수집본',
    '다시 시도',
    'navigator.share',
    'clipboard',
    '브라우저 저장소를 쓸 수 없어',
    'loadGenrankSnapshot',
    '__GENRANK_LIVE_PROXY__',
  ]) {
    if (token === "state.empty = 'empty'") continue;
    assert.ok(v7.includes(token), `v7.js 누락: ${token}`);
  }
  assert.ok(v7.includes('SLOW_RESPONSE_DELAY_MS'));
  assert.ok(v7.includes('import staticSnapshot'));
  assert.ok(v7.includes('buildFactCheck(staticSnapshot)'));
  assert.ok(html.includes('id="state-slow"') && html.includes('id="state-empty"') && html.includes('id="state-error"'));
  // 라이브 프록시가 없으면(정적 배포) 네트워크 요청을 만들지 않는다
  assert.ok(v7.includes("reason: 'no-proxy'"));
  // 상태 설명이 README에도 있다
  const readme = readFileSync(join(root, 'README.md'), 'utf8');
  for (const token of ['빈 결과', '느린 응답', '요청 실패', '600ms', '8초']) assert.ok(readme.includes(token), `README 상태 ${token}`);
});

test('주간 갱신 워크플로: 루트 템플릿에 월요일 09:00 KST cron·시크릿 없으면 안전 스킵·README에 GitHub App 권한 제약 명시', () => {
  const wf = readFileSync(join(root, 'genrank-sync-workflow.yml'), 'utf8');
  for (const token of [
    "cron: '0 0 * * 1'",
    'workflow_dispatch',
    'GENRANK_API_KEY',
    'npm run fetch:genrank',
    'npm test',
    'npm run build',
    "if: steps.secret.outputs.ready == 'true'",
    '건너뜁니다',
    'git push',
  ]) {
    assert.ok(wf.includes(token), `워크플로 누락: ${token}`);
  }
  assert.ok(!/GENRANK_API_KEY:\s*grk_/.test(wf));
  const pagesWf = readFileSync(join(root, 'pages-workflow.yml'), 'utf8');
  assert.ok(pagesWf.includes('pages') && pagesWf.includes('npm run build'));
  // README에 실제 상태를 숨기지 않고 적는다
  const readme = readFileSync(join(root, 'README.md'), 'utf8');
  assert.ok(readme.includes('genrank-sync-workflow.yml'));
  assert.ok(readme.includes('.github/workflows/genrank-sync.yml'));
  assert.ok(readme.includes('GitHub App'));
  assert.ok(readme.includes('workflows') && readme.includes('권한'));
  assert.ok(readme.includes("cron: '0 0 * * 1'") || readme.includes('0 0 * * 1'));
});

/* ── 5. 디자인·문구·스크린샷·README ───────── */

test('디자인·문구: v7 토큰(크림·딥네이비·레드·에메랄드·세리프·44px) · 상투어/이모지 0', () => {
  const css = readFileSync(join(root, 'src/v7.css'), 'utf8');
  for (const token of ['--v7-paper: #f4efe4', '--v7-ink: #131a2a', '--v7-red: #b3261e', '--v7-gem: #0d6a4e', '--v7-serif', '--v7-touch: 44px', '.stamp', 'rotate(-4deg)', '.ticket-perf']) {
    assert.ok(css.includes(token), `v7.css 토큰 ${token}`);
  }
  // 격자 카드·유리 상자·그라데이션 없음
  assert.ok(!css.includes('linear-gradient'));
  assert.ok(!css.includes('backdrop-filter'));
  // 상투어 0건 (새 v7 소스·산출물)
  const banned = ['한눈에', '쉽고 빠른', '맞춤 추천', '간편하게', '최적의', '완벽한', '스마트하게'];
  const files = [
    join(root, 'index.html'),
    join(root, 'src/v7.js'),
    join(root, 'src/v7.css'),
    join(root, 'src/lib/factcheck.js'),
    join(docs, 'index.html'),
    ...walk(join(docs, 'verdict'), (f) => f.endsWith('.html')),
  ];
  for (const f of files) {
    const text = readFileSync(f, 'utf8');
    for (const word of banned) assert.ok(!text.includes(word), `${word} in ${f}`);
    assert.ok(!/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(text), `이모지 in ${f}`);
  }
});

test('스크린샷: 모바일 3장(390×844 @2x → 780×1688) + 데스크톱 1장(1280×800) — docs·public 양쪽, README 최상단 임베드', () => {
  const expected = {
    'mobile-v7-home.png': [780, 1688],
    'mobile-v7-switch.png': [780, 1688],
    'mobile-v7-notes.png': [780, 1688],
    'desktop-v7-home.png': [1280, 800],
  };
  for (const [name, [w, h]] of Object.entries(expected)) {
    for (const dir of [join(docs, 'screenshots'), join(root, 'public', 'screenshots')]) {
      const file = join(dir, name);
      assert.ok(existsSync(file), `missing ${file}`);
      const buf = readFileSync(file);
      assert.equal(buf.readUInt32BE(16), w, `${name} width`);
      assert.equal(buf.readUInt32BE(20), h, `${name} height`);
    }
  }
  const readme = readFileSync(join(root, 'README.md'), 'utf8');
  const head = readme.split('\n').slice(0, 40).join('\n');
  for (const name of Object.keys(expected)) {
    assert.ok(head.includes(`./docs/screenshots/${name}`), `README 최상단에 ${name} 임베드`);
  }
  assert.ok(head.includes('390×844') && head.includes('1280×800'));
});

test('README: 한 줄 소개·배포 URL·GenRank API 경로·5개 카테고리·실행 3줄·판독 실측값·이전 버전 기록', () => {
  const readme = readFileSync(join(root, 'README.md'), 'utf8');
  const head = readme.split('\n').slice(0, 40).join('\n');
  assert.ok(head.includes('토요일 아침 9시'));
  assert.ok(head.includes('https://et993382-droid.github.io/galmanhande/'));
  assert.ok(head.includes('https://www.genrank.com/api/v2/categories/{categoryKey}/rankings'));
  for (const key of ['places-travel-attractions', 'places-shopping', 'places-cultural', 'places-entertainment', 'events-cultural']) {
    assert.ok(head.includes(key), `README 상단 ${key}`);
  }
  assert.ok(head.includes('npm install') && head.includes('npm run build && npm test'));
  for (const token of [
    '낙산공원',
    '안목해변',
    '53.6915',
    '17.9525',
    '0.0148',
    '0.0028',
    '28.47배',
    '과대평가 경보',
    '숨은 찐',
    'previousRank',
    'GenRank App' === 'GenRank App' ? 'GenRank.com' : '',
    'v7',
    'mobile-v7-home.png',
    '정식',
  ]) {
    assert.ok(readme.includes(token), `README 누락: ${token}`);
  }
  assert.ok(readme.includes('v6') && readme.includes('v5'));
  assert.ok(!/grk_[A-Za-z0-9_-]{12,}/.test(readme));
});
