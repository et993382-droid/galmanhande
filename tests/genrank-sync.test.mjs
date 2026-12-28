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
  editionUrl,
  editionUrlFor,
  entityUrl,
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
const INDEX_HTML = readFileSync(join(root, 'index.html'), 'utf8');
const MAIN_JS = readFileSync(join(root, 'src/main.js'), 'utf8');
const MAP_JS = readFileSync(join(root, 'src/lib/map.js'), 'utf8');

const clone = (value) => JSON.parse(JSON.stringify(value));
const place = (key) => CATALOG.places[key];

/** 공개 페이지에서 옮긴 스냅샷(apiConnected:false) 폴백 픽스처 — API 실패 시 동작 검증용. */
const STATIC_SNAPSHOT = (() => {
  const s = clone(SNAPSHOT);
  s.meta.apiConnected = false;
  s.meta.collectionMethod = 'contest-page+category-page';
  delete s.meta.collectedAtTime;
  delete s.meta.apiVersion;
  delete s.meta.apiDocsUrl;
  return s;
})();

/** 현재 스냅샷에서 카테고리·장소 slug의 순위 (순위권 밖이면 null). */
function rankOf(snapshot, categoryKey, slug) {
  const cat = snapshot.categories.find((c) => c.key === categoryKey);
  const row = cat?.rankings.find((r) => normalizePlaceId(r.slug) === normalizePlaceId(slug));
  return row ? row.rank : null;
}

/** 카탈로그 장소의 GenRank 참조 slug. */
function refSlug(placeKey, categoryKey) {
  const ref = (place(placeKey).genrank ?? []).find((g) => g.categoryKey === categoryKey);
  assert.ok(ref, `${placeKey}/${categoryKey}: 카탈로그 GenRank 참조 없음`);
  return ref.placeId;
}

/** 카탈로그 장소의 현재 스냅샷 순위. */
const rank = (placeKey, categoryKey) => rankOf(SNAPSHOT, categoryKey, refSlug(placeKey, categoryKey));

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
  let top50Refs = 0;
  for (const [placeKey, p] of Object.entries(CATALOG.places)) {
    const refs = p.genrank ?? [];
    const badges = genrankBadges(SNAPSHOT, p);
    const expected = refs.filter((ref) => index.get(ref.categoryKey)?.has(normalizePlaceId(ref.placeId)));
    top50Refs += expected.length;
    assert.equal(badges.length, expected.length, `${placeKey}: 배지 수 (top 50 안 참조만)`);
    for (const b of badges) {
      const row = index.get(b.categoryKey).get(b.placeId);
      assert.equal(b.rank, row.rank, `${placeKey}/${b.categoryKey}: 순위`);
      assert.equal(b.name, row.name, `${placeKey}/${b.categoryKey}: 이름`);
      assert.equal(normalizePlaceId(b.placeId), normalizePlaceId(row.slug));
    }
  }
  assert.ok(top50Refs >= 20, `top 50 안 카탈로그 참조 ${top50Refs}건`);
  // 순위권(top 50) 밖으로 빠진 장소는 그 카테고리 배지가 사라진다 (다른 카테고리 배지는 남는다)
  for (const [placeKey, p] of Object.entries(CATALOG.places)) {
    for (const ref of p.genrank ?? []) {
      if (!index.get(ref.categoryKey)?.has(normalizePlaceId(ref.placeId))) {
        assert.ok(
          !genrankBadges(SNAPSHOT, p).some((b) => b.categoryKey === ref.categoryKey),
          `${placeKey}/${ref.categoryKey}: top 50 밖인데 배지가 붙음`,
        );
      }
    }
  }
  assert.deepEqual(
    genrankBadges(SNAPSHOT, place('myeongdong')).map((b) => [b.categoryKey, b.rank, b.name]),
    [['places-shopping', rankOf(SNAPSHOT, 'places-shopping', '명동'), '명동']],
  );
  assert.deepEqual(
    genrankBadges(SNAPSHOT, place('nseoultower')).map((b) => [b.categoryKey, b.rank]),
    [['places-travel-attractions', rankOf(SNAPSHOT, 'places-travel-attractions', 'n서울타워')]],
  );
  // 두 카테고리에 걸친 장소는 두 배지가 모두 자기 ID 기준
  assert.deepEqual(
    genrankBadges(SNAPSHOT, place('national-museum')).map((b) => [b.categoryKey, b.rank]).sort(),
    [
      ['places-cultural', rankOf(SNAPSHOT, 'places-cultural', '국립중앙박물관')],
      ['places-travel-attractions', rankOf(SNAPSHOT, 'places-travel-attractions', '국립중앙박물관')],
    ].sort(),
  );
});

/* ─────────────────────────────────────────────────────────────
 * ① 두 장소 순위 스왑
 * ───────────────────────────────────────────────────────────── */
