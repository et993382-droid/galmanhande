// v5 회귀 테스트 — ① 첫 화면 실측 숫자 3칸(fact-strip) ② 출발지 기준 순위 역전율
// ③ 「주말 신문 × 지도」 에디토리얼 디자인 토큰 ④ 56페이지 전수 title·description·og·canonical
// ⑤ 상투어 0건 · v4 보존(인라인 GenRank 링크 · 3종 상태 UI · grk_ 0건)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, extname } from 'node:path';
import { buildEvidence } from '../src/lib/evidence.js';
import { computeFindings } from '../src/lib/findings.js';
import { computeDepartureReversals, computeReversalStats } from '../src/lib/reversal.js';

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

const htmlPages = walk(docs, (f) => f.endsWith('index.html'));

/* ── 1. 상투어 0건 ─────────────────────────────── */
test('상투어 0건: "한눈에"·"쉽고 빠른"·"맞춤 추천"·"간편하게"·"최적의"·"완벽한"·"스마트하게"가 소스·문서·산출물에 없다', () => {
  const banned = ['한눈에', '쉽고 빠른', '맞춤 추천', '간편하게', '최적의', '완벽한', '스마트하게', '놀라운'];
  const files = [
    join(root, 'index.html'),
    join(root, 'README.md'),
    join(root, 'VIDEO_SCRIPT.md'),
    ...walk(join(root, 'src'), (f) => /\.(js|css|json)$/.test(f)),
    ...walk(join(root, 'scripts'), (f) => extname(f) === '.mjs'),
    ...htmlPages,
  ];
  for (const f of files) {
    const text = readFileSync(f, 'utf8');
    for (const word of banned) {
      assert.ok(!text.includes(word), `${word} 발견: ${f}`);
    }
  }
  // 첫 화면 헤드라인은 지금 조건의 실수치 (장소·분)
  const hero = indexShell.match(/<h1 class="hero-line">([^<]+)<\/h1>/);
  assert.ok(hero, 'hero-line h1');
  assert.ok(hero[1].includes('상도동') && hero[1].includes('27분') && hero[1].includes('1시간 3분'), hero[1]);
  assert.ok(home.includes('상도동 → 보라매공원 3곳 27분, 서울 인기 3곳은 1시간 3분'));
});

/* ── 2. 출발지 기준 순위 역전율 ──────────────────── */
test('역전율 ①: computeReversalStats — 상위 10위 매칭 명소 10곳 · 비교 쌍 41 · 출발지별 실측값', () => {
  const all = computeDepartureReversals({ snapshot, catalog });
  assert.equal(all.topCount, 10);
  assert.equal(all.pairsTotal, 41);
  const byId = Object.fromEntries(all.rows.map((r) => [r.departureId, r]));
  assert.equal(byId.sangdo.invertedPairs, 15);
  assert.equal(byId.sangdo.percent, 37);
  assert.equal(byId.hongdae.invertedPairs, 26);
  assert.equal(byId.hongdae.percent, 63);
  assert.equal(byId.gangnam.invertedPairs, 9);
  assert.equal(byId.gangnam.percent, 22);
  assert.equal(byId.seoul.invertedPairs, 18);
  assert.equal(byId.pangyo.invertedPairs, 14);
  assert.equal(byId.suwon.invertedPairs, 14);
  assert.equal(all.best.departureId, 'hongdae');
  assert.equal(all.worst.departureId, 'gangnam');
  // 상도동 최대 역전 사례: 7위 롯데월드몰 54분 ↔ 8위 여의도 더현대 서울 16분 (38분)
  assert.equal(byId.sangdo.example.higher.name, '롯데월드몰');
  assert.equal(byId.sangdo.example.higher.minutes, 54);
  assert.equal(byId.sangdo.example.lower.name, '여의도 더현대 서울');
  assert.equal(byId.sangdo.example.lower.minutes, 16);
  assert.equal(byId.sangdo.example.diff, 38);
  // buildEvidence에 선택 출발지 기준 reversals가 붙는다
  const ev = buildEvidence({ snapshot, catalog, departureId: 'hongdae', companionId: 'couple', age: null });
  assert.equal(ev.reversals.invertedPairs, 26);
  assert.equal(ev.reversals.percent, 63);
  const direct = computeReversalStats({ snapshot, catalog, point: { lat: 37.5088, lng: 126.9636 } });
  assert.ok(direct.pairsTotal === 41 && direct.invertedPairs >= 0);
});

