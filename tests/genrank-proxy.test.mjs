// Vite 라이브 프록시(/__genrank/*)와 `npm run fetch:genrank` 스크립트 테스트
// 실행: npm run test:unit

import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { createGenrankProxyHandler } from '../scripts/genrank-live-proxy.mjs';
import { GENRANK_CATEGORIES } from '../src/lib/genrank.js';
import { diffCatalogBadges, diffSnapshots } from '../scripts/fetch-genrank.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const SNAPSHOT = JSON.parse(readFileSync(join(root, 'src/data/genrank-snapshot.json'), 'utf8'));
const CATALOG = JSON.parse(readFileSync(join(root, 'src/data/catalog.json'), 'utf8'));
const clone = (v) => JSON.parse(JSON.stringify(v));

function apiBody(snapshot, key, weekStart = '2026-12-20') {
  const cat = snapshot.categories.find((c) => c.key === key);
  return {
    category: { key: cat.key, name_ko: cat.name },
    week_start: weekStart,
    previous_week: '2026-12-13',
    methodology_version: 'v7.2',
    total: cat.rankings.length,
    rankings: cat.rankings.map((r) => ({
      id: `entity-${r.slug}`,
      slug: r.slug,
      name: r.name,
      rank: r.rank,
      score: r.score,
      previous_rank: null,
    })),
  };
}

function makeReq(url, method = 'GET') {
  return { url, method };
}
function makeRes() {
  const res = {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(k, v) {
      this.headers[k.toLowerCase()] = v;
    },
    end(text) {
      this.body = text ? JSON.parse(text) : null;
    },
  };
  return res;
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 10));

/* ── 프록시 ─────────────────────────────────────────────── */
test('프록시: 키가 없으면 status는 available:false(no-key), rankings는 503 NO_KEY', async () => {
  const handler = createGenrankProxyHandler({ key: '' });

  const res1 = makeRes();
  await handler(makeReq('/__genrank/status'), res1);
  assert.equal(res1.statusCode, 200);
  assert.equal(res1.body.available, false);
  assert.equal(res1.body.reason, 'no-key');
  assert.ok(!JSON.stringify(res1.body).includes('grk_'));

  const res2 = makeRes();
  await handler(makeReq('/__genrank/rankings/places-shopping'), res2);
  assert.equal(res2.statusCode, 503);
  assert.equal(res2.body.code, 'NO_KEY');
});

test('프록시: 형식이 틀린 키는 invalid-key-format으로 알린다', async () => {
  const handler = createGenrankProxyHandler({ key: 'not-a-genrank-key' });
  const res = makeRes();
  await handler(makeReq('/__genrank/status'), res);
  assert.equal(res.body.available, false);
  assert.equal(res.body.reason, 'invalid-key-format');
});

test('프록시: 허용 목록 밖 카테고리·경로는 거절하고, 일반 경로는 next로 넘긴다', async () => {
  const handler = createGenrankProxyHandler({ key: 'grk_test_key' });
  const res1 = makeRes();
  await handler(makeReq('/__genrank/rankings/../../entities/secret'), res1);
  assert.equal(res1.statusCode, 404);

  const res2 = makeRes();
  await handler(makeReq('/__genrank/rankings/unknown-category'), res2);
  assert.equal(res2.statusCode, 404);
  assert.equal(res2.body.code, 'UNKNOWN_CATEGORY');

  let passed = false;
  await handler(makeReq('/src/main.js'), makeRes(), () => {
    passed = true;
  });
  assert.equal(passed, true);
});

test('프록시: 성공 응답은 5분 캐시(MISS→HIT), fresh=1은 캐시를 건너뛰고, 키는 응답에 나오지 않는다', async () => {
  let upstreamCalls = 0;
  let authSeen = null;
  const fetchImpl = async (url, opts) => {
    upstreamCalls += 1;
    authSeen = opts.headers.Authorization;
    assert.match(String(url), /\/api\/v2\/categories\/places-shopping\/rankings\?language=ko&limit=50$/);
    return {
      ok: true,
      status: 200,
      headers: { get: () => null },
      text: async () => JSON.stringify(apiBody(SNAPSHOT, 'places-shopping')),
    };
  };
  let t = 1_000;
  const handler = createGenrankProxyHandler({ key: 'grk_secret_value', fetchImpl, now: () => t });

  const r1 = makeRes();
  await handler(makeReq('/__genrank/rankings/places-shopping'), r1);
  assert.equal(r1.statusCode, 200);
  assert.equal(r1.headers['x-genrank-proxy-cache'], 'MISS');
  assert.equal(
    r1.body.rankings[0].slug,
    SNAPSHOT.categories.find((c) => c.key === 'places-shopping').rankings[0].slug,
  );
  assert.equal(authSeen, 'Bearer grk_secret_value');
  assert.ok(!JSON.stringify(r1.body).includes('grk_secret_value'));

  // 캐시 안에서 두 번째 호출은 업스트림을 부르지 않는다
  t += 60_000;
  const r2 = makeRes();
  await handler(makeReq('/__genrank/rankings/places-shopping'), r2);
  assert.equal(r2.headers['x-genrank-proxy-cache'], 'HIT');
  assert.equal(upstreamCalls, 1);

  // fresh=1 이면 다시 부른다
  const r3 = makeRes();
  await handler(makeReq('/__genrank/rankings/places-shopping?fresh=1'), r3);
  assert.equal(r3.headers['x-genrank-proxy-cache'], 'MISS');
  assert.equal(upstreamCalls, 2);

  // 5분이 지나면 다시 부른다
  t += 5 * 60_000 + 1;
  const r4 = makeRes();
  await handler(makeReq('/__genrank/rankings/places-shopping'), r4);
  assert.equal(r4.headers['x-genrank-proxy-cache'], 'MISS');
  assert.equal(upstreamCalls, 3);
});