test('① 순위 스왑: 명동과 광장시장이 바뀌어도 배지가 각 장소를 따라간다', () => {
  const myeongdongBefore = rank('myeongdong', 'places-shopping');
  const gwangjangBefore = rank('gwangjang-market', 'places-shopping');
  const snap = swapRanks(clone(SNAPSHOT), 'places-shopping', '명동', '광장시장');

  assert.deepEqual(
    genrankBadges(snap, place('myeongdong')).map((b) => [b.categoryKey, b.rank, b.name]),
    [['places-shopping', gwangjangBefore, '명동']],
  );
  assert.deepEqual(
    genrankBadges(snap, place('gwangjang-market')).map((b) => [b.categoryKey, b.rank, b.name]),
    [['places-shopping', myeongdongBefore, '광장시장']],
  );
  // 순위가 그대로인 장소는 영향 없음
  assert.deepEqual(
    genrankBadges(snap, place('shinsegae-gangnam')).map((b) => b.rank),
    [rank('shinsegae-gangnam', 'places-shopping')],
  );
  // 다른 카테고리 장소도 그대로
  assert.equal(genrankBadges(snap, place('nseoultower'))[0].rank, rank('nseoultower', 'places-travel-attractions'));

  // 코스 타임라인(상도동 서울 인기 코스 = 경복궁 → 광장시장 → N서울타워)에도 새 순위가 붙는다
  const res = buildResult({ snapshot: snap, catalog: CATALOG, departureId: 'sangdo', companionId: 'family', mode: 'both', age: 'young' });
  assert.equal(res.error, null);
  const gwangjang = res.ai.stops.find((s) => s.placeId === 'gwangjang-market');
  assert.deepEqual(gwangjang.genrank.map((b) => [b.categoryKey, b.rank, b.name]), [['places-shopping', myeongdongBefore, '광장시장']]);
  const tower = res.ai.stops.find((s) => s.placeId === 'nseoultower');
  assert.deepEqual(tower.genrank.map((b) => [b.categoryKey, b.rank]), [
    ['places-travel-attractions', rank('nseoultower', 'places-travel-attractions')],
  ]);
  // 명동은 어느 코스에도 없으므로 스왑된 순위가 엉뚱한 장소에 붙지 않는다
  for (const stop of [...res.route.stops, ...res.ai.stops]) {
    if (stop.placeId !== 'gwangjang-market') {
      assert.ok(!stop.genrank.some((g) => g.name === '광장시장'), `${stop.name}에 광장시장 배지가 붙음`);
    }
  }
});

