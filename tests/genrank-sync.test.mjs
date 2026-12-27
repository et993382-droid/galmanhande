// GenRank API 연동 · 장소 ID 기반 순위 배지 동기화 단위 테스트
// 실행: npm run test:unit  (또는 npm test)
//
// 시나리오:
//   ① 두 장소 순위 스왑           ② 신규 장소 1위 진입
//   ③ 기존 장소 순위권 이탈       ④ API 실패/키 미설정 시 폴백 + 배지 출처
//   ⑤ 중복/누락 장소 ID 방어       + 실제 스냅샷·카탈로그 정합성

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import {
  GENRANK_CATEGORIES,
  buildSnapshotFromRankings,
  catalogRefsByCategory,
  genrankBadges,
  indexRankings,
  isLiveApiSnapshot,
  loadGenrankSnapshot,
  measureWeekLabel,
  normalizePlaceId,
  rankingPlaceId,
  sourceInfo,
  validateCatalogReferences,
  validateSnapshot,
} from '../src/lib/genrank.js';
import { buildResult } from '../src/lib/course.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const SNAPSHOT = JSON.parse(readFileSync(join(root, 'src/data/genrank-snapshot.json'), 'utf8'));
const CATALOG = JSON.parse(readFileSync(join(root, 'src/data/catalog.json'), 'utf8'));

const clone = (value) => JSON.parse(JSON.stringify(value));
const place = (key) => CATALOG.places[key];

/** 스냅샷의 카테고리 하나를 GenRank API v2 `/categories/{key}/rankings` 응답 모양으로 만든다. */
function apiResponseFromSnapshot(snapshot, key, { weekStart = '2026-12-20', previousWeek = '2026-12-13' } = {}) {
  const cat = snapshot.categories.find((c) => c.key === key);
  return {
    meta: { generated_at: '2026-12-27T00:00:00.000Z' },
    category: { key: cat.key, name_ko: cat.name },
    week_start: weekStart,
    previous_week: previousWeek,
    methodology_version: 'v7.2',
    total: cat.rankings.length,
    offset: 0,
    rankings: cat.rankings.map((r) => ({
      id: `entity-${r.slug}`,
      slug: r.slug,
      name: r.name,
      rank: r.rank,
      score: r.score,
      previous_rank: r.previousRank ?? null,
    })),
  };
}

function apiResponsesFromSnapshot(snapshot, opts = {}) {
  const out = {};
  for (const cat of GENRANK_CATEGORIES) out[cat.key] = apiResponseFromSnapshot(snapshot, cat.key, opts);
  return out;
}

function jsonResponse(status, body, headers = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name) => headers[name.toLowerCase()] ?? null },
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

/** `/__genrank/status` + `/__genrank/rankings/<key>` 를 흉내내는 fetch. */
function mockLiveFetch({ status = { available: true, reason: null }, responses = {}, failKeys = {}, failStatus = 500, throwOn = null } = {}) {
  const calls = [];
  const impl = async (input) => {
    const url = String(input);
    calls.push(url);
    if (throwOn && url.includes(throwOn)) throw new Error('network down');
    if (url.endsWith('__genrank/status')) return jsonResponse(200, status);
    const match = /__genrank\/rankings\/([^/?]+)/.exec(url);
    if (match) {
      const key = decodeURIComponent(match[1]);
      if (failKeys[key]) return jsonResponse(failStatus, { error: 'upstream failed', code: 'UPSTREAM_ERROR' });
      if (!responses[key]) return jsonResponse(404, { error: 'no fixture', code: 'NOT_FOUND' });
      return jsonResponse(200, responses[key]);
    }
    return jsonResponse(404, { error: 'not found', code: 'NOT_FOUND' });
  };
  impl.calls = calls;
  return impl;
}

/** 순위 번호만 바꿔치기(스왑) — 장소 ID(slug)는 그대로. */
function swapRanks(snapshot, categoryKey, slugA, slugB) {
  const cat = snapshot.categories.find((c) => c.key === categoryKey);
  const a = cat.rankings.find((r) => r.slug === slugA);
  const b = cat.rankings.find((r) => r.slug === slugB);
  assert.ok(a && b, `스왑 대상이 없습니다: ${slugA}, ${slugB}`);
  const tmp = a.rank;
  a.rank = b.rank;
  b.rank = tmp;
  cat.rankings.sort((x, y) => x.rank - y.rank);
  return snapshot;
}

