#!/usr/bin/env node
// SSG 프리렌더 — `vite build`가 만든 docs/index.html 셸에 정적 HTML 콘텐츠를 채우고
// compare/{region}/{profile}/ · place/{slug}/ · findings/ · sitemap.xml · robots.txt 를 생성한다.
// JS가 꺼진 상태(curl)에서도 모든 페이지의 코스 비교·데이터 발견·장소·GenRank 링크가 읽힌다.

import { readFileSync, writeFileSync, mkdirSync, existsSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { buildResult, genrankBadges } from '../src/lib/course.js';
import { computeFindings, renderFindingsTeaser } from '../src/lib/findings.js';
import { buildCourseIcs, icsFileName, nextSaturday, buildWeeklyReminderIcs, validateWeeklyIcs } from '../src/lib/ics.js';
import {
  computeReceipt,
  renderReceiptHtml,
  blindSpotRowsForSelection,
  renderBlindSpotTableHtml,
  computeBlindSpotMatrix,
  AI_BLINDSPOT_FORMULA,
} from '../src/lib/receipt.js';
import { buildFeedXml } from '../src/lib/feed.js';
import {
  editionUrl,
  editionUrlFor,
  entityUrl,
  indexRankings,
  normalizePlaceId,
  formatKstDateTime,
  GENRANK_CATEGORIES,
} from '../src/lib/genrank.js';
import { buildEvidence, renderEvidenceHtml, countFlipsAcrossProfiles, ESTIMATE_BADGE_TEXT } from '../src/lib/evidence.js';
import { renderFactStripHtml } from '../src/lib/fact-strip.js';
import {
  buildVerdict,
  renderVerdictHtml,
  renderVerdictQuickHtml,
} from '../src/lib/verdict.js';
import { computeDepartureReversals } from '../src/lib/reversal.js';
import {
  buildFactCheck,
  renderFactTabsHtml,
  renderFactCardHtml,
  renderFactRulesHtml,
  FACT_CATEGORIES,
  FACT_DEFAULT_CATEGORY,
  FACT_OVER_STAMP,
  FACT_GEM_STAMP,
  FACT_DISCLAIMER,
  deltaLabel,
  factShareText,
} from '../src/lib/factcheck.js';
import {
  buildWeatherVerdict,
  weatherShareText,
  renderRegionTabsHtml,
  renderScenarioTabsHtml,
  renderReadoutHtml,
  renderDecisionHtml,
  renderCrossHtml,
  renderBoardHtml,
  renderRulesHtml,
  renderEvidenceHtml as renderWeatherEvidenceHtml,
  renderOtherPagesHtml,
  renderStaticVerdictHtml,
  WV_DISCLAIMER,
} from '../src/lib/weatherverdict.js';
import {
  REGIONS,
  SCENARIOS,
  WEATHER_DEFAULT_REGION,
  WEATHER_DEFAULT_SCENARIO,
  OPEN_METEO_ENDPOINT,
  readingsForRegion,
  formatKstStamp,
  formatLocalStamp,
  WEATHER_THRESHOLDS,
} from '../src/lib/weather.js';
import { ENV_CRITERIA, REGION_NOTE, classificationCounts } from '../src/lib/place-env.js';
import { formatKm, formatMinutes, formatLegSummary, formatTransfers, escapeHtml } from '../src/lib/format.js';
import { haversineKm, estimateLeg, round1 } from '../src/lib/geo.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const docsDir = join(root, 'docs');
const snapshot = JSON.parse(readFileSync(join(root, 'src/data/genrank-snapshot.json'), 'utf8'));
const catalog = JSON.parse(readFileSync(join(root, 'src/data/catalog.json'), 'utf8'));
// v8: Open-Meteo 실시간 기상 내장 스냅샷(빌드 시점 실제 호출값) + 장소 실내/야외/혼합 수동 분류표
const weatherSnapshot = JSON.parse(readFileSync(join(root, 'src/data/weather-snapshot.json'), 'utf8'));
const placeEnvData = JSON.parse(readFileSync(join(root, 'src/data/place-env.json'), 'utf8'));
// v7 「과대평가 경보 vs 숨은 찐」 팩트 판독 — 스냅샷의 rank·score·previousRank만으로 빌드 때마다 다시 계산한다.
const factCheck = buildFactCheck(snapshot);
if (!factCheck.ok) {
  console.error(`[prerender] v7 판독 불가: ${factCheck.reason}`);
  process.exit(1);
}

const SITE_ORIGIN = 'https://et993382-droid.github.io/galmanhande';
const WEEK = snapshot.meta?.measuredWeek ?? '2026-53';
const WEEK_START = snapshot.meta?.weekStart ?? null;
const OG_IMAGE = `${SITE_ORIGIN}/og-image.png?v=${WEEK}`;
const RSS_FEED_NAME = 'feed.xml';
const WEEKLY_ICS_NAME = 'galmanhande-weekly-friday.ics';
const RSS_URL = `${SITE_ORIGIN}/${RSS_FEED_NAME}`;
const BUILD_DATE = new Date();
const SATURDAY = nextSaturday(BUILD_DATE);

if (WEEK !== '2026-53' || snapshot.meta?.apiConnected !== true) {
  console.warn(`[prerender] 경고: 스냅샷 측정 주 ${WEEK} · apiConnected=${snapshot.meta?.apiConnected}`);
}

const PROFILES = [
  { key: 'family:toddler', companionId: 'family', age: 'toddler', slug: 'family-toddler' },
  { key: 'family:young', companionId: 'family', age: 'young', slug: 'family-young' },
  { key: 'family:older', companionId: 'family', age: 'older', slug: 'family-older' },
  { key: 'couple', companionId: 'couple', age: null, slug: 'couple' },
  { key: 'friends', companionId: 'friends', age: null, slug: 'friends' },
];

const CATEGORY_SHORT = {
  'places-travel-attractions': '관광 명소',
  'places-shopping': '쇼핑',
  'places-cultural': '박물관·문화',
  'places-entertainment': '엔터',
  'events-cultural': '문화 이벤트',
};

/* ── 빌드 산출물 CSS/JS 파일명 찾기 ─────────── */
const builtIndex = readFileSync(join(docsDir, 'index.html'), 'utf8');
const cssMatch = builtIndex.match(/href="\.\/(assets\/index-[A-Za-z0-9_-]+\.css)"/);
const jsMatch = builtIndex.match(/src="\.\/(assets\/index-[A-Za-z0-9_-]+\.js)"/);
if (!cssMatch || !jsMatch) {
  console.error('[prerender] docs/index.html에서 빌드된 CSS/JS 파일을 찾지 못했습니다.');
  process.exit(1);
}
const CSS_ASSET = cssMatch[1];
const JS_ASSET = jsMatch[1];

function prefixFor(relDir) {
  if (!relDir) return './';
  return '../'.repeat(relDir.split('/').filter(Boolean).length);
}

function writePage(relDir, html) {
  const dir = relDir ? join(docsDir, relDir) : docsDir;
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'index.html'), html);
}

function writeFileIn(relDir, name, content) {
  const dir = relDir ? join(docsDir, relDir) : docsDir;
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, name), content);
}

/* ── 결과·발견 계산 ─────────────────────────── */
const results = new Map(); // `${depId}:${profileKey}` → result
for (const dep of catalog.departures) {
  for (const prof of PROFILES) {
    const res = buildResult({
      snapshot,
      catalog,
      departureId: dep.id,
      companionId: prof.companionId,
      mode: 'both',
      age: prof.age,
    });
    results.set(`${dep.id}:${prof.key}`, res);
  }
}
const findingsData = computeFindings({ snapshot, catalog });
const blindSpotDefault = blindSpotRowsForSelection({ snapshot, catalog, companionId: 'family', age: 'young' });
const blindSpotMatrix = computeBlindSpotMatrix({ snapshot, catalog });
const defaultEvidence = buildEvidence({ snapshot, catalog, departureId: 'sangdo', companionId: 'family', age: 'young' });
const profileFlipSummary = countFlipsAcrossProfiles({ snapshot, catalog, departureId: 'sangdo' });
// v5: 출발지 6곳의 GenRank 순위 vs 대중교통 도착 순서 역전율 (findings #reversals · 첫 화면 팩트 스트립)
const departureReversals = computeDepartureReversals({ snapshot, catalog });

const rankedByCategory = indexRankings(snapshot).index;
const catName = (key) => GENRANK_CATEGORIES.find((c) => c.key === key)?.name ?? key;
const catShort = (key) => CATEGORY_SHORT[key] ?? key;

function editionHref(categoryKey) {
  return editionUrl(WEEK, categoryKey);
}

/** 카탈로그 장소 → 매칭된 GenRank 배지(스냅샷 ranking 행의 slug 포함). */
const placeMeta = new Map();
for (const [placeId, place] of Object.entries(catalog.places)) {
  const badges = genrankBadges(snapshot, place).map((b) => {
    const row = rankedByCategory.get(b.categoryKey)?.get(b.placeId);
    return { ...b, slug: row?.slug ?? b.placeId };
  });
  const slug = badges[0]?.slug ?? null;
  placeMeta.set(placeId, {
    placeId,
    place,
    badges,
    slug,
    placePath: slug && badges.length ? `place/${slug}/` : null,
    placeUrl: slug && badges.length ? `${SITE_ORIGIN}/place/${encodeURIComponent(slug)}/` : null,
  });
}
const matchedPlaceIds = [...placeMeta.values()].filter((m) => m.placePath).map((m) => m.placeId);
// slug 충돌 방지 확인
{
  const seen = new Map();
  for (const id of matchedPlaceIds) {
    const slug = placeMeta.get(id).slug;
    if (seen.has(slug)) {
      console.warn(`[prerender] slug 충돌: ${slug} (${seen.get(slug)}, ${id})`);
    }
    seen.set(slug, id);
  }
}

/* ── 공통 HTML 조각 ─────────────────────────── */
function placeLinkHtml(placeId, prefix, { text = null, className = '' } = {}) {
  const meta = placeMeta.get(placeId);
  if (!meta) return escapeHtml(text ?? placeId);
  if (meta.placePath) {
    return `<a${className ? ` class="${className}"` : ''} href="${prefix}${meta.placePath}">${escapeHtml(text ?? meta.place.name)}</a>`;
  }
  return escapeHtml(text ?? meta.place.name);
}

function stopSlug(stop) {
  return stop.genrankSlug ?? stop.genrank?.[0]?.placeId ?? placeMeta.get(stop.placeId)?.slug ?? null;
}

/** 장소 이름 바로 옆에 붙는 인라인 GenRank.com 원문 링크 — slug가 있으면 /ko-kr/e/{slug}, 없으면 카테고리 순위표. */
function inlineGrLinkHtml(stop, { compact = false } = {}) {
  const g = stop.genrankSignal ?? stop.genrank?.[0] ?? null;
  const slug = stopSlug(stop);
  const entity = slug ? entityUrl(slug) : null;
  const edition = editionUrl(WEEK, g?.categoryKey ?? 'places-travel-attractions');
  const href = entity ?? edition;
  if (!href) return '';
  const kind = entity ? 'entity' : 'edition';
  const label = entity
    ? g
      ? `↗ GenRank ${catShort(g.categoryKey)} ${g.rank}위`
      : '↗ GenRank 장소 페이지'
    : compact
      ? '↗ 순위표'
      : `↗ GenRank ${WEEK} 순위표`;
  const title = entity
    ? `${stop.name} — GenRank.com 원문 장소 페이지${g ? ` · ${g.categoryName} ${g.rank}위 (${g.score}점, 지난주 ${g.previousRank ?? '-'}위)` : ''}`
    : `${stop.name} — GenRank.com ${WEEK} 주간 순위표`;
  return `<a class="gr-link gr-link--${kind}${compact ? ' gr-link--compact' : ''}" data-gr-inline="${kind}" href="${escapeHtml(
    href,
  )}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(title)}">${escapeHtml(label)}</a>`;
}

/** 표 셀 안의 경유지 한 곳: 장소 이름(GenRank.com 원문 링크) + 인라인 ↗ 배지 */
function stopInlineCellHtml(stop) {
  const slug = stopSlug(stop);
  const entity = slug ? entityUrl(slug) : null;
  const g = stop.genrankSignal ?? stop.genrank?.[0] ?? null;
  const name = entity
    ? `<a class="place-entity-link" data-gr-inline="entity" href="${escapeHtml(entity)}" target="_blank" rel="noopener noreferrer">${escapeHtml(stop.name)}</a>`
    : escapeHtml(stop.name);
  const badge = entity
    ? `<a class="gr-link gr-link--entity gr-link--compact" data-gr-inline="entity" href="${escapeHtml(entity)}" target="_blank" rel="noopener noreferrer">${escapeHtml(
        g ? `↗ ${catShort(g.categoryKey)} ${g.rank}위` : '↗ GenRank',
      )}</a>`
    : `<a class="gr-link gr-link--edition gr-link--compact" data-gr-inline="edition" href="${escapeHtml(
        editionUrl(WEEK, g?.categoryKey ?? 'places-travel-attractions'),
      )}" target="_blank" rel="noopener noreferrer">↗ 순위표</a>`;
  return `${name} ${badge}`;
}

/* 표의 장소 이름 셀 → GenRank.com 원문 링크 (모든 표에서 장소 데이터 옆에 원문 링크가 붙는다) */
const slugByNameSorted = (() => {
  const map = new Map();
  for (const c of snapshot.categories ?? []) {
    for (const r of c.rankings ?? []) {
      if (!r.name) continue;
      const slug = r.slug ?? r.id ?? null;
      if (slug && !map.has(r.name)) map.set(r.name, { slug, categoryKey: c.key, rank: r.rank, categoryShort: catShort(c.key) });
    }
  }
  return [...map.entries()].sort((a, b) => b[0].length - a[0].length);
})();

function linkifyPlaceCell(text) {
  if (typeof text !== 'string') return null;
  const found = slugByNameSorted.find(([name]) => text.startsWith(name));
  if (!found) return null;
  const [name, info] = found;
  const entity = entityUrl(info.slug);
  const rest = text.slice(name.length);
  return `<a class="place-entity-link" data-gr-inline="entity" href="${escapeHtml(entity)}" target="_blank" rel="noopener noreferrer">${escapeHtml(
    name,
  )}</a> <a class="gr-link gr-link--entity gr-link--compact" data-gr-inline="entity" href="${escapeHtml(entity)}" target="_blank" rel="noopener noreferrer">↗ GenRank ${escapeHtml(
    info.categoryShort,
  )} ${info.rank}위</a>${escapeHtml(rest)}`;
}

function badgesHtml(stop, prefix, { includeEntity = true } = {}) {
  const week = WEEK;
  const parts = [];
  const items = stop.genrank ?? [];
  if (items.length === 0) {
    const link = inlineGrLinkHtml(stop, { compact: true });
    if (link) parts.push(link);
  }
  for (const g of items.slice(0, 2)) {
    const slug = stopSlug(stop) ?? g.placeId;
    const entity = slug ? entityUrl(slug) : null;
    const fallback = editionUrl(week, g.categoryKey);
    const href = entity ?? fallback;
    const kind = entity ? 'entity' : 'edition';
    const label = entity
      ? `↗ GenRank ${catShort(g.categoryKey)} ${g.rank}위 · ${g.score ?? '-'}점`
      : `GenRank ${catShort(g.categoryKey)} ${g.rank}위 · ${g.score ?? '-'}점`;
    const meta = placeMeta.get(stop.placeId);
    parts.push(
      href
        ? `<a class="ssg-badge ssg-badge--${kind}" data-gr-inline="${kind}" href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(
            `${g.categoryName} ${g.rank}위 (지난주 ${g.previousRank ?? '-'}위) — ${entity ? `GenRank.com 장소 원문 (/ko-kr/e/${slug})` : `GenRank.com ${week} 에디션`}`,
          )}">${escapeHtml(label)}</a>`
        : `<span class="ssg-badge">${escapeHtml(label)}</span>`,
    );
    if (meta?.placePath) {
      parts.push(
        `<a class="ssg-chip ssg-chip--muted" href="${prefix}${meta.placePath}">${escapeHtml(meta.place.name)} 페이지</a>`,
      );
    }
  }
  if (includeEntity) {
    const slug = stopSlug(stop);
    const entity = entityUrl(slug);
    if (entity) {
      parts.push(
        `<a class="ssg-chip ssg-chip--muted" href="${escapeHtml(entity)}" target="_blank" rel="noopener noreferrer">GenRank.com 원문 /ko-kr/e/${escapeHtml(slug)}</a>`,
      );
    } else if (fallbackEdition()) {
      parts.push(
        `<a class="ssg-chip ssg-chip--muted" href="${escapeHtml(fallbackEdition())}" target="_blank" rel="noopener noreferrer">GenRank.com ${WEEK} 순위표</a>`,
      );
    }
  }
  return parts.length ? `<div class="ssg-badges">${parts.join('')}</div>` : '';
}

