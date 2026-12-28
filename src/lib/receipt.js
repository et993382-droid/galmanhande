// 주말 시간 도둑 영수증 · AI 출발지 맹점 지수 (v3)
//
// - 두 코스(서울 인기 코스 vs 내 동네 동선)의 같은 출발지 기준 차이를
//   '영수증'(왕복 도둑맞은 시간 · 추가 이동 거리 · 환승 차이 · GenRank 순위 근거)으로 정리한다.
// - 모든 숫자는 buildResult() 결과(추정 이동 모델)와 GenRank 2026-53 스냅샷에서 계산한 값이다.
//   과장·거짓 수치 없이, '추정' 표기와 계산식을 화면에 함께 보여 준다.
// - AI 출발지 맹점 지수(0~100): 출발지가 서울 인기 코스(AI 추천)를 그대로 따를 때
//   왕복 이동 시간·거리·환승·30분 내 접근 비율로 얼마나 손해를 보는지 0~100으로 나타낸다.
//   가중치와 기준값을 아래 상수로 고정해 산식을 투명하게 표시한다.

import { estimateLeg, round1 } from './geo.js';
import { formatKm, formatMinutes, formatTransfers, escapeHtml } from './format.js';
import { buildResult } from './course.js';
import { entityUrl, editionUrl } from './genrank.js';

/* ── AI 출발지 맹점 지수 ─────────────────────────────── */

export const AI_BLINDSPOT_WEIGHTS = Object.freeze({
  time: 0.4,
  km: 0.25,
  transfers: 0.15,
  unreachable: 0.2,
});

export const AI_BLINDSPOT_BENCHMARK = Object.freeze({
  roundTripMinutes: 180,
  roundTripKm: 80,
  transfers: 4,
  reachMinutes: 30,
});

export const AI_BLINDSPOT_FORMULA =
  'AI 출발지 맹점 지수 = 100 × clamp(0.40 × min(1, 왕복 추가시간 ÷ 180분) + 0.25 × min(1, 왕복 추가거리 ÷ 80km) + 0.15 × min(1, 환승 차이 ÷ 4회) + 0.20 × (1 − 서울 인기 코스 장소 중 대중교통 30분 내 도달 비율), 0, 1)';

export const AI_BLINDSPOT_LEVELS = Object.freeze([
  { min: 70, label: '매우 높음', tone: 'high' },
  { min: 45, label: '높음', tone: 'mid' },
  { min: 20, label: '보통', tone: 'low' },
  { min: 0, label: '낮음', tone: 'low' },
]);

const RANK_SHORT = {
  'places-travel-attractions': '관광 명소',
  'places-shopping': '쇼핑',
  'places-cultural': '박물관·문화',
  'places-entertainment': '엔터',
  'events-cultural': '문화 이벤트',
};

function clamp01(n) {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n));
}

function round3(n) {
  return Math.round(n * 1000) / 1000;
}

/** 영수증 숫자 표기: 소수 1자리(정수면 소수점 없이). 예: 26.6km · 24km */
function receiptKm(km) {
  if (!Number.isFinite(km)) return '-';
  const r = round1(km);
  return Number.isInteger(r) ? `${r}km` : `${r.toFixed(1)}km`;
}

export function blindSpotLevel(index) {
  const v = Number(index) || 0;
  return AI_BLINDSPOT_LEVELS.find((l) => v >= l.min) ?? AI_BLINDSPOT_LEVELS[AI_BLINDSPOT_LEVELS.length - 1];
}

/**
 * 맹점 지수 순수 계산 — 입력은 모두 이미 계산된 숫자(분·km·환승·도달 장소 수)다.
 * 모든 구성 요소가 클수록(또는 30분 내 도달 비율이 작을수록) 지수가 단조 증가한다.
 */