/** 순위표에서 한 장소를 빼고 뒤 순위를 한 칸씩 당긴 뒤, 50위에 새 장소를 채운다. */
function dropFromRanking(snapshot, categoryKey, slug) {
  const cat = snapshot.categories.find((c) => c.key === categoryKey);
  const idx = cat.rankings.findIndex((r) => r.slug === slug);
  assert.ok(idx >= 0, `이탈 대상이 없습니다: ${slug}`);
  cat.rankings.splice(idx, 1);
  for (const r of cat.rankings) if (r.rank > idx + 1) r.rank -= 1;
  cat.rankings.push({ rank: 50, name: '신규-박물관', slug: '신규-박물관', score: 10.0, previousRank: null });
  return snapshot;
}

/* ─────────────────────────────────────────────────────────────
 * 기본: 실제 스냅샷·카탈로그가 장소 ID로 정확히 연결되는지
 * ───────────────────────────────────────────────────────────── */
test('기본: 스냅샷의 모든 순위 행에 안정적인 장소 ID(slug)가 있고 중복이 없다', () => {
  assert.equal(validateSnapshot(SNAPSHOT).ok, true, JSON.stringify(validateSnapshot(SNAPSHOT).issues.slice(0, 3)));
  for (const cat of SNAPSHOT.categories) {
    assert.equal(cat.rankings.length, 50, cat.key);
    const ids = cat.rankings.map((r) => rankingPlaceId(r));
    assert.ok(ids.every(Boolean), `${cat.key}: 장소 ID 없는 행`);
    assert.equal(new Set(ids).size, ids.length, `${cat.key}: 장소 ID 중복`);
  }
});

test('기본: 카탈로그의 GenRank 참조는 순위 번호가 아니라 장소 ID(placeId)를 쓴다', () => {
  const check = validateCatalogReferences(CATALOG);
  assert.equal(check.ok, true, JSON.stringify(check.issues.slice(0, 3)));
  let refs = 0;
  for (const p of Object.values(CATALOG.places)) {
    for (const ref of p.genrank ?? []) {
      refs += 1;
      assert.ok(typeof ref.placeId === 'string' && ref.placeId.length > 0, `${p.name}: placeId 없음`);
      assert.equal('rank' in ref, false, `${p.name}: 순위 번호를 참조에 고정하면 안 됩니다`);
    }
  }
  assert.ok(refs >= 28, `참조 ${refs}건`);
});

test('기본: 스냅샷 기준으로 모든 장소 배지가 자기 장소 ID의 순위와 일치한다', () => {
  const { index } = indexRankings(SNAPSHOT);
  for (const [placeKey, p] of Object.entries(CATALOG.places)) {
    const badges = genrankBadges(SNAPSHOT, p);
    assert.equal(badges.length, (p.genrank ?? []).length, `${placeKey}: 배지 수`);
    for (const b of badges) {
      const row = index.get(b.categoryKey).get(b.placeId);
      assert.equal(b.rank, row.rank, `${placeKey}/${b.categoryKey}: 순위`);
      assert.equal(b.name, row.name, `${placeKey}/${b.categoryKey}: 이름`);
      assert.equal(normalizePlaceId(b.placeId), normalizePlaceId(row.slug));
    }
  }
  assert.deepEqual(
    genrankBadges(SNAPSHOT, place('myeongdong')).map((b) => [b.categoryKey, b.rank, b.name]),
    [['places-shopping', 1, '명동']],
  );
  assert.deepEqual(
    genrankBadges(SNAPSHOT, place('nseoultower')).map((b) => [b.categoryKey, b.rank]),
    [['places-travel-attractions', 1]],
  );
  // 두 카테고리에 걸친 장소는 두 배지가 모두 자기 ID 기준
  assert.deepEqual(
    genrankBadges(SNAPSHOT, place('national-museum')).map((b) => [b.categoryKey, b.rank]).sort(),
    [
      ['places-cultural', 1],
      ['places-travel-attractions', 2],
    ],
  );
});

/* ─────────────────────────────────────────────────────────────
 * ① 두 장소 순위 스왑
 * ───────────────────────────────────────────────────────────── */