function fallbackEdition() {
  return editionUrl(WEEK, 'places-travel-attractions');
}

function navHtml(prefix, active, week) {
  const link = (href, key, label) =>
    `<a href="${href}"${active === key ? ' aria-current="page"' : ''}>${label}</a>`;
  return `<header class="ssg-header">
  <a class="brand" href="${prefix}">갈만한데</a>
  <span class="ssg-week">측정 주 ${escapeHtml(week)} · 출처: GenRank.com × Open-Meteo</span>
  <nav class="ssg-nav" aria-label="정적 리포트">
    ${link(`${prefix}`, 'home', '지금 갈 곳')}
    ${link(`${prefix}evidence/`, 'evidence', '데이터 출처')}
    ${link(`${prefix}verdict/travel/`, 'verdict', 'v7 판독')}
    ${link(`${prefix}findings/`, 'findings', '데이터 발견')}
  </nav>
</header>`;
}

function standalonePage({
  title,
  description,
  canonical,
  ogTitle = null,
  ogDescription = null,
  prefix,
  active,
  body,
  jsonLd = null,
  footerNote = null,
}) {
  const ld = jsonLd
    ? `<script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, '\\u003c')}</script>`
    : '';
  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
<title>${escapeHtml(title)}</title>
<meta name="description" content="${escapeHtml(description)}" />
<meta name="robots" content="index, follow" />
<link rel="canonical" href="${escapeHtml(canonical)}" />
<link rel="alternate" type="application/rss+xml" title="갈만한데 — 날씨 × GenRank 교차 판독 (측정 주 ${escapeHtml(WEEK)})" href="${prefix}${RSS_FEED_NAME}" />
<meta name="theme-color" content="#FFFFFF" />
<meta property="og:type" content="website" />
<meta property="og:site_name" content="갈만한데" />
<meta property="og:locale" content="ko_KR" />
<meta property="og:url" content="${escapeHtml(canonical)}" />
<meta property="og:title" content="${escapeHtml(ogTitle ?? title)}" />
<meta property="og:description" content="${escapeHtml(ogDescription ?? description)}" />
<meta property="og:image" content="${escapeHtml(OG_IMAGE)}" />
<meta property="og:image:width" content="1200" />
<meta property="og:image:height" content="630" />
<meta name="twitter:card" content="summary_large_image" />
<meta name="twitter:title" content="${escapeHtml(ogTitle ?? title)}" />
<meta name="twitter:description" content="${escapeHtml(ogDescription ?? description)}" />
<meta name="twitter:image" content="${escapeHtml(OG_IMAGE)}" />
<link rel="icon" type="image/svg+xml" href="${prefix}favicon.svg" />
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Noto+Serif+KR:wght@600;700;900&display=swap" />
<link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css" />
<link rel="stylesheet" href="${prefix}${CSS_ASSET}" />
${ld}
</head>
<body class="ssg-body">
${navHtml(prefix, active, WEEK)}
<main class="ssg-page">
${body}
</main>
<footer class="ssg-footer">
  <p>측정 주 ${escapeHtml(WEEK)} (주 시작 ${escapeHtml(WEEK_START ?? '-')}) · 순위 출처: <a href="${escapeHtml(editionUrl(WEEK, 'places-travel-attractions'))}" target="_blank" rel="noopener noreferrer">GenRank.com API v2</a> 주간 순위(수집 ${escapeHtml(snapshot.meta?.collectedAt ?? '-')})${footerNote ? ` · ${escapeHtml(footerNote)}` : '. 이 페이지의 코스 비교에 쓰인 장소 좌표·도로 거리 환산·이동 시간은 앱의 추정치입니다.'}</p>
  <p>지도 © OpenStreetMap contributors · <a href="${prefix}">갈만한데 날씨 교차 판독기 홈</a> · <a href="${prefix}evidence/">데이터 출처·근거</a> · <a href="${prefix}verdict/travel/">v7 카테고리별 판독</a> · <a href="${prefix}findings/">데이터 발견 전체 리포트</a></p>
  <p class="ssg-utility"><a class="utility-link" href="${prefix}${WEEKLY_ICS_NAME}" download="${WEEKLY_ICS_NAME}">매주 금요일 밤 알림 받기 (.ics)</a> <a class="utility-link" href="${prefix}${RSS_FEED_NAME}" type="application/rss+xml">RSS 구독 (feed.xml)</a></p>
</footer>
</body>
</html>
`;
}

function formatRankChangeText(g) {
  const prev = g.previousRank;
  if (!Number.isFinite(prev)) return '지난주 순위 없음';
  const diff = prev - g.rank;
  if (diff > 0) return `지난주 ${prev}위 → ${g.rank}위 (▲${diff})`;
  if (diff < 0) return `지난주 ${prev}위 → ${g.rank}위 (▼${Math.abs(diff)})`;
  return `지난주 ${prev}위 → ${g.rank}위 (변동 없음)`;
}

function directionsLinks(dep, stop) {
  const destName = stop.searchName ?? stop.name;
  const naver = `https://map.naver.com/p/directions/${dep.lng},${dep.lat},${encodeURIComponent(dep.name)}/${stop.coord.lng},${stop.coord.lat},${encodeURIComponent(destName)}/-/transit`;
  const kakao = `https://map.kakao.com/link/from/${encodeURIComponent(dep.name)},${dep.lat},${dep.lng}/to/${encodeURIComponent(destName)},${stop.coord.lat},${stop.coord.lng}`;
  const google = `https://www.google.com/maps/dir/?api=1&origin=${dep.lat},${dep.lng}&destination=${stop.coord.lat},${stop.coord.lng}&travelmode=transit`;
  return { naver, kakao, google };
}

function appUrlFor(res) {
  const sel = res.selection;
  const p = new URLSearchParams();
  p.set('from', sel.departureId);
  p.set('with', sel.companionId);
  p.set('mode', sel.mode ?? 'both');
  if (sel.age) p.set('age', sel.age);
  return `${SITE_ORIGIN}/?${p.toString()}`;
}

function courseBlockHtml(course, res, { prefix, openReason = true, profileSlug, depSlug }) {
  const tone = course.kind;
  const title = course.title;
  const carLabel = Number.isFinite(course.totalCarMinutes) ? ` · 차량 ${formatMinutes(course.totalCarMinutes)}` : '';
  const stopRows = course.stops
    .map((stop, index) => {
      const meta = placeMeta.get(stop.placeId);
      const links = [];
      if (meta?.placePath) links.push(`<a href="${prefix}${meta.placePath}">장소 페이지</a>`);
      links.push(`<a href="${escapeHtml(stop.mapLinks.naver)}" target="_blank" rel="noopener noreferrer">네이버지도</a>`);
      links.push(`<a href="${escapeHtml(stop.mapLinks.kakao)}" target="_blank" rel="noopener noreferrer">카카오맵</a>`);
      links.push(`<a href="${escapeHtml(stop.mapLinks.google)}" target="_blank" rel="noopener noreferrer">구글맵</a>`);
      const slug = stopSlug(stop);
      if (slug) links.push(`<a href="${escapeHtml(entityUrl(slug))}" target="_blank" rel="noopener noreferrer">GenRank.com 원문 ↗</a>`);
      return `<div class="ssg-stop">
  <p class="ssg-stop-leg">${escapeHtml(stop.fromLabel)}에서 ${escapeHtml(formatLegSummary(stop.leg))} <span class="est-badge" data-est="move-model">추정</span>${
        stop.transitHint ? ` · ${escapeHtml(stop.transitHint)}` : ''
      }</p>
  <div class="ssg-stop-head"><span class="ssg-stop-num">${index + 1}</span>${escapeHtml(stop.slot)} <span class="ssg-stop-name">${escapeHtml(stop.name)}</span> ${inlineGrLinkHtml(stop)}</div>
  <p class="ssg-stop-meta">${escapeHtml(stop.category)} · ${escapeHtml(stop.area)}${meta?.placePath ? ` · <a href="${prefix}${meta.placePath}">${escapeHtml(stop.name)} 상세</a>` : ''}</p>
  ${badgesHtml(stop, prefix)}
  ${stop.note ? `<p class="ssg-stop-meta">${escapeHtml(stop.note)}</p>` : ''}
  ${stop.caution ? `<p class="ssg-stop-meta">주의 · ${escapeHtml(stop.caution)}</p>` : ''}
  ${stop.selectionReason ? `<p class="ssg-stop-meta stop-reason">${escapeHtml(stop.selectionReason)}</p>` : ''}
  <p class="ssg-stop-links">${links.join(' ')}</p>
</div>`;
    })
    .join('');
  return `<section class="ssg-course ssg-course--${tone}">
  <div class="ssg-course-head">
    <h3><span class="ssg-pill ssg-pill--${tone}">${tone === 'route' ? '내 동네 동선' : '서울 인기 코스'}</span>${escapeHtml(title)}</h3>
    <span class="ssg-course-total">${escapeHtml(course.totalKmLabel)} · ${escapeHtml(course.totalTimeLabel)}</span>
  </div>
  <p class="ssg-course-sub">${escapeHtml(course.subtitle)} · 대중교통 기준 · ${escapeHtml(formatTransfers(course.totalTransfers))}${escapeHtml(carLabel)} <span class="est-badge" data-est="move-model">이동 시간·거리 추정</span></p>
  ${reasonHtml(course, openReason)}
  ${stopRows}
</section>`;
}

function reasonHtml(course, open = true) {
  const sel = course?.selection;
  if (!sel) return '';
  const lines = [];
  if (sel.method === 'ai-genrank-weighted-slate') {
    for (const slot of sel.slots ?? []) {
      const ch = slot.chosen;
      const run = slot.candidates?.[1];
      const gr = !ch.genrank
        ? 'GenRank 순위권 밖(0점 가정)'
        : `GenRank ${escapeHtml(ch.genrank.categoryName)} ${ch.genrank.rank}위·${ch.genrank.score}점(정규화 ${Number(ch.norm).toFixed(2)}, ${
            ch.genrank.rankChange > 0
              ? `▲${ch.genrank.rankChange} 상승`
              : ch.genrank.rankChange < 0
                ? `▼${Math.abs(ch.genrank.rankChange)} 하락`
                : '변동 없음'
          })`;
      lines.push(
        `<p class="reason-line"><b>${escapeHtml(slot.slot)} ${escapeHtml(ch.name)}</b> ${Number(ch.score).toFixed(3)}점 — ${gr}, 적합도 ${escapeHtml(String(ch.fit))}${
          run ? ` · 2위 ${escapeHtml(run.name)} ${Number(run.score).toFixed(3)}점` : ''
        }${slot.genrankFlip ? ` · <b>적합도만 볼 때(${escapeHtml(slot.fitOnly.name)})에서 변경</b>` : ''}</p>`,
      );
    }
  } else if (sel.method === 'route-genrank-weighted-combo') {
    const c = sel.chosen;
    lines.push(
      `<p class="reason-line"><b>${escapeHtml(c.names.join(' → '))}</b> ${Number(c.score).toFixed(3)}점 = ${c.totalKm}km − 0.55×적합도 ${c.fitSum} − ${
        c.slots.length === 3 ? '0.9(3곳)' : '0'
      } − GenRank 가중 ${Number(c.genrankWeighted).toFixed(3)}(정규화 합 ${Number(c.genrankNormSum).toFixed(3)}, 변동 ${Number(c.momentumSum).toFixed(2)})</p>`,
    );
    if (sel.genrankUsed?.length) {
      lines.push(
        `<p class="reason-line">반영된 GenRank: ${sel.genrankUsed
          .map((g) => `${escapeHtml(g.name)} ${escapeHtml(g.categoryName)} ${g.rank}위·${g.score}점 (${formatRankChangeText(g)})`)
          .join(', ')}</p>`,
      );
    } else {
      lines.push(
        `<p class="reason-line">이 조합 장소들은 GenRank ${escapeHtml(WEEK)} 순위권 밖이라 정규화 점수 0으로 계산했습니다(추정 값 없음).</p>`,
      );
    }
    if (sel.alternatives?.length) {
      lines.push(
        `<p class="reason-line">다음 후보: ${sel.alternatives
          .slice(0, 2)
          .map((a) => `${escapeHtml(a.names.join(' → '))} ${Number(a.score).toFixed(3)}점`)
          .join(' / ')} (후보 ${sel.evaluatedCount}조합 중)</p>`,
      );
    }
  }
  return `<details class="reason-box" data-reason="${escapeHtml(sel.method)}"${open ? ' open' : ''}><summary>GenRank 가중 계산 근거 (측정 주 ${escapeHtml(WEEK)})</summary>${lines.join(
    '',
  )}<p class="reason-formula">${escapeHtml(sel.formula)} · 출처: GenRank.com</p></details>`;
}

function compareSummaryNote(res) {
  const c = res.compare;
  const same = c.kmDiff === 0 && c.minutesDiff === 0;
  if (same) return '지금 출발지가 바로 서울 인기 코스 권역이라 두 코스의 이동 거리·시간이 같습니다.';
  return `같은 출발지 기준으로 내 동네 동선 코스가 이동 ${formatMinutes(c.minutesDiff)} · ${formatKm(c.kmDiff)} 짧습니다. 왕복 기준 약 ${formatMinutes(
    c.roundTripMinutesDiff,
  )} 차이(추정).`;
}