test('역전율 ②: docs/findings/index.html #reversals · 홈 정적 리포트 · 티저 칩에 실수치가 그대로 있다', () => {
  const findingsHtml = readFileSync(join(docs, 'findings', 'index.html'), 'utf8');
  assert.ok(findingsHtml.includes('id="reversals"'));
  assert.ok(findingsHtml.includes('출발지 기준 순위 역전율'));
  assert.ok(findingsHtml.includes('22%~63%'));
  assert.ok(findingsHtml.includes('강남역 9/41쌍(22%)'));
  assert.ok(findingsHtml.includes('홍대입구 26/41쌍(63%)'));
  assert.ok(findingsHtml.includes('상도동'));
  assert.ok(findingsHtml.includes('15/41'));
  assert.ok(findingsHtml.includes('7위 롯데월드몰 64분'));
  assert.ok(findingsHtml.includes('47분'));
  // 티저 칩 (신호 스트립) + 홈 정적 리포트 접힘 안의 역전율 블록
  assert.ok(home.includes('signal-reversal'));
  assert.ok(home.includes('findings/#reversals'));
  assert.ok(home.includes('id="ssg-reversals"'));
  assert.match(home, /강남역 22% ↔ 홍대입구 63%/);
});

/* ── 3. 첫 화면 실측 숫자 3칸 (fact-strip) ─────────── */
test('fact-strip ①: 비교 카드 바로 아래·접힘 밖에 38/50 · 15/41 · 0↔10 이 실측값 그대로 있다', () => {
  const ev = buildEvidence({ snapshot, catalog, departureId: 'sangdo', companionId: 'family', age: 'young' });
  const findings = computeFindings({ snapshot, catalog });
  const moverPct = Math.round((ev.moverCount / ev.top10Count) * 100);
  assert.equal(ev.top10Count, 50);
  assert.equal(ev.moverCount, 38);
  assert.equal(moverPct, 76);
  assert.equal(ev.reversals.invertedPairs, 15);
  assert.equal(ev.reversals.pairsTotal, 41);
  const rt = findings.paradox.find((p) => p.id === 'roundtrip-2h');
  const counts = rt.rows.map((r) => r.count);
  assert.equal(Math.min(...counts), 0);
  assert.equal(Math.max(...counts), 10);

  assert.ok(home.includes('<section class="fact-strip" id="fact-strip"'));
  const start = home.indexOf('<div id="result"');
  const compareEnd = home.indexOf('</section>', home.indexOf('class="compare compare--v4"'));
  const factIdx = home.indexOf('id="fact-strip"');
  const foldIdx = home.indexOf('<details class="fold fold--evidence"');
  const actionIdx = home.indexOf('<div class="action-bar"');
  assert.ok(compareEnd > 0 && factIdx > compareEnd, 'fact-strip은 비교 카드 뒤');
  assert.ok(factIdx < actionIdx, 'fact-strip은 실행 버튼 앞');
  assert.ok(factIdx < foldIdx, 'fact-strip은 접힘(details.fold)보다 앞 — 접힘 안이 아니다');
  // fact-strip 앞에 <details>가 열려 있지 않다
  const beforeFact = home.slice(start, factIdx);
  assert.equal((beforeFact.match(/<details/g) ?? []).length, (beforeFact.match(/<\/details>/g) ?? []).length);

  assert.match(home, /<span class="fact-num">38<span class="fact-den">\/50<\/span><\/span>/);
  assert.match(home, /<span class="fact-num">15<span class="fact-den">\/41<\/span><\/span>/);
  assert.match(home, /<span class="fact-num">0<span class="fact-arrow">↔<\/span>10<\/span>/);
  assert.ok(home.includes('76%'));
  assert.ok(home.includes('37%'));
  assert.ok(home.includes('상도동 최대 역전'));
  assert.ok(home.includes('54분 ↔ 8위 여의도 더현대 서울 16분'));
  assert.ok(home.includes('38분 차이'));
  // v4의 접힘 안내선(compare-gr)은 팩트 스트립으로 승격돼 카드에서 빠졌다
  assert.ok(!home.includes('class="compare-gr"'));
});

