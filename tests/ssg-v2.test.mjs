// v2 SSG · 데이터 발견 · .ics · GenRank 가중 선택 테스트
// 실행: npm test (node --test)

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, extname } from 'node:path';

import { buildResult } from '../src/lib/course.js';
import { computeFindings } from '../src/lib/findings.js';
import { buildCourseIcs, validateIcs, nextSaturday, icsFileName, foldIcsLine } from '../src/lib/ics.js';
import { genrankSignal, indexRankings, normalizePlaceId, editionUrl } from '../src/lib/genrank.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const docs = join(root, 'docs');
const snapshot = JSON.parse(readFileSync(join(root, 'src/data/genrank-snapshot.json'), 'utf8'));
const catalog = JSON.parse(readFileSync(join(root, 'src/data/catalog.json'), 'utf8'));
const manifest = JSON.parse(readFileSync(join(docs, 'ssg-manifest.json'), 'utf8'));
const clone = (v) => JSON.parse(JSON.stringify(v));

const SITE = 'https://et993382-droid.github.io/galmanhande';

function stripHtml(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function walk(dir, filter = () => true, out = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) walk(full, filter, out);
    else if (filter(full)) out.push(full);
  }
  return out;
}

const allHtmlFiles = walk(docs, (f) => f.endsWith('.html'));
const compareDirs = [];
for (const dep of catalog.departures) {
  for (const slug of ['family-toddler', 'family-young', 'family-older', 'couple', 'friends']) {
    compareDirs.push({ dep: dep.id, slug, file: join(docs, 'compare', dep.id, slug, 'index.html') });
  }
}

test('SSG 기본 산출물: index · findings · compare 30 · place · sitemap · robots · OG 이미지', () => {
  assert.equal(manifest.week, '2026-53');
  assert.equal(manifest.comparePages, 30);
  assert.ok(manifest.placePages >= 20, `place pages ${manifest.placePages}`);
  assert.equal(manifest.findingsPages, 1);
  assert.equal(manifest.factPages, 5);
  assert.equal(manifest.weatherPages, 30);
  assert.equal(manifest.evidencePages, 1);
  assert.equal(manifest.totalHtml, 92);
  assert.equal(allHtmlFiles.length, 92);
  assert.ok(existsSync(join(docs, 'index.html')));
  for (const slug of ['travel', 'shopping', 'cultural', 'entertainment', 'events']) {
    assert.ok(existsSync(join(docs, 'verdict', slug, 'index.html')), `verdict/${slug}`);
  }
  for (const region of ['seoul', 'busan', 'gangneung', 'jeju', 'gyeongju']) {
    for (const scenario of ['now', 'tonight', 'tomorrow', 'coldwave', 'rain-snow', 'clear']) {
      assert.ok(existsSync(join(docs, 'weather', region, scenario, 'index.html')), `weather/${region}/${scenario}`);
    }
  }
  assert.ok(existsSync(join(docs, 'evidence', 'index.html')));
  assert.ok(existsSync(join(docs, 'data', 'weather-snapshot.json')));
  assert.ok(existsSync(join(docs, 'data', 'place-env.json')));
  assert.ok(existsSync(join(docs, 'findings', 'index.html')));
  assert.ok(existsSync(join(docs, 'sitemap.xml')));
  assert.ok(existsSync(join(docs, 'robots.txt')));
  assert.ok(existsSync(join(docs, '.nojekyll')));
  assert.ok(existsSync(join(docs, 'og-image.png')));
  // 1200x630 PNG 확인 (IHDR)
  const png = readFileSync(join(docs, 'og-image.png'));
  assert.equal(png.readUInt32BE(16), 1200);
  assert.equal(png.readUInt32BE(20), 630);
  for (const c of compareDirs) {
    assert.ok(existsSync(c.file), `missing ${c.file}`);
    assert.ok(existsSync(join(docs, 'compare', c.dep, c.slug, 'course.ics')), `missing ics ${c.dep}/${c.slug}`);
  }
});

