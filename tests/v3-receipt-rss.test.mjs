// v3: 주말 시간 도둑 영수증 · AI 출발지 맹점 지수 · 역설 팩트 · 주간 반복 .ics · 정적 RSS · README 상단
// 실행: npm test (node --test)

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { buildResult } from '../src/lib/course.js';
import { computeFindings } from '../src/lib/findings.js';
import {
  computeReceipt,
  receiptText,
  renderReceiptHtml,
  computeBlindSpot,
  blindSpotForResult,
  blindSpotRowsForSelection,
  computeBlindSpotMatrix,
  renderBlindSpotTableHtml,
  AI_BLINDSPOT_FORMULA,
  AI_BLINDSPOT_WEIGHTS,
} from '../src/lib/receipt.js';
import {
  buildWeeklyReminderIcs,
  validateWeeklyIcs,
  nextFriday,
  WEEKLY_REMINDER_SUMMARY,
  WEEKLY_REMINDER_RRULE,
} from '../src/lib/ics.js';
import { entityUrl, indexRankings, normalizePlaceId } from '../src/lib/genrank.js';
import { haversineKm, estimateLeg, round1 } from '../src/lib/geo.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const docs = join(root, 'docs');
const snapshot = JSON.parse(readFileSync(join(root, 'src/data/genrank-snapshot.json'), 'utf8'));
const catalog = JSON.parse(readFileSync(join(root, 'src/data/catalog.json'), 'utf8'));
const SITE = 'https://et993382-droid.github.io/galmanhande';
const clone = (v) => JSON.parse(JSON.stringify(v));

function walk(dir, filter = () => true, out = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) walk(full, filter, out);
    else if (filter(full)) out.push(full);
  }
  return out;
}

/* ── 아주 작은 XML 파서(테스트용): 태그 중첩·속성·엔티티 검증 + 항목 추출 ── */
function decodeXml(text) {
  return String(text)
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replaceAll('&amp;', '&');
}