test('① 순위 스왑: 관광 명소 1·2위(N서울타워 ↔ 국립중앙박물관)와 두 카테고리 장소의 배지가 섞이지 않는다', () => {
  const towerBefore = rank('nseoultower', 'places-travel-attractions');
  const museumTravelBefore = rank('national-museum', 'places-travel-attractions');
  const snap = swapRanks(clone(SNAPSHOT), 'places-travel-attractions', 'n서울타워', '국립중앙박물관');

  assert.deepEqual(genrankBadges(snap, place('nseoultower')).map((b) => [b.categoryKey, b.rank]), [
    ['places-travel-attractions', museumTravelBefore],
  ]);
  assert.deepEqual(
    genrankBadges(snap, place('national-museum')).map((b) => [b.categoryKey, b.rank]).sort(),
    [
      ['places-cultural', rank('national-museum', 'places-cultural')],
      ['places-travel-attractions', towerBefore],
    ].sort(),
  );
  assert.deepEqual(
    genrankBadges(snap, place('lotte-world-adventure')).map((b) => [b.categoryKey, b.rank]).sort(),
    [
      ['places-entertainment', rank('lotte-world-adventure', 'places-entertainment')],
      ['places-travel-attractions', rank('lotte-world-adventure', 'places-travel-attractions')],
    ].sort(),
  );

  // v2: GenRank 순위·점수가 서울 인기 코스 후보 선택의 입력이 된다.
  // 관광 1↔2위 스왑(점수도 함께 교체) 후에는 국립중앙박물관이 문화 1위 + 관광 1위가 되어 young 오후로 선택된다.
  const res = buildResult({ snapshot: snap, catalog: CATALOG, departureId: 'sangdo', companionId: 'family', mode: 'both', age: 'young' });
  const museum = res.ai.stops.find((s) => s.placeId === 'national-museum');
  assert.ok(museum, '스왑 후 국립중앙박물관이 young 오후로 선택');
  assert.equal(museum.genrank.find((g) => g.categoryKey === 'places-travel-attractions').rank, towerBefore);
  // N서울타워의 배지 자체는 순위를 따라 2위로 내려가고, 선택은 점수가 높은 곳으로 바뀐다
  assert.deepEqual(genrankBadges(snap, place('nseoultower')).map((b) => [b.categoryKey, b.rank]), [
    ['places-travel-attractions', museumTravelBefore],
  ]);
  const afternoonSlot = res.ai.selection.slots.find((s) => s.slotKey === 'afternoon');
  assert.equal(afternoonSlot.chosen.placeId, 'national-museum');
  assert.equal(afternoonSlot.genrankFlip, true);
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
  const towerBefore = rank('nseoultower', 'places-travel-attractions');
  const forestBefore = rank('seoul-forest', 'places-travel-attractions');
  const snap = insertNewTop(clone(SNAPSHOT), 'places-travel-attractions', '신규-랜드마크', '신규 랜드마크');

  // N서울타워·서울숲은 한 칸씩 밀리고, 여의도 더현대 서울은 관광 명소에서만 한 칸 밀린다(쇼핑 순위는 그대로)
  assert.deepEqual(genrankBadges(snap, place('nseoultower')).map((b) => [b.categoryKey, b.rank, b.name]), [
    ['places-travel-attractions', towerBefore + 1, 'N서울타워'],
  ]);
  assert.deepEqual(genrankBadges(snap, place('seoul-forest')).map((b) => b.rank), [forestBefore + 1]);
  assert.deepEqual(
    genrankBadges(snap, place('the-hyundai-seoul')).map((b) => [b.categoryKey, b.rank]).sort(),
    [
      ['places-shopping', rank('the-hyundai-seoul', 'places-shopping')],
      ['places-travel-attractions', rank('the-hyundai-seoul', 'places-travel-attractions') + 1],
    ].sort(),
  );
  // 카탈로그 어떤 장소에도 신규 장소 이름이 배지로 붙지 않는다
  for (const p of Object.values(CATALOG.places)) {
    for (const b of genrankBadges(snap, p)) {
      assert.notEqual(b.name, '신규 랜드마크', `${p.name}에 신규 장소 배지가 붙음`);
    }
  }
  // 50위였던 장소는 밀려서 빠진다
  const travel = snap.categories.find((c) => c.key === 'places-travel-attractions');
  assert.equal(travel.rankings.length, 50);
  assert.equal(travel.rankings[0].slug, '신규-랜드마크');

  // v2: 신규 장소(점수 999.9)가 관광 1위로 들어오면 기존 관광 점수의 정규화 값이 작아져,
  // 문화 1위인 국립중앙박물관(정규화 1.0)이 young 오후로 선택되고 배지도 한 칸 밀린 순위를 단다.
  const museumTravelBefore = rank('national-museum', 'places-travel-attractions');
  const res = buildResult({ snapshot: snap, catalog: CATALOG, departureId: 'sangdo', companionId: 'family', mode: 'both', age: 'young' });
  const museum = res.ai.stops.find((s) => s.placeId === 'national-museum');
  assert.ok(museum, '신규 1위 진입 후 young 오후 = 국립중앙박물관');
  assert.equal(
    museum.genrank.find((g) => g.categoryKey === 'places-travel-attractions').rank,
    museumTravelBefore + 1,
  );
  assert.equal(res.ai.stops.some((s) => s.placeId === 'nseoultower'), false);
});

/* ─────────────────────────────────────────────────────────────
 * ③ 기존 장소 순위권 이탈
 * ───────────────────────────────────────────────────────────── */
test('③ 순위권 이탈: 광장시장이 shopping top 50에서 빠지면 배지가 사라지고 다른 장소는 정확하다', () => {
  const dropped = rank('gwangjang-market', 'places-shopping');
  const afterDrop = (placeKey) => {
    const r = rank(placeKey, 'places-shopping');
    return r > dropped ? r - 1 : r;
  };
  const snap = dropFromRanking(clone(SNAPSHOT), 'places-shopping', '광장시장');

  assert.deepEqual(genrankBadges(snap, place('gwangjang-market')), []);
  // 뒤 순위가 한 칸씩 올라온다
  assert.equal(genrankBadges(snap, place('namdaemun-market'))[0].rank, afterDrop('namdaemun-market'));
  assert.equal(genrankBadges(snap, place('lotte-world-mall'))[0].rank, afterDrop('lotte-world-mall'));
  assert.equal(genrankBadges(snap, place('shinsegae-gangnam'))[0].rank, afterDrop('shinsegae-gangnam'));
  assert.equal(genrankBadges(snap, place('myeongdong'))[0].rank, afterDrop('myeongdong'));

  // v2: 광장시장이 쇼핑 순위권(top 50)에서 빠지면 GenRank 정규화 점수가 0이 되어
  // young 점심 선택이 명동(정규화 0.966)으로 바뀐다. 순위권 밖 장소는 배지가 없다.
  assert.deepEqual(genrankBadges(snap, place('gwangjang-market')), []);
  const res = buildResult({ snapshot: snap, catalog: CATALOG, departureId: 'sangdo', companionId: 'family', mode: 'both', age: 'young' });
  assert.equal(res.ai.stops.some((s) => s.placeId === 'gwangjang-market'), false);
  const lunchSlot = res.ai.selection.slots.find((s) => s.slotKey === 'lunch');
  assert.equal(lunchSlot.chosen.placeId, 'myeongdong');
  assert.equal(lunchSlot.fitOnly.placeId, 'gwangjang-market');
  assert.equal(lunchSlot.genrankFlip, true);
  const myeongdong = res.ai.stops.find((s) => s.placeId === 'myeongdong');
  assert.equal(myeongdong.genrank[0].rank, afterDrop('myeongdong'));
  const tower = res.ai.stops.find((s) => s.placeId === 'nseoultower');
  assert.equal(tower.genrank[0].rank, rank('nseoultower', 'places-travel-attractions'));
});