/* ── 1. compare/{region}/{profile}/ ─────────── */
function renderComparePage(dep, prof) {
  const res = results.get(`${dep.id}:${prof.key}`);
  if (!res || res.error) return null;
  const relDir = `compare/${dep.id}/${prof.slug}`;
  const dirDepth = relDir.split('/').length;
  const prefix = '../'.repeat(dirDepth);
  const canonical = `${SITE_ORIGIN}/${relDir}/`;
  const route = res.route;
  const ai = res.ai;
  const diff = res.compare;
  const title = `${dep.name} 출발 ${res.profileLabel} 주말 코스 — 동네 ${route.totalKmLabel}·${route.totalTimeLabel} vs 서울 인기 ${ai.totalKmLabel}·${ai.totalTimeLabel} · 갈만한데`;
  const description =
    diff.kmDiff === 0 && diff.minutesDiff === 0
      ? `${dep.name} 출발 ${res.profileLabel}: 내 동네 동선 ${route.totalKmLabel}·${route.totalTimeLabel}와 서울 인기 코스 ${ai.totalKmLabel}·${ai.totalTimeLabel}가 같은 권역입니다. GenRank ${WEEK} 순위 가중 코스·이동 비교.`
      : `${dep.name} 출발 ${res.profileLabel}: 내 동네 동선 ${route.totalKmLabel}·${route.totalTimeLabel} vs 서울 인기 코스 ${ai.totalKmLabel}·${ai.totalTimeLabel}, 이동 ${diff.minutesDiff}분·${diff.kmDiff}km 차이. GenRank ${WEEK} 가중 선택 근거·캘린더(.ics)·길찾기.`;

  const ics = buildCourseIcs({ result: res, date: BUILD_DATE, pageUrl: canonical });
  writeFileIn(relDir, 'course.ics', ics);
  const icsName = icsFileName(res, BUILD_DATE);

  const firstStop = route.stops[0];
  const dir = directionsLinks(dep, firstStop);
  const appUrl = appUrlFor(res);
  const receipt = computeReceipt(res);
  const receiptHtml = receipt ? renderReceiptHtml(receipt, { interactive: false }) : '';
  const bsTable = blindSpotRowsForSelection({ snapshot, catalog, companionId: prof.companionId, age: prof.age });
  const bsTableHtml = renderBlindSpotTableHtml(bsTable, { currentDepartureId: dep.id });

  // 이동 비교표
  const compareTable = `<div class="ssg-table-wrap ssg-compare-table"><table class="ssg-table">
  <thead><tr><th>구분</th><th>내 동네 동선</th><th>서울 인기 코스</th></tr></thead>
  <tbody>
    <tr><td class="ssg-rowhead"><b>경유지</b></td><td>${route.stops.map((s) => stopInlineCellHtml(s)).join(' → ')}</td><td>${ai.stops.map((s) => stopInlineCellHtml(s)).join(' → ')}</td></tr>
    <tr><td class="ssg-rowhead"><b>총 이동거리</b></td><td>${escapeHtml(route.totalKmLabel)}</td><td>${escapeHtml(ai.totalKmLabel)}</td></tr>
    <tr><td class="ssg-rowhead"><b>대중교통 시간</b></td><td>${escapeHtml(route.totalTimeLabel)}</td><td>${escapeHtml(ai.totalTimeLabel)}</td></tr>
    <tr><td class="ssg-rowhead"><b>차량 시간</b></td><td>${escapeHtml(formatMinutes(route.totalCarMinutes))}</td><td>${escapeHtml(formatMinutes(ai.totalCarMinutes))}</td></tr>
    <tr><td class="ssg-rowhead"><b>환승</b></td><td>${escapeHtml(formatTransfers(route.totalTransfers))}</td><td>${escapeHtml(formatTransfers(ai.totalTransfers))}</td></tr>
    <tr><td class="ssg-rowhead"><b>출발지 → 첫 장소</b></td><td>${escapeHtml(formatLegSummary(firstStop.leg))} <span class="est-badge" data-est="move-model">추정</span></td><td>${escapeHtml(formatLegSummary(ai.stops[0].leg))} <span class="est-badge" data-est="move-model">추정</span></td></tr>
    <tr><td class="ssg-rowhead"><b>차이(편도)</b></td><td colspan="2">${escapeHtml(compareSummaryNote(res))}</td></tr>
  </tbody>
</table></div>`;

  // AI 슬롯 후보 표 (GenRank 가중 선택이 실제로 어떤 값을 썼는지)
  const aiSlotRows = (ai.selection?.slots ?? [])
    .map((slot) => {
      const c = slot.chosen;
      const run = slot.candidates[1];
      const chosenStop = ai.stops.find((s) => s.placeId === c.placeId);
      const chosenLink = chosenStop ? inlineGrLinkHtml(chosenStop, { compact: true }) : '';
      const gr = c.genrank
        ? `<a class="gr-link gr-link--entity" data-gr-inline="entity" href="${escapeHtml(
            entityUrl(c.genrank.placeId) ?? editionUrl(WEEK, c.genrank.categoryKey),
          )}" target="_blank" rel="noopener noreferrer">↗ ${escapeHtml(c.genrank.categoryName)} ${c.genrank.rank}위</a> · ${escapeHtml(
            String(c.genrank.score),
          )}점<br><span class="ssg-small">${escapeHtml(formatRankChangeText(c.genrank))}</span>`
        : '순위권 밖(0점)';
      return `<tr><td data-label="슬롯">${escapeHtml(slot.slot)}</td><td data-label="선택"><b>${escapeHtml(c.name)}</b> ${chosenLink}${slot.genrankFlip ? ' <span class="ssg-small">(적합도만 볼 때: ' + escapeHtml(slot.fitOnly.name) + ')</span>' : ''}</td><td data-label="GenRank">${gr}</td><td data-label="가중 점수">${Number(c.score).toFixed(3)}점${run ? `<br><span class="ssg-small">2위 ${escapeHtml(run.name)} ${Number(run.score).toFixed(3)}점</span>` : ''}</td><td data-label="후보">${slot.candidates.length}곳</td></tr>`;
    })
    .join('');
  const routeSel = route.selection;
  const routeAltRows = (routeSel?.alternatives ?? [])
    .slice(0, 3)
    .map(
      (a) =>
        `<tr><td data-label="다음 후보 조합">${escapeHtml(a.names.join(' → '))}</td><td data-label="이동">${a.totalKm}km · ${a.totalMinutes}분</td><td data-label="점수">${Number(a.score).toFixed(3)}점</td><td data-label="GenRank 가중">${Number(a.genrankWeighted).toFixed(3)}</td></tr>`,
    )
    .join('');

  const selectionDetail = `<p class="ssg-small"><b>서울 인기 코스</b> — ${escapeHtml(ai.selection.formula)}. 후보 ${ai.selection.slots.reduce((n, s) => Math.max(n, s.candidates.length), 0)}곳 이내 슬롯 후보 중 점수가 가장 높은 장소를 고릅니다. GenRank ${WEEK} 스냅샷(${escapeHtml(
    snapshot.meta?.collectedAt ?? '-',
  )} 수집, API v2)의 순위·점수·이전 순위를 실제 입력으로 씁니다.</p>
<div class="ssg-table-wrap"><table class="ssg-table ssg-table--wide">
  <thead><tr><th>슬롯</th><th>선택</th><th>GenRank (측정 주 ${escapeHtml(WEEK)})</th><th>가중 점수</th><th>후보</th></tr></thead>
  <tbody>${aiSlotRows}</tbody>
</table></div>
<p class="ssg-small"><b>내 동네 동선</b> — ${escapeHtml(routeSel.formula)}. 예산 ${routeSel.budget.minKm}~${routeSel.budget.maxKm}km · ${routeSel.budget.minMinutes}~${routeSel.budget.maxMinutes}분 안의 ${routeSel.evaluatedCount}개 조합 중 가장 낮은 점수입니다. 선택 조합 점수 <b>${Number(
    routeSel.chosen.score,
  ).toFixed(3)}점</b> = ${routeSel.chosen.totalKm}km − 0.55×적합도 ${routeSel.chosen.fitSum} − ${
    routeSel.chosen.slots.length === 3 ? '0.9(3곳)' : '0'
  } − GenRank 가중 ${Number(routeSel.chosen.genrankWeighted).toFixed(3)}.</p>
${
  routeAltRows
    ? `<div class="ssg-table-wrap"><table class="ssg-table ssg-table--wide"><thead><tr><th>다음 후보 조합</th><th>이동</th><th>점수</th><th>GenRank 가중</th></tr></thead><tbody>${routeAltRows}</tbody></table></div>`
    : ''
}
<p class="ssg-small">GenRank 가중치 없이 프로필 적합도만 볼 때와 선택이 달라진 칸: ${
    ai.selection.genrankFlips.length
      ? ai.selection.genrankFlips
          .map((f) => `${escapeHtml(f.slot)} ${escapeHtml(f.fitOnly.name)} → ${escapeHtml(f.chosen.name)}`)
          .join(' · ')
      : '없음'
  }. <a href="${prefix}findings/#genrank-weight-flips">이번 주 15칸 중 바뀐 칸 리포트</a></p>`;

  // 다른 조건 링크
  const otherProfiles = PROFILES.filter((p) => p.slug !== prof.slug)
    .map((p) => {
      const r = results.get(`${dep.id}:${p.key}`);
      return `<a class="ssg-card" href="${prefix}compare/${dep.id}/${p.slug}/"><b>${escapeHtml(r.profileLabel)}</b><span>${escapeHtml(
        r.route.totalKmLabel,
      )} · ${escapeHtml(r.route.totalTimeLabel)} vs ${escapeHtml(r.ai.totalKmLabel)}</span></a>`;
    })
    .join('');
  const otherDepartures = catalog.departures
    .filter((d) => d.id !== dep.id)
    .map((d) => {
      const r = results.get(`${d.id}:${prof.key}`);
      return `<a class="ssg-card" href="${prefix}compare/${d.id}/${prof.slug}/"><b>${escapeHtml(d.name)} 출발</b><span>${escapeHtml(
        r.route.totalKmLabel,
      )} · ${escapeHtml(r.route.totalTimeLabel)} vs ${escapeHtml(r.ai.totalKmLabel)}</span></a>`;
    })
    .join('');

  const primaryCat = 'places-travel-attractions';
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    name: title,
    description,
    url: canonical,
    inLanguage: 'ko-KR',
    isPartOf: { '@type': 'WebSite', name: '갈만한데', url: `${SITE_ORIGIN}/` },
    about: [route.stops[0]?.name, ai.stops[0]?.name].filter(Boolean),
  };

  const body = `<section class="ssg-hero">
  <p class="ssg-kicker">출발지 기준 주말 코스 비교 · 측정 주 ${escapeHtml(WEEK)} · GenRank.com API v2</p>
  <h1>${escapeHtml(dep.name)} 출발 · ${escapeHtml(res.profileLabel)}<br>내 동네 동선 vs 서울 인기 코스</h1>
  <p>금요일 밤 9시, 내일 갈 곳 정하는 부모님을 위한 출발지 기준 주말 코스 비교. 같은 출발지(${escapeHtml(
    dep.name,
  )}) 기준으로 두 코스를 이동 거리·시간·장소 순위까지 나란히 비교합니다.</p>
  <p><b>${escapeHtml(route.totalKmLabel)} · ${escapeHtml(route.totalTimeLabel)}(내 동네 동선)</b> vs <b>${escapeHtml(
    ai.totalKmLabel,
  )} · ${escapeHtml(ai.totalTimeLabel)}(서울 인기 코스)</b> — ${escapeHtml(compareSummaryNote(res))}</p>
  <div class="ssg-cta-row">
    <a class="ssg-cta ssg-cta--primary" href="${escapeHtml(appUrl)}">앱에서 지도로 보기 (조건 저장)</a>
    <a class="ssg-cta" href="./course.ics" download="${escapeHtml(icsName)}">캘린더에 추가 (.ics · ${escapeHtml(SATURDAY.date)} 토요일 10:00~16:00)</a>
    <a class="ssg-cta" href="${prefix}findings/">데이터 발견 ${findingsData.findings.length}건</a>
    <a class="ssg-cta" href="${escapeHtml(editionUrl(WEEK, primaryCat))}" target="_blank" rel="noopener noreferrer">GenRank.com ${escapeHtml(WEEK)} 관광 명소 에디션</a>
  </div>
</section>

<section class="ssg-section">
  <h2>이동 비교표 — ${escapeHtml(dep.name)} 출발 · ${escapeHtml(res.profileLabel)}</h2>
  ${compareTable}
  <p class="ssg-small"><span class="est-badge" data-est="move-model">${escapeHtml(ESTIMATE_BADGE_TEXT)}</span> 이동 시간은 직선거리를 도로 거리(×1.32)로 환산한 추정치이며 대중교통 ${'5 + 2.7×도로km'}분, 도보 14분/km, 차량 3 + 1.9×도로km분입니다. 주말 교통·대기 시간은 반영하지 않았습니다. 장소 순위·점수·순위 변동은 GenRank.com API v2 실측값입니다.</p>
</section>

<section class="ssg-section" id="receipt">
  <h2>주말 시간 도둑 영수증 — ${escapeHtml(dep.name)} 출발 · ${escapeHtml(res.profileLabel)}</h2>
  <p class="ssg-small">서울 인기 코스(AI 추천)를 그대로 따랐을 때 같은 출발지의 내 동네 동선보다 왕복 몇 분·몇 km를 더 쓰는지, 환승은 몇 번 더 하는지, GenRank ${escapeHtml(WEEK)} 순위 근거는 무엇인지 영수증 형태로 정리했습니다. 이동 시간·거리는 추정치입니다.</p>
  ${receiptHtml}
  ${bsTableHtml}
</section>

<section class="ssg-section">
  <h2>코스 타임라인</h2>
  <div class="ssg-two">
    ${courseBlockHtml(route, res, { prefix, openReason: true })}
    ${courseBlockHtml(ai, res, { prefix, openReason: true })}
  </div>
</section>

<section class="ssg-section" id="genrank-evidence">
  <h2>GenRank ${escapeHtml(WEEK)} 실측 지표가 이 코스를 고른 방법 — rank · score · previousRank</h2>
  ${renderEvidenceHtml(buildEvidence({ snapshot, catalog, departureId: dep.id, companionId: prof.companionId, age: prof.age }), { top10Open: false, includeTop10: false })}
</section>

<section class="ssg-section">
  <h2>GenRank ${escapeHtml(WEEK)} 가중 선택 근거 — API 응답이 코스 계산에 들어간 곳</h2>
  ${selectionDetail}
</section>

<section class="ssg-section">
  <h2>이 코스로 바로 하기</h2>
  <div class="ssg-cta-row">
    <a class="ssg-cta ssg-cta--primary" href="./course.ics" download="${escapeHtml(icsName)}">캘린더(.ics) — ${escapeHtml(SATURDAY.startLabel)}~${escapeHtml(SATURDAY.endLabel)}</a>
    <a class="ssg-cta" href="${escapeHtml(dir.naver)}" target="_blank" rel="noopener noreferrer">출발지 → ${escapeHtml(firstStop.name)} 네이버지도 길찾기</a>
    <a class="ssg-cta" href="${escapeHtml(dir.kakao)}" target="_blank" rel="noopener noreferrer">카카오맵 길찾기</a>
    <a class="ssg-cta" href="${escapeHtml(dir.google)}" target="_blank" rel="noopener noreferrer">구글맵 길찾기</a>
    <a class="ssg-cta" href="${escapeHtml(appUrl)}">동행에게 보낼 링크 (조건 URL)</a>
  </div>
  <p class="ssg-small">.ics 일정에는 토요일 오전 10:00~오후 4:00, 장소·코스 메모, GenRank ${escapeHtml(WEEK)} 출처가 들어갑니다. 장소 좌표·이동 시간은 추정치입니다.</p>
</section>

<section class="ssg-section">
  <h2>다른 조건으로 비교하기</h2>
  <h3>${escapeHtml(dep.name)} 출발 · 다른 동행/연령</h3>
  <div class="ssg-cards">${otherProfiles}</div>
  <h3>${escapeHtml(res.profileLabel)} · 다른 출발지</h3>
  <div class="ssg-cards">${otherDepartures}</div>
  <p class="ssg-small"><a href="${prefix}">갈만한데 홈</a> · <a href="${prefix}findings/">측정 주 ${escapeHtml(WEEK)} 데이터 발견 전체 리포트</a> · 출처 <a href="${escapeHtml(editionUrl(WEEK, primaryCat))}" target="_blank" rel="noopener noreferrer">GenRank.com ${escapeHtml(WEEK)} 에디션</a></p>
</section>`;

  return { html: standalonePage({ title, description, canonical, prefix, active: 'compare', body, jsonLd }), relDir, canonical };
}

