// v4 회귀 테스트 — ① 장소 옆 인라인 GenRank.com 원문 링크 ② 첫 화면 슬림화
// ③ GenRank 실측 지표(rank·score·previousRank·Top 10) 근거 ④ 빈 결과·느린 응답·요청 실패 3종 상태 UI ⑤ 모바일 스크린샷
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, extname } from 'node:path';
import { buildResult } from '../src/lib/course.js';
import {
  buildEvidence,
  renderEvidenceHtml,
  categoryTopN,
  countFlipsAcrossProfiles,
  ESTIMATE_BADGE_TEXT,
} from '../src/lib/evidence.js';
import { entityUrl, editionUrl } from '../src/lib/genrank.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const docs = join(root, 'docs');
const snapshot = JSON.parse(readFileSync(join(root, 'src/data/genrank-snapshot.json'), 'utf8'));
const catalog = JSON.parse(readFileSync(join(root, 'src/data/catalog.json'), 'utf8'));
const indexShell = readFileSync(join(root, 'index.html'), 'utf8');
const home = readFileSync(join(docs, 'index.html'), 'utf8');
const mainJs = readFileSync(join(root, 'src/main.js'), 'utf8');
const readme = readFileSync(join(root, 'README.md'), 'utf8');
const readmeTop = readme.split(/\r?\n/).slice(0, 25).join('\n');

const PROFILE_SLUGS = ['family-toddler', 'family-young', 'family-older', 'couple', 'friends'];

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

/* ── 1. 인라인 GenRank.com 원문 링크 ─────────────── */