export function computeBlindSpot({
  aiMinutes,
  routeMinutes,
  aiKm,
  routeKm,
  aiTransfers = 0,
  routeTransfers = 0,
  reachWithin30Count = 0,
  aiStopCount = 0,
} = {}) {
  const oneWayMinutes = Math.max(0, (Number(aiMinutes) || 0) - (Number(routeMinutes) || 0));
  const oneWayKm = Math.max(0, (Number(aiKm) || 0) - (Number(routeKm) || 0));
  const roundTripMinutes = round1(oneWayMinutes * 2);
  const roundTripKm = round1(oneWayKm * 2);
  const transferGap = Math.max(0, (Number(aiTransfers) || 0) - (Number(routeTransfers) || 0));
  const stops = Math.max(0, Number(aiStopCount) || 0);
  const reached = Math.max(0, Math.min(stops, Number(reachWithin30Count) || 0));
  const reachRatio = stops > 0 ? round3(reached / stops) : 0;

  const timePart = clamp01(roundTripMinutes / AI_BLINDSPOT_BENCHMARK.roundTripMinutes);
  const kmPart = clamp01(roundTripKm / AI_BLINDSPOT_BENCHMARK.roundTripKm);
  const transferPart = clamp01(transferGap / AI_BLINDSPOT_BENCHMARK.transfers);
  const unreachablePart = clamp01(1 - reachRatio);

  const weighted =
    AI_BLINDSPOT_WEIGHTS.time * timePart +
    AI_BLINDSPOT_WEIGHTS.km * kmPart +
    AI_BLINDSPOT_WEIGHTS.transfers * transferPart +
    AI_BLINDSPOT_WEIGHTS.unreachable * unreachablePart;
  const index = round1(Math.max(0, Math.min(100, weighted * 100)));
  const level = blindSpotLevel(index);

  return {
    index,
    level: level.label,
    tone: level.tone,
    roundTripMinutes,
    roundTripKm,
    oneWayMinutes,
    oneWayKm: round1(oneWayKm),
    transferGap,
    reachWithin30Count: reached,
    aiStopCount: stops,
    reachRatio,
    components: {
      time: round3(timePart),
      km: round3(kmPart),
      transfers: round3(transferPart),
      unreachable: round3(unreachablePart),
    },
    weights: { ...AI_BLINDSPOT_WEIGHTS },
    formula: AI_BLINDSPOT_FORMULA,
  };
}

/** 출발지 → 서울 인기 코스 장소 중 대중교통(또는 도보) 30분 이내에 닿는 곳의 수. */
export function countAiStopsWithin30(departure, aiStops, limitMinutes = AI_BLINDSPOT_BENCHMARK.reachMinutes) {
  if (!departure || !Array.isArray(aiStops)) return 0;
  const from = { lat: departure.lat, lng: departure.lng };
  return aiStops.filter((stop) => {
    if (!stop?.coord) return false;
    const leg = estimateLeg(from, stop.coord);
    const minutes = leg.transitMinutes ?? leg.minutes;
    return Number.isFinite(minutes) && minutes <= limitMinutes;
  }).length;
}

/** buildResult() 결과 하나(프리셋·검색·GPS 출발지 모두)에서 맹점 지수를 실시간 계산한다. */
export function blindSpotForResult(result) {
  if (!result || result.error || !result.ai || !result.route) return null;
  const dep = result.departure;
  return computeBlindSpot({
    aiMinutes: result.ai.totalMinutes,
    routeMinutes: result.route.totalMinutes,
    aiKm: result.ai.totalKm,
    routeKm: result.route.totalKm,
    aiTransfers: result.ai.totalTransfers,
    routeTransfers: result.route.totalTransfers,
    reachWithin30Count: countAiStopsWithin30(dep, result.ai.stops),
    aiStopCount: result.ai.stops.length,
  });
}

