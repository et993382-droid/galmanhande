// 갈만한데 v8 — 「지금 갈 수 있는 곳」 날씨 × GenRank 교차 판독기
//
// 입력
//   · GenRank.com API v2 주간 순위 스냅샷 (rank · score · previousRank · slug · name)
//   · Open-Meteo 실시간 기상(또는 내장 스냅샷/가상 시나리오) — 기온·체감·강수확률·풍속·날씨코드
//   · src/data/place-env.json — 228개 장소의 수동 분류(실내/야외/혼합 · 권역)
//
// 판독 규칙(모든 단계가 스냅샷·날씨 입력에서 매번 다시 계산된다. 하드코딩 0)
//   ① 상대 인기 = 장소가 속한 카테고리의 최고 score로 나눈 score(0~1). 카테고리마다 점수 스케일이
//      달라서(문화 204.5 vs 쇼핑 98.9) 카테고리 1위 점수로 나눠 비교한다. 카테고리 여러 곳에 오른
//      장소는 상대 인기가 가장 높은 한 줄을 쓴다(동률이면 더 높은 순위 → 높은 score).
//   ② 날씨 분류(classifyWeather): 비·눈(강수확률 ≥ 50% 또는 비·눈 코드) · 한파(체감 ≤ −5°C) ·
//      폭염(체감 ≥ 33°C) · 강풍(풍속 ≥ 9m/s)은 보류(✗) 신호, 추위(체감 ≤ 2°C) · 더위(체감 ≥ 28°C) ·
//      바람(풍속 ≥ 6m/s)은 주의(△) 신호.
//   ③ 장소 속성 × 날씨: 실내 = 언제나 지금 고!(◎, 날씨 무관) · 야외 = 보류/주의/지금 고! ·
//      혼합 = 날씨 좋으면 ◎, 아니면 주의(△, 일부만 실내).
//   ④ 오늘의 결정 1곳 = 날씨가 좋으면(◎) 상대 인기 1위 야외 명소, 아니면 상대 인기 1위 실내 명소.
//   ⑤ 대체 1곳 = 날씨가 좋으면 실내 1위, 아니면 다음 실내(없으면 혼합) 후보.
//   ⑥ 야외 1위 = 상대 인기 1위 야외 명소. 날씨가 나쁘면 그 카드에 보류(✗)/주의(△) 도장을 찍는다.

import {
  FACT_CATEGORIES,
  plainEntityUrl,
  categoryUrl,
  directionsUrl,
  scoreText,
  deltaLabel,
  deltaWords,
} from './factcheck.js';
import { editionUrlFor, GENRANK_ORIGIN } from './genrank.js';
import {
  REGIONS,
  SCENARIOS,
  regionById,
  scenarioById,
  WEATHER_DEFAULT_REGION,
  WEATHER_DEFAULT_SCENARIO,
  classifyWeather,
  verdictForEnv,
  VERDICT,
  formatLocalStamp,
  formatKstStamp,
  WEATHER_THRESHOLDS,
} from './weather.js';
import { ENV_LABELS, ENV_CRITERIA, REGION_NOTE, envLabel, placeMetaOf, classificationCounts } from './place-env.js';
import { escapeHtml } from './format.js';

export const WV_VERSION = 'v8';
export const WV_STORAGE_KEY = 'galmanhande:v8:saved-decisions';
export const WV_PREF_KEY = 'galmanhande:v8:region-scenario';
export const WV_MAX_SAVED = 20;
export const WV_DISCLAIMER =
  'GenRank.com 순위는 AI 6곳의 답변에 이름이 나온 횟수로 매긴 언급 순위이며, 품질·판매·가격 순위가 아닙니다. 실내/야외/혼합과 권역은 사람이 수동으로 분류한 추정입니다.';

export const MODE_LABEL = {
  live: '실시간 호출',
  snapshot: '내장 스냅샷',
  preset: '가상 시나리오',
};

export const LEVEL_LABEL = {
  good: '야외 나들이 좋음',
  caution: '야외 주의',
  hold: '야외 보류',
};

const CAT_SHORT = Object.fromEntries(FACT_CATEGORIES.map((c) => [c.key, c.short]));
const CAT_LABEL = Object.fromEntries(FACT_CATEGORIES.map((c) => [c.key, c.label]));

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function comparePop(a, b) {
  return (
    b.popIndex - a.popIndex ||
    a.rank - b.rank ||
    b.score - a.score ||
    a.name.localeCompare(b.name, 'ko')
  );
}

function betterEntry(a, b) {
  if (a.popIndex !== b.popIndex) return a.popIndex > b.popIndex;
  if (a.rank !== b.rank) return a.rank < b.rank;
  if (a.score !== b.score) return a.score > b.score;
  return false;
}

/** 스냅샷 + 분류표 → 선택 권역의 고유 장소 후보 목록(상대 인기순). */
export function buildCandidatePool(snapshot, placeEnvData, regionId = WEATHER_DEFAULT_REGION) {
  const week = snapshot?.meta?.measuredWeek ?? null;
  const maxByCategory = {};
  for (const cat of snapshot?.categories ?? []) {
    const scores = (cat.rankings ?? []).map((r) => num(r?.score)).filter((n) => n !== null);
    maxByCategory[cat.key] = scores.length ? Math.max(...scores) : 1;
  }
  const bySlug = new Map();
  for (const cat of snapshot?.categories ?? []) {
    const max = maxByCategory[cat.key] || 1;
    for (const row of cat.rankings ?? []) {
      if (!row || num(row.rank) === null || num(row.score) === null) continue;
      if (typeof row.name !== 'string' || !row.name.trim()) continue;
      if (typeof row.slug !== 'string' || !row.slug.trim()) continue;
      const slug = row.slug.trim().normalize('NFC');
      const meta = placeMetaOf(placeEnvData, slug);
      if (!meta || meta.region !== regionId) continue;
      const score = num(row.score);
      const rank = num(row.rank);
      const previousRank = num(row.previousRank);
      const rankDelta = previousRank === null ? null : previousRank - rank;
      const popIndex = score / max;
      const entry = {
        slug,
        name: row.name.trim(),
        env: meta.env,
        envLabel: envLabel(meta.env),
        region: meta.region,
        categoryKey: cat.key,
        categoryShort: CAT_SHORT[cat.key] ?? cat.key,
        categoryLabel: CAT_LABEL[cat.key] ?? cat.name ?? cat.key,
        rank,
        score,
        scoreText: scoreText(score),
        previousRank,
        rankDelta,
        deltaLabel: deltaLabel(rankDelta),
        deltaWords: deltaWords(rankDelta),
        popIndex,
        popPct: `${(popIndex * 100).toFixed(1)}%`,
        entityUrl: plainEntityUrl(slug),
        categoryUrl: categoryUrl(cat.key),
        editionUrl: week ? editionUrlFor(snapshot, cat.key) : null,
        directionsUrl: directionsUrl(row.name.trim()),
        week,
      };
      const old = bySlug.get(slug);
      if (!old || betterEntry(entry, old)) bySlug.set(slug, entry);
    }
  }
  return [...bySlug.values()].sort(comparePop);
}