test('① 순위 스왑: 명동(1위)과 광장시장(4위)이 바뀌어도 배지가 각 장소를 따라간다', () => {
  const snap = swapRanks(clone(SNAPSHOT), 'places-shopping', '명동', '광장시장');

  assert.deepEqual(
    genrankBadges(snap, place('myeongdong')).map((b) => [b.categoryKey, b.rank, b.name]),
    [['places-shopping', 4, '명동']],
  );
  assert.deepEqual(
    genrankBadges(snap, place('gwangjang-market')).map((b) => [b.categoryKey, b.rank, b.name]),
    [['places-shopping', 1, '광장시장']],
  );
  // 순위가 그대로인 장소는 영향 없음
  assert.deepEqual(
    genrankBadges(snap, place('shinsegae-gangnam')).map((b) => b.rank),
    [2],
  );
  // 다른 카테고리 장소도 그대로
  assert.equal(genrankBadges(snap, place('nseoultower'))[0].rank, 1);

  // 코스 타임라인(상도동 일반 AI 추천 = 롯데월드 어드벤처 → 광장시장 → N서울타워)에도 새 순위가 붙는다
  const res = buildResult({ snapshot: snap, catalog: CATALOG, departureId: 'sangdo', companionId: 'family', mode: 'both', age: 'young' });
  assert.equal(res.error, null);
  const gwangjang = res.ai.stops.find((s) => s.placeId === 'gwangjang-market');
  assert.deepEqual(gwangjang.genrank.map((b) => [b.categoryKey, b.rank, b.name]), [['places-shopping', 1, '광장시장']]);
  const tower = res.ai.stops.find((s) => s.placeId === 'nseoultower');
  assert.deepEqual(tower.genrank.map((b) => [b.categoryKey, b.rank]), [['places-travel-attractions', 1]]);
  // 명동은 어느 코스에도 없으므로 스왑된 순위가 엉뚱한 장소에 붙지 않는다
  for (const stop of [...res.route.stops, ...res.ai.stops]) {
    if (stop.placeId !== 'gwangjang-market') {
      assert.ok(!stop.genrank.some((g) => g.name === '광장시장'), `${stop.name}에 광장시장 배지가 붙음`);
    }
  }
});

test('① 순위 스왑: 관광 명소 1·2위(N서울타워 ↔ 국립중앙박물관)와 두 카테고리 장소의 배지가 섞이지 않는다', () => {
  const snap = swapRanks(clone(SNAPSHOT), 'places-travel-attractions', 'n서울타워', '국립중앙박물관');

  assert.deepEqual(genrankBadges(snap, place('nseoultower')).map((b) => [b.categoryKey, b.rank]), [['places-travel-attractions', 2]]);
  assert.deepEqual(
    genrankBadges(snap, place('national-museum')).map((b) => [b.categoryKey, b.rank]).sort(),
    [
      ['places-cultural', 1],
      ['places-travel-attractions', 1],
    ],
  );
  assert.deepEqual(genrankBadges(snap, place('lotte-world-adventure')).map((b) => [b.categoryKey, b.rank]), [
    ['places-entertainment', 6],
    ['places-travel-attractions', 31],
  ]);

  const res = buildResult({ snapshot: snap, catalog: CATALOG, departureId: 'sangdo', companionId: 'family', mode: 'both', age: 'young' });
  const tower = res.ai.stops.find((s) => s.placeId === 'nseoultower');
  assert.equal(tower.genrank[0].rank, 2);
});

/* ─────────────────────────────────────────────────────────────
 * ② 신규 장소 1위 진입
 * ───────────────────────────────────────────────────────────── */
function insertNewTop(snapshot, categoryKey, slug, name) {
  const cat = snapshot.categories.find((c) => c.key === categoryKey);
  for (const r of cat.rankings) r.rank += 1;
  cat.rankings = cat.rankings.filter((r) => r.rank <= 50);
  cat.rankings.unshift({ rank: 1, name, slug, score: 999.9, previousRank: null });
  cat.rankings.sort((a, b) => a.rank - b.rank);
  return snapshot;
}