test('인라인 링크 ①: 홈 정적 결과의 장소 행(비교 카드·타임라인) 바로 옆에 GenRank.com 원문 링크', () => {
  // 비교 카드: 장소 이름 </span> 바로 다음에 인라인 링크
  const cmpStops = [...home.matchAll(/<li class="cmp-stop">.*?<\/li>/g)].map((m) => m[0]);
  assert.ok(cmpStops.length >= 6, `cmp-stop ${cmpStops.length}개`);
  for (const li of cmpStops) {
    assert.match(li, /<span class="cmp-stop-name">[^<]+<\/span><a class="gr-link gr-link--(entity|edition)[^"]*" data-gr-inline="(entity|edition)" href="https:\/\/www\.genrank\.com\//, li);
  }
  // 서울 인기 코스 장소(경복궁·광장시장·N서울타워)는 장소 원문 /ko-kr/e/{slug} 링크
  for (const [name, slug] of [
    ['경복궁', '경복궁'],
    ['광장시장', '광장시장'],
    ['N서울타워', 'n서울타워'],
  ]) {
    assert.ok(
      cmpStops.some(
        (li) => li.includes(`>${name}</span>`) && li.includes(`href="${entityUrl(slug).replace(/&/g, '&amp;')}"`),
      ),
      `${name} 인라인 원문 링크`,
    );
  }
  // 타임라인 stop-head: <h3>장소</h3> 바로 뒤에 인라인 링크
  const stopHeads = [...home.matchAll(/<div class="stop-head">.*?<\/div>/g)].map((m) => m[0]);
  assert.ok(stopHeads.length >= 6, `stop-head ${stopHeads.length}`);
  for (const head of stopHeads) {
    assert.match(head, /<h3>[^<]+<\/h3><a class="gr-link gr-link--(entity|edition)" data-gr-inline="(entity|edition)" href="https:\/\/www\.genrank\.com\//, head);
  }
  // slug가 있는 장소(경복궁·N서울타워)는 장소 원문, 없는 장소(보라매공원 등)는 카테고리 순위표로 연결
  assert.ok(home.includes(`href="${entityUrl('n서울타워').replace(/&/g, '&amp;')}"`));
  assert.match(home, /보라매공원<\/span><a class="gr-link gr-link--edition[^"]*" data-gr-inline="edition" href="https:\/\/www\.genrank\.com\/ko-kr\/w\/2026-53\/c\/places-travel-attractions"/);
});

test('인라인 링크 ②: 비교 30페이지 — 코스 타임라인 stop-head · 비교표 경유지 · 영수증 근거 · 배지 모두 원문 링크', () => {
  const sample = readFileSync(join(docs, 'compare', 'sangdo', 'family-young', 'index.html'), 'utf8');
  // stop-head
  const heads = [...sample.matchAll(/<div class="ssg-stop-head">.*?<\/div>/g)].map((m) => m[0]);
  assert.ok(heads.length >= 6, `ssg-stop-head ${heads.length}`);
  for (const head of heads) {
    assert.match(head, /class="gr-link gr-link--(entity|edition)[^"]*" data-gr-inline="(entity|edition)" href="https:\/\/www\.genrank\.com\//, head);
  }
  // 비교표 경유지 셀: 장소 이름이 GenRank.com 원문 링크
  const compareTable = sample.match(/<table class="ssg-table">[\s\S]*?<\/table>/)[0];
  for (const name of ['경복궁', '광장시장', 'N서울타워']) {
    assert.ok(compareTable.includes(`class="place-entity-link" data-gr-inline="entity" href="https://www.genrank.com/ko-kr/e/`) && compareTable.includes(`>${name}</a>`), `비교표 ${name}`);
  }
  // 영수증 GenRank 근거: N서울타워 옆 원문 링크
  const basis = sample.match(/<div class="receipt-basis">[\s\S]*?<\/div>/)[0];
  assert.ok(basis.includes(`href="${entityUrl('n서울타워')}"`), '영수증 근거 N서울타워 원문 링크');
  assert.match(basis, /<b>N서울타워<\/b> <a class="gr-link gr-link--entity" data-gr-inline="entity"/);
  // 배지도 장소 원문으로 연결
  assert.match(sample, /<a class="ssg-badge ssg-badge--entity" data-gr-inline="entity" href="https:\/\/www\.genrank\.com\/ko-kr\/e\//);

  for (const dep of catalog.departures) {
    for (const slug of PROFILE_SLUGS) {
      const html = readFileSync(join(docs, 'compare', dep.id, slug, 'index.html'), 'utf8');
      const entityCount = (html.match(/data-gr-inline="entity"/g) ?? []).length;
      assert.ok(entityCount >= 3, `${dep.id}/${slug} entity 링크 ${entityCount}`);
      assert.ok(html.includes('id="genrank-evidence"'), `${dep.id}/${slug} evidence`);
    }
  }
});

test('인라인 링크 ③: findings 카테고리 Top 10 50곳 · 장소 24페이지도 데이터 옆 원문 링크', () => {
  const findings = readFileSync(join(docs, 'findings', 'index.html'), 'utf8');
  const top = categoryTopN(snapshot, 10);
  assert.equal(top.length, 5);
  assert.equal(top.flatMap((c) => c.rows).length, 50);
  for (const c of top) {
    for (const r of c.rows) {
      assert.ok(findings.includes(`href="${entityUrl(r.slug).replace(/&/g, '&amp;')}"`), `findings entity ${r.name}`);
    }
  }
  const entityCount = (findings.match(/data-gr-inline="entity"/g) ?? []).length;
  assert.ok(entityCount >= 50, `findings entity 링크 ${entityCount}`);
  // 표의 장소 이름 셀도 원문 링크 (place-entity-link)
  assert.ok(findings.includes('class="place-entity-link" data-gr-inline="entity"'));

  const placeDirs = readdirSync(join(docs, 'place'));
  for (const slug of placeDirs) {
    const html = readFileSync(join(docs, 'place', slug, 'index.html'), 'utf8');
    assert.match(html, /<h1>[^<]+ <a class="gr-link gr-link--entity" data-gr-inline="entity" href="https:\/\/www\.genrank\.com\/ko-kr\/e\//);
    assert.match(html, /<td data-label="원문"><a class="gr-link gr-link--entity" data-gr-inline="entity"/);
  }
});

test('인라인 링크 ④: 동적 렌더(main.js·map.js)도 장소 옆 원문 링크 — badgesHtml·inlineGrLink·popup', () => {
  for (const token of ['inlineGrLink', 'data-gr-inline', 'gr-link gr-link--${kind}', 'compareStopsHtml', 'genrankSignal', 'entityUrl(stop.genrankSlug']) {
    assert.ok(mainJs.includes(token), `main.js ${token}`);
  }
  const mapJs = readFileSync(join(root, 'src/lib/map.js'), 'utf8');
  assert.ok(mapJs.includes("data-gr-inline=\"${entity ? 'entity' : 'edition'}\""));
  assert.ok(mapJs.includes('entityUrl(stop.genrankSlug ?? g.placeId)'));
});

/* ── 2. 첫 화면 슬림화 ───────────────────────────── */

test('슬림 첫 화면 ①: index.html 구조 — 한 줄 가치 → 출발지 선택(cond-bar) → 비교 결과, 긴 섹션은 접힘', () => {
  const heroIdx = indexShell.indexOf('id="hero-strip"');
  const condIdx = indexShell.indexOf('<div class="cond-bar"');
  const stripIdx = indexShell.indexOf('id="source-strip"');
  const mapIdx = indexShell.indexOf('<main class="map-pane"');
  const panelIdx = indexShell.indexOf('<aside class="panel"');
  assert.ok(heroIdx > 0 && heroIdx < condIdx && condIdx < stripIdx && stripIdx < mapIdx && mapIdx < panelIdx);
  // hero는 한 줄 h1만 — hero-sub·signal-strip은 cond-bar보다 아래(첫 화면 밖)
  const topBeforeCond = indexShell.slice(heroIdx, condIdx);
  assert.ok(!topBeforeCond.includes('class="hero-sub"'), 'hero-sub가 첫 화면에 남아 있음');
  assert.ok(!topBeforeCond.includes('signal-strip'), 'signal-strip이 첫 화면에 남아 있음');
  assert.equal((topBeforeCond.match(/<h1/g) ?? []).length, 1);
  assert.match(topBeforeCond, /<h1 class="hero-line">[^<]+<\/h1>/);
  // signal-strip·hero-sub·RSS/캘린더 유틸 바는 panel 안(폴드)으로 이동
  assert.ok(indexShell.indexOf('id="signal-strip"') > panelIdx);
  assert.ok(indexShell.indexOf('id="more-fold"') > panelIdx);
  assert.ok(indexShell.indexOf('id="hero-sub"') > panelIdx);
  // 접힘 패널: 영수증·지표 근거·상태 안내·더 보기
  for (const id of ['state-note', 'more-fold']) {
    assert.ok(indexShell.includes(`id="${id}"`), `index.html #${id}`);
  }
  // 홈 정적 결과: 비교 카드가 #result 첫 요소, 영수증·지표 근거는 접힘(details)
  const resultStart = home.slice(home.indexOf('<div id="result"'));
  assert.match(resultStart, /^<div id="result"[^>]*><section class="compare compare--v4"/);
  assert.ok(home.includes('<details class="fold fold--receipt" id="fold-receipt">'));
  assert.ok(home.includes('<details class="fold fold--evidence" id="fold-evidence">'));
  assert.ok(home.indexOf('id="fold-receipt"') < home.indexOf('class="course course--route"'), '영수증 접힘이 코스 타임라인보다 위');
  assert.ok(home.indexOf('id="fold-evidence"') < home.indexOf('class="course course--route"'));
  // 홈 ssg 리포트의 데이터 발견·맹점·장소·비교 링크는 ssg-fold 접힘
  for (const id of ['home-fold-findings', 'home-fold-blindspot', 'home-fold-places', 'home-fold-compare']) {
    assert.ok(home.includes(`<details class="fold ssg-fold" id="${id}">`), `docs/index.html #${id}`);
  }
  // 모바일 지도 높이 축소 규칙
  const css = readFileSync(join(root, 'src/styles.css'), 'utf8');
  assert.match(css, /@media \(max-width: 480px\) \{[\s\S]*?\.map-pane \{[\s\S]*?height: 24vh;/);
  assert.ok(css.includes('.compare--v4'));
  assert.ok(css.includes('.cmp-stops'));
  assert.ok(css.includes('.fold > summary'));
});

/* ── 3. GenRank 실측 지표 근거 ───────────────────── */

test('지표 근거 ①: buildEvidence — rank·score·previousRank·Top 10 실측값 (상도동·아이랑·유치·초등저)', () => {
  const ev = buildEvidence({ snapshot, catalog, departureId: 'sangdo', companionId: 'family', age: 'young' });
  assert.equal(ev.week, '2026-53');
  assert.equal(ev.slotCount, 3);
  assert.equal(ev.flipCount, 1);
  assert.equal(ev.top10Count, 50);
  assert.ok(ev.moverCount > 0, `moverCount ${ev.moverCount}`);
  assert.equal(ev.slots.length, 3);
  const afternoon = ev.slots.find((s) => s.slot === '오후');
  assert.equal(afternoon.chosen.name, 'N서울타워');
  assert.equal(afternoon.chosen.rank, 1);
  assert.equal(afternoon.chosen.scoreValue, 116.1471);
  assert.equal(afternoon.chosen.previousRank, 1);
  assert.equal(afternoon.chosen.categoryShort, '관광 명소');
  assert.equal(afternoon.chosen.entityHref, entityUrl('n서울타워'));
  assert.equal(afternoon.flip, true);
  assert.equal(afternoon.fitOnly.name, '국립중앙박물관 어린이박물관');
  // 경복궁·광장시장 실제 필드
  const morning = ev.slots.find((s) => s.slot === '오전');
  assert.equal(morning.chosen.name, '경복궁');
  assert.equal(morning.chosen.rank, 8);
  assert.equal(morning.chosen.scoreValue, 54.8114);
  assert.equal(morning.chosen.previousRank, 7);
  assert.ok(morning.chosen.changeLabel.includes('▼1'));
  const lunch = ev.slots.find((s) => s.slot === '점심');
  assert.equal(lunch.chosen.name, '광장시장');
  assert.equal(lunch.chosen.rank, 3);
  assert.equal(lunch.chosen.scoreValue, 92.6963);
  assert.ok(lunch.chosen.changeLabel.includes('▲1'));

  // 카테고리 Top 10 — 5개 카테고리 × 10 = 50, 각 행에 원문 링크·점수·지난주
  const top = categoryTopN(snapshot, 10);
  assert.equal(top.length, 5);
  for (const c of top) {
    assert.equal(c.rows.length, 10);
    assert.ok(c.rows[0].entityHref.startsWith('https://www.genrank.com/ko-kr/e/'));
    assert.ok(Number.isFinite(c.rows[0].score));
    assert.ok(c.rows.every((r) => Number.isFinite(r.rank) && typeof r.changeLabel === 'string'));
  }
  // 프로필 5종 15칸 중 3칸 변경
  const flips = countFlipsAcrossProfiles({ snapshot, catalog, departureId: 'sangdo' });
  assert.equal(flips.total, 15);
  assert.equal(flips.count, 3);

  // 렌더 HTML: 실측 필드 이름·수식·추정 배지 분리
  const html = renderEvidenceHtml(ev, { top10Open: true });
  for (const token of ['rank', 'score', 'previousRank', '0.1×적합도', '1.0×정규화', '카테고리별', 'Top 10', 'data-evidence-top10="1"', 'est-badge', '추정']) {
    assert.ok(html.includes(token), `evidence html ${token}`);
  }
  assert.ok(html.includes('116.1471'));
  assert.ok(html.includes('92.6963'));
  assert.ok(html.includes('54.8114'));
  assert.ok(html.includes('href="https://www.genrank.com/ko-kr/e/%EC%84%9C%EC%9A%B8%EC%88%B2"') || html.includes('서울숲'));
});

test('지표 근거 ②: findings #genrank-evidence · 홈 #gr-evidence-home · 비교 페이지 반영 + 추정 배지 분리', () => {
  const findings = readFileSync(join(docs, 'findings', 'index.html'), 'utf8');
  assert.ok(findings.includes('id="genrank-evidence"'));
  assert.ok(findings.includes('지표가 코스를 바꾼 방법'));
  assert.ok(findings.includes('data-evidence="genrank-v2"'));
  assert.ok(findings.includes('data-evidence-top10="1"'));
  assert.ok(findings.includes('15칸'));
  assert.ok(findings.includes('116.1471'));
  assert.ok(findings.includes('N서울타워'));
  assert.ok(findings.includes('est-badge'));
  assert.ok(findings.includes(ESTIMATE_BADGE_TEXT) || findings.includes('직선거리×1.32'));

  assert.ok(home.includes('id="gr-evidence-home"'));
  assert.ok(home.includes('data-evidence="genrank-v2"'));
  assert.ok(home.includes('est-badge'));

  const compare = readFileSync(join(docs, 'compare', 'sangdo', 'family-young', 'index.html'), 'utf8');
  assert.ok(compare.includes('id="genrank-evidence"'));
  assert.ok(compare.includes('data-evidence="genrank-v2"'));
  assert.ok(compare.includes('est-badge'));

  // 이동 시간 표기 곳곳에 추정 배지
  for (const html of [home, compare, findings]) {
    assert.ok((html.match(/class="est-badge" data-est="move-model"/g) ?? []).length >= 2, 'est-badge 2곳 이상');
  }
  // 소스: evidence.js 계약
  const evidenceJs = readFileSync(join(root, 'src/lib/evidence.js'), 'utf8');
  for (const token of ['buildEvidence', 'renderEvidenceHtml', 'categoryTopN', 'rankChangeOf', 'previousRank', 'ESTIMATE_BADGE_TEXT']) {
    assert.ok(evidenceJs.includes(token), `evidence.js ${token}`);
  }
});

/* ── 4. 3종 상태 UI ──────────────────────────────── */

test('3종 상태 UI: 빈 결과·느린 응답·요청 실패 — 코드·HTML·README 상단에 모두 있다', () => {
  for (const token of ['state-panel state-empty', 'state-panel state-error', "showSlowState", "$('state-slow')", 'SLOW_RESPONSE_DELAY_MS', 'renderEmptyState', 'hideSlowState', 'beginSlowWatch', 'demoState', '저장 스냅샷으로 보기', '응답이 느려', '요청 실패']) {
    assert.ok(mainJs.includes(token), `main.js ${token}`);
  }
  assert.ok(mainJs.includes('SLOW_RESPONSE_DELAY_MS = 600'));
  assert.ok(mainJs.includes('timeoutMs = 8000') || mainJs.includes('8초'));

  assert.ok(indexShell.includes('id="state-slow"'));
  assert.ok(indexShell.includes('id="btn-slow-cancel"'));
  assert.ok(indexShell.includes('id="state-note"'));
  for (const id of ['state-empty-note', 'state-slow-note', 'state-error-note']) {
    assert.ok(indexShell.includes(`id="${id}"`), `index.html ${id}`);
  }
  assert.ok(home.includes('id="state-note"'));
  assert.ok(home.includes('state-panel state-slow'));

  // README 상단 25줄에 3종 상태 요약
  assert.ok(readmeTop.includes('3종 상태 UI'));
  for (const token of ['#state-empty', '#state-slow', '#state-error', '#fallback-banner', '다시 시도', '600ms', '8초']) {
    assert.ok(readmeTop.includes(token), `README 상단 ${token}`);
  }
  assert.ok(readme.includes('### 0-1. 3종 상태 UI'));
  const demo = buildResult({ snapshot, catalog, departureId: 'sangdo', companionId: 'family', mode: 'both', age: 'young' });
  assert.equal(demo.error, null);
  assert.equal(demo.route.stops.length, 3);
});

/* ── 5. v4 모바일 스크린샷 · 키 유출 ─────────────── */

test('v4 모바일 스크린샷 390×844 — mobile-home · mobile-compare · mobile-findings 실제 빌드 캡처', () => {
  for (const name of ['mobile-home.png', 'mobile-compare.png', 'mobile-findings.png', 'mobile-receipt.png']) {
    assert.ok(readmeTop.includes(`docs/screenshots/${name}`) || name === 'mobile-receipt.png', `README ${name}`);
    const p = join(docs, 'screenshots', name);
    assert.ok(existsSync(p), `docs/screenshots/${name} 없음`);
    const buf = readFileSync(p);
    assert.deepEqual([...buf.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const w = buf.readUInt32BE(16);
    const h = buf.readUInt32BE(20);
    assert.ok(w >= 390 && h >= 844, `${name} ${w}×${h}`);
    assert.ok(buf.length > 20000, `${name} ${buf.length}B`);
    // public/screenshots에도 같은 파일(빌드 시 docs로 복사)
    assert.ok(existsSync(join(root, 'public', 'screenshots', name)), `public/screenshots/${name}`);
  }
  assert.ok(readmeTop.includes('mobile-home.png') && readmeTop.includes('mobile-compare.png') && readmeTop.includes('mobile-findings.png'));
});

test('API 키 유출 0건: docs·src·scripts·README 전체에서 grk_ 없음', () => {
  for (const f of [...walk(docs), ...walk(join(root, 'src')), ...walk(join(root, 'scripts'))]) {
    if (extname(f) === '.png') continue;
    const buf = readFileSync(f);
    if (f.startsWith(docs)) assert.ok(!buf.includes(Buffer.from('grk_')), `grk_ in ${f}`);
    else assert.ok(!/grk_[A-Za-z0-9_-]{12,}/.test(buf.toString('utf8')), `API 키 형태 in ${f}`);
  }
  assert.ok(!/grk_[A-Za-z0-9_-]{12,}/.test(readme));
});