/* ── 2. place/{slug}/ ───────────────────────── */
function renderPlacePage(meta) {
  const { place, badges, slug, placeId } = meta;
  const relDir = `place/${slug}`;
  const prefix = '../../';
  const canonical = meta.placeUrl;
  const topBadge = [...badges].sort((a, b) => a.rank - b.rank)[0];
  const title = `${place.name} — GenRank ${WEEK} ${catShort(topBadge.categoryKey)} ${topBadge.rank}위 · 갈만한데`;
  const description = `${place.name}(${place.category} · ${place.area})은 GenRank ${WEEK} ${topBadge.categoryName} ${topBadge.rank}위(점수 ${topBadge.score}). 지난주 ${topBadge.previousRank ?? '-'}위 대비 변동, 6개 대표 출발지에서 거리·이동 시간, 이 장소가 들어가는 주말 코스를 정리했습니다.`;

  const badgeRows = badges
    .map((g) => {
      const diff = Number.isFinite(g.previousRank) ? g.previousRank - g.rank : null;
      const movement = diff === null ? '-' : diff > 0 ? `▲${diff}` : diff < 0 ? `▼${Math.abs(diff)}` : '변동 없음';
      return `<tr>
  <td data-label="카테고리">${escapeHtml(g.categoryName)}</td>
  <td data-label="이번 주"><b>${g.rank}위</b></td>
  <td data-label="점수">${g.score ?? '-'}점</td>
  <td data-label="지난주">${g.previousRank ?? '-'}위</td>
  <td data-label="변동">${movement}</td>
  <td data-label="원문"><a class="gr-link gr-link--entity" data-gr-inline="entity" href="${escapeHtml(entityUrl(g.slug ?? meta.slug))}" target="_blank" rel="noopener noreferrer">↗ GenRank 장소 페이지</a> · <a href="${escapeHtml(editionUrl(WEEK, g.categoryKey))}" target="_blank" rel="noopener noreferrer">${escapeHtml(WEEK)} ${escapeHtml(catShort(g.categoryKey))} 에디션</a></td>
</tr>`;
    })
    .join('');

  // 6개 대표 출발지에서 거리·시간
  const depRows = catalog.departures
    .map((d) => {
      const leg = estimateLeg(d, { lat: place.lat, lng: place.lng });
      return `<tr><td data-label="출발지">${escapeHtml(d.name)}</td><td data-label="직선거리">${round1(haversineKm(d, place))}km</td><td data-label="도로 환산">${leg.km}km</td><td data-label="대중교통/도보">${
        leg.mode === '도보' ? `도보 ${leg.minutes}분` : `대중교통 ${leg.transitMinutes}분`
      }</td><td data-label="차량">${Number.isFinite(leg.carMinutes) ? `차량 ${leg.carMinutes}분` : '-'}</td><td data-label="환승">${leg.transfers ? `${leg.transfers}회` : '없음'}</td></tr>`;
    })
    .join('');

  // 이 장소가 들어가는 코스 (30개 compare 결과 스캔)
  const occurrences = [];
  for (const dep of catalog.departures) {
    for (const prof of PROFILES) {
      const res = results.get(`${dep.id}:${prof.key}`);
      if (!res || res.error) continue;
      res.route.stops.forEach((s) => {
        if (s.placeId !== placeId) return;
        occurrences.push({
          kind: 'route',
          label: '내 동네 동선',
          departure: dep.name,
          profile: res.profileLabel,
          slot: s.slot,
          href: `${prefix}compare/${dep.id}/${prof.slug}/`,
          detail: s.leg ? formatLegSummary(s.leg) : '',
        });
      });
      res.ai?.stops.forEach((s, idx) => {
        if (s.placeId !== placeId) return;
        const slotInfo = res.ai.selection?.slots?.[idx];
        occurrences.push({
          kind: 'ai',
          label: '서울 인기 코스',
          departure: dep.name,
          profile: res.profileLabel,
          slot: s.slot,
          href: `${prefix}compare/${dep.id}/${prof.slug}/`,
          detail: slotInfo
            ? `GenRank 가중 ${Number(slotInfo.chosen.score).toFixed(3)}점${
                slotInfo.genrankFlip ? ` (적합도만 볼 때 ${slotInfo.fitOnly.name}과 교체)` : ''
              }`
            : '',
        });
      });
    }
  }
  const occRows = occurrences.length
    ? occurrences
        .map(
          (o) =>
            `<tr><td data-label="구분">${o.kind === 'route' ? '<span class="ssg-pill ssg-pill--route">내 동네 동선</span>' : '<span class="ssg-pill ssg-pill--ai">서울 인기 코스</span>'}</td><td data-label="출발지">${escapeHtml(
              o.departure,
            )}</td><td data-label="동행/연령">${escapeHtml(o.profile)}</td><td data-label="슬롯">${escapeHtml(o.slot)}</td><td data-label="근거">${escapeHtml(o.detail)}</td><td data-label="비교 페이지"><a href="${o.href}">비교 페이지</a></td></tr>`,
        )
        .join('')
    : '<tr><td colspan="6">현재 조건(6개 대표 출발지 × 5개 프로필)의 코스에는 들어가지 않았습니다.</td></tr>';

  const profileNotes = ['toddler', 'young', 'older', 'couple', 'friends']
    .map((k) => {
      const p = place.profiles?.[k];
      if (!p) return null;
      return `<tr><td>${escapeHtml(k)}</td><td>적합도 ${p.fit ?? '-'}</td><td>${escapeHtml(p.note ?? '')}</td></tr>`;
    })
    .filter(Boolean)
    .join('');

  const entity = entityUrl(slug);
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'TouristAttraction',
    name: place.name,
    description,
    url: canonical,
    address: { '@type': 'PostalAddress', addressCountry: 'KR', streetAddress: place.area },
    geo: { '@type': 'GeoCoordinates', latitude: place.lat, longitude: place.lng },
    sameAs: [entity],
  };

  const body = `<section class="ssg-hero">
  <p class="ssg-kicker">GenRank ${escapeHtml(WEEK)} 매칭 장소 · 출처 GenRank.com API v2</p>
  <h1>${escapeHtml(place.name)} <a class="gr-link gr-link--entity" data-gr-inline="entity" href="${escapeHtml(entity)}" target="_blank" rel="noopener noreferrer">↗ GenRank ${escapeHtml(catShort(topBadge.categoryKey))} ${topBadge.rank}위</a> <span class="ssg-badge">${escapeHtml(catShort(topBadge.categoryKey))} ${topBadge.rank}위 · ${topBadge.score}점</span></h1>
  <p>${escapeHtml(place.category)} · ${escapeHtml(place.area)} · ${escapeHtml(place.region)}. GenRank ${escapeHtml(
    WEEK,
  )} 주간 순위에서 ${badges.length}개 카테고리에 매칭된 장소입니다. 지난주 ${topBadge.previousRank ?? '-'}위 → 이번 주 ${topBadge.rank}위.</p>
  <div class="ssg-cta-row">
    <a class="ssg-cta ssg-cta--primary" href="${escapeHtml(entity)}" target="_blank" rel="noopener noreferrer">GenRank.com 원문 장소 페이지 (/ko-kr/e/${escapeHtml(slug)})</a>
    <a class="ssg-cta" href="${escapeHtml(editionUrl(WEEK, topBadge.categoryKey))}" target="_blank" rel="noopener noreferrer">${escapeHtml(WEEK)} ${escapeHtml(catShort(topBadge.categoryKey))} 에디션</a>
    <a class="ssg-cta" href="${prefix}findings/">데이터 발견 리포트</a>
    <a class="ssg-cta" href="${prefix}compare/sangdo/family-young/">상도동 대표 비교</a>
  </div>
</section>

<section class="ssg-section">
  <h2>GenRank ${escapeHtml(WEEK)} 순위 — 순위·점수·지난주 변동</h2>
  <div class="ssg-table-wrap"><table class="ssg-table ssg-table--wide">
    <thead><tr><th>카테고리</th><th>이번 주</th><th>점수</th><th>지난주</th><th>변동</th><th>원문 (GenRank.com)</th></tr></thead>
    <tbody>${badgeRows}</tbody>
  </table></div>
  <p class="ssg-small">원문 장소 페이지: <a href="${escapeHtml(entity)}" target="_blank" rel="noopener noreferrer">${escapeHtml(entity)}</a> · 점수·순위·지난주 순위는 GenRank.com API v2 응답 값 그대로입니다(측정 주 ${escapeHtml(
    WEEK,
  )}, 주 시작 ${escapeHtml(WEEK_START ?? '-')}, 수집 ${escapeHtml(formatKstDateTime(snapshot.meta?.collectedAtTime ?? ''))}).</p>
</section>

<section class="ssg-section">
  <h2>6개 대표 출발지에서 거리·이동 시간</h2>
  <div class="ssg-table-wrap"><table class="ssg-table ssg-table--wide">
    <thead><tr><th>출발지</th><th>직선거리</th><th>도로 환산</th><th>대중교통/도보</th><th>차량</th><th>환승</th></tr></thead>
    <tbody>${depRows}</tbody>
  </table></div>
  <p class="ssg-small">직선거리 Haversine · 도로 거리 = 직선×1.32 · 대중교통 = 5 + 2.7×도로km분 · 도보 = 14분/km(직선 0.9km 미만) · 차량 = 3 + 1.9×도로km분 (모두 추정).</p>
</section>

<section class="ssg-section">
  <h2>이 장소가 들어가는 코스 (${occurrences.length}개 조건)</h2>
  <div class="ssg-table-wrap"><table class="ssg-table ssg-table--wide">
    <thead><tr><th>구분</th><th>출발지</th><th>동행/연령</th><th>슬롯</th><th>근거</th><th>비교 페이지</th></tr></thead>
    <tbody>${occRows}</tbody>
  </table></div>
  <p class="ssg-small">서울 인기 코스는 프로필·슬롯 후보 중 GenRank 가중 점수(0.1×적합도 + 1.0×GenRank 정규화 점수 + 0.05×변동 가중)가 가장 높은 장소를 고릅니다. 내 동네 동선은 출발지 반경 ${escapeHtml(
    String(catalog.routeMaxKm ?? 3),
  )}km 안에서 총 이동·적합도·GenRank 가중 점수의 조합으로 고릅니다.</p>
</section>

<section class="ssg-section">
  <h2>장소 메모·주의</h2>
  <div class="ssg-table-wrap"><table class="ssg-table">
    <thead><tr><th>프로필</th><th>적합도</th><th>한 줄 이유</th></tr></thead>
    <tbody>${profileNotes || '<tr><td colspan="3">-</td></tr>'}</tbody>
  </table></div>
  <p class="ssg-small">주의 · ${escapeHtml(place.caution ?? '-')}</p>
</section>

<section class="ssg-section">
  <h2>다른 GenRank ${escapeHtml(WEEK)} 매칭 장소</h2>
  <div class="ssg-links">${matchedPlaceIds
    .filter((id) => id !== placeId)
    .map((id) => `<a class="ssg-chip" href="${prefix}place/${placeMeta.get(id).slug}/">${escapeHtml(placeMeta.get(id).place.name)}</a>`)
    .join('')}</div>
</section>`;

  return { html: standalonePage({ title, description, canonical, prefix, active: 'place', body, jsonLd }), relDir, canonical };
}

/* ── 3. findings/index.html ─────────────────── */
function reversalsTableHtml(rev) {
  if (!rev?.rows?.length) return '';
  const rows = rev.rows
    .map(
      (r) => `<tr>
  <td data-label="출발지"><b>${escapeHtml(r.departureName)}</b></td>
  <td data-label="역전쌍"><b>${r.invertedPairs}/${r.pairsTotal}</b></td>
  <td data-label="역전율"><b class="rev-pct">${r.percent}%</b></td>
  <td data-label="최대 역전 사례">${
    r.example
      ? `${r.example.higher.rank}위 ${escapeHtml(r.example.higher.name)} ${r.example.higher.minutes}분 ↔ ${r.example.lower.rank}위 ${escapeHtml(
          r.example.lower.name,
        )} ${r.example.lower.minutes}분 · <b>${r.example.diff}분 차이</b>`
      : '-'
  }</td>
  <td data-label="가장 빠른 곳">${r.fastest ? `${r.fastest.rank}위 ${escapeHtml(r.fastest.name)} · ${r.fastest.minutes}분` : '-'}</td>
</tr>`,
    )
    .join('');
  return `<div class="ssg-table-wrap"><table class="ssg-table ssg-table--wide rev-table">
  <thead><tr><th>출발지</th><th>역전쌍</th><th>역전율</th><th>최대 역전 사례 (GenRank 순위 → 도착 시간)</th><th>가장 빠른 곳</th></tr></thead>
  <tbody>${rows}</tbody>
</table></div>`;
}

function reversalsSectionHtml(rev) {
  if (!rev?.rows?.length) return '';
  const best = rev.best;
  const worst = rev.worst;
  return `<section class="ssg-section" id="reversals">
  <h2>출발지 기준 순위 역전율 — 같은 Top 10, 출발지를 바꾸면 도착 순서가 ${worst.percent}%~${best.percent}% 뒤바뀐다</h2>
  <p class="ssg-stat">${escapeHtml(worst.departureName)} ${worst.invertedPairs}/${rev.pairsTotal}쌍(${worst.percent}%) ↔ ${escapeHtml(best.departureName)} ${best.invertedPairs}/${rev.pairsTotal}쌍(${best.percent}%)</p>
  <p class="ssg-p">GenRank ${escapeHtml(WEEK)} 관광·문화·쇼핑 Top 10에 카탈로그 좌표로 매칭된 서울 명소 ${rev.topCount}곳(중복 제거)을 두 순서로 늘어놓았습니다. ① GenRank.com 순위 순서, ② 출발지에서 대중교통으로 더 빨리 닿는 순서. 순위가 다른 두 장소를 쌍으로 묶으면 ${rev.pairsTotal}쌍(같은 순위 1위 3곳·2위 2곳 사이는 제외)이고, 높은 순위 장소가 더 오래 걸리는 쌍이 '역전쌍'입니다. 같은 목록인데 ${escapeHtml(
    worst.departureName,
  )} 출발은 ${worst.percent}%만 어긋나고 ${escapeHtml(best.departureName)} 출발은 ${best.percent}%가 어긋납니다.${
    best.example
      ? ` 가장 큰 역전은 ${escapeHtml(best.departureName)}의 ${best.example.higher.rank}위 ${escapeHtml(best.example.higher.name)}(${best.example.higher.minutes}분)보다 ${best.example.lower.rank}위 ${escapeHtml(
          best.example.lower.name,
        )}(${best.example.lower.minutes}분)이 ${best.example.diff}분 더 빠른 경우입니다.`
      : ''
  }</p>
  ${reversalsTableHtml(rev)}
  <p class="ssg-small"><b>계산식</b> 같은 출발지·순위가 다른 두 장소 a(높은 순위)·b(낮은 순위)에 대해 대중교통 편도 분(a) &gt; 편도 분(b)이면 역전쌍 1개. 편도 분 = 앱 추정식(대중교통 5 + 2.7×도로km, 직선 0.9km 미만은 도보 14분/km, 도로km = 직선km×1.32). 역전율 = 역전쌍 ÷ 비교 가능한 쌍(${rev.pairsTotal}).</p>
  <p class="ssg-small"><b>표본</b> GenRank ${escapeHtml(WEEK)} 관광 명소·박물관 및 문화 명소·쇼핑 거리 및 쇼핑 명소 각 Top 10 중 카탈로그 매칭 서울 명소 ${rev.topCount}곳 × 대표 출발지 ${rev.rows.length}곳 · 측정 주 <b>${escapeHtml(WEEK)}</b>. 이동 시간은 앱 추정치이며 GenRank 응답 값이 아닙니다.</p>
</section>`;
}

function reversalsBlockHtml(rev) {
  if (!rev?.rows?.length) return '';
  const best = rev.best;
  const worst = rev.worst;
  return `<div class="ssg-block" id="ssg-reversals">
  <h3 class="ssg-h3">출발지 기준 순위 역전율 — 출발지를 바꾸면 ${worst.percent}%~${best.percent}%가 뒤바뀐다</h3>
  <p class="ssg-stat">${escapeHtml(worst.departureName)} ${worst.invertedPairs}/${rev.pairsTotal}쌍(${worst.percent}%) ↔ ${escapeHtml(best.departureName)} ${best.invertedPairs}/${rev.pairsTotal}쌍(${best.percent}%)</p>
  <p class="ssg-p">GenRank ${escapeHtml(WEEK)} 관광·문화·쇼핑 Top 10에 매칭된 서울 명소 ${rev.topCount}곳의 순위 순서와 출발지별 대중교통 도착 순서를 비교했습니다. "같은 Top 10인데 우리 동네에서는 순서가 이만큼 뒤바뀐다"는 값입니다.</p>
  ${reversalsTableHtml(rev)}
  <p class="ssg-small"><a href="./findings/#reversals">계산식·표본·표 전체 보기 →</a></p>
</div>`;
}