/** 출발지 6곳의 맹점 지수 (선택한 프로필 기준) — 표·비교용. */
export function blindSpotRowsForSelection({ snapshot, catalog, companionId = 'family', age = 'young' } = {}) {
  if (!snapshot?.categories?.length || !catalog?.departures?.length) return null;
  const rows = [];
  for (const d of catalog.departures) {
    const res = buildResult({ snapshot, catalog, departureId: d.id, companionId, mode: 'both', age });
    if (res.error) continue;
    const bs = blindSpotForResult(res);
    if (!bs) continue;
    rows.push({
      departureId: d.id,
      departureName: d.name,
      profileLabel: res.profileLabel,
      index: bs.index,
      level: bs.level,
      tone: bs.tone,
      roundTripMinutes: bs.roundTripMinutes,
      roundTripKm: bs.roundTripKm,
      transferGap: bs.transferGap,
      reachWithin30Count: bs.reachWithin30Count,
      aiStopCount: bs.aiStopCount,
      reachRatio: bs.reachRatio,
      aiKm: res.ai.totalKm,
      aiMinutes: res.ai.totalMinutes,
      routeKm: res.route.totalKm,
      routeMinutes: res.route.totalMinutes,
      aiTransfers: res.ai.totalTransfers,
      routeTransfers: res.route.totalTransfers,
      aiStops: res.ai.stops.map((s) => s.name),
      routeStops: res.route.stops.map((s) => s.name),
      components: bs.components,
    });
  }
  if (rows.length === 0) return null;
  const sorted = [...rows].sort((a, b) => b.index - a.index || a.departureName.localeCompare(b.departureName, 'ko'));
  return {
    companionId,
    age,
    week: snapshot.meta?.measuredWeek ?? null,
    profileLabel: rows[0].profileLabel,
    rows,
    worst: sorted[0],
    best: sorted[sorted.length - 1],
  };
}

export const BLINDSPOT_PROFILES = Object.freeze([
  { key: 'family:toddler', companionId: 'family', age: 'toddler', label: '유아' },
  { key: 'family:young', companionId: 'family', age: 'young', label: '유치·초등저' },
  { key: 'family:older', companionId: 'family', age: 'older', label: '초등고+' },
  { key: 'couple', companionId: 'couple', age: null, label: '커플' },
  { key: 'friends', companionId: 'friends', age: null, label: '친구' },
]);

/** 출발지 6곳 × 프로필 5종 맹점 지수 표 (findings·홈 정적 리포트용). */
export function computeBlindSpotMatrix({ snapshot, catalog } = {}) {
  const profiles = BLINDSPOT_PROFILES.map((p) => {
    const table = blindSpotRowsForSelection({
      snapshot,
      catalog,
      companionId: p.companionId,
      age: p.age,
    });
    return table ? { ...p, profileLabel: table.profileLabel, rows: table.rows, worst: table.worst, best: table.best } : null;
  }).filter(Boolean);
  if (profiles.length === 0) return null;
  return { profiles, week: snapshot.meta?.measuredWeek ?? null };
}

/* ── 주말 시간 도둑 영수증 ───────────────────────────── */

function rankChangeText(g) {
  if (!Number.isFinite(g.previousRank)) return '지난주 순위 없음';
  const diff = g.previousRank - g.rank;
  if (diff > 0) return `지난주 ${g.previousRank}위 (▲${diff})`;
  if (diff < 0) return `지난주 ${g.previousRank}위 (▼${Math.abs(diff)})`;
  return `지난주 ${g.previousRank}위 (변동 없음)`;
}

/** 서울 인기 코스 장소들의 GenRank 근거(순위·점수·지난주 변동 + 장소 원문 링크). */
export function genrankBasisForCourse(course, week = null) {
  if (!course?.stops) return [];
  const out = [];
  for (const stop of course.stops) {
    const badges = stop.genrank ?? [];
    if (badges.length === 0) {
      const slug = stop.genrankSlug ?? null;
      out.push({
        name: stop.name,
        categoryKey: null,
        categoryName: '순위권 밖',
        categoryShort: '순위권 밖',
        rank: null,
        score: null,
        previousRank: null,
        rankChange: null,
        slug,
        entityHref: slug ? entityUrl(slug) : null,
        editionHref: editionUrl(week, 'places-travel-attractions'),
      });
      continue;
    }
    const b = badges[0];
    const slug = stop.genrankSlug ?? b.placeId ?? null;
    out.push({
      name: stop.name,
      categoryKey: b.categoryKey,
      categoryName: b.categoryName,
      categoryShort: RANK_SHORT[b.categoryKey] ?? b.categoryName,
      rank: b.rank,
      score: b.score,
      previousRank: b.previousRank,
      rankChange: Number.isFinite(b.previousRank) ? b.previousRank - b.rank : null,
      slug,
      entityHref: entityUrl(slug),
      editionHref: editionUrl(week, b.categoryKey),
    });
  }
  return out;
}