function attachReadingMeta(reading, weatherMeta, scenarioId, fetchedAtOverride) {
  const scenario = scenarioById(scenarioId) ?? scenarioById(WEATHER_DEFAULT_SCENARIO);
  const mode = reading.mode ?? (reading.isPreset ? 'preset' : 'snapshot');
  const fetchedAt = fetchedAtOverride ?? reading.fetchedAt ?? weatherMeta?.fetchedAt ?? null;
  const observedStamp = reading.observedAt ? formatLocalStamp(reading.observedAt) : null;
  const fetchedAtStamp = fetchedAt ? formatKstStamp(fetchedAt) : null;
  let sourceLabel;
  if (mode === 'preset') sourceLabel = '가상 시나리오(실측 아님)';
  else if (mode === 'live') sourceLabel = 'Open-Meteo 실시간 호출';
  else sourceLabel = 'Open-Meteo 내장 스냅샷';
  let stampLine;
  if (mode === 'preset') {
    stampLine = '실측 아님 — 화면에서 고른 가상 시나리오 값이며 Open-Meteo 호출값이 아닙니다.';
  } else if (mode === 'live') {
    stampLine = `관측 ${observedStamp ?? '-'} KST${fetchedAtStamp ? ` · 브라우저 호출 ${fetchedAtStamp} KST` : ''}`;
  } else {
    stampLine = `관측 ${observedStamp ?? '-'} KST${fetchedAtStamp ? ` · 내장 스냅샷 수집 ${fetchedAtStamp} KST (빌드 시점 Open-Meteo 호출값)` : ''}`;
  }
  return {
    ...reading,
    scenarioId: scenario.id,
    scenarioLabel: scenario.label,
    scenarioDesc: scenario.desc,
    mode,
    modeLabel: MODE_LABEL[mode] ?? mode,
    sourceLabel,
    isLive: mode === 'live',
    isPreset: mode === 'preset',
    observedStamp,
    fetchedAt: fetchedAt ?? null,
    fetchedAtStamp,
    stampLine,
  };
}

/**
 * 날씨 × GenRank 교차 판독 한 벌을 계산한다.
 * @param {{ snapshot: object, placeEnvData: object, reading: object, regionId?: string, scenarioId?: string, weatherMeta?: object, fetchedAt?: string }} input
 */
export function buildWeatherVerdict({
  snapshot,
  placeEnvData,
  reading,
  regionId = WEATHER_DEFAULT_REGION,
  scenarioId = WEATHER_DEFAULT_SCENARIO,
  weatherMeta = null,
  fetchedAt = null,
}) {
  const meta = snapshot?.meta ?? {};
  const week = meta.measuredWeek ?? null;
  const region = regionById(regionId);
  const scenario = scenarioById(scenarioId);
  const base = {
    ok: false,
    reason: null,
    version: WV_VERSION,
    week,
    weekLabel: week ? `측정 주 ${week}` : '측정 주 없음',
    meta,
    region,
    scenario,
  };
  if (!snapshot || !Array.isArray(snapshot.categories) || snapshot.categories.length === 0) {
    return { ...base, reason: 'EMPTY_SNAPSHOT' };
  }
  if (!region) return { ...base, reason: 'UNKNOWN_REGION' };
  if (!scenario) return { ...base, reason: 'UNKNOWN_SCENARIO' };
  if (!reading) return { ...base, reason: 'NO_WEATHER' };

  const weather = classifyWeather(reading);
  const candidates = buildCandidatePool(snapshot, placeEnvData, region.id).map((c) => ({
    ...c,
    verdict: verdictForEnv(c.env, weather),
  }));
  if (candidates.length === 0) {
    return { ...base, reason: 'NO_CANDIDATES', candidates: [] };
  }

  const weatherReading = attachReadingMeta(reading, weatherMeta, scenario.id, fetchedAt);

  const outdoorAll = candidates.filter((c) => c.env === 'outdoor').sort(comparePop);
  const outdoorTop = outdoorAll[0] ?? null;
  const indoorAll = candidates.filter((c) => c.env === 'indoor').sort(comparePop);
  const goodAll = candidates.filter((c) => c.verdict.kind === 'go').sort(comparePop);

  let decision = null;
  let alternate = null;
  let held = outdoorTop;
  let reasonKey = 'weather-hold';

  if (weather.level === 'good') {
    reasonKey = 'weather-good';
    decision = outdoorAll.find((c) => c.verdict.kind === 'go') ?? goodAll[0] ?? candidates[0];
    const rest = candidates.filter((c) => c.slug !== decision.slug);
    alternate =
      indoorAll.find((c) => c.slug !== decision.slug) ??
      rest.sort((a, b) => verdictRank(a) - verdictRank(b) || comparePop(a, b))[0] ??
      null;
  } else {
    reasonKey = weather.level === 'hold' ? 'weather-hold' : 'weather-caution';
    decision = indoorAll[0] ?? goodAll[0] ?? candidates.slice().sort((a, b) => verdictRank(a) - verdictRank(b) || comparePop(a, b))[0];
    const rest = candidates.filter((c) => c.slug !== decision.slug);
    alternate =
      indoorAll.find((c) => c.slug !== decision.slug) ??
      rest.find((c) => c.env === 'mixed') ??
      rest.sort((a, b) => verdictRank(a) - verdictRank(b) || comparePop(a, b))[0] ??
      null;
  }

  const markDecision = (c, role) => {
    if (!c) return null;
    return { ...c, role };
  };
  const decisionOut = markDecision(decision, 'decision');
  const alternateOut = markDecision(alternate, 'alternate');
  const heldOut = markDecision(held, 'held');
  const rejected = weather.level === 'hold' ? heldOut : null;

  const board = candidates.slice(0, 10);
  const counts = {
    total: candidates.length,
    indoor: candidates.filter((c) => c.env === 'indoor').length,
    outdoor: candidates.filter((c) => c.env === 'outdoor').length,
    mixed: candidates.filter((c) => c.env === 'mixed').length,
    go: candidates.filter((c) => c.verdict.kind === 'go').length,
    caution: candidates.filter((c) => c.verdict.kind === 'caution').length,
    hold: candidates.filter((c) => c.verdict.kind === 'hold').length,
  };

  const crossLine = buildCrossLine({ region, weatherReading, weather, outdoorTop: heldOut, decision: decisionOut, alternate: alternateOut });
  const headline = buildHeadline({ region, weatherReading, weather, held: heldOut, decision: decisionOut, alternate: alternateOut });
  const whyDecision = buildWhyDecision({ weather, weatherReading, outdoorTop: heldOut, decision: decisionOut, counts });
  const whyAlternate = buildWhyAlternate({ weather, decision: decisionOut, alternate: alternateOut });

  return {
    ...base,
    ok: true,
    reason: null,
    reasonKey,
    region: { ...region, candidateCount: candidates.length },
    scenario: { ...scenario, label: scenario.label },
    reading: weatherReading,
    weather: {
      ...weather,
      levelLabel: LEVEL_LABEL[weather.level] ?? weather.level,
      verdict: weather.level === 'hold' ? VERDICT.HOLD : weather.level === 'caution' ? VERDICT.CAUTION : VERDICT.GO,
    },
    decision: decisionOut,
    alternate: alternateOut,
    held: heldOut,
    rejected,
    candidates,
    board,
    counts,
    crossLine,
    headline,
    whyDecision,
    whyAlternate,
  };
}