test('fact-strip ②: main.js 동적 렌더 — 조건 바뀌면 헤드라인·역전 숫자·사례가 함께 갱신', () => {
  for (const token of [
    "import { renderFactStripHtml } from './lib/fact-strip.js'",
    'renderFactStripHtml({ evidence: state.evidence, findings: state.findings',
    'syncHeroLine(res)',
    'function syncHeroLine',
    '${fact}',
  ]) {
    assert.ok(mainJs.includes(token), `main.js ${token}`);
  }
  const factJs = readFileSync(join(root, 'src/lib/fact-strip.js'), 'utf8');
  for (const token of ['export function renderFactStripHtml', 'fact-reversal', 'fact-foot', 'fact-movers', 'fact-roundtrip', 'const ex = rev?.example', 'rev.percent']) {
    assert.ok(factJs.includes(token), `fact-strip.js ${token}`);
  }
});

/* ── 4. 「주말 신문 × 지도」 에디토리얼 디자인 시스템 ── */
test('디자인 시스템: 서체·여백·색 역할·터치 44px·카드 밀도 토큰이 CSS 주석·:root·README에 있다', () => {
  for (const token of [
    '주말 신문 × 지도',
    '--serif:',
    'Noto Serif KR',
    '--paper: #fcfbf7',
    '--paper-line: #dad5c7',
    '--rule: #111827',
    '--route: #1d4ed8',
    '--signal: #b42318',
    '--live: #067647',
    '--touch: 44px',
    '--gutter: 16px',
    '8px 격자',
    '.fact-strip',
    '.fact-num',
    '.hero-dateline',
    '.appbar-issue',
    ".tabs button::before",
    'attr(data-no)',
  ]) {
    assert.ok(css.includes(token), `styles.css ${token}`);
  }
  assert.ok(indexShell.includes('fonts.googleapis.com/css2?family=Noto+Serif+KR'));
  assert.ok(indexShell.includes('class="hero-dateline"'));
  assert.ok(indexShell.includes('class="appbar-issue"'));
  assert.ok(indexShell.includes('data-no="01"') && indexShell.includes('data-no="03"'));
  assert.match(css, /min-height: var\(--touch\)/);
  // README 디자인 의도 표
  assert.ok(readme.includes('### 0-2. 디자인 시스템 — 「주말 신문 × 지도」'));
  for (const token of ['**서체**', '**여백**', '**색 역할**', '**터치 타겟**', '**카드 밀도**']) {
    assert.ok(readme.includes(token), `README ${token}`);
  }
});