/**
 * buildResult() 결과 → 주말 시간 도둑 영수증 데이터.
 * 왕복 도둑맞은 시간 = (서울 인기 코스 대중교통 시간 − 내 동네 동선 대중교통 시간) × 2 (0 이상).
 * 추가 이동 거리 = (서울 인기 코스 도로km − 내 동네 동선 도로km). 왕복 값도 함께 담는다.
 */
export function computeReceipt(result) {
  if (!result || result.error || !result.ai || !result.route) return null;
  const ai = result.ai;
  const route = result.route;
  const oneWayMinutes = Math.max(0, ai.totalMinutes - route.totalMinutes);
  const oneWayKm = Math.max(0, round1(ai.totalKm - route.totalKm));
  const roundTripMinutes = oneWayMinutes * 2;
  const roundTripKm = round1(oneWayKm * 2);
  const transferGap = Math.max(0, (ai.totalTransfers ?? 0) - (route.totalTransfers ?? 0));
  const same = oneWayMinutes === 0 && oneWayKm === 0 && transferGap === 0;
  const blindSpot = blindSpotForResult(result);
  const week = result.week ?? result.meta?.measuredWeek ?? null;
  const genrankBasis = genrankBasisForCourse(ai, week);

  const departureName = result.departure?.name ?? '출발지';
  const profileLabel = result.profileLabel ?? '';

  let verdict;
  if (same) {
    verdict = '지금 출발지는 서울 인기 코스 권역 안이라 도둑맞는 시간이 없습니다.';
  } else {
    verdict = `서울 인기 코스(AI 추천)를 그대로 따르면 내 동네 동선보다 왕복 ${formatMinutes(
      roundTripMinutes,
    )} · ${receiptKm(roundTripKm)}를 더 씁니다 (추정).`;
  }

  return {
    kind: 'time-theft-receipt',
    week,
    departureName,
    departureDetail: result.departure?.detail ?? '',
    profileLabel,
    same,
    verdict,
    ai: {
      label: '서울 인기 코스 (AI 추천)',
      totalKm: ai.totalKm,
      totalKmLabel: formatKm(ai.totalKm),
      totalMinutes: ai.totalMinutes,
      totalTimeLabel: formatMinutes(ai.totalMinutes),
      totalTransfers: ai.totalTransfers,
      transfersLabel: formatTransfers(ai.totalTransfers),
      stops: ai.stops.map((s) => ({ name: s.name, slot: s.slot })),
      stopsText: ai.stops.map((s) => s.name).join(' → '),
    },
    route: {
      label: '내 동네 동선',
      totalKm: route.totalKm,
      totalKmLabel: formatKm(route.totalKm),
      totalMinutes: route.totalMinutes,
      totalTimeLabel: formatMinutes(route.totalMinutes),
      totalTransfers: route.totalTransfers,
      transfersLabel: formatTransfers(route.totalTransfers),
      stops: route.stops.map((s) => ({ name: s.name, slot: s.slot })),
      stopsText: route.stops.map((s) => s.name).join(' → '),
    },
    stolen: {
      oneWayMinutes,
      roundTripMinutes,
      roundTripMinutesLabel: formatMinutes(roundTripMinutes),
      oneWayKm,
      roundTripKm,
      roundTripKmLabel: receiptKm(roundTripKm),
      transferGap,
      transferGapLabel: transferGap === 0 ? '차이 없음' : `+${transferGap}회`,
    },
    blindSpot,
    genrankBasis,
    formula: {
      time: '왕복 도둑맞은 시간 = (서울 인기 코스 대중교통 시간 − 내 동네 동선 대중교통 시간) × 2',
      km: '추가 이동 거리 = 서울 인기 코스 도로km − 내 동네 동선 도로km (왕복 = × 2)',
      model: '대중교통 5 + 2.7×도로km분 · 도보 14분/km · 도로km = 직선km × 1.32 (모두 추정)',
    },
  };
}