function verdictRank(c) {
  if (c.verdict.kind === 'go') return 0;
  if (c.verdict.kind === 'caution') return 1;
  return 2;
}

function weatherHeadline(weather, reading) {
  if (weather.reasons.length > 0) return weather.reasons[0];
  return `${reading.condition} · 체감 ${reading.feelsC.toFixed(1)}°C`;
}

function buildCrossLine({ weather, weatherReading, outdoorTop, decision, alternate }) {
  const head = weatherHeadline(weather, weatherReading);
  if (weather.level === 'good') {
    return `${head} → 야외 1위 ${decision?.name ?? '-'} 지금 고!(◎) · 대체 ${alternate?.name ?? '-'}`;
  }
  return `${head} → 야외 1위 ${outdoorTop?.name ?? '-'} ${outdoorTop?.verdict.text ?? ''} · ${decision?.name ?? '-'} 지금 고!(◎)`;
}

function buildHeadline({ region, weather, weatherReading, held, decision, alternate }) {
  if (weather.level === 'good') {
    return `${region.name} ${weatherReading.condition} ${weatherReading.feelsC.toFixed(1)}°C — 야외 1위 ${decision?.name ?? '-'} 지금 고!(◎)`;
  }
  return `${region.name} ${weather.headline} — 야외 1위 ${held?.name ?? '-'} ${held?.verdict.text ?? ''} → ${decision?.name ?? '-'} 지금 고!(◎)`;
}

function buildWhyDecision({ weather, weatherReading, outdoorTop, decision, counts }) {
  if (!decision) return '';
  if (weather.level === 'good') {
    if (decision.env === 'outdoor') {
      return `오늘 날씨(${weatherReading.condition} · 체감 ${weatherReading.feelsC.toFixed(1)}°C · 강수확률 ${weatherReading.precipProb}%)가 야외에 맞아, 상대 인기 1위 야외 명소를 골랐습니다(카테고리 1위 점수 대비 ${decision.popPct}).`;
    }
    return `야외 후보가 없어 실내·혼합 후보 중 상대 인기 1위(카테고리 1위 점수 대비 ${decision.popPct})를 골랐습니다.`;
  }
  const cause = outdoorTop ? `야외 1위 ${outdoorTop.name}(${outdoorTop.categoryShort} ${outdoorTop.rank}위 · 야외)가 ${outdoorTop.verdict.text}` : '야외 후보가 없어';
  return `${cause} — 실내 후보 ${counts.indoor}곳 중 상대 인기 1위(카테고리 1위 점수 대비 ${decision.popPct})로 오늘 갈 곳을 바꿨습니다.`;
}

function buildWhyAlternate({ weather, decision, alternate }) {
  if (!alternate) return '';
  if (weather.level === 'good') {
    return alternate.env === 'indoor'
      ? `대체 1곳 — 실내 1위(${alternate.categoryShort} ${alternate.rank}위). 날씨가 바뀌어도 갈 수 있는 실내 후보입니다.`
      : `대체 1곳 — 다음 후보(${alternate.envLabel} · ${alternate.categoryShort} ${alternate.rank}위).`;
  }
  if (alternate.env === 'indoor') {
    return `대체 1곳 — 다음 실내 후보(${alternate.categoryShort} ${alternate.rank}위). 오늘 날씨에는 실내 후보 둘째입니다.`;
  }
  return `대체 1곳 — 실내 후보가 ${decision?.env === 'indoor' ? '하나뿐' : '없어'} 혼합 후보(${alternate.categoryShort} ${alternate.rank}위)로 잡았습니다. 일부만 실내입니다.`;
}