/* ── 5. 검색 노출 — 56페이지 전수 title·description·og·canonical ── */
test('SEO 56페이지 전수: 한 줄 description·고유 title/description·og:title·og:description·canonical·twitter·robots', () => {
  assert.equal(htmlPages.length, 56);
  const titles = new Map();
  const descs = new Map();
  for (const f of htmlPages) {
    const html = readFileSync(f, 'utf8');
    const rel = f.slice(docs.length);
    const title = html.match(/<title>([^<]+)<\/title>/)?.[1] ?? '';
    const desc = html.match(/<meta name="description" content="([^"]+)" \/>/)?.[1] ?? '';
    const ogTitle = html.match(/<meta property="og:title" content="([^"]+)" \/>/)?.[1] ?? '';
    const ogDesc = html.match(/<meta property="og:description" content="([^"]+)" \/>/)?.[1] ?? '';
    const canonical = html.match(/<link rel="canonical" href="([^"]+)" \/>/)?.[1] ?? '';
    const twTitle = html.match(/<meta name="twitter:title" content="([^"]+)" \/>/)?.[1] ?? '';
    assert.ok(title.length >= 15, `${rel} title`);
    assert.ok(desc.length >= 40, `${rel} description 길이 ${desc.length}`);
    assert.ok(ogTitle.length >= 15, `${rel} og:title`);
    assert.ok(ogDesc.length >= 40, `${rel} og:description`);
    assert.ok(canonical.startsWith('https://et993382-droid.github.io/galmanhande/'), `${rel} canonical ${canonical}`);
    assert.ok(twTitle.length >= 15, `${rel} twitter:title`);
    assert.ok(html.includes('<meta name="robots" content="index, follow" />'), `${rel} robots`);
    // 한 줄로 적힌 description/og 태그인지 (여러 줄로 쪼개짐 없음)
    assert.ok(!/<meta\s*\n/.test(html), `${rel} 여러 줄 meta`);
    assert.ok(!titles.has(title), `${rel} title 중복: ${title}`);
    assert.ok(!descs.has(desc), `${rel} description 중복`);
    titles.set(title, rel);
    descs.set(desc, rel);
  }
  // 홈
  assert.ok(htmlPages.includes(join(docs, 'index.html')));
  assert.ok(home.includes('<title>갈만한데 — 상도동 출발 주말 코스 4.6km·27분 vs 서울 인기 18km·1시간 3분</title>'));
  assert.ok(home.includes('<meta property="og:locale" content="ko_KR" />'));
  assert.ok(home.includes('"@type":"WebSite"'));
  // sitemap 56 URL
  const sitemap = readFileSync(join(docs, 'sitemap.xml'), 'utf8');
  assert.equal((sitemap.match(/<loc>/g) ?? []).length, 56);
  // 비교 페이지 title에 실수치
  const compare = readFileSync(join(docs, 'compare', 'sangdo', 'family-young', 'index.html'), 'utf8');
  assert.match(compare, /<title>상도동 출발 아이랑 · 유치·초등저 \(5~9세\) 주말 코스 — 동네 4\.6km·27분 vs 서울 인기 18km·1시간 3분 · 갈만한데<\/title>/);
});

/* ── 6. v4 보존 — 인라인 GenRank 링크 · 3종 상태 UI · grk_ 0건 ── */
test('v4 보존: data-gr-inline="entity" 링크 251건 이상 · 3종 상태 UI · grk_ 0건 · 스크린샷 PNG', () => {
  let entity = 0;
  for (const f of htmlPages) entity += (readFileSync(f, 'utf8').match(/data-gr-inline="entity"/g) ?? []).length;
  assert.ok(entity >= 251, `entity 링크 ${entity}`);
  assert.ok((home.match(/data-gr-inline="entity"/g) ?? []).length >= 150);
  for (const id of ['state-empty', 'state-slow', 'state-error', 'fallback-banner']) {
    assert.ok(indexShell.includes(id), `index.html ${id}`);
  }
  assert.ok(mainJs.includes('demoState'));
  for (const f of [...walk(docs, (x) => extname(x) !== '.png'), ...walk(join(root, 'src')), ...walk(join(root, 'scripts'))]) {
    const text = readFileSync(f, 'utf8');
    if (f.startsWith(docs)) assert.ok(!text.includes('grk_'), `grk_ in ${f}`);
    else assert.ok(!/grk_[A-Za-z0-9_-]{12,}/.test(text), `API 키 형태 in ${f}`);
  }
  for (const name of ['mobile-home.png', 'mobile-compare.png', 'mobile-findings.png']) {
    const p = join(docs, 'screenshots', name);
    assert.ok(existsSync(p), name);
    const buf = readFileSync(p);
    assert.equal(buf.readUInt32BE(16), 780, `${name} width 780`);
    assert.equal(buf.readUInt32BE(20), 1688, `${name} height 1688`);
    assert.ok(buf.length > 100000, `${name} ${buf.length}B`);
  }
});