function parseXml(xml) {
  const s = String(xml);
  const root = { name: '#document', attrs: {}, children: [], text: '' };
  const stack = [root];
  let i = 0;
  while (i < s.length) {
    const lt = s.indexOf('<', i);
    if (lt === -1) {
      stack[stack.length - 1].text += s.slice(i);
      break;
    }
    if (lt > i) stack[stack.length - 1].text += s.slice(i, lt);
    if (s.startsWith('<?', lt)) {
      const end = s.indexOf('?>', lt);
      if (end === -1) throw new Error('닫히지 않은 처리 지시문');
      i = end + 2;
      continue;
    }
    if (s.startsWith('<!--', lt)) {
      const end = s.indexOf('-->', lt);
      if (end === -1) throw new Error('닫히지 않은 주석');
      i = end + 3;
      continue;
    }
    const gt = s.indexOf('>', lt);
    if (gt === -1) throw new Error('닫히지 않은 태그');
    let tag = s.slice(lt + 1, gt).trim();
    if (tag.startsWith('/')) {
      const name = tag.slice(1).trim();
      const node = stack.pop();
      if (!node || node.name !== name) throw new Error(`태그 불일치: </${name}> vs <${node?.name}>`);
      i = gt + 1;
      continue;
    }
    const selfClose = tag.endsWith('/');
    if (selfClose) tag = tag.slice(0, -1).trimEnd();
    const name = tag.match(/^[A-Za-z_][\w:.-]*/)?.[0];
    if (!name) throw new Error(`잘못된 태그: ${tag}`);
    const attrs = {};
    const attrRe = /([A-Za-z_][\w:.-]*)\s*=\s*("([^"]*)"|'([^']*)')/g;
    let m;
    while ((m = attrRe.exec(tag.slice(name.length)))) attrs[m[1]] = decodeXml(m[3] ?? m[4]);
    const node = { name, attrs, children: [], text: '' };
    stack[stack.length - 1].children.push(node);
    if (!selfClose) stack.push(node);
    i = gt + 1;
  }
  if (stack.length !== 1) throw new Error(`닫히지 않은 요소: ${stack.map((n) => n.name).join(' > ')}`);
  // 텍스트에 날것의 & 가 있으면 XML 파싱 오류로 본다.
  for (const node of []) void node;
  const rawText = s.replace(/<[^>]*>/g, '');
  assert.ok(!/&(?!(amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/.test(rawText), 'XML 엔티티로 이스케이프되지 않은 &');
  return root.children[0];
}

function findAll(node, name, out = []) {
  if (!node) return out;
  if (node.name === name) out.push(node);
  for (const c of node.children) findAll(c, name, out);
  return out;
}
function find(node, name) {
  return findAll(node, name)[0] ?? null;
}
function textOf(node) {
  if (!node) return '';
  return decodeXml(`${node.text ?? ''}${node.children.map((c) => textOf(c)).join('')}`).trim();
}

/* ── 1. 영수증 ─────────────────────────────── */

test('주말 시간 도둑 영수증: 상도동·아이랑·유치·초등저 — 왕복 도둑맞은 시간·추가 거리·환승 차이·GenRank 순위 근거', () => {
  const res = buildResult({ snapshot, catalog, departureId: 'sangdo', companionId: 'family', mode: 'both', age: 'young' });
  const receipt = computeReceipt(res);
  assert.ok(receipt);
  assert.equal(receipt.week, '2026-53');
  assert.equal(receipt.stolen.oneWayMinutes, res.ai.totalMinutes - res.route.totalMinutes);
  assert.equal(receipt.stolen.roundTripMinutes, receipt.stolen.oneWayMinutes * 2);
  assert.equal(receipt.stolen.roundTripMinutesLabel, '1시간 12분');
  assert.equal(receipt.stolen.roundTripKm, 26.6);
  assert.equal(receipt.stolen.roundTripKmLabel, '26.6km');
  assert.equal(receipt.stolen.transferGap, 1);
  assert.equal(receipt.stolen.transferGapLabel, '+1회');
  assert.equal(receipt.ai.stopsText, '경복궁 → 광장시장 → N서울타워');
  assert.equal(receipt.route.stopsText, '보라매공원 → 보라매공원 카페거리 → 보라매안전체험관');
  // GenRank 순위 근거 — 스냅샷 실값
  assert.deepEqual(
    receipt.genrankBasis.map((g) => [g.name, g.categoryShort, g.rank, g.score]),
    [
      ['경복궁', '박물관·문화', 5, 72.2578],
      ['광장시장', '쇼핑', 3, 92.6963],
      ['N서울타워', '관광 명소', 1, 116.1471],
    ],
  );
  assert.equal(receipt.genrankBasis[2].slug, 'n서울타워');
  const text = receiptText(receipt, { url: `${SITE}/` });
  assert.ok(text.includes('왕복 도둑맞은 시간'));
  assert.ok(text.includes('1시간 12분'));
  assert.ok(text.includes('26.6km'));
  assert.ok(text.includes('N서울타워 — 관광 명소 1위 · 116.1471점'));
  assert.ok(text.includes('AI 출발지 맹점 지수'));
  const html = renderReceiptHtml(receipt, { interactive: true });
  assert.ok(html.includes('data-receipt="time-theft"'));
  assert.ok(html.includes('btn-receipt-png') && html.includes('btn-receipt-copy'));
  assert.ok(html.includes('주말 시간 도둑 영수증'));
  const staticHtml = renderReceiptHtml(receipt, { interactive: false });
  assert.ok(!staticHtml.includes('btn-receipt-png'));

  // 출발지가 서울 인기 코스 권역과 같으면 도둑맞은 시간 0 (홍대입구 · 친구)
  const same = buildResult({ snapshot, catalog, departureId: 'hongdae', companionId: 'friends', mode: 'both', age: null });
  const sameReceipt = computeReceipt(same);
  assert.equal(sameReceipt.same, true);
  assert.equal(sameReceipt.stolen.roundTripMinutes, 0);
  assert.equal(sameReceipt.stolen.transferGap, 0);
  assert.ok(sameReceipt.verdict.includes('도둑맞는 시간이 없습니다'));
});

/* ── 2. 맹점 지수 ───────────────────────────── */

test('AI 출발지 맹점 지수: 0~100 범위와 단조성(시간·거리·환승 ↑ → 지수 ↑, 30분 내 도달 ↑ → 지수 ↓)', () => {
  assert.equal(AI_BLINDSPOT_WEIGHTS.time + AI_BLINDSPOT_WEIGHTS.km + AI_BLINDSPOT_WEIGHTS.transfers + AI_BLINDSPOT_WEIGHTS.unreachable, 1);
  assert.ok(AI_BLINDSPOT_FORMULA.includes('0.40 × min(1, 왕복 추가시간 ÷ 180분)'));
  assert.ok(AI_BLINDSPOT_FORMULA.includes('0.20 × (1 − 서울 인기 코스 장소 중 대중교통 30분 내 도달 비율)'));

  const baseArgs = {
    aiMinutes: 60,
    routeMinutes: 30,
    aiKm: 15,
    routeKm: 5,
    aiTransfers: 1,
    routeTransfers: 0,
    reachWithin30Count: 0,
    aiStopCount: 3,
  };
  const base = computeBlindSpot(baseArgs);
  assert.ok(base.index >= 0 && base.index <= 100);

  const moreTime = computeBlindSpot({ ...baseArgs, aiMinutes: 90 });
  assert.ok(moreTime.index > base.index, `시간 단조성 ${base.index} → ${moreTime.index}`);
  const moreKm = computeBlindSpot({ ...baseArgs, aiKm: 25 });
  assert.ok(moreKm.index > base.index, `거리 단조성 ${base.index} → ${moreKm.index}`);
  const moreTransfers = computeBlindSpot({ ...baseArgs, aiTransfers: 3 });
  assert.ok(moreTransfers.index > base.index, `환승 단조성 ${base.index} → ${moreTransfers.index}`);
  const reached = computeBlindSpot({ ...baseArgs, reachWithin30Count: 3 });
  assert.ok(reached.index < base.index, `도달 단조성 ${base.index} → ${reached.index}`);

  // 서울 인기 코스와 내 동네 동선이 같으면 0
  const zero = computeBlindSpot({
    aiMinutes: 30,
    routeMinutes: 30,
    aiKm: 5,
    routeKm: 5,
    aiTransfers: 0,
    routeTransfers: 0,
    reachWithin30Count: 3,
    aiStopCount: 3,
  });
  assert.equal(zero.index, 0);
  // 극단값은 100으로 클램프
  const maxed = computeBlindSpot({
    aiMinutes: 500,
    routeMinutes: 10,
    aiKm: 200,
    routeKm: 1,
    aiTransfers: 9,
    routeTransfers: 0,
    reachWithin30Count: 0,
    aiStopCount: 3,
  });
  assert.equal(maxed.index, 100);
  // 범위 내 모든 출발지·프로필에서 0~100
  const matrix = computeBlindSpotMatrix({ snapshot, catalog });
  assert.equal(matrix.profiles.length, 5);
  for (const p of matrix.profiles) {
    assert.equal(p.rows.length, 6);
    for (const r of p.rows) {
      assert.ok(Number.isFinite(r.index) && r.index >= 0 && r.index <= 100, `${p.label}/${r.departureName}: ${r.index}`);
      assert.ok(['매우 높음', '높음', '보통', '낮음'].includes(r.level));
    }
  }
});

test('AI 출발지 맹점 지수: 출발지 6곳 실계산 표 + 직접 검색·GPS 출발지도 실시간 계산', () => {
  const table = blindSpotRowsForSelection({ snapshot, catalog, companionId: 'family', age: 'young' });
  assert.equal(table.rows.length, 6);
  const byId = Object.fromEntries(table.rows.map((r) => [r.departureId, r]));
  assert.equal(byId.sangdo.index, 41.4);
  assert.equal(byId.seoul.index, 12.4);
  assert.equal(byId.gangnam.index, 51.8);
  assert.equal(byId.hongdae.index, 18.4);
  assert.equal(byId.pangyo.index, 88.2);
  assert.equal(byId.suwon.index, 92.5);
  assert.equal(table.worst.departureId, 'suwon');
  assert.equal(table.best.departureId, 'seoul');
  // 각 행이 buildResult → blindSpotForResult와 일치
  for (const r of table.rows) {
    const res = buildResult({ snapshot, catalog, departureId: r.departureId, companionId: 'family', mode: 'both', age: 'young' });
    const bs = blindSpotForResult(res);
    assert.equal(r.index, bs.index, r.departureName);
    assert.equal(r.roundTripMinutes, (res.ai.totalMinutes - res.route.totalMinutes) * 2);
    assert.equal(r.roundTripKm, round1((res.ai.totalKm - res.route.totalKm) * 2));
  }
  // 표 HTML: 내 출발지 행 강조
  const html = renderBlindSpotTableHtml(table, { currentDepartureId: 'sangdo' });
  assert.ok(html.includes('bs-row--current'));
  assert.ok(html.includes('내 출발지'));
  assert.ok(html.includes('AI 출발지 맹점 지수 = 100 × clamp'));
  assert.ok(html.includes('가장 높은 곳 수원역 92.5'));

  // 직접 검색·GPS 출발지(잠실역)도 실시간 계산
  const custom = buildResult({
    snapshot,
    catalog,
    departureId: 'custom',
    custom: { lat: 37.5111, lng: 127.0598, label: '잠실역' },
    companionId: 'family',
    mode: 'both',
    age: 'young',
  });
  assert.equal(custom.error, null);
  const customBs = blindSpotForResult(custom);
  assert.ok(customBs && customBs.index >= 0 && customBs.index <= 100);
  const expected = computeBlindSpot({
    aiMinutes: custom.ai.totalMinutes,
    routeMinutes: custom.route.totalMinutes,
    aiKm: custom.ai.totalKm,
    routeKm: custom.route.totalKm,
    aiTransfers: custom.ai.totalTransfers,
    routeTransfers: custom.route.totalTransfers,
    reachWithin30Count: custom.ai.stops.filter((s) => {
      const leg = estimateLeg({ lat: 37.5111, lng: 127.0598 }, s.coord);
      return (leg.transitMinutes ?? leg.minutes) <= 30;
    }).length,
    aiStopCount: custom.ai.stops.length,
  });
  assert.equal(customBs.index, expected.index);
  const customReceipt = computeReceipt(custom);
  assert.equal(customReceipt.blindSpot.index, expected.index);
  const customTableHtml = renderBlindSpotTableHtml(table, {
    currentDepartureId: null,
    currentLabel: '잠실역',
    currentIndex: customBs.index,
    currentLevel: customBs.level,
  });
  assert.ok(customTableHtml.includes('내 출발지(검색·GPS)'));
  assert.ok(customTableHtml.includes('잠실역'));
});

/* ── 3. 역설 헤드라인 팩트 ──────────────────── */

test('역설 헤드라인 팩트: 실제 계산값(왕복 2시간 이상 0~10곳, 순위-시간 역전 47분)과 findings·첫 화면 반영', () => {
  const data = computeFindings({ snapshot, catalog });
  assert.equal(data.findings.length, 4, '기존 데이터 발견 4건 유지');
  assert.equal(data.paradox.length, 2);
  const [p1, p2] = data.paradox;
  assert.equal(p1.id, 'roundtrip-2h');
  const counts = Object.fromEntries(p1.rows.map((r) => [r.departureId, r.count]));
  assert.deepEqual(counts, { sangdo: 0, seoul: 0, gangnam: 0, hongdae: 1, pangyo: 9, suwon: 10 });
  assert.ok(p1.stat.includes('판교역 9곳'));
  assert.ok(p1.stat.includes('수원역 10곳'));
  assert.ok(p1.stat.includes('0곳'));
  // 직접 검증: top 10 매칭 장소가 정말 10곳이고, 수원역에서 모두 왕복 120분 이상
  const { index } = indexRankings(snapshot);
  const top10 = [];
  const seen = new Set();
  for (const [pid, place] of Object.entries(catalog.places)) {
    for (const ref of place.genrank ?? []) {
      if (!['places-travel-attractions', 'places-cultural', 'places-shopping'].includes(ref.categoryKey)) continue;
      const row = index.get(ref.categoryKey)?.get(normalizePlaceId(ref.placeId));
      if (!row || row.rank > 10) continue;
      if (!seen.has(pid) || row.rank < top10.find((x) => x.pid === pid).rank) {
        if (seen.has(pid)) top10.splice(top10.findIndex((x) => x.pid === pid), 1);
        seen.add(pid);
        top10.push({ pid, place, rank: row.rank });
      }
    }
  }
  assert.equal(top10.length, 10);
  for (const d of catalog.departures) {
    const over = top10.filter((m) => {
      const leg = estimateLeg(d, { lat: m.place.lat, lng: m.place.lng });
      return (leg.transitMinutes ?? leg.minutes) * 2 >= 120;
    }).length;
    assert.equal(counts[d.id], over, d.name);
  }

  assert.equal(p2.id, 'rank-time-inversion');
  assert.equal(p2.inversion.departureName, '홍대입구');
  assert.equal(p2.inversion.higher.name, '롯데월드몰');
  assert.equal(p2.inversion.higher.rank, 7);
  assert.equal(p2.inversion.higher.minutes, 64);
  assert.equal(p2.inversion.lower.name, '여의도 더현대 서울');
  assert.equal(p2.inversion.lower.rank, 8);
  assert.equal(p2.inversion.lower.minutes, 17);
  assert.equal(p2.inversion.diff, 47);
  assert.ok(p2.stat.includes('47분 역전'));
  assert.equal(p2.topRanked.name, 'N서울타워');
  assert.equal(p2.topRanked.rows[0].minutes, 11);
  assert.equal(p2.topRanked.rows[p2.topRanked.rows.length - 1].minutes, 118);
  assert.equal(p2.topRanked.spread, 107);
  // 직접 검증: 홍대입구 거리
  const hongdae = catalog.departures.find((d) => d.id === 'hongdae');
  const lotte = catalog.places['lotte-world-mall'];
  const hyundai = catalog.places['the-hyundai-seoul'];
  const legL = estimateLeg(hongdae, { lat: lotte.lat, lng: lotte.lng });
  const legH = estimateLeg(hongdae, { lat: hyundai.lat, lng: hyundai.lng });
  assert.equal(legL.transitMinutes - legH.transitMinutes, 47);
  void haversineKm;

  // findings 페이지 반영
  const findingsHtml = readFileSync(join(docs, 'findings', 'index.html'), 'utf8');
  assert.ok(findingsHtml.includes('id="paradox"'));
  assert.ok(findingsHtml.includes(p1.stat));
  assert.ok(findingsHtml.includes(p2.stat));
  assert.ok(findingsHtml.includes(p1.formula));
  assert.ok(findingsHtml.includes('id="blindspot"'));
  assert.ok(findingsHtml.includes('AI 출발지 맹점 지수 (0~100)'));
  assert.ok(findingsHtml.includes('41.4 (보통)'));
  assert.ok(findingsHtml.includes('92.5 (매우 높음)'));
  // v7 홈은 이동 시간 추정 판독을 첫 화면에서 내렸고, 이전 호 데이터 발견 리포트로 링크한다
  const homeHtml = readFileSync(join(docs, 'index.html'), 'utf8');
  assert.ok(homeHtml.includes('./findings/'));
  assert.ok(homeHtml.includes('./compare/sangdo/family-young/'));
  assert.ok(!homeHtml.includes(p1.stat) && !homeHtml.includes(p2.stat));
  assert.ok(!homeHtml.includes('이번 주의 역설'));
});

/* ── 4. 주간 반복 .ics ──────────────────────── */

test('주간 반복 .ics: docs/galmanhande-weekly-friday.ics — RRULE 매주 금요일 21:00 Asia/Seoul', () => {
  const file = join(docs, 'galmanhande-weekly-friday.ics');
  assert.ok(existsSync(file), '주간 .ics 파일 없음');
  const ics = readFileSync(file, 'utf8');
  const check = validateWeeklyIcs(ics);
  assert.deepEqual(check.issues, []);
  const unfolded = ics.replace(/\r\n[ \t]/g, '');
  assert.ok(unfolded.includes('RRULE:FREQ=WEEKLY;BYDAY=FR;BYHOUR=21;BYMINUTE=0'));
  assert.ok(unfolded.includes('TZID:Asia/Seoul'));
  // 다음 금요일 21:00 KST — 빌드 날짜에 따라 달라지므로 계산된 날짜로 확인한다.
  const nextFri = nextFriday(new Date());
  const nextFriCompact = nextFri.date.replace(/-/g, '');
  assert.ok(unfolded.includes(`DTSTART;TZID=Asia/Seoul:${nextFriCompact}T210000`), `DTSTART ${nextFri.date}`);
  assert.ok(unfolded.includes(`DTEND;TZID=Asia/Seoul:${nextFriCompact}T211500`), `DTEND ${nextFri.date}`);
  assert.ok(unfolded.includes(WEEKLY_REMINDER_SUMMARY));
  assert.ok(unfolded.includes('BEGIN:VALARM'));
  for (const line of ics.split('\r\n').filter(Boolean)) {
    assert.ok(new TextEncoder().encode(line).length <= 75, `75옥텟 초과: ${line.slice(0, 30)}`);
  }
  assert.equal(WEEKLY_REMINDER_RRULE, 'FREQ=WEEKLY;BYDAY=FR;BYHOUR=21;BYMINUTE=0');

  // nextFriday: 월요일 → 그 주 금요일, 금요일 21시 전 → 오늘, 21시 후 → 다음 주
  assert.equal(nextFriday(new Date('2026-12-28T04:00:00Z')).date, '2027-01-01'); // 월 13:00 KST
  assert.equal(nextFriday(new Date('2027-01-01T11:30:00Z')).date, '2027-01-01'); // 금 20:30 KST
  assert.equal(nextFriday(new Date('2027-01-01T12:30:00Z')).date, '2027-01-08'); // 금 21:30 KST
  // 주간 .ics도 일반 .ics 검증기(토요일 10시)로는 통과하지 않는다 → 별도 검증기 사용 확인
  assert.equal(validateWeeklyIcs('BEGIN:VCALENDAR').ok, false);
  const sample = buildWeeklyReminderIcs({ date: new Date('2026-12-28T04:00:00Z'), pageUrl: `${SITE}/`, feedUrl: `${SITE}/feed.xml`, week: '2026-53' });
  assert.equal(validateWeeklyIcs(sample).ok, true);
  assert.equal(validateWeeklyIcs(clone(sample).replace('BYDAY=FR', 'BYDAY=MO')).ok, false);

  // 화면 링크: 홈·정적 페이지
  const indexShell = readFileSync(join(root, 'index.html'), 'utf8');
  for (const html of [indexShell, readFileSync(join(docs, 'index.html'), 'utf8')]) {
    assert.ok(html.includes('galmanhande-weekly-friday.ics'));
    assert.ok(html.includes('매주 금요일 밤 알림 받기 (.ics)'));
    assert.ok(html.includes('RSS 구독 (feed.xml)'));
  }
  const compare = readFileSync(join(docs, 'compare', 'sangdo', 'family-young', 'index.html'), 'utf8');
  assert.ok(compare.includes('../../../galmanhande-weekly-friday.ics'));
  assert.ok(compare.includes('../../../feed.xml'));
});

/* ── 5. 정적 RSS 피드 ───────────────────────── */

test('정적 RSS 피드: docs/feed.xml XML 파싱 — 측정 주 2026-53 · 발견 4건+ · 역설·영수증·맹점 · 사이트/원문 링크', () => {
  const file = join(docs, 'feed.xml');
  assert.ok(existsSync(file), 'feed.xml 없음');
  const xml = readFileSync(file, 'utf8');
  assert.ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
  const rss = parseXml(xml);
  assert.equal(rss.name, 'rss');
  assert.equal(rss.attrs.version, '2.0');
  const channel = find(rss, 'channel');
  assert.ok(channel);
  assert.ok(textOf(find(channel, 'title')).includes('2026-53'));
  assert.equal(textOf(find(channel, 'link')), `${SITE}/`);
  assert.ok(textOf(find(channel, 'description')).includes('2026-53'));
  assert.equal(textOf(find(channel, 'language')), 'ko');
  assert.ok(textOf(find(channel, 'lastBuildDate')).length > 10);
  const atomLink = findAll(channel, 'atom:link')[0];
  assert.ok(atomLink && atomLink.attrs.rel === 'self' && atomLink.attrs.href === `${SITE}/feed.xml` && atomLink.attrs.type === 'application/rss+xml');

  const items = findAll(channel, 'item');
  assert.ok(items.length >= 8, `item ${items.length}개`);
  const links = new Set();
  for (const it of items) {
    assert.ok(textOf(find(it, 'title')).length > 3);
    assert.ok(textOf(find(it, 'link')).startsWith(SITE));
    assert.ok(textOf(find(it, 'guid')).length > 10);
    assert.ok(textOf(find(it, 'description')).length > 20);
    links.add(textOf(find(it, 'link')));
  }
  // 데이터 발견 4건 + 역설 + 맹점 + 영수증 + 주간 알림
  for (const id of ['reach-30min', 'course-time-gap', 'radius-3km', 'genrank-weight-flips']) {
    assert.ok(links.has(`${SITE}/findings/#${id}`), `feed finding ${id}`);
  }
  assert.ok(links.has(`${SITE}/findings/#paradox`));
  assert.ok(links.has(`${SITE}/findings/#blindspot`));
  assert.ok(links.has(`${SITE}/compare/sangdo/family-young/`));
  assert.ok(links.has(`${SITE}/galmanhande-weekly-friday.ics`));
  // GenRank.com 원문 링크 포함
  assert.ok(xml.includes('https://www.genrank.com/ko-kr/w/2026-53/c/places-travel-attractions'));
  assert.ok(xml.includes('<source url="https://www.genrank.com/ko-kr/w/2026-53/c/'));
  assert.ok(xml.includes('매주 금요일 밤 9시 주간 알림'));
  // 측정 주 최신 + 비밀키 0
  assert.ok(!xml.includes('2026-52'));
  assert.ok(!xml.includes('grk_'));

  // <link rel="alternate" type="application/rss+xml"> 가 모든 HTML에 등록
  const htmlFiles = walk(docs, (f) => f.endsWith('.html'));
  assert.ok(htmlFiles.length >= 56);
  for (const f of htmlFiles) {
    const html = readFileSync(f, 'utf8');
    assert.match(html, /<link\s+rel="alternate"\s+type="application\/rss\+xml"[^>]*href="[^"]*feed\.xml"/, f);
  }
});

/* ── 6. README 상단 25줄 · 스크린샷 ─────────── */

test('README 맨 위 25줄: 한 줄 요약·배포 URL·GenRank API v2 경로·5개 categoryKey·실행 3줄·모바일 스크린샷', () => {
  const readme = readFileSync(join(root, 'README.md'), 'utf8');
  const lines = readme.split(/\r?\n/);
  const top = lines.slice(0, 25).join('\n');
  assert.ok(top.includes('https://et993382-droid.github.io/galmanhande/'), '배포 URL');
  assert.ok(
    top.includes('GET https://www.genrank.com/api/v2/categories/{categoryKey}/rankings?language=ko&limit=50'),
    'GenRank API v2 경로',
  );
  for (const key of [
    'places-travel-attractions',
    'places-shopping',
    'places-cultural',
    'places-entertainment',
    'events-cultural',
  ]) {
    assert.ok(top.includes(key), `categoryKey ${key}`);
  }
  assert.ok(top.includes('npm install'));
  assert.ok(top.includes('GENRANK_API_KEY=') && top.includes('npm run fetch:genrank'));
  assert.ok(top.includes('npm run build'));
  assert.ok(top.includes('npm test'));
  // v8 README 상단 갤러리: 모바일 v8 3장 + 데스크톱 v8 1장
  for (const name of ['mobile-v8-home.png', 'mobile-v8-switch.png', 'mobile-v8-evidence.png', 'desktop-v8-home.png']) {
    assert.ok(top.includes(`docs/screenshots/${name}`), `README 상단 스크린샷 ${name}`);
    const png = join(docs, 'screenshots', name);
    assert.ok(existsSync(png), `docs/screenshots/${name} 없음`);
    const buf = readFileSync(png);
    assert.deepEqual([...buf.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 'PNG 시그니처');
    if (name.startsWith('desktop')) assert.ok(buf.readUInt32BE(16) >= 1280 && buf.readUInt32BE(20) >= 800, `${name} 크기`);
    else assert.ok(buf.readUInt32BE(16) >= 390 && buf.readUInt32BE(20) >= 844, `${name} 크기`);
  }
  assert.ok(!/grk_[A-Za-z0-9_-]{12,}/.test(readme));
});

/* ── 7. v3 정적 산출물 · 소스 계약 ───────────── */

test('v3 정적 산출물: 홈·비교 페이지에 영수증·맹점 지수·주간 알림/RSS 버튼, 소스 계약', () => {
  const home = readFileSync(join(docs, 'index.html'), 'utf8');
  // v8 홈: 첫 화면은 날씨 × GenRank 교차 판독, 주간 알림·RSS 버튼과 이전 호 리포트 링크는 그 아래에 남는다
  assert.ok(!home.includes('id="time-theft-receipt"'));
  assert.ok(!home.includes('왕복 도둑맞은 시간'));
  assert.ok(home.includes('매주 금요일 밤 알림 받기 (.ics)'));
  assert.ok(home.includes('RSS 구독 (feed.xml)'));
  assert.ok(home.includes('id="wx-decision-wrap"'));
  assert.ok(home.includes('id="wx-readout"'));
  assert.ok(home.includes('./findings/'));

  const compare = readFileSync(join(docs, 'compare', 'sangdo', 'family-young', 'index.html'), 'utf8');
  assert.ok(compare.includes('id="receipt"'));
  assert.ok(compare.includes('id="time-theft-receipt"'));
  assert.ok(compare.includes('1시간 12분'));
  assert.ok(compare.includes('26.6km'));
  assert.ok(compare.includes('id="blindspot-table"'));
  assert.ok(compare.includes('매주 금요일 밤 알림 받기 (.ics)'));

  // 모든 비교 페이지 30개에 영수증·RSS 링크가 들어간다
  for (const dep of catalog.departures) {
    for (const slug of ['family-toddler', 'family-young', 'family-older', 'couple', 'friends']) {
      const html = readFileSync(join(docs, 'compare', dep.id, slug, 'index.html'), 'utf8');
      assert.ok(html.includes('id="time-theft-receipt"'), `${dep.id}/${slug}`);
      assert.ok(html.includes('galmanhande-weekly-friday.ics'), `${dep.id}/${slug}`);
      assert.ok(html.includes('feed.xml'), `${dep.id}/${slug}`);
    }
  }
  // findings·place 페이지에도 RSS·주간 알림 링크
  for (const rel of ['findings/index.html', 'place/n서울타워/index.html']) {
    const html = readFileSync(join(docs, rel), 'utf8');
    assert.ok(html.includes('galmanhande-weekly-friday.ics'), rel);
    assert.ok(html.includes('RSS 구독 (feed.xml)'), rel);
  }

  // 소스 계약: 앱(main.js)·캔버스(share-card.js)에 영수증/맹점/알림 구현이 있다
  const mainJs = readFileSync(join(root, 'src/main.js'), 'utf8');
  for (const token of ['btn-receipt-png', 'btn-receipt-copy', 'downloadReceiptCard', 'receiptSectionHtml', 'blindSpotRowsForSelection', 'renderBlindSpotTableHtml']) {
    assert.ok(mainJs.includes(token), `main.js ${token}`);
  }
  const shareJs = readFileSync(join(root, 'src/lib/share-card.js'), 'utf8');
  for (const token of ['buildReceiptCanvas', '주말 시간 도둑 영수증', 'downloadReceiptCard', 'receiptCardDataUrl', 'drawZigzag']) {
    assert.ok(shareJs.includes(token), `share-card.js ${token}`);
  }
  const css = readFileSync(join(root, 'src/styles.css'), 'utf8');
  for (const token of ['.receipt-card', '.receipt-tear', '.receipt-total', '.bs-meter', '.utility-bar', '.signal-paradox', '@media (max-width: 480px)']) {
    assert.ok(css.includes(token), `styles.css ${token}`);
  }
  // 저장소 전체: 산출물(docs)에는 grk_ 0건, 소스·문서에는 실제 키 형태(grk_ + 12자 이상) 0건
  for (const f of walk(docs)) {
    assert.ok(!readFileSync(f).includes(Buffer.from('grk_')), `grk_ in ${f}`);
  }
  for (const f of [...walk(join(root, 'src')), ...walk(join(root, 'scripts')), join(root, 'README.md'), join(root, 'index.html')]) {
    if (f.endsWith('.png')) continue;
    assert.ok(!/grk_[A-Za-z0-9_-]{12,}/.test(readFileSync(f, 'utf8')), `API 키 형태 in ${f}`);
  }
});

/* ── 8. N서울타워 slug ─────────────────────── */

test('N서울타워 GenRank slug·원문 URL: 스냅샷에서 확인(n서울타워 · 관광 1위 · 116.1471)', () => {
  const travel = snapshot.categories.find((c) => c.key === 'places-travel-attractions');
  const tower = travel.rankings.find((r) => r.name === 'N서울타워');
  assert.ok(tower);
  assert.equal(tower.slug, 'n서울타워');
  assert.equal(tower.rank, 1);
  assert.equal(tower.score, 116.1471);
  assert.equal(tower.previousRank, 1);
  assert.equal(entityUrl(tower.slug), 'https://www.genrank.com/ko-kr/e/n%EC%84%9C%EC%9A%B8%ED%83%80%EC%9B%8C');
  const placeHtml = readFileSync(join(docs, 'place', 'n서울타워', 'index.html'), 'utf8');
  assert.ok(placeHtml.includes('https://www.genrank.com/ko-kr/e/n%EC%84%9C%EC%9A%B8%ED%83%80%EC%9B%8C'));
  assert.ok(placeHtml.includes('116.1471'));
  // 영수증에서도 같은 slug
  const res = buildResult({ snapshot, catalog, departureId: 'sangdo', companionId: 'family', mode: 'both', age: 'young' });
  const receipt = computeReceipt(res);
  const basis = receipt.genrankBasis.find((g) => g.name === 'N서울타워');
  assert.equal(basis.slug, 'n서울타워');
  assert.equal(entityUrl(basis.slug), entityUrl('n서울타워'));
});