test('② 신규 장소 1위 진입: 기존 장소 배지는 한 칸씩 밀리고, 신규 장소는 카탈로그에 없으니 아무 배지도 만들지 않는다', () => {
  const snap = insertNewTop(clone(SNAPSHOT), 'places-travel-attractions', '신규-랜드마크', '신규 랜드마크');

  // N서울타워 1 → 2위, 서울숲 3 → 4위, 여의도 더현대 서울(관광 25 → 26)
  assert.deepEqual(genrankBadges(snap, place('nseoultower')).map((b) => [b.categoryKey, b.rank, b.name]), [
    ['places-travel-attractions', 2, 'N서울타워'],
  ]);
  assert.deepEqual(genrankBadges(snap, place('seoul-forest')).map((b) => b.rank), [4]);
  assert.deepEqual(
    genrankBadges(snap, place('the-hyundai-seoul')).map((b) => [b.categoryKey, b.rank]).sort(),
    [
      ['places-shopping', 7],
      ['places-travel-attractions', 26],
    ],
  );
  // 카탈로그 어떤 장소에도 신규 장소 이름이 배지로 붙지 않는다
  for (const p of Object.values(CATALOG.places)) {
    for (const b of genrankBadges(snap, p)) {
      assert.notEqual(b.name, '신규 랜드마크', `${p.name}에 신규 장소 배지가 붙음`);
    }
  }
  // 50위였던 장소는 밀려서 빠진다(배지 없음) — 예: travel 50위 Sydney Opera House 는 카탈로그에 없지만 확인
  const travel = snap.categories.find((c) => c.key === 'places-travel-attractions');
  assert.equal(travel.rankings.length, 50);
  assert.equal(travel.rankings[0].slug, '신규-랜드마크');

  const res = buildResult({ snapshot: snap, catalog: CATALOG, departureId: 'sangdo', companionId: 'family', mode: 'both', age: 'young' });
  const tower = res.ai.stops.find((s) => s.placeId === 'nseoultower');
  assert.equal(tower.genrank.find((g) => g.categoryKey === 'places-travel-attractions').rank, 2);
});

/* ─────────────────────────────────────────────────────────────
 * ③ 기존 장소 순위권 이탈
 * ───────────────────────────────────────────────────────────── */
test('③ 순위권 이탈: 광장시장이 shopping top 50에서 빠지면 배지가 사라지고 다른 장소는 정확하다', () => {
  const snap = dropFromRanking(clone(SNAPSHOT), 'places-shopping', '광장시장');

  assert.deepEqual(genrankBadges(snap, place('gwangjang-market')), []);
  // 뒤 순위가 한 칸씩 올라온다: 남대문시장 12→11, 롯데월드몰 9→8, 신세계백화점 강남점 2→1? (아니오: 2위는 4위 앞이라 그대로)
  assert.equal(genrankBadges(snap, place('namdaemun-market'))[0].rank, 11);
  assert.equal(genrankBadges(snap, place('lotte-world-mall'))[0].rank, 8);
  assert.equal(genrankBadges(snap, place('shinsegae-gangnam'))[0].rank, 2);
  assert.equal(genrankBadges(snap, place('myeongdong'))[0].rank, 1);

  // 상도동 AI 코스(광장시장 포함)에서 광장시장만 배지가 없고 나머지는 정확
  const res = buildResult({ snapshot: snap, catalog: CATALOG, departureId: 'sangdo', companionId: 'family', mode: 'both', age: 'young' });
  const gwangjang = res.ai.stops.find((s) => s.placeId === 'gwangjang-market');
  assert.equal(gwangjang.name, '광장시장');
  assert.deepEqual(gwangjang.genrank, []);
  const tower = res.ai.stops.find((s) => s.placeId === 'nseoultower');
  assert.equal(tower.genrank[0].rank, 1);
});

test('③ 순위권 이탈: 두 카테고리에 걸친 장소는 빠진 카테고리 배지만 사라진다', () => {
  const snap = dropFromRanking(clone(SNAPSHOT), 'places-travel-attractions', '여의도-더현대-서울');

  const badges = genrankBadges(snap, place('the-hyundai-seoul'));
  assert.deepEqual(badges.map((b) => [b.categoryKey, b.rank]), [['places-shopping', 7]]);

  const snap2 = dropFromRanking(clone(SNAPSHOT), 'places-shopping', '여의도-더현대-서울');
  assert.deepEqual(genrankBadges(snap2, place('the-hyundai-seoul')).map((b) => [b.categoryKey, b.rank]), [
    ['places-travel-attractions', 25],
  ]);
});

/* ─────────────────────────────────────────────────────────────
 * ④ API 실패 / 키 미설정 → 정적 스냅샷 폴백 + 출처 배지
 * ───────────────────────────────────────────────────────────── */
test('④ 키 미설정(available:false) → 정적 스냅샷 그대로, 출처 배지 "스냅샷"', async () => {
  const fetchImpl = mockLiveFetch({ status: { available: false, reason: 'no-key' } });
  const out = await loadGenrankSnapshot({ staticSnapshot: SNAPSHOT, fetchImpl, baseUrl: 'http://localhost:5173/' });

  assert.equal(out.live, false);
  assert.equal(out.attempted, false);
  assert.equal(out.reason, 'no-key');
  assert.equal(out.snapshot, SNAPSHOT);
  assert.equal(out.source.kind, 'snapshot');
  assert.equal(out.source.label, '스냅샷');
  assert.equal(isLiveApiSnapshot(out.snapshot), false);
  // status 확인만 하고 rankings는 부르지 않는다
  assert.equal(fetchImpl.calls.length, 1);
  // 배지는 스냅샷 기준으로 정확
  assert.equal(genrankBadges(out.snapshot, place('myeongdong'))[0].rank, 1);
});