/* ── 공유 문구 ─────────────────────────── */

export function weatherShareText(verdict, { url = '' } = {}) {
  if (!verdict?.ok) return '';
  const { region, reading, decision, alternate, held, week } = verdict;
  const lines = [];
  lines.push(`[갈만한데 날씨 교차 판독 · ${region.name} · ${reading.scenarioLabel} · GenRank ${week}]`);
  lines.push(
    `기상(${reading.sourceLabel}): ${reading.tempC.toFixed(1)}°C · 체감 ${reading.feelsC.toFixed(1)}°C · 강수확률 ${reading.precipProb}% · 풍속 ${reading.windMs.toFixed(1)}m/s · ${reading.condition}${reading.observedStamp ? ` — 관측 ${reading.observedStamp} KST` : ''}`,
  );
  lines.push(`판정: ${verdict.crossLine}`);
  if (decision) {
    lines.push(
      `오늘의 결정 1곳: ${decision.name} (${decision.categoryShort} ${decision.rank}위 · ${decision.envLabel}) — ${decision.scoreText}점, 상대 인기 ${decision.popPct} · GenRank 원문 ${decision.entityUrl}`,
    );
  }
  if (held && held.slug !== decision?.slug) {
    lines.push(
      `야외 1위: ${held.name} (${held.categoryShort} ${held.rank}위 · ${held.envLabel}) — ${held.scoreText}점 · ${held.verdict.text} · ${held.verdict.reason} · GenRank 원문 ${held.entityUrl}`,
    );
  }
  if (alternate) {
    lines.push(
      `대체 1곳: ${alternate.name} (${alternate.categoryShort} ${alternate.rank}위 · ${alternate.envLabel}) — ${alternate.scoreText}점 · ${alternate.verdict.text} · GenRank 원문 ${alternate.entityUrl}`,
    );
  }
  if (reading.mode === 'preset') lines.push('※ 한파·비·눈·맑음은 실측이 아닌 가상 시나리오 값입니다.');
  lines.push(`출처: GenRank.com (측정 주 ${week}) · Open-Meteo (${reading.mode === 'preset' ? '가상 시나리오' : reading.sourceLabel})`);
  if (url) lines.push(url);
  lines.push(WV_DISCLAIMER);
  return lines.join('\n');
}

/* ── 저장한 결정 ─────────────────────────── */

export function weatherKeyOf(verdict) {
  return `${verdict.region.id}:${verdict.scenario.id}@${verdict.week}`;
}

export function weatherSavedEntry(verdict, { savedAt = new Date().toISOString() } = {}) {
  if (!verdict?.ok) return null;
  return {
    key: weatherKeyOf(verdict),
    regionId: verdict.region.id,
    regionName: verdict.region.name,
    scenarioId: verdict.scenario.id,
    scenarioLabel: verdict.reading.scenarioLabel,
    week: verdict.week,
    headline: verdict.headline,
    decisionName: verdict.decision?.name ?? null,
    decisionEnv: verdict.decision?.env ?? null,
    decisionRank: verdict.decision?.rank ?? null,
    decisionCategory: verdict.decision?.categoryShort ?? null,
    heldName: verdict.held?.name ?? null,
    heldVerdict: verdict.held?.verdict?.text ?? null,
    weatherLine: `${verdict.reading.tempC.toFixed(1)}°C · 체감 ${verdict.reading.feelsC.toFixed(1)}°C · ${verdict.reading.condition}`,
    savedAt,
  };
}

export function upsertSavedWeather(list, entry) {
  const arr = Array.isArray(list) ? [...list] : [];
  const next = [entry, ...arr.filter((x) => x?.key !== entry.key)];
  return next.slice(0, WV_MAX_SAVED);
}

export function removeSavedWeather(list, key) {
  return (Array.isArray(list) ? list : []).filter((x) => x?.key !== key);
}