function renderFindingsPage() {
  const prefix = '../';
  const canonical = `${SITE_ORIGIN}/findings/`;
  const title = `데이터 발견 ${findingsData.findings.length}건 — 측정 주 ${WEEK} GenRank 명소 vs 출발지 기준 주말 코스 · 갈만한데`;
  const description = `GenRank ${WEEK} 관광·문화·쇼핑 상위 명소의 출발지별 30분 도달률, 서울 인기 코스와 내 동네 동선의 평균 이동 시간 차이, 반경 3km 안 명소 비율, GenRank 가중으로 선택이 바뀐 코스 칸 ${findingsData.findings.find((f) => f.id === 'genrank-weight-flips')?.flips?.length ?? 0}칸을 실제 계산식·표본과 함께 정리했습니다.`;

  const tables = (t) => {
    if (!t?.rows?.length) return '';
    return `<div class="ssg-table-wrap"><table class="ssg-table${t.columns.length >= 4 ? ' ssg-table--wide' : ''}"><thead><tr>${t.columns
      .map((c) => `<th>${escapeHtml(c)}</th>`)
      .join('')}</tr></thead><tbody>${t.rows
      .map(
        (r) =>
          `<tr>${r.cells
            .map((c, i) => {
              const linked = linkifyPlaceCell(c);
              const inner = linked ?? (i === 0 ? `<b>${escapeHtml(c)}</b>` : escapeHtml(c));
              return `<td data-label="${escapeHtml(t.columns[i] ?? '')}">${inner}</td>`;
            })
            .join('')}</tr>`,
      )
      .join('')}</tbody></table></div>`;
  };

  const sections = findingsData.findings
    .map((f) => {
      const extra = [];
      if (f.id === 'reach-30min') {
        extra.push(
          `<h3>표본 장소 ${f.places.length}곳 (GenRank ${escapeHtml(WEEK)} 관광·문화·쇼핑 10위 안, 카탈로그 매칭)</h3>
<div class="ssg-links">${f.places
            .map((p) => {
              const meta = placeMeta.get(p.placeId);
              const entity = p.entityHref ?? entityUrl(p.slug);
              const entityLink = entity
                ? ` <a class="gr-link gr-link--entity gr-link--compact" data-gr-inline="entity" href="${escapeHtml(entity)}" target="_blank" rel="noopener noreferrer">↗ GenRank ${p.rank}위</a>`
                : '';
              return meta?.placePath
                ? `<span class="ssg-chip"><a class="place-entity-link" data-gr-inline="entity" href="${escapeHtml(entity)}" target="_blank" rel="noopener noreferrer">${escapeHtml(p.name)}</a> · ${p.categoryShort} ${p.rank}위${entityLink}</span>`
                : `<a class="ssg-chip" href="${escapeHtml(p.editionHref)}" target="_blank" rel="noopener noreferrer">${escapeHtml(p.name)} · ${p.categoryShort} ${p.rank}위</a>`;
            })
            .join('')}</div>`,
        );
      }
      if (f.id === 'course-time-gap') {
        extra.push(
          `<h3>프로필별 출발지 행 — 아이랑 · 유치·초등저 (5~9세)</h3>
${tables({
            columns: ['출발지', '내 동네 동선', '서울 인기 코스', '차이(편도)'],
            rows: f.table.rows,
          })}`,
        );
      }
      if (f.id === 'genrank-weight-flips') {
        extra.push(
          `<h3>이번 주 상위 10위권 매칭 ${f.top10Count}곳 중 ${f.movers.length}곳 순위 변동 (지난주 → 이번 주)</h3>
${tables(f.moversTable)}
<h3>가중치로 바뀐 ${f.flips.length}칸 — 적합도만 볼 때 vs GenRank 가중</h3>
${tables(f.table)}`,
        );
      }
      return `<section class="ssg-finding" id="${escapeHtml(f.id)}">
  <h2>${escapeHtml(f.title)}</h2>
  <p class="ssg-stat">${escapeHtml(f.stat)}</p>
  <p class="ssg-p">${escapeHtml(f.headline)}</p>
  <p class="ssg-p">${escapeHtml(f.summary)}</p>
  ${tables(f.table)}
  ${extra.join('\n')}
  <p class="ssg-small"><b>계산식</b> ${escapeHtml(f.formula)}</p>
  <p class="ssg-small"><b>표본</b> ${escapeHtml(f.sample)} · 측정 주 <b>${escapeHtml(f.week)}</b></p>
</section>`;
    })
    .join('\n');

  const editionLinks = GENRANK_CATEGORIES.map(
    (c) =>
      `<a class="ssg-chip" href="${escapeHtml(editionUrl(WEEK, c.key))}" target="_blank" rel="noopener noreferrer">GenRank.com ${escapeHtml(WEEK)} ${escapeHtml(c.name)} 에디션</a>`,
  ).join('');

  // 역설 헤드라인 팩트 (실계산값)
  const paradoxHtml = (findingsData.paradox ?? [])
    .map(
      (p, i) => `<article class="paradox-card" id="${escapeHtml(p.id)}">
  <p class="paradox-kicker">역설 ${i + 1}</p>
  <h3>${escapeHtml(p.title)}</h3>
  <p class="paradox-stat">${escapeHtml(p.stat)}</p>
  <p class="ssg-p">${escapeHtml(p.headline)}</p>
  <p class="ssg-p">${escapeHtml(p.summary)}</p>
  ${tables(p.table)}
  <p class="ssg-small"><b>계산식</b> ${escapeHtml(p.formula)}</p>
  <p class="ssg-small"><b>표본</b> ${escapeHtml(p.sample)} · 측정 주 <b>${escapeHtml(p.week)}</b></p>
</article>`,
    )
    .join('\n');

  // AI 출발지 맹점 지수 (출발지 6곳 × 프로필 5종)
  const matrixTable = blindSpotMatrix
    ? tables({
        columns: ['출발지', ...blindSpotMatrix.profiles.map((p) => p.label)],
        rows: catalog.departures.map((d) => {
          const cells = blindSpotMatrix.profiles.map((p) => {
            const row = p.rows.find((r) => r.departureId === d.id);
            return row ? `${row.index} (${row.level})` : '-';
          });
          return { key: d.id, cells: [d.name, ...cells] };
        }),
      })
    : '';
  const receiptTable = blindSpotDefault
    ? tables({
        columns: ['출발지', 'AI 맹점 지수', '왕복 도둑맞은 시간', '추가 거리(왕복)', '환승 차이(편도)', '30분 내 도달'],
        rows: blindSpotDefault.rows.map((r) => ({
          key: r.departureId,
          cells: [
            r.departureName,
            `${r.index} (${r.level})`,
            formatMinutes(r.roundTripMinutes),
            `${Math.round(r.roundTripKm * 10) / 10}km`,
            r.transferGap ? `+${r.transferGap}회` : '없음',
            `${r.reachWithin30Count}/${r.aiStopCount}곳`,
          ],
        })),
      })
    : '';

  const body = `<section class="ssg-hero">
  <p class="ssg-kicker">데이터 발견 리포트 · 측정 주 ${escapeHtml(WEEK)} · GenRank.com API v2 · ${escapeHtml(snapshot.meta?.collectedAt ?? '-')} 수집</p>
  <h1>이 서비스가 아니면 알 수 없던 사실 ${findingsData.findings.length}가지</h1>
  <p>GenRank ${escapeHtml(WEEK)} 주간 순위 스냅샷(관광·문화·쇼핑 각 top 50, API v2 실데이터)과 대표 출발지 6곳(상도동·서울역·강남역·홍대입구·판교역·수원역) 좌표, 카탈로그 장소 ${Object.keys(
    catalog.places,
  ).length}곳으로 스크립트가 직접 계산한 값만 담았습니다. 모든 숫자는 <code>src/lib/findings.js</code>의 <code>computeFindings()</code> 결과이며 하드코딩하지 않았습니다.</p>
  <div class="ssg-cta-row">
    <a class="ssg-cta ssg-cta--primary" href="../">앱에서 출발지 바꿔 보기</a>
    <a class="ssg-cta" href="../compare/sangdo/family-young/">상도동 대표 비교 페이지</a>
    <a class="ssg-cta" href="../findings/">이 리포트 (${escapeHtml(WEEK)})</a>
  </div>
  <div class="ssg-links">${editionLinks}</div>
</section>

<section class="ssg-section" id="genrank-evidence">
  <h2>GenRank ${escapeHtml(WEEK)} 지표가 코스를 바꾼 방법 — rank · score · previousRank · 카테고리별 Top 10</h2>
  <p class="ssg-p">GenRank.com API v2 응답의 실제 필드 <code>rank</code>(순위) · <code>score</code>(점수) · <code>previousRank</code>(지난주 순위)를 서울 인기 코스 선택 점수에 넣었습니다. 상도동 출발 기준 프로필 5종 × 오전·점심·오후 <b>${profileFlipSummary.total}칸</b> 중 <b>${profileFlipSummary.count}칸</b>은 GenRank 가중을 넣은 뒤 적합도 1위가 다른 장소로 바뀌었고, 카테고리별 Top 10 ${defaultEvidence.top10Count}곳 중 <b>${defaultEvidence.moverCount}곳</b>은 지난주와 순위가 다릅니다. 아래 표의 모든 장소 옆 링크는 GenRank.com 원문 장소 페이지(<code>/ko-kr/e/{slug}</code>)입니다.</p>
  <p class="ssg-small"><span class="est-badge" data-est="move-model">${escapeHtml(ESTIMATE_BADGE_TEXT)}</span> — 이동 시간·거리는 GenRank 응답 값이 아니라 앱 추정 모델(직선거리×1.32 → 도로km, 대중교통 5+2.7×도로km)입니다. 순위·점수·지난주 순위만 GenRank.com API v2 실측값입니다.</p>
  ${renderEvidenceHtml(defaultEvidence, { top10Open: true })}
  <p class="ssg-small"><b>프로필 5종 × 3칸 = ${profileFlipSummary.total}칸 중 GenRank 가중으로 선택이 바뀐 ${profileFlipSummary.count}칸</b>: ${profileFlipSummary.flips
    .map(
      (f) =>
        `${escapeHtml(f.profile)} ${escapeHtml(f.slot)} — 적합도만 보면 ${escapeHtml(f.from)} → GenRank 가중 ${escapeHtml(f.to)} (${escapeHtml(
          f.categoryShort,
        )} ${f.rank ?? '-'}위 · ${escapeHtml(String(f.score ?? '-'))}점)`,
    )
    .join(' / ')}</p>
</section>

<section class="ssg-section" id="paradox">
  <h2>이번 주의 역설 — 숫자로 확인한 두 가지</h2>
  <p class="ssg-p">GenRank ${escapeHtml(WEEK)} 스냅샷과 같은 이동 추정식으로 직접 계산한 값입니다. 순위가 높다고 가깝지 않고, 같은 상위 10위 명소라도 출발지에 따라 왕복 이동 시간이 크게 달라집니다.</p>
  ${paradoxHtml}
</section>

${reversalsSectionHtml(departureReversals)}

<section class="ssg-section" id="blindspot">
  <h2>AI 출발지 맹점 지수 (0~100) — 출발지 6곳 비교</h2>
  <p class="ssg-p">출발지가 서울 인기 코스(AI 추천)를 그대로 따를 때 얼마나 손해를 보는지 <b>왕복 이동 시간 · 왕복 추가 거리 · 환승 차이 · 대중교통 30분 내 도착 비율</b>로 0~100점으로 계산했습니다. 점수가 높을수록 AI 추천 코스가 내 동네와 멀다는 뜻입니다. 직접 검색하거나 GPS로 고른 출발지도 앱에서 같은 식으로 실시간 계산됩니다.</p>
  <p class="ssg-small"><b>산식</b> ${escapeHtml(AI_BLINDSPOT_FORMULA)}</p>
  <h3>출발지 6곳 × 프로필 5종 — 맹점 지수(등급)</h3>
  ${matrixTable}
  <h3>주말 시간 도둑 영수증 요약 — ${escapeHtml(blindSpotDefault?.profileLabel ?? '아이랑 · 유치·초등저 (5~9세)')}</h3>
  ${receiptTable}
  <p class="ssg-small">왕복 도둑맞은 시간 = (서울 인기 코스 대중교통 시간 − 내 동네 동선 대중교통 시간) × 2 · 추가 이동 거리 = (서울 인기 코스 도로km − 내 동네 동선 도로km) × 2 · 모두 직선거리 기반 추정치 · 측정 주 ${escapeHtml(WEEK)}.</p>
  <p class="ssg-small"><a href="../compare/sangdo/family-young/#receipt">상도동 대표 영수증 보기</a> · <a href="../">앱에서 내 출발지로 실시간 계산</a></p>
</section>

<section class="ssg-section">
  <h2>발견 요약</h2>
  <div class="ssg-table-wrap"><table class="ssg-table ssg-table--wide">
    <thead><tr><th>#</th><th>발견</th><th>실수치</th><th>표본</th></tr></thead>
    <tbody>${findingsData.findings
      .map(
        (f, i) =>
          `<tr><td data-label="#">${i + 1}</td><td data-label="발견"><a href="#${escapeHtml(f.id)}">${escapeHtml(f.title)}</a></td><td data-label="실수치"><b>${escapeHtml(
            f.stat,
          )}</b></td><td data-label="표본">${escapeHtml(f.sample.split('×')[0].trim())}</td></tr>`,
      )
      .join('')}</tbody>
  </table></div>
</section>

<section class="ssg-section">
  ${sections}
</section>

<section class="ssg-section">
  <h2>재현 방법</h2>
  <p class="ssg-small"><code>npm ci &amp;&amp; npm run build</code> → <code>node scripts/prerender.mjs</code>가 이 페이지를 다시 계산합니다. <code>npm test</code>에서 <code>tests/ssg-v2.test.mjs</code>가 발견 수치·표본·측정 주·GenRank 링크를 검증합니다.</p>
  <p class="ssg-small">측정 주 ${escapeHtml(WEEK)} · 주 시작 ${escapeHtml(WEEK_START ?? '-')} · 수집 시각 ${escapeHtml(
    snapshot.meta?.collectedAtTime ? formatKstDateTime(snapshot.meta.collectedAtTime) : snapshot.meta?.collectedAt ?? '-',
  )} · API 버전 ${escapeHtml(snapshot.meta?.apiVersion ?? 'v2')} · 방법론 ${escapeHtml(snapshot.meta?.methodologyVersion ?? '-')}</p>
</section>`;

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'Report',
    name: title,
    description,
    url: canonical,
    inLanguage: 'ko-KR',
    datePublished: snapshot.meta?.collectedAt ?? WEEK_START,
  };
  return { html: standalonePage({ title, description, canonical, prefix, active: 'findings', body, jsonLd }), relDir: 'findings', canonical };
}

/* ── 4. 홈 docs/index.html 주입 ─────────────── */
const defaultRes = results.get('sangdo:family:young');

function staticCompareStopsHtml(course, tone) {
  return `<ol class="cmp-stops cmp-stops--${tone}" aria-label="${tone === 'ai' ? '서울 인기 코스' : '내 동네 동선'} 장소">${course.stops
    .map((stop, i) => {
      const g = stop.genrankSignal ?? stop.genrank?.[0] ?? null;
      const diff = g && Number.isFinite(g.previousRank) ? g.previousRank - g.rank : null;
      const score = g
        ? `<span class="cmp-stop-score">${escapeHtml(String(g.score))}점 ${
            diff === null ? '' : diff > 0 ? `▲${diff}` : diff < 0 ? `▼${Math.abs(diff)}` : '· 유지'
          }</span>`
        : '<span class="cmp-stop-score cmp-stop-score--out">순위권 밖</span>';
      return `<li class="cmp-stop"><span class="cmp-stop-num" aria-hidden="true">${i + 1}</span><span class="cmp-stop-name">${escapeHtml(
        stop.name,
      )}</span>${inlineGrLinkHtml(stop, { compact: true })}${score}</li>`;
    })
    .join('')}</ol>`;
}

function staticCompareCardHtml(res) {
  return `<section class="compare compare--v4" aria-label="이동 비교">
  <div class="compare-head"><span class="compare-kicker">같은 출발지 · 대조표</span><span class="est-badge" data-est="move-model" title="${escapeHtml(
    ESTIMATE_BADGE_TEXT,
  )}">이동 추정 · 직선×1.32→도로km · 5+2.7×도로km</span></div>
  <div class="compare-row compare-row--route"><span class="course-key course-key--route"></span><span class="cmp-name">내 동네 동선 <small>${res.route.stops.length}곳</small></span><span class="cmp-val">${escapeHtml(
    res.route.totalKmLabel,
  )} · ${escapeHtml(res.route.totalTimeLabel)}</span></div>
  ${staticCompareStopsHtml(res.route, 'route')}
  <div class="compare-row compare-row--ai"><span class="course-key course-key--ai"></span><span class="cmp-name">서울 인기 코스 <small>${res.ai.stops.length}곳</small></span><span class="cmp-val">${escapeHtml(
    res.ai.totalKmLabel,
  )} · ${escapeHtml(res.ai.totalTimeLabel)}</span></div>
  ${staticCompareStopsHtml(res.ai, 'ai')}
  <p class="compare-note">${escapeHtml(compareSummaryNote(res))}</p>
</section>`;
}