/** 영수증 텍스트 복사용 (모노스페이스/플레인 텍스트). */
export function receiptText(receipt, { url = '' } = {}) {
  if (!receipt) return '';
  const r = receipt;
  const bs = r.blindSpot;
  const lines = [
    '━━━━━━ 주말 시간 도둑 영수증 ━━━━━━',
    `갈만한데 · 측정 주 ${r.week ?? '-'}`,
    `출발: ${r.departureName}${r.departureDetail ? ` (${r.departureDetail})` : ''} · ${r.profileLabel}`,
    '──────────────────────────────',
    `[서울 인기 코스 · AI 추천] ${r.ai.totalKmLabel} · ${r.ai.totalTimeLabel} · ${r.ai.transfersLabel}`,
    `  ${r.ai.stopsText}`,
    `[내 동네 동선] ${r.route.totalKmLabel} · ${r.route.totalTimeLabel} · ${r.route.transfersLabel}`,
    `  ${r.route.stopsText}`,
    '══════════════════════════════',
    `왕복 도둑맞은 시간        ${r.stolen.roundTripMinutesLabel} (편도 ${r.stolen.oneWayMinutes}분 × 2)`,
    `추가 이동 거리            왕복 ${r.stolen.roundTripKmLabel} (편도 ${receiptKm(r.stolen.oneWayKm)})`,
    `환승 차이                 ${r.stolen.transferGap === 0 ? '없음' : `+${r.stolen.transferGap}회 (편도)`}`,
  ];
  if (bs) {
    lines.push(
      `AI 출발지 맹점 지수        ${bs.index} / 100 · ${bs.level}`,
      `  (30분 내 도달 ${bs.reachWithin30Count}/${bs.aiStopCount}곳 · 왕복 추가 ${bs.roundTripMinutes}분 · ${receiptKm(bs.roundTripKm)} · 환승 ${bs.transferGap}회)`,
    );
  }
  lines.push('──────────────────────────────', `GenRank 순위 근거 (측정 주 ${r.week ?? '-'})`);
  for (const g of r.genrankBasis) {
    if (g.rank === null) lines.push(`· ${g.name} — GenRank 순위권 밖`);
    else lines.push(`· ${g.name} — ${g.categoryShort} ${g.rank}위 · ${g.score}점 · ${rankChangeText(g)}`);
  }
  lines.push('──────────────────────────────', r.verdict, '이동 시간·거리는 직선거리 기반 추정치 · 출처 GenRank.com API v2');
  if (url) lines.push(url);
  return lines.join('\n');
}

/** 대중교통 기준 환승 횟수 차이 표기(영수증용). */
export function transferGapLabel(gap) {
  return gap === 0 ? '차이 없음' : `+${gap}회`;
}

function badgeTone(tone) {
  if (tone === 'high') return 'high';
  if (tone === 'mid') return 'mid';
  return 'low';
}