export function parseSavedWeather(raw) {
  let data = raw;
  if (typeof raw === 'string') {
    try {
      data = JSON.parse(raw);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(data)) return [];
  const out = [];
  const seen = new Set();
  for (const item of data) {
    if (!item || typeof item !== 'object') continue;
    if (typeof item.key !== 'string' || !item.key) continue;
    if (typeof item.regionId !== 'string' || !item.regionId) continue;
    if (seen.has(item.key)) continue;
    seen.add(item.key);
    out.push({
      key: item.key,
      regionId: item.regionId,
      regionName: typeof item.regionName === 'string' ? item.regionName : item.regionId,
      scenarioId: typeof item.scenarioId === 'string' ? item.scenarioId : 'now',
      scenarioLabel: typeof item.scenarioLabel === 'string' ? item.scenarioLabel : '',
      week: typeof item.week === 'string' ? item.week : '',
      headline: typeof item.headline === 'string' ? item.headline : '',
      decisionName: typeof item.decisionName === 'string' ? item.decisionName : null,
      decisionEnv: typeof item.decisionEnv === 'string' ? item.decisionEnv : null,
      decisionRank: Number.isFinite(item.decisionRank) ? item.decisionRank : null,
      decisionCategory: typeof item.decisionCategory === 'string' ? item.decisionCategory : null,
      heldName: typeof item.heldName === 'string' ? item.heldName : null,
      heldVerdict: typeof item.heldVerdict === 'string' ? item.heldVerdict : null,
      weatherLine: typeof item.weatherLine === 'string' ? item.weatherLine : '',
      savedAt: typeof item.savedAt === 'string' ? item.savedAt : '',
    });
    if (out.length >= WV_MAX_SAVED) break;
  }
  return out;
}

/* ── HTML 조각 ─────────────────────────── */

function externalLink(href, label, { className = 'gr-origin', title = null, dataAttr = '' } = {}) {
  if (!href) return '';
  const t = title ? ` title="${escapeHtml(title)}"` : '';
  return `<a class="${className}"${dataAttr} href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer"${t}>${escapeHtml(label)}</a>`;
}

export function renderRegionTabsHtml({ regionId = WEATHER_DEFAULT_REGION } = {}) {
  return REGIONS.map((r) => {
    const on = r.id === regionId;
    return `<button type="button" class="wx-chip" role="tab" id="region-${escapeHtml(r.id)}" data-region="${escapeHtml(
      r.id,
    )}" aria-selected="${on ? 'true' : 'false'}" tabindex="${on ? '0' : '-1'}" title="${escapeHtml(
      `${r.full} · 위도 ${r.lat} · 경도 ${r.lng}`,
    )}"><span class="wx-chip-name">${escapeHtml(r.name)}</span><span class="wx-chip-sub">${escapeHtml(
      `${r.lat.toFixed(2)}, ${r.lng.toFixed(2)}`,
    )}</span></button>`;
  }).join('');
}

export function renderScenarioTabsHtml({ scenarioId = WEATHER_DEFAULT_SCENARIO } = {}) {
  return SCENARIOS.map((s) => {
    const on = s.id === scenarioId;
    return `<button type="button" class="wx-chip wx-chip--scenario" role="tab" id="scenario-${escapeHtml(
      s.id,
    )}" data-scenario="${escapeHtml(s.id)}" aria-selected="${on ? 'true' : 'false'}" tabindex="${on ? '0' : '-1'}" title="${escapeHtml(
      s.desc,
    )}"><span class="wx-chip-name">${escapeHtml(s.label)}</span></button>`;
  }).join('');
}

export function renderWeatherBadgeHtml(reading) {
  return `<span class="wx-mode-badge" data-mode="${escapeHtml(reading.mode)}">${escapeHtml(reading.modeLabel)}</span>`;
}

export function renderReadoutHtml(verdict) {
  if (!verdict?.ok) return '';
  const { region, reading, weather } = verdict;
  return `<div class="wx-readout-inner">
<p class="wx-readout-kicker"><span>${escapeHtml(region.name)} · ${escapeHtml(reading.scenarioLabel)}</span>${renderWeatherBadgeHtml(
    reading,
  )}</p>
<p class="wx-readout-line"><span class="wx-temp">${escapeHtml(reading.tempC.toFixed(1))}°C</span> <span class="wx-feels">체감 ${escapeHtml(
    reading.feelsC.toFixed(1),
  )}°C</span> <span class="dot" aria-hidden="true">·</span> <span>강수확률 ${escapeHtml(String(reading.precipProb))}%</span> <span class="dot" aria-hidden="true">·</span> <span>풍속 ${escapeHtml(
    reading.windMs.toFixed(1),
  )}m/s</span> <span class="dot" aria-hidden="true">·</span> <span>${escapeHtml(reading.condition)}</span></p>
<p class="wx-readout-verdict" data-level="${escapeHtml(weather.level)}"><b>${escapeHtml(weather.levelLabel)}</b> — ${escapeHtml(weather.summary)}</p>
<p class="wx-readout-stamp">${escapeHtml(reading.stampLine)}</p>
</div>`;
}

function envBadgeHtml(env) {
  return `<span class="wx-env wx-env--${escapeHtml(env)}">${escapeHtml(envLabel(env))}</span>`;
}

function stampHtml(verdict, kind) {
  return `<p class="wx-stamp wx-stamp--${escapeHtml(kind)}" data-stamp="${escapeHtml(kind)}"><span>${escapeHtml(
    verdict.text,
  )}</span></p>`;
}

function originLink(c, { inline = false } = {}) {
  if (!c?.entityUrl) return '';
  return externalLink(c.entityUrl, `↗ GenRank.com ${c.name} 원문`, {
    className: inline ? 'gr-origin gr-origin--inline' : 'gr-origin wx-origin-link',
    title: `${c.name} — GenRank.com 장소 원문 (${c.categoryLabel} ${c.rank}위 · ${c.scoreText}점)`,
    dataAttr: ' data-gr-link="entity"',
  });
}

function metaLineHtml(c) {
  return `<p class="wx-meta">${envBadgeHtml(c.env)} <span class="wx-cat">${escapeHtml(c.categoryShort)} <b>${escapeHtml(
    String(c.rank),
  )}위</b></span> <span class="dot" aria-hidden="true">·</span> <span class="wx-score">${escapeHtml(c.scoreText)}점</span> <span class="dot" aria-hidden="true">·</span> <span class="wx-delta">${escapeHtml(
    c.deltaLabel,
  )}</span> <span class="wx-pop">상대 인기 ${escapeHtml(c.popPct)}</span></p>`;
}

/** 오늘의 결정 1곳 카드 — 다음 행동 1개(지금 고! 길찾기)를 크게 강조한다. */
export function renderDecisionHtml(verdict, { saved = false } = {}) {
  if (!verdict?.ok || !verdict.decision) return '';
  const d = verdict.decision;
  const { region, reading } = verdict;
  return `<article class="wx-ticket wx-ticket--decision" id="decision-card" data-decision-slug="${escapeHtml(d.slug)}" data-decision-env="${escapeHtml(
    d.env,
  )}">
  <header class="wx-ticket-head">
    <p class="wx-ticket-kicker"><span>오늘의 결정 1곳</span><span class="dot" aria-hidden="true">·</span><span>${escapeHtml(
      region.name,
    )} ${escapeHtml(reading.scenarioLabel)}</span></p>
    <p class="wx-ticket-week">측정 주 <b>${escapeHtml(verdict.week ?? '-')}</b> · 출처: ${externalLink(
      d.editionUrl,
      'GenRank.com',
      { className: 'gr-origin gr-origin--source', dataAttr: ' data-gr-link="edition"' },
    )}</p>
  </header>
  ${stampHtml(d.verdict, 'go')}
  <p class="wx-crossline">${escapeHtml(verdict.crossLine)}</p>
  <h2 class="wx-name">${escapeHtml(d.name)}</h2>
  ${metaLineHtml(d)}
  <p class="wx-why">${escapeHtml(verdict.whyDecision)}</p>
  <p class="wx-origin">${originLink(d)}</p>
  <div class="wx-actions" role="group" aria-label="바로 할 일">
    <a class="wx-cta" id="btn-decision-go" data-action="go" href="${escapeHtml(
      d.directionsUrl ?? '#',
    )}" target="_blank" rel="noopener noreferrer" aria-label="${escapeHtml(d.name)} 길찾기 — 네이버지도 새 창">지금 고! 길찾기 →</a>
    <button type="button" class="wx-subbtn wx-subbtn--save${saved ? ' is-saved' : ''}" id="btn-decision-save" data-action="save" data-region="${escapeHtml(
      region.id,
    )}" data-scenario="${escapeHtml(reading.scenarioId)}" aria-pressed="${saved ? 'true' : 'false'}">${saved ? '저장됨' : '결정 저장'}</button>
    <button type="button" class="wx-subbtn wx-subbtn--share" id="btn-decision-share" data-action="share" data-region="${escapeHtml(
      region.id,
    )}" data-scenario="${escapeHtml(reading.scenarioId)}">결정 공유</button>
  </div>
  <p class="wx-next">다음 행동: <b>지금 고! 길찾기</b>로 지도를 열고, 저장·공유는 그 아래 보조 버튼입니다.</p>
</article>`;
}

/** 야외 1위 카드 + 대체 1곳 카드. */
export function renderCrossHtml(verdict) {
  if (!verdict?.ok) return '';
  const { held, alternate } = verdict;
  const parts = [];
  if (held) {
    const isGo = held.verdict.kind === 'go';
    const kind = held.verdict.kind === 'hold' ? 'hold' : held.verdict.kind === 'caution' ? 'caution' : 'go';
    parts.push(`<article class="wx-ticket wx-ticket--side wx-ticket--${escapeHtml(kind)}" data-role="held" data-held-slug="${escapeHtml(
      held.slug,
    )}" data-held-verdict="${escapeHtml(kind)}">
  <p class="wx-card-label">야외 1위 <span>${isGo ? '· 오늘은 지금 고! 가능' : '· 날씨가 막았습니다'}</span></p>
  ${stampHtml(held.verdict, kind)}
  <h3 class="wx-name wx-name--sm">${escapeHtml(held.name)}</h3>
  ${metaLineHtml(held)}
  <p class="wx-why">${escapeHtml(held.verdict.reason)}</p>
  <p class="wx-origin">${originLink(held)}</p>
  <p class="wx-side-action"><a class="wx-textlink" data-action="held-go" href="${escapeHtml(
    held.directionsUrl ?? '#',
  )}" target="_blank" rel="noopener noreferrer">그래도 ${escapeHtml(held.name)} 길찾기 열기 →</a></p>
</article>`);
  }
  if (alternate) {
    const kind = alternate.verdict.kind === 'hold' ? 'hold' : alternate.verdict.kind === 'caution' ? 'caution' : 'go';
    parts.push(`<article class="wx-ticket wx-ticket--side wx-ticket--alt" data-role="alternate" data-alt-slug="${escapeHtml(
      alternate.slug,
    )}">
  <p class="wx-card-label">대체 1곳 <span>· 오늘 안 되면 여기</span></p>
  ${stampHtml(alternate.verdict, kind)}
  <h3 class="wx-name wx-name--sm">${escapeHtml(alternate.name)}</h3>
  ${metaLineHtml(alternate)}
  <p class="wx-why">${escapeHtml(verdict.whyAlternate)}</p>
  <p class="wx-origin">${originLink(alternate)}</p>
  <p class="wx-side-action"><a class="wx-textlink" data-action="alt-go" href="${escapeHtml(
    alternate.directionsUrl ?? '#',
  )}" target="_blank" rel="noopener noreferrer">대체 ${escapeHtml(alternate.name)} 길찾기 열기 →</a></p>
</article>`);
  }
  return parts.join('\n');
}

/** 권역 후보 판독표 — 상위 10곳, 각 줄에 실내/야외/혼합 + 판정 + GenRank 원문 링크. */
export function renderBoardHtml(verdict) {
  if (!verdict?.ok) return '';
  const { region, board, counts, candidates } = verdict;
  const rows = board
    .map((c, i) => {
      const kind = c.verdict.kind === 'go' ? 'go' : c.verdict.kind === 'caution' ? 'caution' : 'hold';
      const isDec = verdict.decision?.slug === c.slug;
      const isAlt = verdict.alternate?.slug === c.slug;
      const isHeld = verdict.held?.slug === c.slug;
      const tags = [isDec ? '결정' : null, isAlt ? '대체' : null, isHeld && !isDec ? '야외 1위' : null].filter(Boolean).join(' · ');
      return `<li class="wx-row" data-verdict="${escapeHtml(kind)}" data-env="${escapeHtml(c.env)}" data-slug="${escapeHtml(c.slug)}">
  <span class="wx-row-no">${String(i + 1).padStart(2, '0')}</span>
  <span class="wx-row-body">
    <span class="wx-row-top"><span class="wx-row-verdict">${escapeHtml(c.verdict.code)} ${escapeHtml(c.verdict.short)}</span>${
      tags ? `<span class="wx-row-tag">${escapeHtml(tags)}</span>` : ''
    }<b class="wx-row-name">${escapeHtml(c.name)}</b>${envBadgeHtml(c.env)}</span>
    <span class="wx-row-meta">${escapeHtml(c.categoryShort)} ${escapeHtml(String(c.rank))}위 · ${escapeHtml(c.scoreText)}점 · ${escapeHtml(
      c.deltaLabel,
    )} · 상대 인기 ${escapeHtml(c.popPct)}</span>
  </span>
  ${originLink(c, { inline: true })}
</li>`;
    })
    .join('\n');
  const rest = candidates.length - board.length;
  return `<h2 class="side-title wx-board-title">${escapeHtml(region.name)} 후보 판독표 <span>${escapeHtml(String(counts.total))}곳 중 상대 인기 상위 ${escapeHtml(
    String(board.length),
  )}곳${rest > 0 ? ` · 나머지 ${escapeHtml(String(rest))}곳은 판독에는 포함, 표에는 생략` : ''}</span></h2>
<p class="wx-board-legend">실내 ${counts.indoor} · 야외 ${counts.outdoor} · 혼합 ${counts.mixed} — <b>◎ 지금 고! ${counts.go}</b> · <b>△ 주의 ${counts.caution}</b> · <b>✗ 보류 ${counts.hold}</b></p>
<ol class="wx-board-list" id="wx-board-list">${rows}</ol>`;
}

/** 판독 공식·날씨 기준 — 숫자 그대로 공개. */
export function renderRulesHtml(verdict) {
  const t = WEATHER_THRESHOLDS;
  return `<ol class="rules-list">
  <li><b>상대 인기</b> — <code>score ÷ 그 카테고리 1위 score</code>(0~1). 카테고리마다 점수 스케일이 달라(문화 1위 204.5 vs 쇼핑 1위 98.9) 이 값으로 후보를 비교합니다. 여러 카테고리에 오른 장소는 상대 인기가 가장 높은 한 줄을 씁니다.</li>
  <li><b>날씨 보류(✗) 신호</b> — 비·눈(강수확률 ≥ ${t.precipProb}% 또는 비·눈 코드) · 한파(체감 ≤ ${t.feelsCold}°C) · 폭염(체감 ≥ ${t.feelsHot}°C) · 강풍(풍속 ≥ ${t.windStrong}m/s).</li>
  <li><b>날씨 주의(△) 신호</b> — 추위(체감 ≤ ${t.feelsChilly}°C) · 더위(체감 ≥ ${t.feelsWarm}°C) · 바람(풍속 ≥ ${t.windBreezy}m/s) · 강수 가능성(≥ 30%).</li>
  <li><b>장소 속성</b> — 실내는 언제나 <b>지금 고!(◎)</b>. 야외는 날씨 보류 신호가 있으면 <b>보류(✗)</b>, 주의 신호만 있으면 <b>주의(△)</b>, 아니면 <b>지금 고!(◎)</b>. 혼합은 날씨가 좋으면 ◎, 아니면 △(일부만 실내).</li>
  <li><b>오늘의 결정 1곳</b> — 날씨가 좋으면(◎) 상대 인기 1위 야외 명소, 아니면 상대 인기 1위 실내 명소. <b>대체 1곳</b>은 날씨가 좋으면 실내 1위, 아니면 다음 실내(없으면 혼합) 후보.</li>
</ol>`;
}

/** 데이터 출처·근거 상세 — 화면 안 섹션. */
export function renderEvidenceHtml(verdict, { weatherSnapshot = null, placeEnvData = null, prefix = './' } = {}) {
  if (!verdict?.ok) return '';
  const { region, reading, week, meta } = verdict;
  const cls = classificationCounts(placeEnvData);
  const snapMeta = weatherSnapshot?.meta ?? {};
  const regionSnap = weatherSnapshot?.regions?.[region.id] ?? null;
  const sample = regionSnap?.raw?.current
    ? JSON.stringify(
        {
          latitude: regionSnap.raw.latitude,
          longitude: regionSnap.raw.longitude,
          current: regionSnap.raw.current,
        },
        null,
        2,
      )
    : regionSnap?.current
      ? JSON.stringify({ current: regionSnap.current }, null, 2)
      : '{}';
  const envRows = ENV_CRITERIA.map(
    (c) => `<div><dt>${escapeHtml(c.label)}</dt><dd>${escapeHtml(c.text)}</dd></div>`,
  ).join('');
  return `<h2 class="side-title">데이터 출처·근거 <span>숫자는 어디서 왔나</span></h2>
<dl class="week-data wx-evidence-list">
  <div><dt>GenRank.com 순위</dt><dd>측정 주 <b>${escapeHtml(week ?? '-')}</b> (${escapeHtml(meta.weekStart ?? '-')} ~, 이전 주 ${escapeHtml(
    meta.previousWeek ?? '-',
  )}) · 방법론 ${escapeHtml(meta.methodologyVersion ?? '-')} · 수집 ${escapeHtml(meta.collectedAt ?? '-')} (${escapeHtml(
    meta.collectedAtTime ?? '-',
  )})</dd></div>
  <div><dt>GenRank 쓴 필드</dt><dd><code>rank</code> · <code>score</code> · <code>previousRank</code> · <code>name</code> · <code>slug</code> — <code>GET https://www.genrank.com/api/v2/categories/{categoryKey}/rankings?language=ko&amp;limit=50</code> (5개 카테고리 × 50곳 = 250행)</dd></div>
  <div><dt>Open-Meteo 호출</dt><dd><code>GET https://api.open-meteo.com/v1/forecast?latitude=${escapeHtml(String(region.lat))}&amp;longitude=${escapeHtml(
    String(region.lng),
  )}&amp;current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m,relative_humidity_2m,precipitation,cloud_cover&amp;hourly=temperature_2m,apparent_temperature,precipitation_probability,weather_code,wind_speed_10m&amp;daily=…&amp;timezone=Asia/Seoul&amp;forecast_days=3&amp;wind_speed_unit=ms</code> — API 키 없음 · CORS 허용</dd></div>
  <div><dt>GenRank.com 원문</dt><dd>${externalLink(verdict.decision?.editionUrl, `${verdict.decision?.categoryLabel ?? ''} ${verdict.week ?? ''} 에디션`, {
    className: 'gr-origin gr-origin--edition',
    dataAttr: ' data-gr-link="edition"',
  })} · ${externalLink(verdict.decision?.categoryUrl, `${verdict.decision?.categoryLabel ?? ''} 카테고리`, {
    className: 'gr-origin gr-origin--category',
    dataAttr: ' data-gr-link="category"',
  })} · ${externalLink(verdict.decision?.entityUrl, `${verdict.decision?.name ?? ''} 장소 원문`, {
    className: 'gr-origin gr-origin--entity',
    dataAttr: ' data-gr-link="entity"',
  })}</dd></div>
  <div><dt>지금 표시 중인 기상</dt><dd>${escapeHtml(reading.sourceLabel)} · ${escapeHtml(reading.stampLine)}${
    reading.mode === 'snapshot' && snapMeta.fetchedAt ? ` · 스냅샷 수집 기준 시각 ${escapeHtml(formatKstStamp(snapMeta.fetchedAt))} KST` : ''
  }</dd></div>
  <div><dt>장소 속성 분류</dt><dd>전체 ${cls.total}개 중 실내 ${cls.env.indoor} · 야외 ${cls.env.outdoor} · 혼합 ${cls.env.mixed} — 사람이 직접 읽고 붙인 수동 분류(추정)이며 GenRank.com이 제공하는 값이 아닙니다. 이 권역(${escapeHtml(
    region.full,
  )}) 후보 ${verdict.counts.total}곳.</dd></div>
  <div><dt>배포 스냅샷 원본</dt><dd><a href="${escapeHtml(prefix)}data/weather-snapshot.json">data/weather-snapshot.json</a> · <a href="${escapeHtml(prefix)}data/place-env.json">data/place-env.json</a> · <a href="${escapeHtml(prefix)}data/genrank-snapshot.json">data/genrank-snapshot.json</a></dd></div>
  <div><dt>권역 매핑</dt><dd>${escapeHtml(REGION_NOTE)}</dd></div>
</dl>
<dl class="wx-criteria">${envRows}</dl>
<details class="wx-raw" id="wx-raw-sample"><summary>Open-Meteo 실제 응답 샘플 보기 (${escapeHtml(region.name)} · ${escapeHtml(
    String(regionSnap?.current?.time ?? regionSnap?.raw?.current?.time ?? '-'),
  )} 관측)</summary><pre>${escapeHtml(sample)}</pre></details>
<p class="wx-evidence-links"><a href="${escapeHtml(prefix)}evidence/">데이터 출처·근거 상세 페이지에서 전부 보기</a> · <a href="${escapeHtml(prefix)}weather/${escapeHtml(
    region.id,
  )}/${escapeHtml(reading.scenarioId)}/">이 조합의 정적 판독 페이지</a></p>`;
}

export function renderOtherPagesHtml(verdict) {
  const region = verdict.region;
  const links = [];
  for (const r of REGIONS) {
    for (const s of SCENARIOS) {
      if (r.id === region.id && s.id === verdict.scenario.id) continue;
      links.push(
        `<li><a href="./weather/${escapeHtml(r.id)}/${escapeHtml(s.id)}/"><b>${escapeHtml(r.name)}</b> — ${escapeHtml(s.label)} 정적 판독</a></li>`,
      );
    }
  }
  links.push(
    `<li><a href="./weather/${escapeHtml(region.id)}/now/"><b>${escapeHtml(region.name)} · 지금 실시간</b> — 정적 판독 페이지</a></li>`,
  );
  links.push('<li><a href="./verdict/travel/"><b>이전 호 v7: 과대평가 경보 vs 숨은 찐</b> — 카테고리별 순위 변동 판독</a></li>');
  links.push('<li><a href="./findings/"><b>이전 호: 데이터 발견</b> — 시간 도둑 영수증·맹점 지수·발견 4건</a></li>');
  links.push('<li><a href="./compare/sangdo/family-young/"><b>이전 호: 상도동 코스 비교</b> — 이동 시간 추정 기반 비교 페이지</a></li>');
  return links.join('\n');
}

export function renderSavedWeatherHtml(savedList, { currentWeek = null } = {}) {
  const list = Array.isArray(savedList) ? savedList : [];
  if (list.length === 0) return '';
  const rows = list
    .map((s) => {
      const stale = currentWeek && s.week && s.week !== currentWeek;
      return `<li class="saved-item" data-key="${escapeHtml(s.key)}">
  <div class="saved-main">
    <p class="saved-label">${escapeHtml(s.regionName)} · ${escapeHtml(s.scenarioLabel)}${stale ? ` <span class="saved-stale">측정 주 ${escapeHtml(s.week)} 저장</span>` : ''}</p>
    <p class="saved-movers">${s.decisionName ? `${escapeHtml(s.decisionName)} 지금 고!(◎${s.decisionEnv ? ` · ${escapeHtml(envLabel(s.decisionEnv))}` : ''})` : escapeHtml(
      s.headline ?? '',
    )}${s.heldName ? ` / 야외 1위 ${escapeHtml(s.heldName)} ${escapeHtml(s.heldVerdict ?? '')}` : ''}</p>
    <p class="saved-weather">${escapeHtml(s.weatherLine ?? '')}</p>
  </div>
  <div class="saved-actions">
    <button type="button" class="saved-resume" data-action="resume" data-region="${escapeHtml(s.regionId)}" data-scenario="${escapeHtml(
      s.scenarioId,
    )}">다시 보기</button>
    <button type="button" class="saved-remove" data-action="remove" data-key="${escapeHtml(s.key)}">삭제</button>
  </div>
</li>`;
    })
    .join('');
  return `<h2 class="saved-title">저장한 결정 <span>${list.length}건</span></h2><ul class="saved-list" id="saved-decisions-list">${rows}</ul>`;
}

/** 정적 판독 페이지 한 장(지역×시나리오)의 본문 HTML. */
export function renderStaticVerdictHtml(verdict, { weatherSnapshot = null, placeEnvData = null, prefix = '../../../' } = {}) {
  if (!verdict?.ok) return '';
  return `<div class="v7-page v8-page v8-embed">
  <div class="wx-embed-readout">${renderReadoutHtml(verdict)}</div>
  <div class="wx-embed-decision">${renderDecisionHtml(verdict)}</div>
  <div class="wx-embed-cross">${renderCrossHtml(verdict)}</div>
  <div class="wx-embed-board">${renderBoardHtml(verdict)}</div>
  <div class="ssg-block">${renderRulesHtml(verdict)}</div>
  <div class="ssg-block">${renderEvidenceHtml(verdict, { weatherSnapshot, placeEnvData, prefix })}</div>
</div>`;
}

export default {
  WV_VERSION,
  buildCandidatePool,
  buildWeatherVerdict,
  weatherShareText,
  renderReadoutHtml,
  renderDecisionHtml,
  renderCrossHtml,
  renderBoardHtml,
  renderRulesHtml,
  renderEvidenceHtml,
};