test('④ 정적 배포(baseUrl 없음) → API를 시도하지 않고 스냅샷 폴백', async () => {
  const fetchImpl = mockLiveFetch();
  const out = await loadGenrankSnapshot({ staticSnapshot: SNAPSHOT, fetchImpl, baseUrl: null });
  assert.equal(out.live, false);
  assert.equal(out.reason, 'no-endpoint');
  assert.equal(out.source.label, '스냅샷');
  assert.equal(fetchImpl.calls.length, 0);
});

test('④ 상태 확인 실패(정적 호스팅 404) → 스냅샷 폴백', async () => {
  const fetchImpl = async () => jsonResponse(404, { error: 'not found' });
  const out = await loadGenrankSnapshot({ staticSnapshot: SNAPSHOT, fetchImpl, baseUrl: 'https://et993382-droid.github.io/galmanhande/' });
  assert.equal(out.live, false);
  assert.equal(out.attempted, false);
  assert.match(out.reason, /^live-unavailable:404/);
  assert.equal(out.snapshot, SNAPSHOT);
  assert.equal(out.source.label, '스냅샷');
});

test('④ API 일부 카테고리 실패(500) → 주가 섞이지 않도록 전체 스냅샷 폴백', async () => {
  const responses = apiResponsesFromSnapshot(SNAPSHOT);
  const fetchImpl = mockLiveFetch({ responses, failKeys: { 'places-cultural': true } });
  const out = await loadGenrankSnapshot({ staticSnapshot: SNAPSHOT, fetchImpl, baseUrl: 'http://localhost:5173/' });

  assert.equal(out.live, false);
  assert.equal(out.attempted, true);
  assert.match(out.reason, /^api-error:places-cultural:500/);
  assert.equal(out.snapshot, SNAPSHOT);
  assert.equal(out.source.kind, 'snapshot');
  assert.equal(out.source.label, '스냅샷');
  // 실패한 카테고리에서 멈추고 나머지는 부르지 않는다 (앞의 두 개 상태 + 실패 1건)
  assert.equal(fetchImpl.calls.length, 4);
  // 배지는 정적 스냅샷 기준 정확
  assert.deepEqual(genrankBadges(out.snapshot, place('gwangjang-market')).map((b) => b.rank), [4]);
});

test('④ 네트워크 오류 → 스냅샷 폴백', async () => {
  const responses = apiResponsesFromSnapshot(SNAPSHOT);
  const fetchImpl = mockLiveFetch({ responses, throwOn: '__genrank/rankings/places-shopping' });
  const out = await loadGenrankSnapshot({ staticSnapshot: SNAPSHOT, fetchImpl, baseUrl: 'http://localhost:5173/' });
  assert.equal(out.live, false);
  assert.equal(out.attempted, true);
  assert.match(out.reason, /^network:/);
  assert.equal(out.source.label, '스냅샷');
  assert.equal(genrankBadges(out.snapshot, place('myeongdong'))[0].rank, 1);
});

test('④ API가 빈 순위/잘못된 JSON을 주면 스냅샷 폴백', async () => {
  const responses = apiResponsesFromSnapshot(SNAPSHOT);
  responses['events-cultural'] = { ...responses['events-cultural'], rankings: [] };
  const out = await loadGenrankSnapshot({
    staticSnapshot: SNAPSHOT,
    fetchImpl: mockLiveFetch({ responses }),
    baseUrl: 'http://localhost:5173/',
  });
  assert.equal(out.live, false);
  assert.equal(out.attempted, true);
  assert.match(out.reason, /^invalid-live-payload:/);
  assert.equal(out.snapshot, SNAPSHOT);
});

