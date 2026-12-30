// v6 회귀 테스트 — 「지금 가면 손해?」 역전 판정기
// ① 판정 계산(인기 1위 vs 내 동네 10분컷 대안) ② 공유·복사 문구 ③ 저장(북마크) 기능
// ④ 오류·빈 결과 처리 ⑤ 첫 화면·SSG 구조(판정기 → 지도 → 대조표·실측 숫자) ⑥ 스크린샷 3장 · README 갱신
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, extname } from 'node:path';
import {
  buildVerdict,
  findPopularTop,
  findLocalAlternative,
  verdictKeyOf,
  verdictShareText,
  verdictSavedEntry,
  upsertSavedVerdict,
  removeSavedVerdict,
  parseSavedVerdicts,
  renderVerdictHtml,
  renderVerdictErrorHtml,
  renderVerdictQuickHtml,
  renderSavedVerdictsHtml,
  verdictDirectionLinks,
  TEN_MINUTE_CUT,
  VERDICT_STORAGE_KEY,
} from '../src/lib/verdict.js';
import { entityUrl } from '../src/lib/genrank.js';
import { normalizeCustom, resolveCustomDeparture } from '../src/lib/departure.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const docs = join(root, 'docs');
const snapshot = JSON.parse(readFileSync(join(root, 'src/data/genrank-snapshot.json'), 'utf8'));
const catalog = JSON.parse(readFileSync(join(root, 'src/data/catalog.json'), 'utf8'));
const indexShell = readFileSync(join(root, 'index.html'), 'utf8');
const home = readFileSync(join(docs, 'index.html'), 'utf8');
const mainJs = readFileSync(join(root, 'src/main.js'), 'utf8');
const css = readFileSync(join(root, 'src/styles.css'), 'utf8');
const readme = readFileSync(join(root, 'README.md'), 'utf8');
const verdictJs = readFileSync(join(root, 'src/lib/verdict.js'), 'utf8');

const YOUNG = { profileKey: 'family:young', profileLabel: '아이랑 · 유치·초등저 (5~9세)' };
const depById = (id) => catalog.departures.find((d) => d.id === id);

function walk(dir, filter = () => true) {
  const out = [];
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === '.git') continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...walk(full, filter));
    else if (filter(full)) out.push(full);
  }
  return out;
}

/* ── 1. 판정 계산 ─────────────────────────────── */
test('판정 ①: 인기 1위 = GenRank 관광 명소 1위 N서울타워 (실측 rank·score·previousRank·slug·원문 링크)', () => {
  const top = findPopularTop({ snapshot, catalog });
  assert.equal(top.name, 'N서울타워');
  assert.equal(top.categoryKey, 'places-travel-attractions');
  assert.equal(top.categoryShort, '관광 명소');
  assert.equal(top.rank, 1);
  assert.equal(top.isTop1, true);
  assert.equal(top.tag, '인기 1위');
  assert.equal(top.rankLabel, 'GenRank 관광 명소 1위');
  assert.equal(top.score, 116.1471);
  assert.equal(top.previousRank, 1);
  assert.equal(top.slug, 'n서울타워');
  assert.equal(top.entityHref, entityUrl('n서울타워'));
  assert.equal(
    top.editionHref,
    'https://www.genrank.com/ko-kr/w/2026-53/c/places-travel-attractions',
  );
  assert.equal(top.placeId, 'nseoultower');
  assert.equal(top.week, '2026-53');
  // 스냅샷 응답 그대로 — 다른 카테고리 1위가 아니라 관광 명소 1위를 먼저 본다
  assert.ok(top.entityHref.includes('genrank.com/ko-kr/e/'));
});

test('판정 ②: 상도동·아이랑·유치·초등저 — 인기 1위 왕복 56분 vs 동네 10분컷 사육신역사공원 왕복 18분 = 38분 손해', () => {
  const v = buildVerdict({ snapshot, catalog, departure: depById('sangdo'), ...YOUNG });
  assert.equal(v.available, true);
  assert.equal(v.verdict, 'loss');
  assert.equal(v.verdictLabel, '손해');
  assert.equal(v.answerTag, '손해 판정');
  assert.equal(v.answerText, '왕복 38분 손해');
  assert.equal(v.savedMinutes, 38);
  assert.equal(v.week, '2026-53');
  // 인기 1위 쪽 — 편도 28분(대중교통 추정) → 왕복 56분
  assert.equal(v.popular.name, 'N서울타워');
  assert.equal(v.popular.oneWayMinutes, 28);
  assert.equal(v.popular.roundTripMinutes, 56);
  assert.equal(v.popular.km, 8.5);
  assert.equal(v.popular.changeLabel, '지난주 1위 유지');
  // 내 동네 대안 — 편도 9분(10분 이내) → 왕복 18분
  assert.equal(v.local.name, '사육신역사공원');
  assert.equal(v.local.oneWayMinutes, 9);
  assert.equal(v.local.roundTripMinutes, 18);
  assert.equal(v.local.isTenMinuteCut, true);
  assert.equal(v.local.tag, '내 동네 10분컷 대안');
  assert.equal(v.local.zoneName, '상도동');
  assert.equal(TEN_MINUTE_CUT, 10);
  // 손해 = 인기 1위 왕복 − 대안 왕복
  assert.equal(v.savedMinutes, v.popular.roundTripMinutes - v.local.roundTripMinutes);
  assert.equal(v.savedKm, 14.4);
});