function homeResultHtml(res) {
  const route = res.route;
  const ai = res.ai;
  const firstStop = route.stops[0];
  const dir = directionsLinks(res.departure, firstStop);
  const icsName = icsFileName(res, BUILD_DATE);
  const receipt = computeReceipt(res);
  const receiptBlock = receipt
    ? `<details class="fold fold--receipt" id="fold-receipt">
  <summary><span class="fold-kicker">주말 시간 도둑 영수증</span><b>왕복 ${escapeHtml(receipt.stolen.roundTripMinutesLabel)} · 맹점 ${
    receipt.blindSpot ? receipt.blindSpot.index : '-'
  }</b><span class="fold-cta">자세히</span></summary>
  <div class="fold-body receipt-wrap" data-receipt-wrap="1">${renderReceiptHtml(receipt, { interactive: false })}${renderBlindSpotTableHtml(
    blindSpotDefault,
    { currentDepartureId: res.selection.departureId },
  )}</div>
</details>`
    : '';
  const evidenceFold = `<details class="fold fold--evidence" id="fold-evidence">
  <summary><span class="fold-kicker">GenRank 지표 근거</span><b>${defaultEvidence.slotCount}칸 중 ${defaultEvidence.flipCount}칸 선택 변경 · Top 10 ${defaultEvidence.top10Count}곳 중 ${defaultEvidence.moverCount}곳 순위 변동</b><span class="fold-cta">자세히</span></summary>
  <div class="fold-body">${renderEvidenceHtml(defaultEvidence, { top10Open: false })}</div>
</details>`;
  return `${staticCompareCardHtml(res)}
${renderFactStripHtml({ evidence: defaultEvidence, findings: findingsData, base: './' })}
<div class="action-bar" aria-label="이 코스로 바로 하기">
  <a class="action-btn action-btn--primary" href="./calendar/sangdo-family-young.ics" download="${escapeHtml(icsName)}">캘린더에 추가 (.ics)</a>
  <span class="action-group"><span>출발지 → ${escapeHtml(firstStop.name)} 길찾기</span>
    <a href="${escapeHtml(dir.naver)}" target="_blank" rel="noopener noreferrer">네이버지도</a>
    <a href="${escapeHtml(dir.kakao)}" target="_blank" rel="noopener noreferrer">카카오맵</a>
    <a href="${escapeHtml(dir.google)}" target="_blank" rel="noopener noreferrer">구글맵</a>
  </span>
  <a class="action-btn" href="${escapeHtml(appUrlFor(res))}">동행에게 보낼 링크</a>
</div>
${evidenceFold}
${receiptBlock}
${staticCourseHtml(route, prefixFor(''), './')}
${staticCourseHtml(ai, prefixFor(''), './')}
<p class="result-note"><span class="est-badge" data-est="move-model">${escapeHtml(ESTIMATE_BADGE_TEXT)}</span> 이동 시간은 직선거리를 도로 거리로 환산한 추정치이며, 주말 교통 상황·대기 시간은 반영하지 않았습니다. 장소 순위·점수는 GenRank.com API v2 실측값입니다. 조건을 바꾸면 자바스크립트가 지도와 타임라인을 다시 그립니다.</p>`;
}

function staticCourseHtml(course, prefix, _base) {
  const tone = course.kind;
  const stopRows = course.stops
    .map((stop, index) => {
      const meta = placeMeta.get(stop.placeId);
      const links = [];
      if (meta?.placePath) links.push(`<a href="${prefix}${meta.placePath}">장소 페이지</a>`);
      links.push(`<a href="${escapeHtml(stop.mapLinks.naver)}" target="_blank" rel="noopener">네이버지도</a>`);
      links.push(`<a href="${escapeHtml(stop.mapLinks.kakao)}" target="_blank" rel="noopener">카카오맵</a>`);
      links.push(`<a href="${escapeHtml(stop.mapLinks.google)}" target="_blank" rel="noopener">구글맵</a>`);
      const slug = stopSlug(stop);
      if (slug) links.push(`<a href="${escapeHtml(entityUrl(slug))}" target="_blank" rel="noopener noreferrer">GenRank.com 원문 ↗</a>`);
      return `<li class="tl-stop tl-stop--${tone}">
  <span class="tl-dot tl-dot--num" aria-hidden="true">${index + 1}</span>
  <div class="tl-text">
    <div class="stop-head"><span class="stop-slot">${escapeHtml(stop.slot)}</span><h3>${escapeHtml(stop.name)}</h3>${inlineGrLinkHtml(stop)}</div>
    <p class="stop-meta">${escapeHtml(stop.category)} · ${escapeHtml(stop.area)} ${badgesHtml(stop, prefix, { includeEntity: false })}</p>
    <p class="leg-main">${escapeHtml(stop.fromLabel)}에서 ${escapeHtml(formatLegSummary(stop.leg))} <span class="est-badge" data-est="move-model">추정</span></p>
    ${stop.note ? `<p class="stop-note">${escapeHtml(stop.note)}</p>` : ''}
    ${stop.caution ? `<p class="stop-caution"><b>주의</b> ${escapeHtml(stop.caution)}</p>` : ''}
    ${stop.selectionReason ? `<p class="stop-reason">${escapeHtml(stop.selectionReason)}</p>` : ''}
    <p class="stop-links">${links.join(' ')}</p>
  </div>
</li>`;
    })
    .join('');
  return `<section class="course course--${tone}" aria-label="${escapeHtml(course.title)}">
  <header class="course-head">
    <div class="course-title-row"><span class="course-key course-key--${tone}" aria-hidden="true"></span><h2>${escapeHtml(course.title)}</h2></div>
    <p class="course-total">${escapeHtml(course.totalKmLabel)} · ${escapeHtml(course.totalTimeLabel)}</p>
    <p class="course-sub">${escapeHtml(course.subtitle)}</p>
    <p class="course-meta">대중교통 기준 · ${escapeHtml(formatTransfers(course.totalTransfers))}${Number.isFinite(course.totalCarMinutes) ? ` · 차량 ${escapeHtml(formatMinutes(course.totalCarMinutes))}` : ''}</p>
  </header>
  ${reasonHtml(course, true)}
  <ol class="timeline timeline--${tone}">${stopRows}</ol>
</section>`;
}

function findingsBlockHtml(data) {
  const items = data.findings
    .map(
      (f, i) => `<div class="ssg-block">
  <h3 class="ssg-h3">${i + 1}. ${escapeHtml(f.title)}</h3>
  <p class="ssg-stat">${escapeHtml(f.stat)}</p>
  <p class="ssg-p">${escapeHtml(f.summary)}</p>
  <p class="ssg-small"><b>계산식</b> ${escapeHtml(f.formula)}</p>
  <p class="ssg-small"><b>표본</b> ${escapeHtml(f.sample)} · 측정 주 <b>${escapeHtml(f.week)}</b></p>
  <p class="ssg-small"><a href="./findings/#${escapeHtml(f.id)}">전체 리포트에서 표·근거 보기 →</a></p>
</div>`,
    )
    .join('');
  return `<div class="ssg-block">
  <h2 class="ssg-h2">이번 주 데이터 발견 ${data.findings.length}건 — 이 서비스가 아니면 알 수 없던 사실</h2>
  <p class="ssg-sub">GenRank ${escapeHtml(WEEK)} API v2 스냅샷과 6개 대표 출발지 좌표로 계산한 값 · <a href="./findings/">전체 리포트</a> · <a href="${escapeHtml(
    editionUrl(WEEK, 'places-travel-attractions'),
  )}" target="_blank" rel="noopener noreferrer">GenRank.com ${escapeHtml(WEEK)} 에디션</a></p>
  ${items}
</div>`;
}

function paradoxBlockHtml(data) {
  const facts = data.paradox ?? [];
  if (facts.length === 0) return '';
  return `<div class="ssg-block" id="ssg-paradox">
  <h2 class="ssg-h2">이번 주의 역설 — ${escapeHtml(String(facts.length))}가지</h2>
  <p class="ssg-sub">GenRank ${escapeHtml(WEEK)} 스냅샷과 같은 이동 추정식으로 계산한 실제 값 · <a href="./findings/#paradox">계산식·표 전체 보기</a></p>
  ${facts
    .map(
      (p) => `<div class="paradox-mini">
    <p class="paradox-kicker">역설</p>
    <p class="paradox-mini-stat">${escapeHtml(p.stat)}</p>
    <p class="ssg-p">${escapeHtml(p.summary)}</p>
  </div>`,
    )
    .join('')}
</div>`;
}

function homeSsgHtml() {
  const places = matchedPlaceIds
    .map((id) => {
      const m = placeMeta.get(id);
      const b = m.badges[0];
      const entity = entityUrl(m.slug);
      return `<div class="ssg-card ssg-card--place"><a class="place-entity-link" data-gr-inline="entity" href="${escapeHtml(entity)}" target="_blank" rel="noopener noreferrer"><b>${escapeHtml(
        m.place.name,
      )}</b></a><span>GenRank ${escapeHtml(catShort(b.categoryKey))} ${b.rank}위 · ${b.score}점 · 지난주 ${b.previousRank ?? '-'}위</span><a class="gr-link gr-link--entity gr-link--compact" data-gr-inline="entity" href="${escapeHtml(
        entity,
      )}" target="_blank" rel="noopener noreferrer">↗ GenRank.com 원문</a> <a class="ssg-small" href="./${m.placePath}">장소 페이지 →</a></div>`;
    })
    .join('');
  const compareLinks = catalog.departures
    .map((dep) => {
      const cards = PROFILES.map((prof) => {
        const r = results.get(`${dep.id}:${prof.key}`);
        return `<a class="ssg-card" href="./compare/${dep.id}/${prof.slug}/"><b>${escapeHtml(r.profileLabel)}</b><span>${escapeHtml(
          r.route.totalKmLabel,
        )}·${escapeHtml(r.route.totalTimeLabel)} vs ${escapeHtml(r.ai.totalKmLabel)}·${escapeHtml(r.ai.totalTimeLabel)}</span></a>`;
      }).join('');
      return `<h3 class="ssg-h3">${escapeHtml(dep.name)} 출발</h3><div class="ssg-cards">${cards}</div>`;
    })
    .join('');
  const editions = GENRANK_CATEGORIES.map(
    (c) =>
      `<a class="ssg-chip" href="${escapeHtml(editionUrl(WEEK, c.key))}" target="_blank" rel="noopener noreferrer">GenRank.com ${escapeHtml(WEEK)} ${escapeHtml(c.name)} 에디션</a>`,
  ).join('');
  return `<div class="ssg-block" id="gr-evidence-home">
  <h2 class="ssg-h2">GenRank ${escapeHtml(WEEK)} 실측 지표 — 이번 주 순위가 코스를 바꾼 방법</h2>
  <p class="ssg-sub">금요일 밤 9시, 내일 갈 곳 정하는 부모님을 위한 출발지 기준 주말 코스 비교. GenRank.com API v2 실측 <code>rank</code>·<code>score</code>·<code>previousRank</code>·카테고리별 Top 10을 코스 선택에 넣었습니다. · <a href="./findings/#genrank-evidence">지표 근거 전체 리포트</a></p>
  ${renderEvidenceHtml(defaultEvidence, { top10Open: false })}
</div>
<div class="ssg-block">
  <h2 class="ssg-h2">기본 조건 코스 요약 — ${escapeHtml(defaultRes.departure.name)} 출발 · ${escapeHtml(defaultRes.profileLabel)}</h2>
  <table class="ssg-table">
    <thead><tr><th>코스</th><th>경유지 (GenRank.com 원문 링크)</th><th>이동 <span class="est-badge" data-est="move-model">추정</span></th></tr></thead>
    <tbody>
      <tr><td><span class="ssg-pill ssg-pill--route">내 동네 동선</span></td><td>${defaultRes.route.stops
        .map((s) => stopInlineCellHtml(s))
        .join(' → ')}</td><td>${escapeHtml(defaultRes.route.totalKmLabel)} · ${escapeHtml(defaultRes.route.totalTimeLabel)}</td></tr>
      <tr><td><span class="ssg-pill ssg-pill--ai">서울 인기 코스</span></td><td>${defaultRes.ai.stops
        .map((s) => stopInlineCellHtml(s))
        .join(' → ')}</td><td>${escapeHtml(defaultRes.ai.totalKmLabel)} · ${escapeHtml(defaultRes.ai.totalTimeLabel)}</td></tr>
    </tbody>
  </table>
  <p class="ssg-small">${escapeHtml(compareSummaryNote(defaultRes))} · <a href="./compare/sangdo/family-young/">이 조건 전체 비교 페이지</a> · <a href="./compare/sangdo/family-young/course.ics" download>캘린더(.ics)</a> · <a href="./findings/">데이터 발견 전체 리포트</a></p>
</div>
<details class="fold ssg-fold" id="home-fold-findings">
  <summary>이번 주 데이터 발견 ${findingsData.findings.length}건 · 역설 ${(findingsData.paradox ?? []).length}가지 펼치기</summary>
  ${paradoxBlockHtml(findingsData)}${reversalsBlockHtml(departureReversals)}${findingsBlockHtml(findingsData)}
</details>
<details class="fold ssg-fold" id="home-fold-blindspot">
  <summary>주말 시간 도둑 영수증 · AI 출발지 맹점 지수 표 펼치기</summary>
  <div class="ssg-block">
  <p class="ssg-sub">같은 출발지에서 서울 인기 코스(AI 추천)와 내 동네 동선을 비교한 값을 영수증 한 장으로 정리합니다. 맹점 지수는 0~100이며 높을수록 AI 추천 코스가 내 동네와 멀다는 뜻입니다.</p>
  <p class="ssg-small"><b>산식</b> ${escapeHtml(AI_BLINDSPOT_FORMULA)}</p>
  <div class="ssg-table-wrap"><table class="ssg-table ssg-table--wide">
    <thead><tr><th>출발지</th><th>맹점 지수</th><th>왕복 도둑맞은 시간</th><th>추가 거리(왕복)</th><th>30분 내 도달</th></tr></thead>
    <tbody>${(blindSpotDefault?.rows ?? [])
      .map(
        (r) => `<tr><td data-label="출발지"><b>${escapeHtml(r.departureName)}</b></td><td data-label="맹점 지수">${r.index} (${escapeHtml(r.level)})</td><td data-label="왕복 도둑맞은 시간">${escapeHtml(
          formatMinutes(r.roundTripMinutes),
        )}</td><td data-label="추가 거리(왕복)">${Math.round(r.roundTripKm * 10) / 10}km</td><td data-label="30분 내 도달">${r.reachWithin30Count}/${r.aiStopCount}곳</td></tr>`,
      )
      .join('')}</tbody>
  </table></div>
  <p class="ssg-small"><a href="./findings/#blindspot">출발지 6곳 × 프로필 5종 맹점 지수 표</a> · <a href="./compare/sangdo/family-young/#receipt">상도동 대표 영수증</a></p>
  </div>
</details>
<details class="fold ssg-fold" id="home-fold-places">
  <summary>GenRank ${escapeHtml(WEEK)} API에 실제 매칭된 장소 ${matchedPlaceIds.length}곳 · GenRank.com 출처 에디션 펼치기</summary>
  <div class="ssg-block">
  <p class="ssg-sub">순위·점수·지난주 변동은 GenRank.com API v2 응답 값 그대로이며, 누르면 장소별 상세 페이지(원문 /ko-kr/e/&#123;slug&#125; 링크 포함)로 갑니다.</p>
  <div class="ssg-cards">${places}</div>
  <h3 class="ssg-h3">GenRank.com 출처 — 측정 주 ${escapeHtml(WEEK)}</h3>
  <div class="ssg-links">${editions}</div>
  <p class="ssg-small">측정 주 ${escapeHtml(WEEK)} (주 시작 ${escapeHtml(WEEK_START ?? '-')}) · 수집 ${escapeHtml(
    snapshot.meta?.collectedAtTime ? formatKstDateTime(snapshot.meta.collectedAtTime) : snapshot.meta?.collectedAt ?? '-',
  )} · API v2 · 방법론 ${escapeHtml(snapshot.meta?.methodologyVersion ?? '-')} · <a href="./findings/">데이터 발견 전체 리포트</a></p>
  </div>
</details>
<details class="fold ssg-fold" id="home-fold-compare">
  <summary>출발지 6곳 × 동행·연령 5종 — 코스 비교 페이지 ${catalog.departures.length * PROFILES.length}개 펼치기</summary>
  <div class="ssg-block">
  <p class="ssg-sub">각 페이지에 이동 비교표·코스 타임라인·GenRank 가중 선택 근거·.ics·길찾기 링크가 정적으로 들어 있습니다.</p>
  ${compareLinks}
  </div>
</details>`;
}

/* ── v7/v8 공용: 카테고리별 v7 판독 사실 + v8 날씨 교차 판독 ── */
const v7Facts = factCheck.categories;
const v7DefaultFact = factCheck.byKey[FACT_DEFAULT_CATEGORY] ?? v7Facts[0];
const V8_TARGET_LINE = '지금 갈 수 있는 곳 — 인기 1위 × 실시간 날씨, 나서기 전 10초 판독';

function buildVerdictForBuild(regionId, scenarioId) {
  const regionSnap = weatherSnapshot.regions?.[regionId];
  if (!regionSnap) return { ok: false, reason: 'NO_WEATHER_REGION' };
  const readings = readingsForRegion(regionSnap, { mode: 'snapshot' });
  return buildWeatherVerdict({
    snapshot,
    placeEnvData,
    reading: readings[scenarioId],
    regionId,
    scenarioId,
    weatherMeta: weatherSnapshot.meta,
  });
}