test('④ 라이브 성공: API 순위(스왑 포함)로 배지가 다시 연결되고 출처 배지 "라이브 API"', async () => {
  // API 응답은 정적 스냅샷과 다른 주(새 순위): 명동↔광장시장 스왑 + 신규 1위 진입
  const apiSnapshot = insertNewTop(
    swapRanks(clone(SNAPSHOT), 'places-shopping', '명동', '광장시장'),
    'places-shopping',
    '신규-쇼핑몰',
    '신규 쇼핑몰',
  );
  // 위 스왑(1↔4) 뒤 신규 1위를 넣으면 명동 5, 광장시장 2, 신규 1
  const responses = apiResponsesFromSnapshot(apiSnapshot, { weekStart: '2026-12-27', previousWeek: '2026-12-20' });
  const fetchImpl = mockLiveFetch({ responses });

  const out = await loadGenrankSnapshot({
    staticSnapshot: SNAPSHOT,
    fetchImpl,
    baseUrl: 'http://localhost:5173/',
    now: () => new Date('2026-12-28T06:55:00.000Z'),
  });

  assert.equal(out.live, true);
  assert.equal(out.attempted, true);
  assert.equal(out.reason, null);
  assert.equal(out.source.kind, 'live');
  assert.equal(out.source.label, '라이브 API');
  assert.equal(isLiveApiSnapshot(out.snapshot), true);
  assert.equal(out.snapshot.meta.collectionMethod, 'api');
  assert.equal(out.snapshot.meta.apiConnected, true);
  assert.equal(out.snapshot.meta.measuredWeek, '2026-53');
  assert.equal(out.snapshot.meta.weekStart, '2026-12-27');
  assert.equal(out.snapshot.meta.collectedAt, '2026-12-28');
  assert.equal(out.snapshot.meta.collectedAtTime, '2026-12-28T06:55:00.000Z');
  // 상태 1 + 카테고리 5 = 6회 호출
  assert.equal(fetchImpl.calls.length, 1 + GENRANK_CATEGORIES.length);

  // 라이브 순위 기준 배지: 광장시장 2위, 명동 5위, 신규 쇼핑몰은 어떤 장소에도 안 붙음
  assert.deepEqual(genrankBadges(out.snapshot, place('gwangjang-market')).map((b) => [b.rank, b.name]), [[2, '광장시장']]);
  assert.deepEqual(genrankBadges(out.snapshot, place('myeongdong')).map((b) => [b.rank, b.name]), [[5, '명동']]);
  for (const p of Object.values(CATALOG.places)) {
    assert.ok(!genrankBadges(out.snapshot, p).some((b) => b.name === '신규 쇼핑몰'));
  }
  // 스냅샷(정적)과 라이브가 다를 때 라이브가 이긴다 — 코스 배지도 라이브 기준
  const res = buildResult({ snapshot: out.snapshot, catalog: CATALOG, departureId: 'sangdo', companionId: 'family', mode: 'both', age: 'young' });
  assert.equal(res.week, '2026-53');
  const gwangjang = res.ai.stops.find((s) => s.placeId === 'gwangjang-market');
  assert.equal(gwangjang.genrank[0].rank, 2);
});

test('④ fresh=1 이면 캐시를 건너뛰는 쿼리를 붙인다', async () => {
  const responses = apiResponsesFromSnapshot(SNAPSHOT);
  const fetchImpl = mockLiveFetch({ responses });
  await loadGenrankSnapshot({ staticSnapshot: SNAPSHOT, fetchImpl, baseUrl: 'http://localhost:5173/', fresh: true });
  assert.ok(fetchImpl.calls.slice(1).every((u) => u.includes('fresh=1')));
});

test('④ 출처 정보: apiConnected/collectionMethod에 따라 라이브 API·스냅샷 라벨이 갈린다', () => {
  assert.equal(sourceInfo(SNAPSHOT).label, '스냅샷');
  assert.equal(sourceInfo(SNAPSHOT).kind, 'snapshot');
  const live = clone(SNAPSHOT);
  live.meta.apiConnected = true;
  live.meta.collectionMethod = 'api';
  live.meta.collectedAtTime = '2026-12-28T06:55:00.000Z';
  assert.equal(sourceInfo(live).label, '라이브 API');
  assert.equal(sourceInfo(live).kind, 'live');
  // apiConnected만 true여도 collectionMethod가 api가 아니면 라이브라고 하지 않는다
  const half = clone(SNAPSHOT);
  half.meta.apiConnected = true;
  assert.equal(sourceInfo(half).kind, 'snapshot');
  assert.equal(isLiveApiSnapshot(half), false);
});

/* ─────────────────────────────────────────────────────────────
 * ⑤ 중복 / 누락 장소 ID 방어
 * ───────────────────────────────────────────────────────────── */