test('판정 ③: 대표 출발지 6곳 실측값 — 서울역 16 · 강남역 36 · 홍대입구 46 · 판교역 150 · 수원역 218분 손해', () => {
  const expected = [
    ['sangdo', 'N서울타워', 56, '사육신역사공원', 18, 38, '내 동네 10분컷 대안'],
    ['seoul', 'N서울타워', 22, '서울로7017', 6, 16, '내 동네 10분컷 대안'],
    ['gangnam', 'N서울타워', 62, '서래마을', 26, 36, '내 동네 가까운 대안'],
    ['hongdae', 'N서울타워', 52, '경의선 숲길', 6, 46, '내 동네 10분컷 대안'],
    ['pangyo', 'N서울타워', 156, '현대백화점 판교점', 6, 150, '내 동네 10분컷 대안'],
    ['suwon', 'N서울타워', 236, '수원 통닭거리', 18, 218, '내 동네 10분컷 대안'],
  ];
  for (const [depId, popName, popRt, localName, localRt, saved, localTag] of expected) {
    const v = buildVerdict({ snapshot, catalog, departure: depById(depId), ...YOUNG });
    assert.equal(v.available, true, depId);
    assert.equal(v.popular.name, popName, depId);
    assert.equal(v.popular.roundTripMinutes, popRt, depId);
    assert.equal(v.local.name, localName, depId);
    assert.equal(v.local.roundTripMinutes, localRt, depId);
    assert.equal(v.savedMinutes, saved, depId);
    assert.equal(v.verdict, 'loss', depId);
    assert.equal(v.local.tag, localTag, depId);
    // 10분컷 라벨은 실제 편도 10분 이내일 때만 붙는다
    assert.equal(v.local.isTenMinuteCut, v.local.oneWayMinutes <= TEN_MINUTE_CUT, depId);
    assert.equal(localTag === '내 동네 10분컷 대안', v.local.isTenMinuteCut, depId);
  }
});

test('판정 ④: 프로필(동행·연령)이 바뀌면 대안이 바뀐다 — 상도동 커플/초등고+ 노량진 수산시장 20분 → 36분 손해', () => {
  const couple = buildVerdict({ snapshot, catalog, departure: depById('sangdo'), profileKey: 'couple', profileLabel: '커플' });
  assert.equal(couple.local.name, '노량진 수산시장');
  assert.equal(couple.local.oneWayMinutes, 10);
  assert.equal(couple.local.roundTripMinutes, 20);
  assert.equal(couple.savedMinutes, 36);
  const older = buildVerdict({
    snapshot,
    catalog,
    departure: depById('sangdo'),
    profileKey: 'family:older',
    profileLabel: '아이랑 · 초등고+ (10세+)',
  });
  assert.equal(older.local.name, '노량진 수산시장');
  assert.equal(older.savedMinutes, 36);
  // 홍대입구 커플은 홍대(3분) → 왕복 6분, 46분 손해
  const hongdaeCouple = buildVerdict({ snapshot, catalog, departure: depById('hongdae'), profileKey: 'couple' });
  assert.equal(hongdaeCouple.local.name, '홍대');
  assert.equal(hongdaeCouple.savedMinutes, 46);
});