/** 영수증 카드 HTML — 앱(main.js)과 SSG(prerender)가 같은 마크업을 쓴다. */
export function renderReceiptHtml(receipt, { interactive = true } = {}) {
  if (!receipt) return '';
  const r = receipt;
  const bs = r.blindSpot;
  const basisRows = r.genrankBasis
    .map((g) => {
      const entity = g.entityHref ?? null;
      const fallback = g.editionHref ?? null;
      if (g.rank === null) {
        const link = entity
          ? `<a class="gr-link gr-link--entity" data-gr-inline="entity" href="${escapeHtml(entity)}" target="_blank" rel="noopener noreferrer">↗ GenRank 장소 페이지</a>`
          : fallback
            ? `<a class="gr-link gr-link--edition" data-gr-inline="edition" href="${escapeHtml(fallback)}" target="_blank" rel="noopener noreferrer">↗ GenRank ${escapeHtml(String(r.week ?? ''))} 순위표</a>`
            : '';
        return `<li><b>${escapeHtml(g.name)}</b> ${link}<span>GenRank ${escapeHtml(String(r.week ?? ''))} 순위권 밖 (0점 가정)</span></li>`;
      }
      const link = entity
        ? `<a class="gr-link gr-link--entity" data-gr-inline="entity" href="${escapeHtml(entity)}" target="_blank" rel="noopener noreferrer">↗ GenRank ${escapeHtml(g.categoryShort)} ${g.rank}위</a>`
        : fallback
          ? `<a class="gr-link gr-link--edition" data-gr-inline="edition" href="${escapeHtml(fallback)}" target="_blank" rel="noopener noreferrer">↗ GenRank ${escapeHtml(String(r.week ?? ''))} 순위표</a>`
          : '';
      return `<li><b>${escapeHtml(g.name)}</b> ${link}<span>${escapeHtml(g.categoryShort)} ${g.rank}위 · ${escapeHtml(
        String(g.score),
      )}점 · ${escapeHtml(rankChangeText(g))}</span></li>`;
    })
    .join('');
  const actions = interactive
    ? `<div class="receipt-actions">
      <button type="button" class="btn-line" id="btn-receipt-png">영수증 PNG 저장</button>
      <button type="button" class="btn-line" id="btn-receipt-copy">영수증 복사</button>
    </div>`
    : '';
  return `<section class="receipt-card" id="time-theft-receipt" data-receipt="time-theft" data-week="${escapeHtml(
    r.week ?? '',
  )}" aria-label="주말 시간 도둑 영수증">
  <div class="receipt-edge receipt-edge--top" aria-hidden="true"></div>
  <header class="receipt-head">
    <p class="receipt-brand">GALMANHANDE · WEEKEND RECEIPT</p>
    <h2 class="receipt-title">주말 시간 도둑 영수증</h2>
    <p class="receipt-meta">측정 주 ${escapeHtml(String(r.week ?? '-'))} · ${escapeHtml(r.departureName)} 출발 · ${escapeHtml(
      r.profileLabel,
    )}</p>
  </header>
  <div class="receipt-tear" aria-hidden="true"></div>
  <div class="receipt-block receipt-block--ai">
    <p class="receipt-block-head"><span>${escapeHtml(r.ai.label)}</span><b class="receipt-num">${escapeHtml(
      r.ai.totalKmLabel,
    )} · ${escapeHtml(r.ai.totalTimeLabel)}</b></p>
    <p class="receipt-stops">${escapeHtml(r.ai.stopsText)}</p>
    <p class="receipt-sub">대중교통 기준(추정) · ${escapeHtml(r.ai.transfersLabel)}</p>
  </div>
  <div class="receipt-block receipt-block--route">
    <p class="receipt-block-head"><span>${escapeHtml(r.route.label)}</span><b class="receipt-num">${escapeHtml(
      r.route.totalKmLabel,
    )} · ${escapeHtml(r.route.totalTimeLabel)}</b></p>
    <p class="receipt-stops">${escapeHtml(r.route.stopsText)}</p>
    <p class="receipt-sub">대중교통 기준(추정) · ${escapeHtml(r.route.transfersLabel)}</p>
  </div>
  <div class="receipt-tear receipt-tear--double" aria-hidden="true"></div>
  <div class="receipt-total">
    <span class="receipt-total-label">왕복 도둑맞은 시간</span>
    <strong class="receipt-total-value receipt-num">${escapeHtml(r.stolen.roundTripMinutesLabel)}</strong>
    <span class="receipt-total-sub receipt-num">편도 ${r.stolen.oneWayMinutes}분 × 2 = ${r.stolen.roundTripMinutes}분 (추정)</span>
  </div>
  <dl class="receipt-lines">
    <div class="receipt-line"><dt>추가 이동 거리 (왕복)</dt><dd class="receipt-num">${escapeHtml(
      r.stolen.roundTripKmLabel,
    )} <small>편도 ${escapeHtml(receiptKm(r.stolen.oneWayKm))}</small></dd></div>
    <div class="receipt-line"><dt>환승 차이 (편도)</dt><dd class="receipt-num">${escapeHtml(
      r.stolen.transferGapLabel,
    )}</dd></div>
    <div class="receipt-line"><dt>AI 출발지 맹점 지수</dt><dd class="receipt-num">${
      bs
        ? `${bs.index} <small>/ 100</small> <span class="bs-badge bs-badge--${badgeTone(bs.tone)}">${escapeHtml(bs.level)}</span>`
        : '-'
    }</dd></div>
  </dl>
  ${
    bs
      ? `<div class="bs-meter" role="img" aria-label="AI 출발지 맹점 지수 ${bs.index} / 100"><span style="width:${Math.max(
          0,
          Math.min(100, bs.index),
        )}%"></span></div>`
      : ''
  }
  <div class="receipt-tear" aria-hidden="true"></div>
  <div class="receipt-basis">
    <p class="receipt-basis-title">GenRank 순위 근거 · 측정 주 ${escapeHtml(String(r.week ?? '-'))}</p>
    <ul>${basisRows}</ul>
  </div>
  <div class="receipt-tear" aria-hidden="true"></div>
  <footer class="receipt-foot">
    <p class="receipt-verdict">${escapeHtml(r.verdict)}</p>
    <p class="receipt-small"><span class="est-badge" data-est="move-model">추정 · 직선거리×1.32 → 도로km · 대중교통 5+2.7×도로km</span> 이동 시간·거리는 추정치 · 순위는 GenRank.com API v2 실측값 · 측정 주 ${escapeHtml(
      String(r.week ?? '-'),
    )}</p>
    ${actions}
  </footer>
  <div class="receipt-edge receipt-edge--bottom" aria-hidden="true"></div>