test('⑤ 누락: 장소 ID가 없는 순위 행은 이름·순위로 대신 찾지 않는다', () => {
  const snap = clone(SNAPSHOT);
  const cat = snap.categories.find((c) => c.key === 'places-shopping');
  const myeongdong = cat.rankings.find((r) => r.slug === '명동');
  delete myeongdong.slug;
  delete myeongdong.id;

  const { index, diagnostics } = indexRankings(snap);
  assert.equal(diagnostics.missingPlaceIds.length, 1);
  assert.equal(diagnostics.missingPlaceIds[0].name, '명동');
  assert.equal(index.get('places-shopping').has('명동'), false);
  // 명동은 이제 배지가 없다 (1위 자리에 "명동"이라는 이름이 있어도 추측해서 붙이지 않는다)
  assert.deepEqual(genrankBadges(snap, place('myeongdong')), []);
  // 다른 장소는 그대로
  assert.equal(genrankBadges(snap, place('gwangjang-market'))[0].rank, 4);
  // validateSnapshot이 문제를 보고한다
  const check = validateSnapshot(snap);
  assert.equal(check.ok, false);
  assert.ok(check.issues.some((i) => i.code === 'MISSING_PLACE_ID'));
});

test('⑤ 중복: 같은 카테고리에 같은 장소 ID가 두 번 나오면 가장 좋은 순위 하나만 배지로 쓴다', () => {
  const snap = clone(SNAPSHOT);
  const cat = snap.categories.find((c) => c.key === 'places-shopping');
  const dup = clone(cat.rankings.find((r) => r.slug === '명동'));
  dup.rank = 30;
  dup.name = '명동 (중복 행)';
  cat.rankings.push(dup);

  const { index, diagnostics } = indexRankings(snap);
  assert.equal(diagnostics.duplicatePlaceIds.length, 1);
  assert.equal(diagnostics.duplicatePlaceIds[0].keptRank, 1);
  assert.equal(index.get('places-shopping').get('명동').rank, 1);

  const badges = genrankBadges(snap, place('myeongdong'));
  assert.equal(badges.length, 1);
  assert.deepEqual(badges.map((b) => [b.rank, b.name]), [[1, '명동']]);
  assert.equal(validateSnapshot(snap).ok, false);
});

test('⑤ 중복: 카탈로그 장소에 같은 참조가 두 번 있어도 배지는 한 번만, placeId 없는 옛 rank 참조는 무시', () => {
  const dupRefPlace = {
    name: '테스트 장소',
    genrank: [
      { categoryKey: 'places-shopping', placeId: '명동' },
      { categoryKey: 'places-shopping', placeId: '명동' },
      { categoryKey: 'places-shopping', rank: 4 }, // 옛 rank 참조 — 추측해서 광장시장 4위를 붙이면 안 된다
    ],
  };
  const badges = genrankBadges(SNAPSHOT, dupRefPlace);
  assert.equal(badges.length, 1);
  assert.deepEqual(badges.map((b) => [b.placeId, b.rank, b.name]), [['명동', 1, '명동']]);

  const check = validateCatalogReferences({ places: { test: dupRefPlace } });
  assert.equal(check.ok, false);
  assert.ok(check.issues.some((i) => i.code === 'REF_PLACE_ID_MISSING'));

  // 옛 rank만 있는 장소는 어떤 배지도 받지 않는다
  assert.deepEqual(genrankBadges(SNAPSHOT, { name: '옛 장소', genrank: [{ categoryKey: 'places-shopping', rank: 1 }] }), []);
});

test('⑤ 정규화: 퍼센트 인코딩 slug·대문자·NFC/NFD 차이, slug 없는 id 매칭을 같은 장소로 본다', () => {
  assert.equal(normalizePlaceId('%EB%AA%85%EB%8F%99'), '명동');
  assert.equal(normalizePlaceId('  MyeongDong  '), 'myeongdong');
  assert.equal(normalizePlaceId('명동'.normalize('NFD')), '명동');

  const snap = clone(SNAPSHOT);
  const cat = snap.categories.find((c) => c.key === 'places-shopping');
  // 퍼센트 인코딩된 slug
  cat.rankings.find((r) => r.slug === '명동').slug = '%EB%AA%85%EB%8F%99';
  // slug 없이 id만 있는 행 (카탈로그 placeId와 대소문자만 다름)
  const gwangjang = cat.rankings.find((r) => r.slug === '광장시장');
  delete gwangjang.slug;
  gwangjang.id = '광장시장'.normalize('NFD');

  assert.deepEqual(genrankBadges(snap, place('myeongdong')).map((b) => [b.placeId, b.rank]), [['명동', 1]]);
  assert.deepEqual(genrankBadges(snap, place('gwangjang-market')).map((b) => [b.placeId, b.rank]), [['광장시장', 4]]);
});