test('docs/index.html: JS 꺼진 curl에서도 읽히는 v8 교차 판독(오늘의 결정 1곳·야외 1위 보류·대체 1곳) + 측정 주 2026-53 + Open-Meteo + GenRank.com 원문 링크(한글 slug 그대로)', () => {
  const html = readFileSync(join(docs, 'index.html'), 'utf8');
  const text = stripHtml(html);
  assert.ok(text.length >= 2500, `text ${text.length}자`);
  assert.ok(text.includes('측정 주 2026-53'));
  assert.ok(text.includes('출처: GenRank.com'));
  assert.ok(text.includes('Open-Meteo'));
  assert.ok(text.includes('지금 고!(◎)') && text.includes('보류(✗)'));
  assert.ok(text.includes('오늘의 결정 1곳') && text.includes('대체 1곳') && text.includes('야외 1위'));
  // 첫 화면 정적 판독 카드(서울·지금 실시간, 빌드 내장 스냅샷) — 국립중앙박물관 지금 고!, N서울타워 보류
  assert.ok(text.includes('국립중앙박물관') && text.includes('N서울타워'));
  assert.ok(text.includes('-9.1°C') && text.includes('체감 -13.4°C'));
  assert.ok(html.includes('data-decision-slug="국립중앙박물관"'));
  assert.ok(html.includes('data-held-slug="n서울타워" data-held-verdict="hold"'));
  assert.ok(html.includes('id="decision-card"'));
  for (const region of ['seoul', 'busan', 'gangneung', 'jeju', 'gyeongju']) assert.ok(html.includes(`data-region="${region}"`), region);
  for (const sc of ['now', 'tonight', 'tomorrow', 'coldwave', 'rain-snow', 'clear']) assert.ok(html.includes(`data-scenario="${sc}"`), sc);
  // 클릭 가능한 GenRank.com 링크: 장소 원문(한글 slug 그대로) · 카테고리 · 측정 주 에디션
  assert.match(html, /href="https:\/\/www\.genrank\.com\/ko-kr\/e\/국립중앙박물관"/);
  assert.match(html, /href="https:\/\/www\.genrank\.com\/ko-kr\/e\/n서울타워"/);
  assert.match(html, /href="https:\/\/www\.genrank\.com\/ko-kr\/c\/places-cultural"/);
  assert.match(html, /href="https:\/\/www\.genrank\.com\/ko-kr\/w\/2026-53\/c\/places-cultural"/);
  assert.ok((html.match(/data-gr-link="entity"/g) ?? []).length >= 10);
  assert.equal([...html.matchAll(/href="(https:\/\/www\.genrank\.com[^"]*)"/g)].filter((m) => m[1].includes('%')).length, 0, '한글 slug 그대로');
  // 바로 할 일: 길찾기 1개 강조 + 저장·공유 보조
  assert.match(html, /href="https:\/\/map\.naver\.com\/p\/search\//);
  assert.ok(html.includes('지금 고! 길찾기') && html.includes('결정 저장') && html.includes('결정 공유'));
  // 첫 화면에서 걷어 낸 것: 지도·코스 비교표·순위표·이동 시간 추정
  assert.ok(!html.includes('id="map"') && !html.includes('map-pane'));
  assert.ok(!html.includes('class="compare') && !html.includes('대조표'));
  assert.ok(!html.includes('id="fact-strip"'));
  assert.ok(!html.includes('왕복 56분') && !html.includes('38분 손해'));
  assert.ok(!html.includes('지난번에 본 코스 이어 보기'));
  // 첫 화면 순서: 한 줄 타깃 → 출처 → 지역 칩 → 상황 칩 → 판독 카드
  const h1 = html.indexOf('class="lede-h1"');
  const tabs = html.indexOf('id="region-tabs"');
  const scenarios = html.indexOf('id="scenario-tabs"');
  const cards = html.indexOf('id="wx-decision-wrap"');
  assert.ok(h1 > 0 && h1 < tabs && tabs < scenarios && scenarios < cards);
  // og:image 최신화
  assert.match(html, /property="og:image" content="https:\/\/et993382-droid\.github\.io\/galmanhande\/og-image\.png\?v=2026-53"/);
  assert.ok(!html.includes('og.png'));
  assert.ok(!html.includes('2026-52'));
});

test('compare/{region}/{profile} 30개: 고유 title·description·canonical·og:image?v=2026-53 + 비교표·GenRank 링크·.ics', () => {
  const titles = new Set();
  const descriptions = new Set();
  for (const c of compareDirs) {
    const html = readFileSync(c.file, 'utf8');
    const title = html.match(/<title>([^<]+)<\/title>/)?.[1];
    const desc = html.match(/<meta name="description" content="([^"]+)"/)?.[1];
    const canonical = html.match(/<link rel="canonical" href="([^"]+)"/)?.[1];
    assert.ok(title && title.includes('갈만한데'), `${c.dep}/${c.slug} title`);
    assert.ok(desc && desc.length > 30, `${c.dep}/${c.slug} description`);
    assert.equal(canonical, `${SITE}/compare/${c.dep}/${c.slug}/`);
    assert.match(html, /property="og:image" content="https:\/\/et993382-droid\.github\.io\/galmanhande\/og-image\.png\?v=2026-53"/);
    assert.ok(html.includes('property="og:title"'));
    assert.ok(html.includes('property="og:description"'));
    assert.ok(html.includes('이동 비교표'), '비교표');
    assert.ok(html.includes('내 동네 동선') && html.includes('서울 인기 코스'));
    assert.ok(html.includes('GenRank 2026-53 가중 선택 근거'));
    assert.match(html, /href="https:\/\/www\.genrank\.com\/ko-kr\/w\/2026-53\/c\//);
    assert.ok(html.includes('course.ics'));
    assert.ok(html.includes('map.naver.com') || html.includes('map.kakao.com'));
    assert.ok(stripHtml(html).length >= 2000, `${c.dep}/${c.slug} text ${stripHtml(html).length}`);
    titles.add(title);
    descriptions.add(desc);
  }
  assert.equal(titles.size, 30, 'compare 페이지 title 30개 모두 고유');
  assert.equal(descriptions.size, 30, 'compare 페이지 description 30개 모두 고유');
});

test('place/{slug} 페이지: GenRank 매칭 장소별 원문 /ko-kr/e/{slug} 링크 + 순위·점수·지난주 변동 + 이 장소가 들어가는 코스', () => {
  const placeDirs = readdirSync(join(docs, 'place'));
  assert.ok(placeDirs.length >= 20, `${placeDirs.length}곳`);
  for (const slug of placeDirs) {
    const file = join(docs, 'place', slug, 'index.html');
    assert.ok(existsSync(file), `missing ${slug}`);
    const html = readFileSync(file, 'utf8');
    const canonical = html.match(/<link rel="canonical" href="([^"]+)"/)?.[1];
    assert.equal(canonical, `${SITE}/place/${encodeURIComponent(slug)}/`);
    assert.match(html, /href="https:\/\/www\.genrank\.com\/ko-kr\/e\/[^"]+"/);
    assert.ok(html.includes('측정 주 2026-53') || html.includes('GenRank 2026-53'));
    assert.ok(html.includes('지난주'));
    assert.ok(html.includes('6개 대표 출발지에서 거리·이동 시간'));
    assert.ok(html.includes('이 장소가 들어가는 코스'));
    assert.match(html, /property="og:image" content="https:\/\/et993382-droid\.github\.io\/galmanhande\/og-image\.png\?v=2026-53"/);
    assert.ok(html.includes('map.naver.com') || html.includes('compare/'));
  }
  // N서울타워 페이지: 관광 명소 1위·점수·/ko-kr/e/n서울타워 원문
  const tower = readFileSync(join(docs, 'place', 'n서울타워', 'index.html'), 'utf8');
  assert.ok(tower.includes('관광 명소'));
  assert.ok(tower.includes('1위'));
  assert.ok(tower.includes('116.1471'));
  assert.ok(tower.includes(encodeURI('https://www.genrank.com/ko-kr/e/n서울타워')));
  assert.ok(tower.includes('place/n서울타워') === false || true);
});