const v8DefaultVerdict = buildVerdictForBuild(WEATHER_DEFAULT_REGION, WEATHER_DEFAULT_SCENARIO);
if (!v8DefaultVerdict.ok) {
  console.error(`[prerender] v8 날씨 판독 불가: ${v8DefaultVerdict.reason}`);
  process.exit(1);
}

function koreanWeekDate(weekStart) {
  if (!weekStart) return null;
  const [y, m, d] = String(weekStart).split('-').map((x) => Number(x));
  if (!y || !m || !d) return weekStart;
  return `${y}년 ${m}월 ${d}일 주간`;
}

function v8Title(v = v8DefaultVerdict) {
  return `${v.headline} · GenRank ${v.week} × Open-Meteo · 갈만한데 날씨 교차 판독`;
}

function v8Desc(v = v8DefaultVerdict) {
  const r = v.reading;
  const d = v.decision;
  const alt = v.alternate;
  return `${v.region.name} ${r.scenarioLabel} Open-Meteo ${r.tempC.toFixed(1)}°C(체감 ${r.feelsC.toFixed(1)}°C·강수확률 ${r.precipProb}%·풍속 ${r.windMs.toFixed(1)}m/s·${r.condition}) × GenRank.com ${v.week} 순위. ${v.crossLine}. 오늘의 결정 1곳 ${d?.name ?? '-'}(${d?.categoryShort ?? ''} ${d?.rank ?? '-'}위·${d?.envLabel ?? ''}), 대체 1곳 ${alt?.name ?? '-'} — GenRank.com 원문 링크·길찾기·저장·공유.`;
}

function v8Standfirst(v = v8DefaultVerdict) {
  return `GenRank.com 주간 순위(측정 주 ${WEEK}) × Open-Meteo 실시간 날씨로 오늘 갈 곳 1곳과 대체 1곳을 고릅니다. 지역·상황 칩을 누르면 판정이 바로 바뀝니다.`;
}

function v8Dateline() {
  const ws = WEEK_START ?? snapshot.meta?.weekStart;
  if (ws && /^\d{4}-\d{2}-\d{2}$/.test(String(ws))) return `${String(ws).replace(/-/g, '.')} 주간`;
  return koreanWeekDate(ws) ?? `측정 주 ${WEEK}`;
}

function v8Issue() {
  const issue = String(WEEK ?? '').split('-')[1] ?? '';
  return issue ? `제${issue}호 · 날씨 판독` : '날씨 판독';
}

function v8JsonLd(v = v8DefaultVerdict) {
  const citations = [];
  for (const f of v7Facts) {
    if (f.categoryUrl) citations.push(f.categoryUrl);
  }
  for (const c of [v.decision, v.alternate, v.held]) {
    if (c?.entityUrl) citations.push(c.entityUrl);
  }
  if (v.decision?.editionUrl) citations.push(v.decision.editionUrl);
  const uniq = [...new Set(citations)];
  return {
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    name: v8Title(v),
    url: `${SITE_ORIGIN}/`,
    inLanguage: 'ko-KR',
    description: v8Desc(v),
    datePublished: snapshot.meta?.collectedAt ?? WEEK_START,
    dateModified: snapshot.meta?.collectedAt ?? WEEK_START,
    publisher: { '@type': 'Person', name: '김은선' },
    about: { '@type': 'Thing', name: `GenRank.com 주간 순위 측정 주 ${WEEK} × Open-Meteo 실시간 기상` },
    isBasedOn: [
      {
        '@type': 'CreativeWork',
        name: `GenRank.com ${WEEK} 주간 순위`,
        url: editionUrlFor(snapshot, 'places-travel-attractions'),
      },
      { '@type': 'Dataset', name: 'Open-Meteo 실시간 예보 API', url: 'https://open-meteo.com/' },
    ],
    citation: uniq,
  };
}

function injectHome() {
  let html = readFileSync(join(docsDir, 'index.html'), 'utf8');
  // 헤드의 <meta>/<link> 태그를 한 줄로 정리한다(단순 정규식 크롤러도 읽을 수 있게).
  html = html.replace(/<(meta|link)\b[\s\S]*?>/g, (tag) => tag.replace(/\s*\r?\n\s*/g, ' ').replace(/ >/g, '>'));
  const v = v8DefaultVerdict;
  const title = v8Title(v);
  const desc = v8Desc(v);
  const ogTitle = title;
  const ogDesc = `측정 주 ${WEEK} · Open-Meteo 관측 ${v.reading.observedStamp ?? '-'} KST(${v.reading.tempC.toFixed(1)}°C·체감 ${v.reading.feelsC.toFixed(1)}°C) · ${v.crossLine}`;
  const replacements = [
    ['{{V8_TITLE}}', title],
    ['{{V8_DESC}}', desc],
    ['{{V8_OG_TITLE}}', ogTitle],
    ['{{V8_OG_DESC}}', ogDesc],
    ['{{V8_DATELINE}}', v8Dateline()],
    ['{{V8_ISSUE}}', v8Issue()],
    ['{{V8_H1}}', V8_TARGET_LINE],
    ['{{V8_STAND}}', v8Standfirst(v)],
    ['{{V8_JSONLD}}', `<script type="application/ld+json">${JSON.stringify(v8JsonLd(v)).replace(/</g, '\\u003c')}</script>`],
    ['{{SSG_V8_REGIONS}}', renderRegionTabsHtml({ regionId: v.region.id })],
    ['{{SSG_V8_SCENARIOS}}', renderScenarioTabsHtml({ scenarioId: v.scenario.id })],
    ['{{SSG_V8_READOUT}}', renderReadoutHtml(v)],
    ['{{SSG_V8_DECISION}}', renderDecisionHtml(v, { saved: false })],
    ['{{SSG_V8_CROSS}}', renderCrossHtml(v)],
    ['{{SSG_V8_BOARD}}', renderBoardHtml(v)],
    ['{{SSG_V8_RULES}}', renderRulesHtml(v)],
    ['{{SSG_V8_EVIDENCE}}', renderWeatherEvidenceHtml(v, { weatherSnapshot, placeEnvData })],
    ['{{SSG_V8_SAVED}}', ''],
    ['{{SSG_V8_OTHER}}', renderOtherPagesHtml(v)],
  ];
  for (const [token, value] of replacements) {
    if (token === '{{SSG_V8_SAVED}}') {
      html = html.split(token).join(value);
      continue;
    }
    if (!html.includes(token)) throw new Error(`docs/index.html에 ${token} 자리표시자가 없습니다`);
    html = html.split(token).join(value);
  }
  if (html.includes('{{V8_') || html.includes('{{SSG_')) throw new Error('docs/index.html에 치환되지 않은 v8 토큰이 남아 있습니다');
  html = html.replace(/og-image\.png\?v=2026-53/g, `og-image.png?v=${WEEK}`);
  writeFileSync(join(docsDir, 'index.html'), html);
}
/* ── 4-2. v7 카테고리별 판독 페이지 5장 (docs/verdict/{slug}/) ── */
function renderFactCategoryPage(fact) {
  const title = `${FACT_OVER_STAMP} ${fact.over?.name ?? '-'} ${fact.over?.deltaLabel ?? ''} vs ${FACT_GEM_STAMP} ${fact.gem?.name ?? '-'} ${fact.gem?.deltaLabel ?? ''} — ${fact.label} GenRank ${fact.week} 판독 · 갈만한데`;
  const description = factShareText(fact, { url: '' }).split('\n').slice(0, 3).join(' ').slice(0, 240);
  const canonical = `${SITE_ORIGIN}/${fact.pagePath}`;
  const body = `<article class="ssg-block">
  <p class="ssg-kicker">측정 주 ${escapeHtml(fact.week ?? '-')} · ${escapeHtml(fact.label)} · 출처: GenRank.com</p>
  <h1 class="ssg-h1">${escapeHtml(fact.headline)}</h1>
  <p class="ssg-p">${escapeHtml(fact.verdictLine)}</p>
  <div class="v7-page v7-embed"><div class="v7-fact-embed">${renderFactCardHtml(fact, { active: true })}</div></div>
  <p class="ssg-small">${escapeHtml(factShareText(fact, { url: '' }))}</p>
  <div class="ssg-block">${renderFactRulesHtml([fact], snapshot)}</div>
  <p class="ssg-small"><a href="../../">갈만한데 팩트 판독기 홈에서 카테고리 1탭으로 보기</a> · <a href="../../findings/">데이터 발견 전체 리포트</a> · <a href="../../compare/sangdo/family-young/">이전 호: 상도동 코스 비교</a></p>
</article>`;
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline: fact.headline,
    description,
    url: canonical,
    inLanguage: 'ko-KR',
    datePublished: fact.weekStart ?? snapshot.meta?.collectedAt ?? null,
    isBasedOn: [fact.editionUrl, fact.categoryUrl].filter(Boolean),
    citation: [...new Set([fact.leader, fact.over, fact.gem, fact.closest?.a, fact.closest?.b].map((s) => s?.entityUrl).filter(Boolean))],
  };
  return {
    html: standalonePage({ title, description, canonical, prefix: '../../', active: 'verdict', body, jsonLd }),
    relDir: `verdict/${fact.slug}`,
    canonical,
  };
}

/* ── 4-3. v8 날씨 × GenRank 교차 판독 정적 페이지 (weather/{region}/{scenario}/) ── */
function renderWeatherPage(region, scenario) {
  const v = buildVerdictForBuild(region.id, scenario.id);
  if (!v.ok) throw new Error(`v8 판독 불가 ${region.id}/${scenario.id}: ${v.reason}`);
  const title = `${v.headline} · ${region.name} ${scenario.label} · 갈만한데 날씨 교차 판독`;
  const description = `${region.name} ${scenario.label} 정적 판독 — ${v8Desc(v)}`.slice(0, 340);
  const canonical = `${SITE_ORIGIN}/weather/${region.id}/${scenario.id}/`;
  const body = `<article class="ssg-block">
  <p class="ssg-kicker">측정 주 ${escapeHtml(v.week ?? '-')} · ${escapeHtml(region.name)}(${escapeHtml(String(region.lat))}, ${escapeHtml(
    String(region.lng),
  )}) · ${escapeHtml(scenario.label)} · 출처: GenRank.com × Open-Meteo</p>
  <h1 class="ssg-h1">${escapeHtml(v.headline)}</h1>
  <p class="ssg-p">${escapeHtml(v.crossLine)}</p>
  ${renderStaticVerdictHtml(v, { weatherSnapshot, placeEnvData })}
  <p class="ssg-small">${escapeHtml(weatherShareText(v, { url: '' }))}</p>
  <p class="ssg-small"><a href="../../../">갈만한데 날씨 교차 판독기 홈</a> · <a href="../now/">${escapeHtml(
    region.name,
  )} 지금 실시간</a> · <a href="../../../evidence/">데이터 출처·근거</a> · <a href="../../../verdict/travel/">v7 카테고리별 판독</a></p>
</article>`;
  const citation = [...new Set([v.decision, v.alternate, v.held].map((c) => c?.entityUrl).filter(Boolean))];
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline: v.headline,
    description,
    url: canonical,
    inLanguage: 'ko-KR',
    datePublished: snapshot.meta?.collectedAt ?? WEEK_START,
    dateModified: snapshot.meta?.collectedAt ?? WEEK_START,
    isBasedOn: [v.decision?.editionUrl, OPEN_METEO_ENDPOINT].filter(Boolean),
    citation,
  };
  return {
    html: standalonePage({
      title,
      description,
      canonical,
      prefix: '../../../',
      active: 'weather',
      body,
      jsonLd,
      footerNote: `기상 출처: Open-Meteo 예보 API(${weatherSnapshot.meta?.endpoint ?? OPEN_METEO_ENDPOINT}) 관측 ${v.reading.observedStamp ?? '-'} KST · 내장 스냅샷 수집 ${formatKstStamp(
        weatherSnapshot.meta?.fetchedAt,
      )} KST · 실내/야외/혼합·권역은 사람이 수동 분류한 추정`,
    }),
    relDir: `weather/${region.id}/${scenario.id}`,
    canonical,
  };
}