test('판정 ⑤: 스냅샷이 바뀌면 판정도 다시 계산된다 — 측정 주·1위 교체·카탈로그 밖 1위 폴백', () => {
  // 측정 주가 바뀌면 그대로 새 주차를 쓴다
  const nextWeek = JSON.parse(JSON.stringify(snapshot));
  nextWeek.meta.measuredWeek = '2026-54';
  const vNext = buildVerdict({ snapshot: nextWeek, catalog, departure: depById('sangdo'), ...YOUNG });
  assert.equal(vNext.week, '2026-54');
  assert.ok(verdictShareText(vNext, { url: 'https://x' }).includes('측정 주 2026-54'));

  // 관광 명소 1위가 카탈로그에 없는 장소(에펠탑)면 → 지어내지 않고 다음 카테고리 1위(국립중앙박물관)로 간다
  const swapped = JSON.parse(JSON.stringify(snapshot));
  const travel = swapped.categories.find((c) => c.key === 'places-travel-attractions');
  travel.rankings[0] = { rank: 1, name: '에펠탑', score: 130.5, slug: '에펠탑', id: 'x', previousRank: 2 };
  const vSwap = buildVerdict({ snapshot: swapped, catalog, departure: depById('sangdo'), ...YOUNG });
  assert.equal(vSwap.available, true);
  assert.equal(vSwap.popular.categoryKey, 'places-cultural');
  assert.equal(vSwap.popular.name, '국립중앙박물관');
  assert.equal(vSwap.popular.rank, 1);
  assert.equal(vSwap.popular.isTop1, true);

  // 스냅샷에 카테고리가 없으면 판정 불가(NO_POPULAR)로 정직하게 돌려준다
  const vNone = buildVerdict({ snapshot: { categories: [] }, catalog, departure: depById('sangdo'), ...YOUNG });
  assert.equal(vNone.available, false);
  assert.equal(vNone.reason, 'NO_POPULAR');
});

test('판정 ⑥: 직접 고른 출발지(검색·GPS)·대안 없음 — 커스텀 좌표도 실시간 계산, 대안이 없으면 NO_LOCAL', () => {
  // 상도동역 근처(권역 안) 커스텀 출발지
  const custom = normalizeCustom({ lat: 37.5045, lng: 126.9472, label: '상도역' });
  const resolved = resolveCustomDeparture(catalog, custom);
  assert.equal(resolved.outOfRange, false);
  const v = buildVerdict({ snapshot, catalog, departure: resolved.departure, ...YOUNG });
  assert.equal(v.available, true);
  assert.equal(v.departure.name, '상도역');
  assert.equal(v.departure.custom, true);
  assert.ok(v.popular.roundTripMinutes > 0);
  assert.ok(v.local.roundTripMinutes > 0);
  assert.equal(v.savedMinutes, v.popular.roundTripMinutes - v.local.roundTripMinutes);
  // 방향 링크는 선택한 출발 좌표로 만든다
  const links = verdictDirectionLinks(resolved.departure, v.popular);
  assert.ok(links.naver.includes('map.naver.com/p/directions/'));
  assert.ok(links.naver.includes(`${resolved.departure.lng},${resolved.departure.lat}`));
  assert.ok(links.kakao.includes('map.kakao.com/link/from/'));
  assert.ok(links.google.includes('travelmode=transit'));

  // 카탈로그에 장소가 하나도 없는 극단 카탈로그 → 대안 없음(NO_LOCAL)
  const vNoLocal = buildVerdict({
    snapshot,
    catalog: { ...catalog, places: { nseoultower: catalog.places.nseoultower } },
    departure: depById('sangdo'),
    ...YOUNG,
  });
  assert.equal(vNoLocal.available, false);
  assert.equal(vNoLocal.reason, 'NO_LOCAL');
  assert.equal(vNoLocal.popular.name, 'N서울타워');
  assert.equal(vNoLocal.popular.roundTripMinutes, 56);
  // 출발지 좌표가 없으면 NO_DEPARTURE
  const vNoDep = buildVerdict({ snapshot, catalog, departure: null, ...YOUNG });
  assert.equal(vNoDep.available, false);
  assert.equal(vNoDep.reason, 'NO_DEPARTURE');
});

test('판정 ⑦: findLocalAlternative — 10분컷 우선·프로필 적합도·권역 밖 커스텀 폴백', () => {
  const sangdo = depById('sangdo');
  const local = findLocalAlternative({ catalog, departure: sangdo, profileKey: 'family:young', excludePlaceId: 'nseoultower' });
  assert.equal(local.name, '사육신역사공원');
  assert.equal(local.basis, 'ten-minute');
  assert.ok(local.oneWayMinutes <= 10);
  // 인기 1위 장소(N서울타워)는 대안에서 제외된다
  const seoul = findLocalAlternative({ catalog, departure: depById('seoul'), profileKey: 'family:young', excludePlaceId: 'nseoultower' });
  assert.notEqual(seoul.placeId, 'nseoultower');
  // 강남역은 권역 안 10분 이내 장소가 없어 프로필 적합도 우선(반경 3km 안)
  const gangnam = findLocalAlternative({ catalog, departure: depById('gangnam'), profileKey: 'family:young', excludePlaceId: 'nseoultower' });
  assert.equal(gangnam.basis, 'profile');
  assert.ok(gangnam.oneWayMinutes > 10);
  assert.ok(gangnam.straightKm <= (catalog.routeMaxKm ?? 3) + 1e-9);
});