test('③ 순위권 이탈: 두 카테고리에 걸친 장소는 빠진 카테고리 배지만 사라진다', () => {
  const shoppingRank = rank('the-hyundai-seoul', 'places-shopping');
  const travelRank = rank('the-hyundai-seoul', 'places-travel-attractions');
  const snap = dropFromRanking(clone(SNAPSHOT), 'places-travel-attractions', '여의도-더현대-서울');

  const badges = genrankBadges(snap, place('the-hyundai-seoul'));
  assert.deepEqual(badges.map((b) => [b.categoryKey, b.rank]), [['places-shopping', shoppingRank]]);

  const snap2 = dropFromRanking(clone(SNAPSHOT), 'places-shopping', '여의도-더현대-서울');
  assert.deepEqual(genrankBadges(snap2, place('the-hyundai-seoul')).map((b) => [b.categoryKey, b.rank]), [
    ['places-travel-attractions', travelRank],
  ]);
});

/* ─────────────────────────────────────────────────────────────
 * ④ API 실패 / 키 미설정 → 정적 스냅샷 폴백 + 출처 배지
 * ───────────────────────────────────────────────────────────── */
test('④ 키 미설정(available:false) → 정적 스냅샷 그대로, 출처 배지 "스냅샷"', async () => {
  const fetchImpl = mockLiveFetch({ status: { available: false, reason: 'no-key' } });
  const out = await loadGenrankSnapshot({ staticSnapshot: STATIC_SNAPSHOT, fetchImpl, baseUrl: 'http://localhost:5173/' });

  assert.equal(out.live, false);
  assert.equal(out.attempted, false);
  assert.equal(out.reason, 'no-key');
  assert.equal(out.snapshot, STATIC_SNAPSHOT);
  assert.equal(out.source.kind, 'snapshot');
  assert.equal(out.source.label, '스냅샷');
  assert.equal(isLiveApiSnapshot(out.snapshot), false);
  // status 확인만 하고 rankings는 부르지 않는다
  assert.equal(fetchImpl.calls.length, 1);
  // 배지는 스냅샷 기준으로 정확
  assert.equal(genrankBadges(out.snapshot, place('myeongdong'))[0].rank, rank('myeongdong', 'places-shopping'));
});

test('④ 정적 배포(baseUrl 없음) → API를 시도하지 않고 스냅샷 폴백', async () => {
  const fetchImpl = mockLiveFetch();
  const out = await loadGenrankSnapshot({ staticSnapshot: STATIC_SNAPSHOT, fetchImpl, baseUrl: null });
  assert.equal(out.live, false);
  assert.equal(out.reason, 'no-endpoint');
  assert.equal(out.source.label, '스냅샷');
  assert.equal(fetchImpl.calls.length, 0);
});

test('④ 상태 확인 실패(정적 호스팅 404) → 스냅샷 폴백', async () => {
  const fetchImpl = async () => jsonResponse(404, { error: 'not found' });
  const out = await loadGenrankSnapshot({ staticSnapshot: STATIC_SNAPSHOT, fetchImpl, baseUrl: 'https://et993382-droid.github.io/galmanhande/' });
  assert.equal(out.live, false);
  assert.equal(out.attempted, false);
  assert.match(out.reason, /^live-unavailable:404/);
  assert.equal(out.snapshot, STATIC_SNAPSHOT);
  assert.equal(out.source.label, '스냅샷');
});

test('④ API 일부 카테고리 실패(500) → 주가 섞이지 않도록 전체 스냅샷 폴백', async () => {
  const responses = apiResponsesFromSnapshot(STATIC_SNAPSHOT);
  const fetchImpl = mockLiveFetch({ responses, failKeys: { 'places-cultural': true } });
  const out = await loadGenrankSnapshot({ staticSnapshot: STATIC_SNAPSHOT, fetchImpl, baseUrl: 'http://localhost:5173/' });

  assert.equal(out.live, false);
  assert.equal(out.attempted, true);
  assert.match(out.reason, /^api-error:places-cultural:500/);
  assert.equal(out.snapshot, STATIC_SNAPSHOT);
  assert.equal(out.source.kind, 'snapshot');
  assert.equal(out.source.label, '스냅샷');
  // 실패한 카테고리에서 멈추고 나머지는 부르지 않는다 (앞의 두 개 상태 + 실패 1건)
  assert.equal(fetchImpl.calls.length, 4);
  // 배지는 정적 스냅샷 기준 정확
  assert.deepEqual(genrankBadges(out.snapshot, place('gwangjang-market')).map((b) => b.rank), [rank('gwangjang-market', 'places-shopping')]);
});