test('프록시: 업스트림 429는 Retry-After와 코드를 전달하고 캐시하지 않는다', async () => {
  const fetchImpl = async () => ({
    ok: false,
    status: 429,
    headers: { get: (name) => (name.toLowerCase() === 'retry-after' ? '23' : null) },
    text: async () => JSON.stringify({ error: 'Too many requests', code: 'RATE_LIMITED' }),
  });
  const handler = createGenrankProxyHandler({ key: 'grk_test', fetchImpl });
  const res = makeRes();
  await handler(makeReq('/__genrank/rankings/places-cultural'), res);
  assert.equal(res.statusCode, 429);
  assert.equal(res.body.code, 'RATE_LIMITED');
  assert.equal(res.headers['retry-after'], '23');
  // 키가 에러 본문에 섞이지 않는다
  assert.ok(!JSON.stringify(res.body).includes('grk_test'));
});

test('프록시: 업스트림 연결 실패는 502 UPSTREAM_UNREACHABLE', async () => {
  const fetchImpl = async () => {
    throw new Error('connect ECONNREFUSED');
  };
  const handler = createGenrankProxyHandler({ key: 'grk_test', fetchImpl });
  const res = makeRes();
  await handler(makeReq('/__genrank/rankings/events-cultural'), res);
  assert.equal(res.statusCode, 502);
  assert.equal(res.body.code, 'UPSTREAM_UNREACHABLE');
});

/* ── 스냅샷 비교 도우미 ───────────────────────────────────── */
test('diffSnapshots/diffCatalogBadges: 스왑·신규·이탈을 장소 ID 기준으로 요약한다', () => {
  const prev = clone(SNAPSHOT);
  const next = clone(SNAPSHOT);
  const rankOf = (snap, categoryKey, slug) =>
    snap.categories.find((c) => c.key === categoryKey).rankings.find((r) => r.slug === slug).rank;
  const myeongdong = rankOf(SNAPSHOT, 'places-shopping', '명동');
  const gwangjang = rankOf(SNAPSHOT, 'places-shopping', '광장시장');
  const forest = rankOf(SNAPSHOT, 'places-travel-attractions', '서울숲');
  // 명동 ↔ 광장시장 스왑
  const shopping = next.categories.find((c) => c.key === 'places-shopping');
  const a = shopping.rankings.find((r) => r.slug === '명동');
  const b = shopping.rankings.find((r) => r.slug === '광장시장');
  [a.rank, b.rank] = [b.rank, a.rank];
  // 관광 명소: 서울숲 이탈
  const travel = next.categories.find((c) => c.key === 'places-travel-attractions');
  travel.rankings = travel.rankings.filter((r) => r.slug !== '서울숲');

  const diff = diffSnapshots(prev, next);
  assert.ok(diff.moved.some((m) => m.name === '명동' && m.from === myeongdong && m.to === gwangjang));
  assert.ok(diff.moved.some((m) => m.name === '광장시장' && m.from === gwangjang && m.to === myeongdong));
  assert.ok(diff.dropped.some((d) => d.name === '서울숲' && d.from === forest));

  const changes = diffCatalogBadges(prev, next, CATALOG);
  assert.ok(changes.some((c) => c.place === '명동' && c.kind === 'moved' && c.before === myeongdong && c.after === gwangjang));
  assert.ok(changes.some((c) => c.place === '광장시장' && c.kind === 'moved' && c.before === gwangjang && c.after === myeongdong));
  assert.ok(changes.some((c) => c.place === '서울숲' && c.kind === 'dropped' && c.after === null));
});