/* ── 2. 공유 문구 ─────────────────────────────── */
test('공유 문구: 판정 카드 텍스트에 출발지·손해·왕복 분·절약·GenRank 출처·링크가 모두 들어간다', () => {
  const v = buildVerdict({ snapshot, catalog, departure: depById('sangdo'), ...YOUNG });
  const text = verdictShareText(v, { url: 'https://et993382-droid.github.io/galmanhande/?from=sangdo' });
  for (const token of [
    '[갈만한데] 상도동에서 지금 가면 손해? — 손해 판정 · 왕복 38분 손해',
    '인기 1위 N서울타워 (GenRank 관광 명소 1위 · 116.1471점): 여기 가면 왕복 56분',
    '내 동네 10분컷 대안 사육신역사공원: 여기 가면 왕복 18분',
    '38분 절약',
    '출처: GenRank.com 측정 주 2026-53',
    'https://www.genrank.com/ko-kr/e/',
    'https://et993382-droid.github.io/galmanhande/?from=sangdo',
  ]) {
    assert.ok(text.includes(token), `공유 문구 누락: ${token}`);
  }
  // 링크 없이도 만들어진다 · 판정 불가면 빈 문자열
  assert.ok(verdictShareText(v).includes('왕복 38분 손해'));
  assert.equal(verdictShareText({ available: false }), '');
});

/* ── 3. 저장(북마크) ─────────────────────────── */
test('저장 ①: verdictSavedEntry·upsert·remove·key — 같은 판정은 교체, 최신이 위, 최대 20개', () => {
  const v = buildVerdict({ snapshot, catalog, departure: depById('sangdo'), ...YOUNG });
  const entry = verdictSavedEntry(v, { savedAt: '2026-12-31T00:00:00.000Z' });
  assert.equal(entry.key, verdictKeyOf(v));
  assert.equal(entry.departureName, '상도동');
  assert.equal(entry.answerTag, '손해 판정');
  assert.equal(entry.answerText, '왕복 38분 손해');
  assert.equal(entry.popularName, 'N서울타워');
  assert.equal(entry.popularRoundTrip, 56);
  assert.equal(entry.localName, '사육신역사공원');
  assert.equal(entry.localRoundTrip, 18);
  assert.equal(entry.savedMinutes, 38);
  assert.equal(entry.week, '2026-53');
  assert.equal(entry.profileKey, 'family:young');

  // 저장 → 같은 키로 다시 저장하면 중복 없이 맨 위에 하나만
  let list = upsertSavedVerdict([], entry);
  list = upsertSavedVerdict(list, { ...entry, savedAt: '2026-12-31T01:00:00.000Z' });
  assert.equal(list.length, 1);
  assert.equal(list[0].savedAt, '2026-12-31T01:00:00.000Z');

  // 다른 출발지는 앞에 쌓인다
  const v2 = buildVerdict({ snapshot, catalog, departure: depById('hongdae'), ...YOUNG });
  list = upsertSavedVerdict(list, verdictSavedEntry(v2));
  assert.equal(list.length, 2);
  assert.equal(list[0].departureName, '홍대입구');
  assert.equal(list[1].departureName, '상도동');
  assert.notEqual(list[0].key, list[1].key);

  // 최대 20개 유지
  let many = [];
  for (let i = 0; i < 25; i += 1) many = upsertSavedVerdict(many, { ...entry, key: `k${i}` });
  assert.equal(many.length, 20);
  assert.equal(many[0].key, 'k24');

  // 삭제
  const removed = removeSavedVerdict(list, list[0].key);
  assert.equal(removed.length, 1);
  assert.equal(removed[0].departureName, '상도동');
  assert.deepEqual(removeSavedVerdict(null, 'x'), []);

  // localStorage 키
  assert.equal(VERDICT_STORAGE_KEY, 'galmanhande:v6:saved-verdicts');
});

test('저장 ②: parseSavedVerdicts — 깨진 JSON·이상한 항목은 버리고, 저장 목록 HTML을 그린다', () => {
  assert.deepEqual(parseSavedVerdicts('{not json'), []);
  assert.deepEqual(parseSavedVerdicts('null'), []);
  assert.deepEqual(parseSavedVerdicts(null), []);
  assert.deepEqual(parseSavedVerdicts('[1, "x", {"key": "only-key"}]'), []);
  const v = buildVerdict({ snapshot, catalog, departure: depById('sangdo'), ...YOUNG });
  const list = upsertSavedVerdict([], verdictSavedEntry(v));
  const parsed = parseSavedVerdicts(JSON.stringify(list));
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].key, list[0].key);
  assert.equal(parsed[0].answerText, '왕복 38분 손해');
  // 손상된 항목 섞임 → 정상 항목만 남는다
  const mixed = parseSavedVerdicts(JSON.stringify([{ key: 'bad' }, ...list]));
  assert.equal(mixed.length, 1);

  const html = renderSavedVerdictsHtml(list, { week: '2026-53' });
  assert.ok(html.includes('id="saved-verdicts-body"'));
  assert.ok(html.includes('저장한 판정 1개'));
  assert.ok(html.includes('data-sv-resume="'));
  assert.ok(html.includes('data-departure="sangdo"'));
  assert.ok(html.includes('data-profile="family:young"'));
  assert.ok(html.includes('data-sv-remove="'));
  assert.ok(html.includes('상도동'));
  assert.ok(html.includes('손해 판정 · 왕복 38분 손해'));
  assert.ok(html.includes('N서울타워 왕복 56분 ↔ 사육신역사공원 왕복 18분'));
  // 지난 주차 저장 항목에는 안내 배지
  const stale = renderSavedVerdictsHtml(list, { week: '2026-54' });
  assert.ok(stale.includes('측정 주 2026-53'));
  // 빈 목록 → 빈 문자열
  assert.equal(renderSavedVerdictsHtml([], { week: '2026-53' }), '');
  assert.equal(renderSavedVerdictsHtml(null), '');
});