/* ── 4-4. v8 데이터 출처·근거 페이지 (docs/evidence/) ── */
function renderEvidencePage() {
  const v = v8DefaultVerdict;
  const cls = classificationCounts(placeEnvData);
  const fetchedStamp = formatKstStamp(weatherSnapshot.meta?.fetchedAt);
  const title = `데이터 출처·근거 — GenRank.com API v2 × Open-Meteo 실시간 기상 · 갈만한데 날씨 교차 판독`;
  const description = `GenRank.com API v2 주간 순위(측정 주 ${WEEK}, 5개 카테고리 × 50곳 = 250행)와 Open-Meteo 예보 API(${OPEN_METEO_ENDPOINT})의 실제 호출 구조·응답 샘플(관측 ${
    v.reading.observedStamp ?? '-'
  } KST · 스냅샷 수집 ${fetchedStamp} KST), 장소 실내 ${cls.env.indoor}·야외 ${cls.env.outdoor}·혼합 ${cls.env.mixed} 수동 분류 기준, 폴백·상태 규칙을 전부 공개합니다.`;
  const canonical = `${SITE_ORIGIN}/evidence/`;
  const th = WEATHER_THRESHOLDS;
  const regionRows = REGIONS.map((r) => {
    const snap = weatherSnapshot.regions?.[r.id];
    const c = snap?.current ?? {};
    const cond = (() => {
      const code = Number(c.weatherCode);
      return Number.isFinite(code) ? `${code}` : '-';
    })();
    return `<tr><th scope="row">${escapeHtml(r.name)} <span class="ssg-small">${escapeHtml(r.full)}</span></th><td>${escapeHtml(
      String(r.lat),
    )}, ${escapeHtml(String(r.lng))}</td><td>${escapeHtml(c.time ?? '-')}</td><td>${escapeHtml(
      c.temperature !== null && c.temperature !== undefined ? Number(c.temperature).toFixed(1) : '-',
    )}°C</td><td>${escapeHtml(c.apparent !== null && c.apparent !== undefined ? Number(c.apparent).toFixed(1) : '-')}°C</td><td>${escapeHtml(
      c.precipProb !== null && c.precipProb !== undefined ? String(c.precipProb) : '-',
    )}%</td><td>${escapeHtml(c.windSpeed !== null && c.windSpeed !== undefined ? Number(c.windSpeed).toFixed(1) : '-')}m/s</td><td>${escapeHtml(
      cond,
    )}</td></tr>`;
  }).join('');
  const matrixRows = REGIONS.map((r) => {
    const cells = SCENARIOS.map((s) => {
      const vv = buildVerdictForBuild(r.id, s.id);
      if (!vv.ok) return `<td>${escapeHtml(vv.reason ?? '-')}</td>`;
      return `<td><a href="../weather/${escapeHtml(r.id)}/${escapeHtml(s.id)}/"><b>${escapeHtml(vv.decision.name)}</b> 지금 고!(◎)</a><br><span class="ssg-small">${escapeHtml(
        vv.held.name,
      )} ${escapeHtml(vv.held.verdict.text)} · ${escapeHtml(vv.reading.tempC.toFixed(1))}°C/체감 ${escapeHtml(vv.reading.feelsC.toFixed(1))}°C</span><br><a class="ssg-small" href="${escapeHtml(
        vv.decision.entityUrl,
      )}" target="_blank" rel="noopener noreferrer">GenRank.com ${escapeHtml(vv.decision.name)} 원문</a></td>`;
    }).join('');
    return `<tr><th scope="row">${escapeHtml(r.name)}</th>${cells}</tr>`;
  }).join('');
  const sample = weatherSnapshot.regions?.[WEATHER_DEFAULT_REGION]?.raw
    ? JSON.stringify(
        {
          latitude: weatherSnapshot.regions[WEATHER_DEFAULT_REGION].raw.latitude,
          longitude: weatherSnapshot.regions[WEATHER_DEFAULT_REGION].raw.longitude,
          current: weatherSnapshot.regions[WEATHER_DEFAULT_REGION].raw.current,
          current_units: weatherSnapshot.regions[WEATHER_DEFAULT_REGION].raw.current_units,
          hourly_sample: Object.fromEntries(
            Object.entries(weatherSnapshot.regions[WEATHER_DEFAULT_REGION].raw.hourly ?? {}).map(([k, arr]) => [k, Array.isArray(arr) ? arr.slice(0, 8) : arr]),
          ),
        },
        null,
        2,
      )
    : '{}';
  const criteriaHtml = ENV_CRITERIA.map((c) => `<li><b>${escapeHtml(c.label)}</b> — ${escapeHtml(c.text)}</li>`).join('');
  const body = `<article class="ssg-block">
  <p class="ssg-kicker">갈만한데 v8 · 날씨 × GenRank 교차 판독 · 측정 주 ${escapeHtml(WEEK)}</p>
  <h1 class="ssg-h1">데이터 출처·근거</h1>
  <p class="ssg-p">화면의 모든 숫자는 아래 두 공개 API의 응답값과 사람이 수동으로 붙인 장소 분류표에서만 나옵니다. 추정 이동 시간·가격·적합도 점수는 이 판독에 쓰지 않습니다.</p>
  <h2 class="ssg-h2">1. GenRank.com API v2 — 주간 순위</h2>
  <ul class="ssg-list">
    <li>호출 경로: <code>GET https://www.genrank.com/api/v2/categories/{categoryKey}/rankings?language=ko&amp;limit=50</code></li>
    <li>5개 카테고리: ${FACT_CATEGORIES.map((c) => `<code>${escapeHtml(c.key)}</code>`).join(' · ')} × 50곳 = 250행</li>
    <li>측정 주 <b>${escapeHtml(WEEK)}</b> (주 시작 ${escapeHtml(snapshot.meta?.weekStart ?? '-')}, 이전 주 ${escapeHtml(
      snapshot.meta?.previousWeek ?? '-',
    )}, 방법론 ${escapeHtml(snapshot.meta?.methodologyVersion ?? '-')}) · 수집 ${escapeHtml(snapshot.meta?.collectedAt ?? '-')} (${escapeHtml(
      snapshot.meta?.collectedAtTime ?? '-',
    )}) · apiConnected ${escapeHtml(String(snapshot.meta?.apiConnected))}</li>
    <li>쓰는 필드: <code>rank</code> · <code>score</code> · <code>previousRank</code> · <code>name</code> · <code>slug</code> — 상대 인기 = <code>score ÷ 카테고리 1위 score</code></li>
    <li>배포 스냅샷 원본: <a href="../data/genrank-snapshot.json">data/genrank-snapshot.json</a> · 에디션 원문: ${FACT_CATEGORIES.map(
      (c) => `<a href="${escapeHtml(editionUrlFor(snapshot, c.key))}" target="_blank" rel="noopener noreferrer">${escapeHtml(c.short)} ${escapeHtml(WEEK)}</a>`,
    ).join(' · ')}</li>
  </ul>
  <h2 class="ssg-h2">2. Open-Meteo 예보 API — 실시간 기상</h2>
  <ul class="ssg-list">
    <li>호출 주소: <code>GET ${escapeHtml(OPEN_METEO_ENDPOINT)}?latitude={lat}&amp;longitude={lng}&amp;current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m,relative_humidity_2m,precipitation,cloud_cover&amp;hourly=temperature_2m,apparent_temperature,precipitation_probability,weather_code,wind_speed_10m&amp;daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max,weather_code,sunrise,sunset&amp;timezone=Asia/Seoul&amp;forecast_days=3&amp;wind_speed_unit=ms</code></li>
    <li>API 키 없음 · CORS 허용(브라우저에서 직접 호출) · 라이선스 CC BY 4.0 (Open-Meteo)</li>
    <li>빌드 내장 스냅샷 수집 시각: <b>${escapeHtml(fetchedStamp)} KST</b> (${escapeHtml(weatherSnapshot.meta?.fetchedAt ?? '-')}) — 시각별 관측은 아래 표. 라이브 호출이 성공하면 브라우저가 받은 응답의 <code>current.time</code>과 호출 시각을 화면에 그대로 표시합니다.</li>
    <li>배포 스냅샷 원본: <a href="../data/weather-snapshot.json">data/weather-snapshot.json</a></li>
  </ul>
  <div class="ssg-table-wrap"><table class="ssg-table"><thead><tr><th>지역</th><th>좌표(위도, 경도)</th><th>관측 시각(current.time)</th><th>기온</th><th>체감</th><th>강수확률</th><th>풍속</th><th>날씨코드</th></tr></thead><tbody>${regionRows}</tbody></table></div>
  <details class="ssg-block"><summary>Open-Meteo 실제 응답 샘플 (${escapeHtml(WEATHER_DEFAULT_REGION)} · ${escapeHtml(
    weatherSnapshot.regions?.[WEATHER_DEFAULT_REGION]?.current?.time ?? '-',
  )} 관측)</summary><pre class="ssg-pre">${escapeHtml(sample)}</pre></details>
  <h2 class="ssg-h2">3. 장소 실내/야외/혼합 · 권역 수동 분류</h2>
  <p class="ssg-p">GenRank.com API는 장소의 실내/야외 여부나 권역을 주지 않습니다. 그래서 ${escapeHtml(String(cls.total))}개 고유 장소(slug)를 사람이 하나씩 읽고 <b>실내 ${escapeHtml(
    String(cls.env.indoor),
  )} · 야외 ${escapeHtml(String(cls.env.outdoor))} · 혼합 ${escapeHtml(String(cls.env.mixed))}</b>과 권역으로 나눈 표(<a href="../data/place-env.json">data/place-env.json</a>)를 직접 만들었습니다. GenRank.com의 공식 값이 아닌 추정 분류이며, 분류가 바뀌면 판정도 바뀝니다.</p>
  <ul class="ssg-list">${criteriaHtml}</ul>
  <p class="ssg-small">${escapeHtml(REGION_NOTE)}</p>
  <h2 class="ssg-h2">4. 판독 규칙과 날씨 임계값</h2>
  <ul class="ssg-list">
    <li><b>보류(✗) 신호</b>: 비·눈(강수확률 ≥ ${th.precipProb}% 또는 비·눈 코드) · 한파(체감 ≤ ${th.feelsCold}°C) · 폭염(체감 ≥ ${th.feelsHot}°C) · 강풍(풍속 ≥ ${th.windStrong}m/s)</li>
    <li><b>주의(△) 신호</b>: 추위(체감 ≤ ${th.feelsChilly}°C) · 더위(체감 ≥ ${th.feelsWarm}°C) · 바람(풍속 ≥ ${th.windBreezy}m/s) · 강수 가능성(≥ 30%)</li>
    <li><b>장소 속성</b>: 실내 = 언제나 지금 고!(◎, 날씨 무관) · 야외 = ✗/△/◎ · 혼합 = 날씨 좋으면 ◎, 아니면 △</li>
    <li><b>오늘의 결정 1곳</b>: 날씨가 좋으면 상대 인기 1위 야외 명소, 아니면 상대 인기 1위 실내 명소. <b>대체 1곳</b>: 날씨 좋으면 실내 1위, 아니면 다음 실내(없으면 혼합)</li>
    <li><b>가상 시나리오</b>: 한파(체감 −13°C) · 비·눈(강수확률 80%) · 맑음(체감 19°C)은 실측이 아니며 화면에 항상 '가상 시나리오' 배지로 표시합니다. 지금 실시간·오늘 밤·내일만 Open-Meteo 응답값입니다.</li>
  </ul>
  <h2 class="ssg-h2">5. 지역 × 상황 판독 한눈표 (정적 페이지 30장)</h2>
  <p class="ssg-small">각 칸은 ${escapeHtml(fetchedStamp)} KST 내장 스냅샷 기준 정적 판독입니다. 칸을 누르면 해당 지역·상황 정적 판독 페이지로 갑니다. 각 칸의 결정 장소 이름 옆 GenRank.com 원문 링크(한글 slug 그대로)도 함께 있습니다.</p>
  <div class="ssg-table-wrap"><table class="ssg-table ssg-matrix"><thead><tr><th>지역</th>${SCENARIOS.map((s) => `<th>${escapeHtml(s.label)}</th>`).join('')}</tr></thead><tbody>${matrixRows}</tbody></table></div>
  <p class="ssg-small">${escapeHtml(WV_DISCLAIMER)}</p>
  <p class="ssg-small"><a href="../">갈만한데 날씨 교차 판독기 홈으로</a> · <a href="../verdict/travel/">v7 카테고리별 판독</a></p>
</article>`;
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    name: title,
    description,
    url: canonical,
    inLanguage: 'ko-KR',
    dateModified: weatherSnapshot.meta?.fetchedAt ?? snapshot.meta?.collectedAt ?? null,
    isBasedOn: [
      OPEN_METEO_ENDPOINT,
      'https://www.genrank.com/api/v2/categories/{categoryKey}/rankings?language=ko&limit=50',
    ],
    citation: [editionUrlFor(snapshot, 'places-travel-attractions'), 'https://open-meteo.com/'],
  };
  return {
    html: standalonePage({ title, description, canonical, prefix: '../', active: 'evidence', body, jsonLd, footerNote: '기상 출처: Open-Meteo (CC BY 4.0) · 순위 출처: GenRank.com API v2 · 장소 분류는 수동 추정' }),
    relDir: 'evidence',
    canonical,
  };
}

/* ── 5. sitemap.xml · robots.txt ────────────── */
function renderSitemap(urls) {
  const lastmod = WEEK_START ?? snapshot.meta?.collectedAt ?? '2026-12-27';
  const body = urls
    .map((u) => `  <url>\n    <loc>${escapeHtml(u.loc)}</loc>\n    <lastmod>${escapeHtml(lastmod)}</lastmod>\n    <changefreq>${u.changefreq ?? 'weekly'}</changefreq>\n    <priority>${u.priority ?? '0.7'}</priority>\n  </url>`)
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`;
}

function main() {
  // 1) 홈 주입
  injectHome();

  // 2) compare 30
  const compareUrls = [];
  for (const dep of catalog.departures) {
    for (const prof of PROFILES) {
      const out = renderComparePage(dep, prof);
      if (!out) continue;
      writePage(out.relDir, out.html);
      compareUrls.push({ loc: out.canonical, priority: '0.8' });
    }
  }

  // 3) place
  const placeUrls = [];
  for (const id of matchedPlaceIds) {
    const out = renderPlacePage(placeMeta.get(id));
    writePage(out.relDir, out.html);
    placeUrls.push({ loc: out.canonical, priority: '0.6' });
  }

  // 4) findings
  const findingsOut = renderFindingsPage();
  writePage(findingsOut.relDir, findingsOut.html);

  // 4-v7) 카테고리별 판독 페이지 5장 (docs/verdict/{slug}/)
  const factUrls = [];
  for (const fact of v7Facts) {
    const out = renderFactCategoryPage(fact);
    writePage(out.relDir, out.html);
    factUrls.push({ loc: out.canonical, priority: '0.7' });
  }

  // 4-v8) 날씨 × GenRank 교차 판독 정적 페이지 5개 지역 × 6개 상황 = 30장 (docs/weather/{region}/{scenario}/)
  const weatherUrls = [];
  for (const region of REGIONS) {
    for (const scenario of SCENARIOS) {
      const out = renderWeatherPage(region, scenario);
      writePage(out.relDir, out.html);
      weatherUrls.push({ loc: out.canonical, priority: '0.70' });
    }
  }
  // 4-v8-evidence) 데이터 출처·근거 페이지 + 배포 스냅샷 JSON 공개
  const evidenceOut = renderEvidencePage();
  writePage(evidenceOut.relDir, evidenceOut.html);
  writeFileIn('data', 'weather-snapshot.json', `${JSON.stringify(weatherSnapshot, null, 2)}\n`);
  writeFileIn('data', 'place-env.json', `${JSON.stringify(placeEnvData, null, 2)}\n`);
  writeFileIn('data', 'genrank-snapshot.json', `${JSON.stringify(snapshot, null, 2)}\n`);

  // 4-1) 주간 반복 리마인더 .ics (매주 금요일 21:00 KST)
  const weeklyIcs = buildWeeklyReminderIcs({
    date: BUILD_DATE,
    pageUrl: `${SITE_ORIGIN}/`,
    feedUrl: RSS_URL,
    week: WEEK,
  });
  const weeklyCheck = validateWeeklyIcs(weeklyIcs);
  if (!weeklyCheck.ok) {
    console.error('[prerender] 주간 .ics 검증 실패:', weeklyCheck.issues);
    process.exit(1);
  }
  writeFileSync(join(docsDir, WEEKLY_ICS_NAME), weeklyIcs);

  // 4-2) 정적 RSS 피드 (feed.xml)
  const defaultReceipt = computeReceipt(defaultRes);
  const feedXml = buildFeedXml({
    week: WEEK,
    siteOrigin: SITE_ORIGIN,
    findingsData,
    blindSpotTable: blindSpotDefault,
    receipt: defaultReceipt,
    compareHref: 'compare/sangdo/family-young/',
    collectedAtTime: snapshot.meta?.collectedAtTime ?? null,
    weeklyIcsName: WEEKLY_ICS_NAME,
  });
  writeFileSync(join(docsDir, RSS_FEED_NAME), feedXml);

  // 5) sitemap · robots
  const urls = [
    { loc: `${SITE_ORIGIN}/`, priority: '1.0' },
    ...factUrls,
    ...weatherUrls,
    { loc: evidenceOut.canonical, priority: '0.8' },
    { loc: findingsOut.canonical, priority: '0.9' },
    ...compareUrls,
    ...placeUrls,
  ];
  writeFileSync(join(docsDir, 'sitemap.xml'), renderSitemap(urls));
  writeFileSync(
    join(docsDir, 'robots.txt'),
    `User-agent: *\nAllow: /\n\nSitemap: ${SITE_ORIGIN}/sitemap.xml\n`,
  );
  // .nojekyll 보장
  writeFileSync(join(docsDir, '.nojekyll'), '\n');

  const summary = {
    week: WEEK,
    comparePages: compareUrls.length,
    placePages: placeUrls.length,
    findingsPages: 1,
    factPages: factUrls.length,
    weatherPages: weatherUrls.length,
    evidencePages: 1,
    totalHtml: 1 + factUrls.length + weatherUrls.length + 1 + compareUrls.length + placeUrls.length + 1,
    sitemapUrls: urls.length,
    weather: {
      snapshotFetchedAt: weatherSnapshot.meta?.fetchedAt ?? null,
      defaultRegion: WEATHER_DEFAULT_REGION,
      defaultScenario: WEATHER_DEFAULT_SCENARIO,
      observedAt: v8DefaultVerdict.reading?.observedAt ?? null,
      headline: v8DefaultVerdict.headline,
      decision: v8DefaultVerdict.decision?.name ?? null,
      held: v8DefaultVerdict.held?.name ?? null,
      heldVerdict: v8DefaultVerdict.held?.verdict?.text ?? null,
    },
    facts: v7Facts.map((f) => ({
      key: f.key,
      slug: f.slug,
      over: f.over ? { name: f.over.name, rank: f.over.rank, delta: f.over.rankDelta, score: f.over.score } : null,
      gem: f.gem ? { name: f.gem.name, rank: f.gem.rank, delta: f.gem.rankDelta, score: f.gem.score } : null,
      closest: f.closest ? { gap: f.closest.gap, a: f.closest.a.name, b: f.closest.b.name } : null,
      dominanceRatio: f.dominance?.ratio ?? null,
    })),
    findings: findingsData.findings.map((f) => ({ id: f.id, stat: f.stat })),
    paradox: (findingsData.paradox ?? []).map((p) => ({ id: p.id, stat: p.stat })),
    blindSpot: blindSpotDefault?.rows?.map((r) => ({ departureId: r.departureId, index: r.index })) ?? [],
    receipt: defaultReceipt
      ? {
          roundTripMinutes: defaultReceipt.stolen.roundTripMinutes,
          roundTripKm: defaultReceipt.stolen.roundTripKm,
          blindSpotIndex: defaultReceipt.blindSpot?.index ?? null,
        }
      : null,
    rss: RSS_FEED_NAME,
    weeklyIcs: WEEKLY_ICS_NAME,
  };
  writeFileSync(join(docsDir, 'ssg-manifest.json'), `${JSON.stringify(summary, null, 2)}\n`);
  console.log(`[prerender] 완료 — HTML ${summary.totalHtml}개 (홈 1 · 날씨 판독 ${summary.weatherPages} · 출처·근거 ${summary.evidencePages} · v7 판독 ${summary.factPages} · 비교 ${summary.comparePages} · 장소 ${summary.placePages} · 발견 1) · sitemap ${summary.sitemapUrls} URL · ${RSS_FEED_NAME} · ${WEEKLY_ICS_NAME}`);
  for (const f of summary.findings) console.log(`  · ${f.id}: ${f.stat}`);
}

main();