/* ── `npm run fetch:genrank -- --dry-run` 를 모의 GenRank 서버로 끝까지 실행 ── */
function startMockGenrankServer({ apiSnapshot, status = 200, errorBody = null } = {}) {
  const requests = [];
  const server = createServer((req, res) => {
    requests.push({ url: req.url, auth: req.headers.authorization });
    const m = /^\/api\/v2\/categories\/([^/]+)\/rankings\?language=ko&limit=50$/.exec(req.url);
    if (status !== 200) {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(errorBody ?? { error: 'boom', code: 'INTERNAL_ERROR' }));
      return;
    }
    if (!m || !apiSnapshot.categories.some((c) => c.key === decodeURIComponent(m[1]))) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'not found', code: 'NOT_FOUND' }));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(apiBody(apiSnapshot, decodeURIComponent(m[1]), '2026-12-27')));
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, port: server.address().port, requests });
    });
  });
}

function runFetchScript(env) {
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      ['scripts/fetch-genrank.mjs', '--dry-run', '--delay=0'],
      { cwd: root, env: { ...process.env, ...env }, timeout: 20000 },
      (error, stdout, stderr) => resolve({ code: error?.code ?? 0, stdout, stderr }),
    );
  });
}

test('fetch:genrank --dry-run: 모의 GenRank API로 순위를 받아 변경 요약을 출력하고 스냅샷 파일은 그대로 둔다', async () => {
  const beforeFile = readFileSync(join(root, 'src/data/genrank-snapshot.json'), 'utf8');
  const apiSnapshot = clone(SNAPSHOT);
  // 새 주: 관광 명소 1위와 국립중앙박물관의 순위를 맞바꾼다
  const travel = apiSnapshot.categories.find((c) => c.key === 'places-travel-attractions');
  const t1 = travel.rankings.find((r) => r.slug === 'n서울타워');
  const t2 = travel.rankings.find((r) => r.slug === '국립중앙박물관');
  const towerBefore = t1.rank;
  const museumBefore = t2.rank;
  [t1.rank, t2.rank] = [t2.rank, t1.rank];

  const { server, port, requests } = await startMockGenrankServer({ apiSnapshot });
  try {
    const out = await runFetchScript({
      GENRANK_API_KEY: 'grk_test_key_never_printed',
      GENRANK_API_BASE: `http://127.0.0.1:${port}`,
    });
    assert.equal(out.code, 0, out.stderr);
    assert.equal(requests.length, GENRANK_CATEGORIES.length);
    assert.ok(requests.every((r) => r.auth === 'Bearer grk_test_key_never_printed'));
    assert.match(out.stdout, /출처: 라이브 API · 측정 주 2026-53/);
    assert.match(out.stdout, /순위 변동: 이동 2건/);
    assert.match(out.stdout, new RegExp(`N서울타워: ${towerBefore}위 → ${museumBefore}위`));
    assert.match(out.stdout, new RegExp(`국립중앙박물관: ${museumBefore}위 → ${towerBefore}위`));
    assert.match(out.stdout, /장소 배지 변동 2건/);
    assert.match(out.stdout, /n서울타워|N서울타워/);
    assert.match(out.stdout, /\[dry-run\]/);
    assert.ok(!out.stdout.includes('grk_test_key_never_printed'));
    assert.ok(!out.stderr.includes('grk_test_key_never_printed'));
    // dry-run 은 파일을 쓰지 않는다
    assert.equal(readFileSync(join(root, 'src/data/genrank-snapshot.json'), 'utf8'), beforeFile);
  } finally {
    server.close();
  }
});

test('fetch:genrank: API 오류(401)면 0이 아닌 코드로 끝나고 스냅샷을 바꾸지 않는다', async () => {
  const beforeFile = readFileSync(join(root, 'src/data/genrank-snapshot.json'), 'utf8');
  const { server, port } = await startMockGenrankServer({
    status: 401,
    errorBody: { error: 'Unknown key', code: 'UNAUTHORIZED' },
  });
  try {
    const out = await runFetchScript({ GENRANK_API_KEY: 'grk_bad', GENRANK_API_BASE: `http://127.0.0.1:${port}` });
    assert.notEqual(out.code, 0);
    assert.match(out.stderr, /HTTP 401/);
    assert.match(out.stderr, /스냅샷은 변경하지 않았습니다/);
    assert.equal(readFileSync(join(root, 'src/data/genrank-snapshot.json'), 'utf8'), beforeFile);
  } finally {
    server.close();
  }
});

test('fetch:genrank: 키가 없으면 안내와 함께 0이 아닌 코드로 끝난다', async () => {
  const out = await new Promise((resolve) => {
    execFile(
      process.execPath,
      ['scripts/fetch-genrank.mjs', '--dry-run'],
      { cwd: root, env: { ...process.env, GENRANK_API_KEY: '' }, timeout: 15000 },
      (error, stdout, stderr) => resolve({ code: error?.code ?? 0, stdout, stderr }),
    );
  });
  assert.notEqual(out.code, 0);
  assert.match(out.stderr, /GENRANK_API_KEY 가 없습니다/);
});