/* ── 4. 오류·빈 결과 처리 ─────────────────────── */
test('오류 처리 ①: 판정 불가(대안 없음 NO_LOCAL·순위 없음 NO_POPULAR)는 상태 패널 + 다른 출발지 제안 + 다시 시도', () => {
  const noLocal = renderVerdictHtml(
    { available: false, reason: 'NO_LOCAL', departureName: '상도동', week: '2026-53', popular: { name: 'N서울타워', oneWayMinutes: 28 } },
    { catalog },
  );
  assert.ok(noLocal.includes('id="verdict-empty"'));
  assert.ok(noLocal.includes('state-panel state-empty'));
  assert.ok(noLocal.includes('이 출발지 주변엔 대안 장소가 없습니다'));
  assert.ok(noLocal.includes('N서울타워'));
  assert.ok(noLocal.includes('btn-verdict-retry'));
  assert.equal((noLocal.match(/class="btn-line verdict-suggest"/g) ?? []).length, catalog.departures.length);

  const noPopular = renderVerdictHtml({ available: false, reason: 'NO_POPULAR', week: '2026-53' }, { catalog });
  assert.ok(noPopular.includes('id="verdict-error"'));
  assert.ok(noPopular.includes('state-panel state-error'));
  assert.ok(noPopular.includes('판정을 계산하지 못했습니다'));
  assert.ok(noPopular.includes('다시 시도'));

  // 지원 범위 밖(OUT_OF_RANGE) 오류도 판정 카드 자리에 안내 + 제안 출발지
  const out = renderVerdictErrorHtml(
    { code: 'OUT_OF_RANGE', suggestions: [{ id: 'suwon', name: '수원역', km: 12.3 }] },
    { week: '2026-53', catalog },
  );
  assert.ok(out.includes('지원 범위 밖이라 판정할 수 없습니다'));
  assert.ok(out.includes('data-preset="suwon"'));
  assert.ok(out.includes('약 12.3km'));
  assert.ok(out.includes('btn-verdict-retry'));
  // 계산 오류
  const failed = renderVerdictErrorHtml({ code: 'VERDICT_FAILED', message: '판정을 계산하는 중 문제가 생겼습니다.' }, { week: '2026-53', catalog });
  assert.ok(failed.includes('판정을 계산하지 못했습니다'));
  assert.ok(failed.includes('판정을 계산하는 중 문제가 생겼습니다.'));
  assert.ok(failed.includes('data-preset="sangdo"'));
});

test('오류 처리 ②: main.js — 판정 오류·빈 결과가 나도 코스 비교는 이어지고, 저장·공유 실패를 잡아 토스트로 알린다', () => {
  for (const token of [
    'renderVerdictError(res.error)',
    'renderVerdict(res)',
    'function renderVerdictError',
    'function renderVerdict',
    'function toggleSavedVerdict',
    'async function shareVerdict',
    'function resumeSavedVerdict',
    'function renderVerdictQuickBar',
    "window.localStorage.getItem(VERDICT_STORAGE_KEY)",
    'window.localStorage.setItem(VERDICT_STORAGE_KEY, JSON.stringify(list))',
    '판정을 저장했습니다. 판정기 아래 ‘저장한 판정’에서 다시 볼 수 있습니다.',
    '브라우저 저장소를 쓸 수 없어 이번 화면에서만 기억합니다.',
    '판정 카드 문구를 복사했습니다. 붙여넣어 보내 보세요.',
    '공유·복사에 실패했습니다. 주소창의 주소를 복사해 주세요.',
    "try {\n    return parseSavedVerdicts(window.localStorage.getItem(VERDICT_STORAGE_KEY));\n  } catch {\n    return [];\n  }",
  ]) {
    assert.ok(mainJs.includes(token), `main.js 누락: ${token}`);
  }
  assert.ok(verdictJs.includes('지원 범위 밖이라 판정할 수 없습니다'));
  assert.ok(verdictJs.includes('주변엔 대안 장소가 없습니다'));
  assert.ok(verdictJs.includes('GenRank 순위 스냅샷이나 출발지 좌표를 읽지 못해 판정을 만들지 못했습니다.'));
  // try/catch 로 판정 계산을 감싼다
  assert.ok(mainJs.includes("console.warn('[verdict]', err)"));
  assert.ok(mainJs.includes('VERDICT_FAILED'));
});