test('⑤ 모르는 카테고리·스냅샷 밖 참조는 배지 없음', () => {
  assert.deepEqual(genrankBadges(SNAPSHOT, { genrank: [{ categoryKey: 'places-unknown', placeId: '명동' }] }), []);
  assert.deepEqual(genrankBadges(SNAPSHOT, { genrank: [{ categoryKey: 'places-shopping', placeId: '없는-장소' }] }), []);
  assert.deepEqual(genrankBadges(null, place('myeongdong')), []);
});

/* ─────────────────────────────────────────────────────────────
 * API 응답 → 스냅샷 변환 + 주차 라벨
 * ───────────────────────────────────────────────────────────── */
test('buildSnapshotFromRankings: API 응답을 앱 스냅샷으로 옮기고 중복·누락 ID를 quality에 남긴다', () => {
  const responses = GENRANK_CATEGORIES.map((cat) => ({
    key: cat.key,
    name: cat.name,
    group: cat.group,
    data: {
      category: { key: cat.key, name_ko: cat.name },
      week_start: '2026-12-20',
      previous_week: '2026-12-13',
      methodology_version: 'v7.2',
      total: 3,
      rankings: [
        { id: 'id-a', slug: '명동', name: '명동', rank: 1, score: 99.3, previous_rank: 1 },
        { id: 'id-b', slug: '명동', name: '명동(중복)', rank: 9, score: 10.0, previous_rank: null },
        { id: 'id-c', slug: '광장시장', name: '광장시장', rank: 2, score: 83.2, previous_rank: 3 },
        { name: 'ID 없는 행', rank: 3, score: 1.0, previous_rank: null },
      ],
    },
  }));
  const snap = buildSnapshotFromRankings(responses, { collectedAtTime: '2026-12-28T06:55:00.000Z' });
  assert.equal(snap.meta.apiConnected, true);
  assert.equal(snap.meta.collectionMethod, 'api');
  assert.equal(snap.meta.measuredWeek, '2026-52');
  assert.equal(snap.meta.weekStart, '2026-12-20');
  assert.equal(snap.meta.previousWeek, '2026-12-13');
  assert.equal(snap.meta.methodologyVersion, 'v7.2');
  assert.equal(snap.meta.collectedAt, '2026-12-28');
  assert.equal(snap.meta.quality.duplicatePlaceIds.length, GENRANK_CATEGORIES.length);
  assert.equal(snap.meta.quality.missingPlaceIds.length, GENRANK_CATEGORIES.length);

  const shopping = snap.categories.find((c) => c.key === 'places-shopping');
  assert.deepEqual(shopping.rankings.map((r) => [r.rank, r.slug, r.name, r.previousRank]), [
    [1, '명동', '명동', 1],
    [2, '광장시장', '광장시장', 3],
  ]);
  assert.equal(validateSnapshot(snap).ok, true);
  assert.equal(sourceInfo(snap).label, '라이브 API');
});

test('buildSnapshotFromRankings: 잘못된 입력은 예외로 막는다', () => {
  assert.throws(() => buildSnapshotFromRankings([]));
  assert.throws(() => buildSnapshotFromRankings([{ key: 'x', data: { rankings: [] } }]));
  assert.throws(() => buildSnapshotFromRankings([{ key: 'x', data: { rankings: [{ rank: null, name: 'a' }] } }]));
  assert.throws(() => buildSnapshotFromRankings([{ key: 'x', data: null }]));
});

test('measureWeekLabel: GenRank 공개 에디션 주차 표기와 맞는다', () => {
  assert.equal(measureWeekLabel('2026-12-20'), '2026-52');
  assert.equal(measureWeekLabel('2026-12-27'), '2026-53');
  assert.equal(measureWeekLabel('2026-12-13'), '2026-51');
  assert.equal(measureWeekLabel(null), null);
});

test('카탈로그 참조 카테고리별 색인은 placeId 단위로 한 번만 센다', () => {
  const refs = catalogRefsByCategory(CATALOG);
  assert.ok(refs.get('places-shopping').has('명동'));
  assert.ok(refs.get('places-travel-attractions').has('n서울타워'));
  // 같은 장소가 두 카테고리에 있어도 각 카테고리 색인에 따로 들어간다
  assert.ok(refs.get('places-shopping').has('여의도-더현대-서울'));
  assert.ok(refs.get('places-travel-attractions').has('여의도-더현대-서울'));
});