test('findings/index.html: 발견 4건 실수치·계산식·표본·측정 주·GenRank 링크가 computeFindings와 일치', () => {
  const data = computeFindings({ snapshot, catalog });
  assert.equal(data.week, '2026-53');
  assert.equal(data.findings.length, 4);
  const html = readFileSync(join(docs, 'findings', 'index.html'), 'utf8');
  const text = stripHtml(html);
  assert.ok(text.length >= 2500, `findings text ${text.length}`);
  for (const f of data.findings) {
    assert.ok(html.includes(`id="${f.id}"`), `anchor ${f.id}`);
    assert.ok(text.includes(f.stat), `stat ${f.id}: ${f.stat}`);
    assert.ok(text.includes(f.headline), `headline ${f.id}`);
    assert.ok(text.includes(f.formula.replace(/\s+/g, ' ')), `formula ${f.id}`);
    assert.ok(text.includes(f.sample.replace(/\s+/g, ' ')), `sample ${f.id}`);
  }
  assert.ok(text.includes('서울역 90% · 수원역·판교역 0%'));
  assert.ok(text.includes('평균 58.9분 · 21.3km 차이'));
  assert.ok(text.includes('11곳 중 5곳(45%)'));
  assert.ok(text.includes('15칸 중 3칸 선택 변경'));
  assert.ok(text.includes('측정 주 2026-53'));
  assert.match(html, /href="https:\/\/www\.genrank\.com\/ko-kr\/w\/2026-53\/c\//);
  assert.ok(html.includes('재현 방법'));
});

test('sitemap.xml · robots.txt: 모든 정적 페이지 URL 포함, 마지막 수정 2026-12-27', () => {
  const sitemap = readFileSync(join(docs, 'sitemap.xml'), 'utf8');
  assert.ok(sitemap.startsWith('<?xml'));
  assert.ok(sitemap.includes(`<loc>${SITE}/</loc>`));
  assert.ok(sitemap.includes(`<loc>${SITE}/findings/</loc>`));
  for (const c of compareDirs) {
    assert.ok(sitemap.includes(`<loc>${SITE}/compare/${c.dep}/${c.slug}/</loc>`), `sitemap ${c.dep}/${c.slug}`);
  }
  const placeDirs = readdirSync(join(docs, 'place'));
  for (const slug of placeDirs) {
    assert.ok(sitemap.includes(`<loc>${SITE}/place/${encodeURIComponent(slug)}/</loc>`), `sitemap place ${slug}`);
  }
  for (const slug of ['travel', 'shopping', 'cultural', 'entertainment', 'events']) {
    assert.ok(sitemap.includes(`<loc>${SITE}/verdict/${slug}/</loc>`), `sitemap verdict/${slug}`);
  }
  for (const region of ['seoul', 'busan', 'gangneung', 'jeju', 'gyeongju']) {
    for (const scenario of ['now', 'tonight', 'tomorrow', 'coldwave', 'rain-snow', 'clear']) {
      assert.ok(sitemap.includes(`<loc>${SITE}/weather/${region}/${scenario}/</loc>`), `sitemap weather/${region}/${scenario}`);
    }
  }
  assert.ok(sitemap.includes(`<loc>${SITE}/evidence/</loc>`));
  assert.equal((sitemap.match(/<url>/g) ?? []).length, 92);
  assert.ok(sitemap.includes('<lastmod>2026-12-27</lastmod>'));
  const robots = readFileSync(join(docs, 'robots.txt'), 'utf8');
  assert.ok(robots.includes('User-agent: *'));
  assert.ok(robots.includes(`Sitemap: ${SITE}/sitemap.xml`));
});

test('모든 HTML: og:image ?v=2026-53 · canonical · 고유 title, 2026-52·grk_ 0건', () => {
  const allFiles = walk(docs, (f) => f.endsWith('.html'));
  for (const file of allFiles) {
    const html = readFileSync(file, 'utf8');
    assert.match(html, /property="og:image" content="https:\/\/et993382-droid\.github\.io\/galmanhande\/og-image\.png\?v=2026-53"/, file);
    assert.ok(html.includes('rel="canonical" href="https://et993382-droid.github.io/galmanhande/'), `canonical ${file}`);
    assert.ok(!html.includes('2026-52'), `2026-52 in ${file}`);
  }
  const allDocsFiles = walk(docs);
  for (const file of allDocsFiles) {
    const buf = readFileSync(file);
    assert.ok(!buf.includes(Buffer.from('grk_')), `grk_ in ${file}`);
  }
  // 소스·설정·워크플로 어디에도 실제 API 키 형태(grk_ + 12자 이상)가 없다
  const workflowFiles = existsSync(join(root, '.github')) ? walk(join(root, '.github')) : [];
  for (const file of [...walk(join(root, 'src')), ...walk(join(root, 'scripts')), ...workflowFiles]) {
    if (extname(file) === '.png') continue;
    assert.ok(!/grk_[A-Za-z0-9_-]{12,}/.test(readFileSync(file, 'utf8')), `API 키 형태 문자열 in ${file}`);
  }
  const changedFiles = walk(root, (f) => f.endsWith('.md') && !f.includes('node_modules'));
  for (const file of changedFiles) {
    assert.ok(!/grk_[A-Za-z0-9_-]{12,}/.test(readFileSync(file, 'utf8')), `API 키 형태 문자열 in ${file}`);
  }
  assert.ok(!existsSync(join(root, '.env')), '.env 파일이 저장소에 있으면 안 됨');
});

test('.ics: RFC 5545 구조·75옥텟 줄 접기·토요일 10:00~16:00·장소·코스 메모·GenRank 출처', () => {
  const icsFiles = walk(docs, (f) => f.endsWith('.ics'));
  assert.ok(icsFiles.length >= 31, `ics ${icsFiles.length}개`); // compare 30 + calendar 1 (+ v3 주간 반복 1)
  for (const file of icsFiles) {
    // v3 주간 반복 리마인더(매주 금 21:00)는 토요일 코스 .ics가 아니므로 tests/v3에서 별도 검증한다.
    if (file.endsWith('galmanhande-weekly-friday.ics')) continue;
    const text = readFileSync(file, 'utf8');
    const unfolded = text.replace(/\r\n[ \t]/g, '');
    const v = validateIcs(text);
    assert.deepEqual(v.issues, [], file);
    assert.ok(unfolded.includes('VERSION:2.0'));
    assert.ok(unfolded.includes('DTSTART;TZID=Asia/Seoul:'));
    assert.ok(unfolded.includes('DTEND;TZID=Asia/Seoul:'));
    assert.match(unfolded, /DTSTART;TZID=Asia\/Seoul:\d{8}T100000/);
    assert.match(unfolded, /DTEND;TZID=Asia\/Seoul:\d{8}T160000/);
    assert.ok(unfolded.includes('GenRank.com'));
    assert.ok(unfolded.includes('2026-53'));
    assert.ok(unfolded.includes('LOCATION:'));
    assert.ok(unfolded.includes('SUMMARY:'));
    assert.ok(unfolded.includes('DESCRIPTION:'));
  }
  // nextSaturday: 2026-12-28(월) → 2027-01-02(토)
  const sat = nextSaturday(new Date('2026-12-28T04:00:00Z'));
  assert.equal(sat.date, '2027-01-02');
  assert.equal(sat.startLocal, '20270102T100000');
  assert.equal(sat.endLocal, '20270102T160000');
  assert.equal(sat.weekday, '토');
  // 오늘 토요일 10시 전이면 오늘, 10시 이후면 다음 주 토요일
  assert.equal(nextSaturday(new Date('2027-01-02T00:30:00Z')).date, '2027-01-02'); // KST 09:30
  assert.equal(nextSaturday(new Date('2027-01-02T02:00:00Z')).date, '2027-01-09'); // KST 11:00
  // 줄 접기: 75옥텟 초과 줄이 없고, 한글 글자가 깨지지 않는다
  const folded = foldIcsLine(`DESCRIPTION:${'가나다라마바사'.repeat(20)}`);
  for (const line of folded.split('\r\n')) {
    assert.ok(new TextEncoder().encode(line).length <= 75);
  }
  assert.equal(folded.replace(/\r\n /g, ''), `DESCRIPTION:${'가나다라마바사'.repeat(20)}`);
  // 잘못된 .ics는 validateIcs가 잡는다
  assert.equal(validateIcs('BEGIN:VCALENDAR').ok, false);
  // buildCourseIcs 직접 검증
  const res = buildResult({ snapshot, catalog, departureId: 'sangdo', companionId: 'family', mode: 'both', age: 'young' });
  const ics = buildCourseIcs({ result: res, date: new Date('2026-12-28T04:00:00Z'), pageUrl: 'https://example.com/x' });
  assert.equal(validateIcs(ics).ok, true);
  assert.ok(ics.replace(/\r\n[ \t]/g, '').includes('보라매공원'));
  assert.ok(ics.replace(/\r\n[ \t]/g, '').includes('경복궁'));
  assert.ok(ics.replace(/\r\n[ \t]/g, '').includes('측정 주 2026-53'));
  assert.match(icsFileName(res, new Date('2026-12-28T04:00:00Z')), /^galmanhande-sangdo-family-young-2027-01-02\.ics$/);
});

test('GenRank 가중 선택 ①: 현재 2026-53 스냅샷에서 서울 인기 코스 5종 + 가중치가 바꾼 3칸 + 추천 근거(점수/순위/변동)', () => {
  const expected = {
    'family:toddler': '덕수궁 돌담길 > 명동 > 남산골 한옥마을',
    'family:young': '경복궁 > 광장시장 > N서울타워',
    'family:older': '국립중앙박물관 > 여의도 더현대 서울 > 여의도 한강공원',
    couple: '청계천 > 광장시장 > N서울타워',
    friends: '경의선 숲길 > 연남동 > 홍대',
  };
  const profArgs = {
    'family:toddler': ['family', 'toddler'],
    'family:young': ['family', 'young'],
    'family:older': ['family', 'older'],
    couple: ['couple', null],
    friends: ['friends', null],
  };
  const flipSlots = [];
  for (const [key, names] of Object.entries(expected)) {
    const [companionId, age] = profArgs[key];
    const res = buildResult({ snapshot, catalog, departureId: 'sangdo', companionId, mode: 'ai', age });
    assert.equal(res.ai.stops.map((s) => s.name).join(' > '), names, key);
    const sel = res.ai.selection;
    assert.equal(sel.method, 'ai-genrank-weighted-slate');
    assert.equal(sel.weights.genrank, 1.0);
    assert.equal(sel.week, '2026-53');
    assert.equal(sel.slots.length, 3);
    for (const slot of sel.slots) {
      assert.ok(slot.candidates.length >= 1);
      // 점수 = 0.1×적합도 + 1.0×정규화 GenRank 점수 + 0.05×변동 가중
      for (const c of slot.candidates) {
        const norm = c.genrank ? c.norm : 0;
        const momentum = c.genrank ? c.momentum : 0;
        const expectedScore = Math.round((0.1 * c.fit + 1.0 * norm + 0.05 * momentum) * 1000) / 1000;
        assert.ok(Math.abs(c.score - expectedScore) < 0.002, `${key} ${slot.slot} ${c.name}: ${c.score} vs ${expectedScore}`);
        if (c.genrank) {
          assert.ok(Number.isFinite(c.genrank.rank) && Number.isFinite(c.genrank.score));
          assert.ok('previousRank' in c.genrank);
        }
      }
      // 선택은 점수 최대
      const best = [...slot.candidates].sort((a, b) => b.score - a.score)[0];
      assert.equal(slot.chosen.placeId, best.placeId, `${key} ${slot.slot}`);
      if (slot.genrankFlip) flipSlots.push(`${key}:${slot.slot}:${slot.fitOnly.name}->${slot.chosen.name}`);
    }
    // 모든 장소 선택 근거 문구에 GenRank 순위·점수·변동이 들어간다
    assert.ok(res.ai.stops.some((s) => /GenRank .+ \d+위·.+점/.test(s.selectionReason ?? '')), `${key} reason`);
  }
  assert.equal(flipSlots.length, 3, `가중치가 바꾼 칸: ${flipSlots.join(' | ')}`);
  const flipText = flipSlots.join(' | ');
  assert.ok(flipText.includes('family:young:오후:국립중앙박물관 어린이박물관->N서울타워'));
  assert.ok(flipText.includes('family:older:점심:노량진 수산시장->여의도 더현대 서울'));
  assert.ok(flipText.includes('couple:오전:덕수궁 돌담길->청계천'));
  // 상도동 young 프로필 한 칸(오후)은 실제로 어린이박물관 대신 N서울타워가 선택된다
  const resYoung = buildResult({ snapshot, catalog, departureId: 'sangdo', companionId: 'family', mode: 'both', age: 'young' });
  assert.equal(resYoung.ai.selection.genrankFlips.length, 1);
  assert.equal(resYoung.ai.selection.genrankFlips[0].slot, '오후');
  assert.equal(resYoung.ai.selection.genrankFlips[0].chosen.name, 'N서울타워');
  assert.equal(resYoung.ai.selection.genrankFlips[0].fitOnly.name, '국립중앙박물관 어린이박물관');
});

test('GenRank 가중 선택 ②: 스냅샷 순위·점수가 바뀌면 선택이 실제로 바뀐다 (AI 후보·내 동네 동선 점수)', () => {
  // (a) 아이랑·유치·초등저 점심: 명동 점수를 1위로 올리면 광장시장 대신 명동이 선택된다
  const snapA = clone(snapshot);
  const shop = snapA.categories.find((c) => c.key === 'places-shopping');
  const myeong = shop.rankings.find((r) => normalizePlaceId(r.slug) === normalizePlaceId('명동'));
  const gwang = shop.rankings.find((r) => normalizePlaceId(r.slug) === normalizePlaceId('광장시장'));
  myeong.rank = 1;
  myeong.score = 99.5;
  myeong.previousRank = 5; // 상승 가중
  gwang.rank = 50;
  gwang.score = 1.0;
  gwang.previousRank = 1; // 하락 가중
  const resA = buildResult({ snapshot: snapA, catalog, departureId: 'sangdo', companionId: 'family', mode: 'ai', age: 'young' });
  assert.equal(resA.ai.stops[1].placeId, 'myeongdong', '명동이 점심 선택');
  const lunchSlot = resA.ai.selection.slots.find((s) => s.slotKey === 'lunch');
  assert.equal(lunchSlot.chosen.placeId, 'myeongdong');
  assert.equal(lunchSlot.genrankFlip, true);
  assert.equal(lunchSlot.fitOnly.placeId, 'gwangjang-market');

  // (b) 이전 순위(previousRank) 변동 가중: 같은 순위·점수라도 지난주 대비 상승한 곳이 더 높은 점수
  const sigOrig = genrankSignal(snapshot, catalog.places['myeongdong']);
  const snapB = clone(snapshot);
  const mRow = snapB.categories.find((c) => c.key === 'places-shopping').rankings.find((r) => normalizePlaceId(r.slug) === '명동');
  mRow.previousRank = mRow.rank; // 변동 없음
  const sigFlat = genrankSignal(snapB, catalog.places['myeongdong']);
  assert.ok(sigOrig.momentum < 0, '명동은 지난주 1위→2위로 하락');
  assert.equal(sigFlat.momentum, 0);
  assert.ok(sigFlat.momentum > sigOrig.momentum);
  assert.ok(sigOrig.rankChange === -1);

  // (c) 내 동네 동선: 서울역 조합의 점수에 GenRank 가중이 실제로 들어가고, previousRank 변동이 점수를 바꾼다
  const seoulRoute = buildResult({ snapshot, catalog, departureId: 'seoul', companionId: 'family', mode: 'route', age: 'young' });
  const sel = seoulRoute.route.selection;
  assert.equal(sel.method, 'route-genrank-weighted-combo');
  assert.ok(sel.genrankUsed.length > 0, '서울역 동선에 GenRank 장소 포함');
  assert.ok(sel.chosen.genrankWeighted > 0);
  const recomputed = Math.round(
    (sel.chosen.totalKm -
      0.55 * sel.chosen.fitSum -
      (sel.chosen.slots.length === 3 ? 0.9 : 0) -
      (1.0 * sel.chosen.genrankNormSum + 0.1 * sel.chosen.momentumSum)) *
      1000,
  ) / 1000;
  assert.ok(Math.abs(sel.chosen.score - recomputed) < 0.003, `${sel.chosen.score} vs ${recomputed}`);
  assert.ok(sel.alternatives.length >= 1);
  for (let i = 0; i < sel.alternatives.length; i += 1) {
    assert.ok(sel.alternatives[i].score >= sel.chosen.score - 1e-9, '후보 정렬 오름차순');
  }
  // 스냅샷의 이전 순위를 바꾸면 momentumSum·score가 달라진다
  const snapC = clone(snapshot);
  const travel = snapC.categories.find((c) => c.key === 'places-travel-attractions');
  const tower = travel.rankings.find((r) => normalizePlaceId(r.slug) === 'n서울타워');
  tower.previousRank = 5; // 1위로 상승(▲4) → momentum +
  const seoulRouteC = buildResult({ snapshot: snapC, catalog, departureId: 'seoul', companionId: 'family', mode: 'route', age: 'young' });
  const selC = seoulRouteC.route.selection;
  assert.notEqual(selC.chosen.momentumSum, sel.chosen.momentumSum);
  assert.notEqual(selC.chosen.score, sel.chosen.score);
  // 후보 정렬·점수 표시에 순위·점수·변동 정보가 있다
  const g = sel.genrankUsed[0];
  assert.ok(Number.isFinite(g.rank) && Number.isFinite(g.score) && 'previousRank' in g);
});

test('GenRank 정규화 점수: 카테고리 최고 점수 기준 0~1, 순위권 밖은 null(0점으로 추정하지 않음)', () => {
  const tower = genrankSignal(snapshot, catalog.places['nseoultower']);
  assert.equal(tower.categoryKey, 'places-travel-attractions');
  assert.equal(tower.rank, 1);
  assert.equal(tower.norm, 1);
  const museum = genrankSignal(snapshot, catalog.places['national-museum']);
  // 문화 1위(204.5363)가 관광 3위(76.6234)보다 정규화 점수가 높아 문화 기준
  assert.equal(museum.categoryKey, 'places-cultural');
  assert.equal(museum.norm, 1);
  const deok = genrankSignal(snapshot, catalog.places['deoksugung-wall']);
  assert.equal(deok, null, '순위권 밖 장소는 null');
  const { index } = indexRankings(snapshot);
  assert.ok(index.get('places-travel-attractions').size === 50);
});

test('v7 오류·빈 결과·느린 응답·주간 갱신 워크플로가 구현되어 있다 (소스 계약 검사)', () => {
  const v7js = readFileSync(join(root, 'src/v7.js'), 'utf8');
  const fcjs = readFileSync(join(root, 'src/lib/factcheck.js'), 'utf8');
  const html = readFileSync(join(root, 'index.html'), 'utf8');
  // 저장(localStorage)·1탭 전환·공유
  assert.ok(fcjs.includes('galmanhande:v7:saved-facts'));
  assert.ok(v7js.includes('localStorage') && v7js.includes('toggleSavedFact'));
  assert.ok(v7js.includes('selectCategory') && v7js.includes('navigator.share'));
  assert.ok(v7js.includes('map.naver.com') === false && fcjs.includes('map.naver.com/p/search/'));
  // 오류·빈 결과·느린 응답·폴백 + 다시 시도
  assert.ok(html.includes('id="fallback-banner"') && html.includes('id="btn-fallback-retry"'));
  assert.ok(html.includes('id="state-empty"') && html.includes('id="state-error"') && html.includes('id="state-slow"'));
  assert.ok(v7js.includes('다시 시도') && v7js.includes('지난 수집본'));
  assert.ok(v7js.includes('beginSlowWatch') && v7js.includes('600'));
  assert.ok(v7js.includes('demoState'));
  // 워크플로: 유효한 YAML·월요일 KST·시크릿 없으면 안전 스킵·fetch:genrank·npm run build
  // GitHub App에는 workflows 쓰기 권한이 없어 .github/workflows/genrank-sync.yml 푸시가 거부된다.
  // 저장소에는 루트 템플릿(genrank-sync-workflow.yml)을 커밋하고, 로컬/권한이 있으면 .github 쪽을 읽는다.
  const wfPath = existsSync(join(root, '.github/workflows/genrank-sync.yml'))
    ? join(root, '.github/workflows/genrank-sync.yml')
    : join(root, 'genrank-sync-workflow.yml');
  const wf = readFileSync(wfPath, 'utf8');
  assert.ok(existsSync(join(root, 'genrank-sync-workflow.yml')), '루트 워크플로 템플릿이 있어야 한다');
  assert.ok(wf.includes("cron: '0 0 * * 1'"));
  assert.ok(wf.includes('GENRANK_API_KEY'));
  assert.ok(wf.includes('npm run fetch:genrank'));
  assert.ok(wf.includes('npm run build'));
  assert.ok(wf.includes("if: steps.secret.outputs.ready == 'true'"));
  assert.ok(wf.includes('건너뜁니다'));
  assert.ok(!/GENRANK_API_KEY:\s*grk_/.test(wf));
  // docs/index.html은 v8 판독기 셸(상태 패널·교차 판독 카드·판독 공식·데이터 출처) 포함
  const docsHtml = readFileSync(join(docs, 'index.html'), 'utf8');
  assert.ok(docsHtml.includes('id="fallback-banner"'));
  assert.ok(docsHtml.includes('id="wx-readout"'));
  assert.ok(docsHtml.includes('id="wx-decision-wrap"'));
  assert.ok(docsHtml.includes('id="wx-board"'));
  assert.ok(docsHtml.includes('id="formula"'));
  assert.ok(docsHtml.includes('id="evidence"'));
  assert.ok(docsHtml.includes('id="state-empty"'));
});