test('④ 네트워크 오류 → 스냅샷 폴백', async () => {
  const responses = apiResponsesFromSnapshot(STATIC_SNAPSHOT);
  const fetchImpl = mockLiveFetch({ responses, throwOn: '__genrank/rankings/places-shopping' });
  const out = await loadGenrankSnapshot({ staticSnapshot: STATIC_SNAPSHOT, fetchImpl, baseUrl: 'http://localhost:5173/' });
  assert.equal(out.live, false);
  assert.equal(out.attempted, true);
  assert.match(out.reason, /^network:/);
  assert.equal(out.source.label, '스냅샷');
  assert.equal(genrankBadges(out.snapshot, place('myeongdong'))[0].rank, rank('myeongdong', 'places-shopping'));
});

test('④ API가 빈 순위/잘못된 JSON을 주면 스냅샷 폴백', async () => {
  const responses = apiResponsesFromSnapshot(STATIC_SNAPSHOT);
  responses['events-cultural'] = { ...responses['events-cultural'], rankings: [] };
  const out = await loadGenrankSnapshot({
    staticSnapshot: STATIC_SNAPSHOT,
    fetchImpl: mockLiveFetch({ responses }),
    baseUrl: 'http://localhost:5173/',
  });
  assert.equal(out.live, false);
  assert.equal(out.attempted, true);
  assert.match(out.reason, /^invalid-live-payload:/);
  assert.equal(out.snapshot, STATIC_SNAPSHOT);
});