/* ── 5. 첫 화면 · SSG 구조 ─────────────────────── */
test('첫 화면 구조: 헤드라인 → 출발지 1탭 칩 → 조건 바 → 출처 → 판정 카드 → 지도 → 패널(대조표·실측 숫자)', () => {
  const order = [
    indexShell.indexOf('id="hero-strip"'),
    indexShell.indexOf('id="verdict-quick"'),
    indexShell.indexOf('<div class="cond-bar"'),
    indexShell.indexOf('id="source-strip"'),
    indexShell.indexOf('id="verdict"'),
    indexShell.indexOf('<main class="map-pane"'),
    indexShell.indexOf('<aside class="panel"'),
  ];
  for (let i = 1; i < order.length; i += 1) {
    assert.ok(order[i - 1] > 0 && order[i - 1] < order[i], `index.html 순서 ${i}`);
  }
  assert.ok(indexShell.includes('id="state-slow"') && indexShell.indexOf('id="state-slow"') < indexShell.indexOf('id="verdict"'));
  assert.ok(indexShell.includes('id="state-verdict-note"'));
  assert.ok(indexShell.includes('<!-- SSG_VERDICT -->'));
  assert.ok(indexShell.includes('<!-- SSG_VERDICT_QUICK -->'));
  // 헤드라인은 짧은 질문 한 줄
  assert.match(indexShell, /<h1 class="hero-line">인기 1위, 상도동에선 손해일까\?<\/h1>/);
  // SSG 홈: 판정 카드가 지도·대조표·실측 숫자보다 위(먼저) 있다
  const homeVerdict = home.indexOf('id="verdict-card"');
  const homeMap = home.indexOf('<main class="map-pane"');
  const homeCompare = home.indexOf('class="compare compare--v4"');
  const homeFact = home.indexOf('id="fact-strip"');
  assert.ok(homeVerdict > 0 && homeVerdict < homeMap, '판정 카드가 지도보다 먼저');
  assert.ok(homeMap < homeCompare && homeCompare < homeFact, '대조표·실측 숫자는 판정기 아래 그대로');
  // 정적 판정 카드: 상도동 기본 조건 실수치 + GenRank 원문 링크 + 실행 3종
  assert.ok(home.includes('data-verdict="loss"'));
  assert.ok(home.includes('data-saved-minutes="38"'));
  assert.ok(home.includes('data-week="2026-53"'));
  assert.ok(home.includes('손해 판정'));
  assert.ok(home.includes('왕복 38분 손해'));
  assert.ok(home.includes('여기 가면 왕복 <b>56분</b>'));
  assert.ok(home.includes('여기 가면 왕복 <b>18분</b>'));
  assert.ok(home.includes('38분 절약'));
  assert.ok(home.includes('인기 1위'));
  assert.ok(home.includes('내 동네 10분컷 대안'));
  assert.ok(home.includes('사육신역사공원'));
  assert.ok(home.includes('id="btn-verdict-map"'));
  assert.ok(home.includes('id="btn-verdict-save"'));
  assert.ok(home.includes('id="btn-verdict-share"'));
  assert.ok(home.includes('길찾기 · 지도 열기'));
  assert.ok(home.includes('판정 저장'));
  assert.ok(home.includes('판정 공유 · 복사'));
  // 판정 카드 안에 GenRank.com 원문 장소 링크(data-gr-inline="entity")가 있다
  const cardStart = home.indexOf('id="verdict-card"');
  const cardEnd = home.indexOf('</section>', cardStart);
  const cardHtml = home.slice(cardStart, cardEnd);
  assert.ok(cardHtml.includes('data-gr-inline="entity"'));
  assert.ok(cardHtml.includes('https://www.genrank.com/ko-kr/e/'));
  assert.ok(cardHtml.includes('GenRank 관광 명소 1위'));
  assert.ok(cardHtml.includes('116.1471점'));
  assert.ok(cardHtml.includes('https://www.genrank.com/ko-kr/w/2026-53/c/places-travel-attractions'));
  assert.ok(cardHtml.includes('map.naver.com/p/directions/'));
  // 출발지 1탭 칩 6곳 + 검색·내 위치, 기본 활성은 상도동
  const quickStart = home.indexOf('id="verdict-quick"');
  const quickEnd = home.indexOf('</nav>', quickStart);
  const quickHtml = home.slice(quickStart, quickEnd);
  for (const d of catalog.departures) {
    assert.ok(quickHtml.includes(`data-preset="${d.id}"`), `칩 ${d.id}`);
  }
  assert.equal((quickHtml.match(/class="vq-chip/g) ?? []).length, catalog.departures.length + 1);
  assert.ok(quickHtml.includes('is-active" data-preset="sangdo" aria-pressed="true"'));
  assert.ok(quickHtml.includes('id="vq-more"'));
  assert.ok(home.includes('id="saved-verdicts" hidden'));
});

test('판정 카드 HTML: 저장 상태 토글·이득/차이 판정도 같은 카드로 그린다', () => {
  const v = buildVerdict({ snapshot, catalog, departure: depById('sangdo'), ...YOUNG });
  const plain = renderVerdictHtml(v, { saved: false, catalog });
  assert.ok(plain.includes('id="btn-verdict-save" aria-pressed="false">판정 저장</button>'));
  const saved = renderVerdictHtml(v, { saved: true, catalog });
  assert.ok(saved.includes('id="btn-verdict-save" aria-pressed="true">저장됨</button>'));
  assert.ok(saved.includes('verdict-act is-saved'));

  // 이득·차이 판정 카드
  const gain = renderVerdictHtml({ ...v, verdict: 'gain', verdictLabel: '이득', answerTag: '이득 판정', answerText: '왕복 12분 절약', savedMinutes: -12 }, { catalog });
  assert.ok(gain.includes('verdict-card--gain'));
  assert.ok(gain.includes('이득 판정'));
  assert.ok(gain.includes('왕복 12분 절약'));
  assert.ok(gain.includes('인기 1위보다 12분 더'));
  const tie = renderVerdictHtml({ ...v, verdict: 'tie', verdictLabel: '차이 없음', answerTag: '차이 없음', answerText: '왕복 이동 시간 같음', savedMinutes: 0 }, { catalog });
  assert.ok(tie.includes('verdict-card--tie'));
  assert.ok(tie.includes('차이 없음'));

  // 1탭 칩 렌더 — 활성 출발지에만 is-active
  const chips = renderVerdictQuickHtml({ catalog, activeId: 'gangnam' });
  assert.equal((chips.match(/is-active/g) ?? []).length, 1);
  assert.ok(chips.includes('class="vq-chip is-active" data-preset="gangnam" aria-pressed="true"'));
  assert.ok(chips.includes('id="vq-more"'));
});

test('소스 계약: main.js·verdict.js·CSS — 판정기 함수·저장 키·v6 스타일 토큰이 있다', () => {
  for (const token of [
    "from './lib/verdict.js'",
    'buildVerdict({',
    'renderVerdictHtml(verdict, { saved, catalog })',
    'renderVerdictQuickHtml({ catalog, activeId: state.selection.departureId })',
    'renderSavedVerdictsHtml(state.savedVerdicts',
    'verdictShareText(verdict, { url: window.location.href })',
    'verdictSavedEntry(verdict)',
    'upsertSavedVerdict(state.savedVerdicts, entry)',
    'removeSavedVerdict(state.savedVerdicts,',
    'syncVerdictQuick()',
    'renderVerdictQuickBar()',
    '$(\'verdict-quick\')?.addEventListener(\'click\'',
    'getVerdict: () => state.verdict',
    'getSavedVerdicts: () => state.savedVerdicts',
    'getVerdictText:',
    'toggleSavedVerdict:',
  ]) {
    assert.ok(mainJs.includes(token), `main.js 누락: ${token}`);
  }
  for (const token of [
    'export function buildVerdict',
    'export function findPopularTop',
    'export function findLocalAlternative',
    'export function renderVerdictHtml',
    'export function renderVerdictErrorHtml',
    'export function renderVerdictQuickHtml',
    'export function renderSavedVerdictsHtml',
    'export function verdictShareText',
    'export function verdictSavedEntry',
    'export function upsertSavedVerdict',
    'export function removeSavedVerdict',
    'export function parseSavedVerdicts',
    'TEN_MINUTE_CUT = 10',
    "VERDICT_STORAGE_KEY = 'galmanhande:v6:saved-verdicts'",
    '내 동네 10분컷 대안',
    '인기 1위보다',
  ]) {
    assert.ok(verdictJs.includes(token), `verdict.js 누락: ${token}`);
  }
  for (const token of [
    '.verdict-quick',
    '.vq-chip',
    '.verdict-card',
    '.verdict-answer',
    '.verdict-side--popular',
    '.verdict-side--local',
    '.verdict-actions',
    '.verdict-act--primary',
    '.verdict-saving',
    '.saved-verdicts',
    '.sv-resume',
    '.sv-remove',
  ]) {
    assert.ok(css.includes(token), `styles.css 누락: ${token}`);
  }
  // 데스크톱 왼쪽 기둥에 판정 → 패널(스크롤), 오른쪽 지도
  assert.match(css, /@media \(min-width: 960px\) \{[\s\S]*?\.verdict \{[\s\S]*?grid-column: 1;[\s\S]*?grid-row: 3;/);
  // 상태 안내(접힘)에 판정 불가 안내가 있다
  assert.ok(indexShell.includes('id="state-verdict-note"'));
  assert.ok(home.includes('id="state-verdict-note"'));
});

/* ── 6. 스크린샷 · README ─────────────────────── */
test('v6 스크린샷 3장: mobile-v6-home(390×844@2x) · mobile-v6-verdict · desktop-v6-home(1280×800) — docs·public 양쪽', () => {
  const expect = [
    ['mobile-v6-home.png', 780, 1688],
    ['mobile-v6-verdict.png', 780, 1688],
    ['desktop-v6-home.png', 1280, 800],
  ];
  for (const [name, w, h] of expect) {
    for (const base of [join(docs, 'screenshots'), join(root, 'public', 'screenshots')]) {
      const p = join(base, name);
      assert.ok(existsSync(p), `${p} 없음`);
      const buf = readFileSync(p);
      assert.deepEqual([...buf.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], `${name} PNG 시그니처`);
      assert.equal(buf.readUInt32BE(16), w, `${name} width`);
      assert.equal(buf.readUInt32BE(20), h, `${name} height`);
      assert.ok(buf.length > 50000, `${name} ${buf.length}B`);
    }
    assert.ok(readme.includes(`docs/screenshots/${name}`), `README ${name}`);
  }
});

test('README v6: 판정기 한 줄 소개 · 스크린샷 임베드 · GenRank 측정 주 자동 갱신 근거(워크플로 경로·스케줄)', () => {
  for (const token of [
    'v6',
    '「지금 가면 손해?」 역전 판정기',
    '인기 1위',
    '내 동네 10분컷 대안',
    'mobile-v6-home.png',
    'mobile-v6-verdict.png',
    'desktop-v6-home.png',
    '.github/workflows/genrank-sync.yml',
    "cron '0 0 * * 1'",
    'npm run fetch:genrank',
    'measuredWeek',
    'src/lib/verdict.js',
    '저장한 판정',
    '0-v6',
  ]) {
    assert.ok(readme.includes(token), `README 누락: ${token}`);
  }
  // 워크플로가 실제로 있다 (허위 기재 금지)
  const wf = readFileSync(join(root, '.github/workflows/genrank-sync.yml'), 'utf8');
  assert.ok(wf.includes("cron: '0 0 * * 1'"));
  assert.ok(wf.includes('npm run fetch:genrank'));
  assert.ok(wf.includes('npm run build'));
  const pages = readFileSync(join(root, '.github/workflows/pages.yml'), 'utf8');
  assert.ok(pages.includes('branches: [main]'));
});

test('문서·산출물 전수: 56페이지 유지 · grk_ 0건 · v6에서도 기존 v4/v5 자산(실측 숫자·영수증·발견) 보존', () => {
  const pages = walk(docs, (f) => f.endsWith('index.html'));
  assert.equal(pages.length, 56);
  for (const f of pages) {
    const html = readFileSync(f, 'utf8');
    const rel = f.slice(docs.length);
    assert.ok(/<title>[^<]{15,}<\/title>/.test(html), `${rel} title`);
    assert.ok(/<meta name="description" content="[^"]{40,}" \/>/.test(html), `${rel} description`);
    assert.ok(/<link rel="canonical" href="https:\/\/et993382-droid\.github\.io\/galmanhande\//.test(html), `${rel} canonical`);
    assert.ok(!html.includes('grk_'), `${rel} grk_`);
  }
  assert.ok(home.includes('id="fact-strip"'));
  assert.ok(home.includes('id="time-theft-receipt"') || home.includes('fold-receipt'));
  assert.ok(home.includes('data-evidence="genrank-v2"'));
  assert.ok(home.includes('id="gr-evidence-home"'));
  assert.ok(home.includes('id="ssg-home"') || home.includes('id="ssg-reversals"'));
  for (const banned of ['한눈에', '쉽고 빠른', '맞춤 추천', '간편하게', '최적의', '완벽한', '스마트하게', '놀라운']) {
    assert.ok(!home.includes(banned), `상투어 ${banned}`);
    assert.ok(!verdictJs.includes(banned), `verdict.js 상투어 ${banned}`);
  }
});