</section>`;
}

/** 출발지 6곳 맹점 지수 비교표 (앱 <details>·SSG 공용). */
export function renderBlindSpotTableHtml(
  table,
  { currentDepartureId = null, currentLabel = null, currentIndex = null, currentLevel = null } = {},
) {
  if (!table?.rows?.length) return '';
  const rows = table.rows
    .map((r) => {
      const isCurrent = currentDepartureId && r.departureId === currentDepartureId;
      return `<tr${isCurrent ? ' class="bs-row--current" aria-current="true"' : ''}>
  <td data-label="출발지"><b>${escapeHtml(r.departureName)}</b>${isCurrent ? ' <span class="bs-now">내 출발지</span>' : ''}</td>
  <td data-label="맹점 지수"><span class="bs-score receipt-num">${r.index}</span> <span class="bs-badge bs-badge--${badgeTone(
    r.tone,
  )}">${escapeHtml(r.level)}</span></td>
  <td data-label="왕복 도둑맞은 시간">${escapeHtml(formatMinutes(r.roundTripMinutes))}</td>
  <td data-label="추가 거리(왕복)">${escapeHtml(formatKm(r.roundTripKm))}</td>
  <td data-label="30분 내 도달">${r.reachWithin30Count}/${r.aiStopCount}곳</td>
</tr>`;
    })
    .join('');
  const customNote =
    currentLabel && !currentDepartureId
      ? `<p class="bs-custom-note">내 출발지(검색·GPS) <b>${escapeHtml(currentLabel)}</b> — <b>AI 출발지 맹점 지수 ${
          currentIndex ?? '-'
        } / 100</b>${currentLevel ? ` (${escapeHtml(currentLevel)})` : ''} · 실시간 계산</p>`
      : '';
  return `<details class="bs-panel" id="blindspot-table"${currentDepartureId ? ' open' : ''}>
  <summary>출발지 6곳 AI 맹점 지수 비교 — ${escapeHtml(table.profileLabel)}</summary>
  ${customNote}
  <div class="ssg-table-wrap"><table class="ssg-table ssg-table--wide bs-table">
    <thead><tr><th>출발지</th><th>맹점 지수</th><th>왕복 도둑맞은 시간</th><th>추가 거리(왕복)</th><th>30분 내 도달</th></tr></thead>
    <tbody>${rows}</tbody>
  </table></div>
  <p class="bs-formula">${escapeHtml(AI_BLINDSPOT_FORMULA)}</p>
  <p class="bs-formula">가장 높은 곳 ${escapeHtml(table.worst.departureName)} ${table.worst.index} · 가장 낮은 곳 ${escapeHtml(
    table.best.departureName,
  )} ${table.best.index} — 출발지만 바꿔도 같은 GenRank 측정 주 ${escapeHtml(
    String(table.week ?? '-'),
  )} 스냅샷과 이동 추정식으로 계산한 값입니다.</p>
</details>`;
}