test('④ 라이브 성공: API 순위(스왑 포함)로 배지가 다시 연결되고 출처 배지 "라이브 API"', async () => {
  // API 응답은 정적 스냅샷과 다른 주(새 순위): 명동↔광장시장 스왑 + 신규 1위 진입
  const myeongdongBefore = rank('myeongdong', 'places-shopping');
  const gwangjangBefore = rank('gwangjang-market', 'places-shopping');
  const apiSnapshot = insertNewTop(
    swapRanks(clone(SNAPSHOT), 'places-shopping', '명동', '광장시장'),
    'places-shopping',
    '신규-쇼핑몰',
    '신규 쇼핑몰',
  );
  // 위 스왑 뒤 신규 1위를 넣으면 명동 = 광장시장 이전 순위 + 1, 광장시장 = 명동 이전 순위 + 1, 신규 = 1
  const responses = apiResponsesFromSnapshot(apiSnapshot, { weekStart: '2026-12-27', previousWeek: '2026-12-20' });
  const fetchImpl = mockLiveFetch({ responses });

  const out = await loadGenrankSnapshot({
    staticSnapshot: STATIC_SNAPSHOT,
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
  assert.equal(out.snapshot.meta.editionUrlPattern, 'https://www.genrank.com/ko-kr/w/{measuredWeek}/c/{categoryKey}');
  // 상태 1 + 카테고리 5 = 6회 호출
  assert.equal(fetchImpl.calls.length, 1 + GENRANK_CATEGORIES.length);

  // 라이브 순위 기준 배지: 광장시장 = 명동 이전 순위 + 1, 명동 = 광장시장 이전 순위 + 1, 신규 쇼핑몰은 어떤 장소에도 안 붙음
  assert.deepEqual(genrankBadges(out.snapshot, place('gwangjang-market')).map((b) => [b.rank, b.name]), [
    [myeongdongBefore + 1, '광장시장'],
  ]);
  assert.deepEqual(genrankBadges(out.snapshot, place('myeongdong')).map((b) => [b.rank, b.name]), [
    [gwangjangBefore + 1, '명동'],
  ]);
  for (const p of Object.values(CATALOG.places)) {
    assert.ok(!genrankBadges(out.snapshot, p).some((b) => b.name === '신규 쇼핑몰'));
  }
  // 스냅샷(정적)과 라이브가 다를 때 라이브가 이긴다 — 코스 배지도 라이브 기준
  const res = buildResult({ snapshot: out.snapshot, catalog: CATALOG, departureId: 'sangdo', companionId: 'family', mode: 'both', age: 'young' });
  assert.equal(res.week, '2026-53');
  const gwangjang = res.ai.stops.find((s) => s.placeId === 'gwangjang-market');
  assert.equal(gwangjang.genrank[0].rank, myeongdongBefore + 1);
});

test('④ fresh=1 이면 캐시를 건너뛰는 쿼리를 붙인다', async () => {
  const responses = apiResponsesFromSnapshot(STATIC_SNAPSHOT);
  const fetchImpl = mockLiveFetch({ responses });
  await loadGenrankSnapshot({ staticSnapshot: STATIC_SNAPSHOT, fetchImpl, baseUrl: 'http://localhost:5173/', fresh: true });
  assert.ok(fetchImpl.calls.slice(1).every((u) => u.includes('fresh=1')));
});

test('④ 출처 정보: apiConnected/collectionMethod에 따라 라이브 API·스냅샷 라벨이 갈린다', () => {
  assert.equal(sourceInfo(STATIC_SNAPSHOT).label, '스냅샷');
  assert.equal(sourceInfo(STATIC_SNAPSHOT).kind, 'snapshot');
  // 저장된 스냅샷은 API로 받아온 라이브 스냅샷 (apiConnected:true, collectionMethod:'api')
  assert.equal(sourceInfo(SNAPSHOT).label, '라이브 API');
  assert.equal(sourceInfo(SNAPSHOT).kind, 'live');
  assert.equal(isLiveApiSnapshot(SNAPSHOT), true);
  const live = clone(STATIC_SNAPSHOT);
  live.meta.apiConnected = true;
  live.meta.collectionMethod = 'api';
  live.meta.collectedAtTime = '2026-12-28T06:55:00.000Z';
  assert.equal(sourceInfo(live).label, '라이브 API');
  assert.equal(sourceInfo(live).kind, 'live');
  // apiConnected만 true여도 collectionMethod가 api가 아니면 라이브라고 하지 않는다
  const half = clone(STATIC_SNAPSHOT);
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
  assert.equal(genrankBadges(snap, place('gwangjang-market'))[0].rank, rank('gwangjang-market', 'places-shopping'));
  // validateSnapshot이 문제를 보고한다
  const check = validateSnapshot(snap);
  assert.equal(check.ok, false);
  assert.ok(check.issues.some((i) => i.code === 'MISSING_PLACE_ID'));
});

test('⑤ 중복: 같은 카테고리에 같은 장소 ID가 두 번 나오면 가장 좋은 순위 하나만 배지로 쓴다', () => {
  const myeongdongRank = rank('myeongdong', 'places-shopping');
  const snap = clone(SNAPSHOT);
  const cat = snap.categories.find((c) => c.key === 'places-shopping');
  const dup = clone(cat.rankings.find((r) => r.slug === '명동'));
  dup.rank = 30;
  dup.name = '명동 (중복 행)';
  cat.rankings.push(dup);

  const { index, diagnostics } = indexRankings(snap);
  assert.equal(diagnostics.duplicatePlaceIds.length, 1);
  assert.equal(diagnostics.duplicatePlaceIds[0].keptRank, myeongdongRank);
  assert.equal(index.get('places-shopping').get('명동').rank, myeongdongRank);

  const badges = genrankBadges(snap, place('myeongdong'));
  assert.equal(badges.length, 1);
  assert.deepEqual(badges.map((b) => [b.rank, b.name]), [[myeongdongRank, '명동']]);
  assert.equal(validateSnapshot(snap).ok, false);
});

test('⑤ 중복: 카탈로그 장소에 같은 참조가 두 번 있어도 배지는 한 번만, placeId 없는 옛 rank 참조는 무시', () => {
  const myeongdongRank = rank('myeongdong', 'places-shopping');
  const dupRefPlace = {
    name: '테스트 장소',
    genrank: [
      { categoryKey: 'places-shopping', placeId: '명동' },
      { categoryKey: 'places-shopping', placeId: '명동' },
      { categoryKey: 'places-shopping', rank: 4 }, // 옛 rank 참조 — 추측해서 다른 장소를 붙이면 안 된다
    ],
  };
  const badges = genrankBadges(SNAPSHOT, dupRefPlace);
  assert.equal(badges.length, 1);
  assert.deepEqual(badges.map((b) => [b.placeId, b.rank, b.name]), [['명동', myeongdongRank, '명동']]);

  const check = validateCatalogReferences({ places: { test: dupRefPlace } });
  assert.equal(check.ok, false);
  assert.ok(check.issues.some((i) => i.code === 'REF_PLACE_ID_MISSING'));

  // 옛 rank만 있는 장소는 어떤 배지도 받지 않는다
  assert.deepEqual(genrankBadges(SNAPSHOT, { name: '옛 장소', genrank: [{ categoryKey: 'places-shopping', rank: 1 }] }), []);
});

test('⑤ 정규화: 퍼센트 인코딩 slug·대문자·NFC/NFD 차이, slug 없는 id 매칭을 같은 장소로 본다', () => {
  const myeongdongRank = rank('myeongdong', 'places-shopping');
  const gwangjangRank = rank('gwangjang-market', 'places-shopping');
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

  assert.deepEqual(genrankBadges(snap, place('myeongdong')).map((b) => [b.placeId, b.rank]), [['명동', myeongdongRank]]);
  assert.deepEqual(genrankBadges(snap, place('gwangjang-market')).map((b) => [b.placeId, b.rank]), [['광장시장', gwangjangRank]]);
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

/* ─────────────────────────────────────────────────────────────
 * ⑥ GenRank.com 링크 · 출처 표기 · editionUrlPattern (404 수정)
 * ───────────────────────────────────────────────────────────── */
test('⑥ editionUrlPattern: 주차 라벨(measuredWeek)을 쓰고 weekStart 날짜를 넣지 않는다', () => {
  // 저장된 스냅샷은 실제 API v2 응답으로 만든 라이브 스냅샷
  assert.equal(SNAPSHOT.meta.apiConnected, true);
  assert.equal(SNAPSHOT.meta.collectionMethod, 'api');
  assert.equal(SNAPSHOT.meta.measuredWeek, measureWeekLabel(SNAPSHOT.meta.weekStart));
  assert.equal(SNAPSHOT.meta.editionUrlPattern, 'https://www.genrank.com/ko-kr/w/{measuredWeek}/c/{categoryKey}');
  assert.ok(!SNAPSHOT.meta.editionUrlPattern.includes('{weekStart}'));
  assert.equal(SNAPSHOT.meta.entityUrlPattern, 'https://www.genrank.com/ko-kr/e/{slug}');

  // 패턴에 measuredWeek를 넣으면 실제 영구 주소가 된다 (weekStart 날짜를 넣으면 404가 나는 주소)
  const resolved = SNAPSHOT.meta.editionUrlPattern
    .replace('{measuredWeek}', SNAPSHOT.meta.measuredWeek)
    .replace('{categoryKey}', 'places-travel-attractions');
  assert.equal(resolved, 'https://www.genrank.com/ko-kr/w/2026-53/c/places-travel-attractions');
  const broken = SNAPSHOT.meta.editionUrlPattern
    .replace('{measuredWeek}', SNAPSHOT.meta.weekStart)
    .replace('{categoryKey}', 'places-travel-attractions');
  assert.equal(broken, 'https://www.genrank.com/ko-kr/w/2026-12-27/c/places-travel-attractions');
  assert.notEqual(resolved, broken);

  for (const cat of GENRANK_CATEGORIES) {
    const url = editionUrlFor(SNAPSHOT, cat.key);
    assert.equal(url, editionUrl(SNAPSHOT.meta.measuredWeek, cat.key));
    assert.match(url, /^https:\/\/www\.genrank\.com\/ko-kr\/w\/\d{4}-\d{2}\/c\/[a-z-]+$/);
    assert.ok(!url.includes(SNAPSHOT.meta.weekStart), `${cat.key}: url에 weekStart 날짜가 들어감`);
    assert.equal(url, SNAPSHOT.meta.editionUrlPattern.replace('{measuredWeek}', SNAPSHOT.meta.measuredWeek).replace('{categoryKey}', cat.key));
  }

  // API로 새 스냅샷을 만들 때도 editionUrlPattern이 measuredWeek 패턴으로 들어간다
  const responses = GENRANK_CATEGORIES.map((cat) => ({
    key: cat.key,
    data: apiResponseFromSnapshot(SNAPSHOT, cat.key, { weekStart: '2026-12-27', previousWeek: '2026-12-20' }),
  }));
  const built = buildSnapshotFromRankings(responses, { collectedAtTime: '2026-12-28T00:00:00.000Z' });
  assert.equal(built.meta.editionUrlPattern, SNAPSHOT.meta.editionUrlPattern);
  assert.ok(!built.meta.editionUrlPattern.includes('{weekStart}'));
  assert.equal(built.meta.measuredWeek, '2026-53');
  assert.equal(editionUrlFor(built, 'events-cultural'), 'https://www.genrank.com/ko-kr/w/2026-53/c/events-cultural');
  // measuredWeek가 없는 옛 스냅샷은 weekStart로 주차 라벨을 계산해 같은 형식의 주소를 만든다
  const legacy = clone(STATIC_SNAPSHOT);
  delete legacy.meta.measuredWeek;
  assert.equal(editionUrlFor(legacy, 'places-shopping'), 'https://www.genrank.com/ko-kr/w/2026-53/c/places-shopping');
});

test('⑥ 카테고리 에디션 링크·장소(브랜드) 링크 형식', () => {
  assert.equal(editionUrl('2026-53', 'places-shopping'), 'https://www.genrank.com/ko-kr/w/2026-53/c/places-shopping');
  assert.equal(editionUrl('2026-53', ''), null);
  assert.equal(editionUrl('', 'places-shopping'), null);
  assert.equal(editionUrl(null, null), null);
  assert.equal(editionUrlFor({ meta: {} }, 'places-shopping'), null);

  assert.equal(entityUrl('명동'), 'https://www.genrank.com/ko-kr/e/%EB%AA%85%EB%8F%99');
  assert.equal(entityUrl('ddp'), 'https://www.genrank.com/ko-kr/e/ddp');
  assert.equal(entityUrl('n서울타워'), 'https://www.genrank.com/ko-kr/e/n%EC%84%9C%EC%9A%B8%ED%83%80%EC%9B%8C');
  assert.equal(entityUrl('  '), null);
  assert.equal(entityUrl(null), null);

  // 카탈로그에 GenRank 참조가 있는 장소만 브랜드 페이지 slug(genrankSlug)를 갖는다 (순위권 밖이어도 유지)
  const res = buildResult({ snapshot: SNAPSHOT, catalog: CATALOG, departureId: 'sangdo', companionId: 'family', mode: 'both', age: 'young' });
  assert.equal(res.error, null);
  for (const stop of [...res.route.stops, ...res.ai.stops]) {
    const refs = CATALOG.places[stop.placeId]?.genrank ?? [];
    if (refs.length) {
      assert.ok(stop.genrankSlug, `${stop.name}: genrankSlug 없음`);
      assert.equal(stop.genrankSlug, normalizePlaceId(refs[0].placeId));
      assert.match(entityUrl(stop.genrankSlug), /^https:\/\/www\.genrank\.com\/ko-kr\/e\/.+/);
    } else {
      assert.equal(stop.genrankSlug, null, `${stop.name}: GenRank 참조가 없는데 slug가 있음`);
    }
  }
  // 순위권 밖으로 빠진 장소도 브랜드 페이지 링크는 남는다 (예: 덕수궁 돌담길은 top 50 밖)
  const deok = buildResult({ snapshot: SNAPSHOT, catalog: CATALOG, departureId: 'seoul', companionId: 'family', mode: 'ai', age: 'toddler' });
  const deokStop = deok.ai.stops.find((s) => s.placeId === 'deoksugung-wall');
  assert.ok(deokStop, '덕수궁 돌담길 스톱이 없음');
  assert.equal(deokStop.genrankSlug, '덕수궁-돌담길');
  assert.equal(entityUrl(deokStop.genrankSlug), 'https://www.genrank.com/ko-kr/e/%EB%8D%95%EC%88%98%EA%B6%81-%EB%8F%8C%EB%8B%B4%EA%B8%B8');
});

test('⑥ 출처 표기: 모바일 첫 화면 스트립 + 클릭 가능한 GenRank 링크 + 새 창 속성', () => {
  // index.html: 조건 바 바로 아래(지도·패널 앞)에 출처 스트립이 있다 → 모바일 첫 화면(390×844) 안에 들어온다
  const condIdx = INDEX_HTML.indexOf('<div class="cond-bar"');
  const stripIdx = INDEX_HTML.indexOf('id="source-strip"');
  const mapIdx = INDEX_HTML.indexOf('<main class="map-pane"');
  const panelIdx = INDEX_HTML.indexOf('<aside class="panel"');
  assert.ok(condIdx > 0 && stripIdx > condIdx && mapIdx > stripIdx && panelIdx > stripIdx, '스트립 위치');
  assert.match(INDEX_HTML, /<p class="source-strip" id="source-strip"/);
  assert.match(
    INDEX_HTML,
    /<a id="source-link" href="https:\/\/www\.genrank\.com\/ko-kr\/w\/2026-53\/c\/places-travel-attractions" target="_blank" rel="noopener noreferrer"/,
  );
  assert.match(INDEX_HTML, /출처: <a id="source-link"[\s\S]*?>GenRank\.com<\/a>/);
  assert.match(INDEX_HTML, /<span id="source-strip-week">측정 주 2026-53<\/span>/);
  // 이전 하단 출처 줄도 남아 있다
  assert.match(INDEX_HTML, /<span id="foot-week">측정 주: 2026-53<\/span> · 출처: GenRank\.com/);
  // 상단 출처 배지 기본값도 라이브 API
  assert.match(INDEX_HTML, /id="api-badge"\s+data-source="live"/);

  // main.js: 카테고리 배지 → 에디션 주소, 장소 카드 → 브랜드 주소, 모두 새 창 + noopener noreferrer
  assert.match(MAIN_JS, /editionUrl\(week, g\.categoryKey\)/);
  assert.match(MAIN_JS, /entityUrl\(stop\.genrankSlug/);
  assert.match(MAIN_JS, /class="badge-rank" href="\$\{escapeHtml\(href\)\}" target="_blank" rel="noopener noreferrer"/);
  assert.match(MAIN_JS, /href="\$\{escapeHtml\(brandHref\)\}" target="_blank" rel="noopener noreferrer">GenRank\.com<\/a>/);
  assert.match(MAIN_JS, /source-strip-week/);
  assert.match(MAIN_JS, /source-link/);
  // 데이터 안내에 카테고리 에디션 링크 목록
  assert.match(MAIN_JS, /editionUrl\(week, c\.key\)/);

  // map.js: 지도 핀 팝업의 카테고리 배지·브랜드 링크도 클릭 가능
  assert.match(MAP_JS, /editionUrl\(week, g\.categoryKey\)/);
  assert.match(MAP_JS, /entityUrl\(stop\.genrankSlug/);
  assert.match(MAP_JS, /class="g-pop-gr" href="\$\{escapeHtml\(href\)\}" target="_blank" rel="noopener noreferrer"/);
  assert.match(MAP_JS, /href="\$\{escapeHtml\(brandHref\)\}" target="_blank" rel="noopener noreferrer">GenRank\.com<\/a>/);
  // editionUrlPattern 404 패턴이 코드·문서에 남아 있지 않다
  assert.ok(!MAIN_JS.includes('/w/{weekStart}/'));
  assert.ok(!MAP_JS.includes('/w/{weekStart}/'));
});
