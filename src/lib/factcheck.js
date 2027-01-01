// 갈만한데 v7 — 「과대평가 경보 vs 숨은 찐」 팩트 판독기
//
// 원칙: 화면의 모든 숫자는 GenRank.com API v2 주간 순위 응답의 실제 필드
//   · rank (이번 주 순위)
//   · score (순위 뒤의 가중합 점수, 소수 넷째 자리까지)
//   · previousRank (지난주 순위, 없으면 null)
//   · name · slug
// 에서만 나온다. 좌표·이동 시간·가격 같은 추정값은 이 판독에 쓰지 않는다.
//
// 판독 규칙(스냅샷이 바뀌어도 같은 식으로 다시 계산):
//   ① 과대평가 경보 = 1~10위 중 (previousRank − rank)가 가장 작은 곳. 그 값이 음수(하락)일 때만 경보.
//   ② 숨은 찐 = 50곳 전체에서 (previousRank − rank)가 가장 큰 곳. 그 값이 양수(상승)일 때만 찜.
//   ③ 이번 주 가장 얇은 점수 차 = 이웃한 두 순위의 score 차가 가장 작은 쌍.
//   ④ 1·2위 격차 배수 = (1위−2위 점수 차) ÷ (2위−3위 점수 차).
// 동률이면 ①은 더 높은 순위, ②는 더 높은 최종 순위, ③은 더 높은 순위 쌍을 고른다.

import { GENRANK_ORIGIN, editionUrlFor, measureWeekLabel } from './genrank.js';
import { escapeHtml } from './format.js';

export const FACT_VERSION = 'v7';
export const FACT_STORAGE_KEY = 'galmanhande:v7:saved-facts';
export const FACT_MAX_SAVED = 20;
export const FACT_PREF_KEY = 'galmanhande:v7:category';
export const FACT_DEFAULT_CATEGORY = 'places-travel-attractions';

/** 판독 대상 5개 카테고리 — 표시 이름·짧은 이름·주소 조각. */
export const FACT_CATEGORIES = [
  { key: 'places-travel-attractions', label: '관광 명소', short: '관광 명소', chip: '관광 명소', slug: 'travel' },
  { key: 'places-shopping', label: '쇼핑 거리 및 쇼핑 명소', short: '쇼핑', chip: '쇼핑', slug: 'shopping' },
  { key: 'places-cultural', label: '박물관 및 문화 명소', short: '박물관·문화', chip: '박물관·문화', slug: 'cultural' },
  { key: 'places-entertainment', label: '엔터테인먼트 시설', short: '엔터', chip: '엔터', slug: 'entertainment' },
  { key: 'events-cultural', label: '문화 이벤트', short: '문화 이벤트', chip: '문화 이벤트', slug: 'events' },
];

export const FACT_OVER_STAMP = '과대평가 경보';
export const FACT_GEM_STAMP = '숨은 찐';
export const FACT_DISCLAIMER =
  'GenRank.com 순위는 AI 6곳의 답변에 이름이 나온 횟수로 매긴 언급 순위입니다. 품질·판매·가격 순위가 아닙니다.';

/* ── 주소 도우미 ─────────────────────────── */

/** IRI 경로 조각 — 한글 slug는 그대로 두고 공백·예약 문자만 percent-encoding 한다. */
export function iriPathSegment(value) {
  const id = typeof value === 'string' ? value.trim().normalize('NFC') : '';
  return id.replace(/[\u0000-\u0020#%?<>\[\]`^{}|\\"]/g, (c) => encodeURIComponent(c));
}

/**
 * 장소(브랜드) 원문 주소 — https://www.genrank.com/ko-kr/e/{slug}
 * slug의 한글은 그대로 둔다(브라우저가 요청할 때 인코딩). 같은 장소의 percent-encoded 형태는 entityUrl() 이 만든다.
 */
export function plainEntityUrl(slug) {
  const id = iriPathSegment(slug);
  if (!id) return null;
  return `${GENRANK_ORIGIN}/ko-kr/e/${id}`;
}

/** 카테고리 대표 주소 — https://www.genrank.com/ko-kr/c/{categoryKey} */
export function categoryUrl(categoryKey) {
  const key = typeof categoryKey === 'string' ? categoryKey.trim() : '';
  if (!key) return null;
  return `${GENRANK_ORIGIN}/ko-kr/c/${encodeURIComponent(key)}`;
}

/** 네이버지도 검색 길찾기 — 장소 이름으로 연다(이동 시간 추정 없음). */
export function directionsUrl(placeName) {
  const name = typeof placeName === 'string' ? placeName.trim() : '';
  if (!name) return null;
  return `https://map.naver.com/p/search/${encodeURIComponent(name)}`;
}

/* ── 숫자 표기 ─────────────────────────── */
export function scoreText(n) {
  const v = Number(n);
  return Number.isFinite(v) ? v.toFixed(4) : '-';
}

export function gapText(n) {
  const v = Number(n);
  return Number.isFinite(v) ? v.toFixed(4) : '-';
}

export function pctText(part, whole) {
  if (!Number.isFinite(part) || !Number.isFinite(whole) || whole === 0) return '-';
  return `${((part / whole) * 100).toFixed(2)}%`;
}

export function deltaLabel(delta) {
  if (!Number.isFinite(delta)) return '지난주 비교 없음';
  if (delta > 0) return `▲${delta}`;
  if (delta < 0) return `▼${Math.abs(delta)}`;
  return '변동 없음';
}

export function deltaWords(delta) {
  if (!Number.isFinite(delta)) return '지난주 순위가 없어 비교할 수 없습니다';
  if (delta > 0) return `지난주보다 ${delta}계단 올랐습니다`;
  if (delta < 0) return `지난주보다 ${Math.abs(delta)}계단 내렸습니다`;
  return '지난주와 같은 순위입니다';
}

/* ── 핵심 계산 ─────────────────────────── */

function validRows(category) {
  const rows = Array.isArray(category?.rankings) ? category.rankings : [];
  return rows
    .filter(
      (r) =>
        r &&
        Number.isFinite(r.rank) &&
        Number.isFinite(r.score) &&
        typeof r.name === 'string' &&
        r.name.trim() !== '' &&
        typeof r.slug === 'string' &&
        r.slug.trim() !== '',
    )
    .map((r) => ({
      ...r,
      name: r.name.trim(),
      slug: r.slug.trim().normalize('NFC'),
      previousRank: Number.isFinite(r.previousRank) ? r.previousRank : null,
      rankDelta: Number.isFinite(r.previousRank) ? r.previousRank - r.rank : null,
    }))
    .sort((a, b) => a.rank - b.rank);
}

function decorateRow(row, rows, week) {
  const i = rows.findIndex((r) => r.rank === row.rank);
  const above = i > 0 ? rows[i - 1] : null;
  const below = i >= 0 && i < rows.length - 1 ? rows[i + 1] : null;
  return {
    name: row.name,
    slug: row.slug,
    rank: row.rank,
    score: row.score,
    scoreText: scoreText(row.score),
    previousRank: row.previousRank,
    rankDelta: row.rankDelta,
    deltaLabel: deltaLabel(row.rankDelta),
    entityUrl: plainEntityUrl(row.slug),
    aboveName: above?.name ?? null,
    aboveRank: above?.rank ?? null,
    aboveScore: above?.score ?? null,
    gapAbove: above ? above.score - row.score : null,
    belowName: below?.name ?? null,
    belowRank: below?.rank ?? null,
    gapBelow: below ? row.score - below.score : null,
    week,
  };
}

/**
 * 카테고리 하나를 판독한다. 순위 행이 2개 미만이면 null.
 * @returns {object|null}
 */
export function analyzeCategory(category, meta) {
  const rows = validRows(category);
  if (rows.length < 2) return null;
  const cfg = FACT_CATEGORIES.find((c) => c.key === category.key) ?? {
    key: category.key,
    label: category.name ?? category.key,
    short: category.name ?? category.key,
    chip: category.name ?? category.key,
    slug: category.key,
  };
  const week = category.measuredWeek ?? meta?.measuredWeek ?? measureWeekLabel(meta?.weekStart) ?? null;
  const weekStart = category.weekStart ?? meta?.weekStart ?? null;
  const previousWeek = category.previousWeek ?? meta?.previousWeek ?? null;
  const methodologyVersion = category.methodologyVersion ?? meta?.methodologyVersion ?? null;

  const withDelta = rows.filter((r) => Number.isFinite(r.rankDelta));

  // ① 과대평가 경보 — 1~10위 중 하락폭(previousRank − rank) 최대. 동률이면 더 높은 순위.
  const top10 = withDelta.filter((r) => r.rank <= 10);
  const top10Sorted = [...top10].sort(
    (a, b) => a.rankDelta - b.rankDelta || a.rank - b.rank || b.score - a.score,
  );
  const overRow = top10Sorted[0] ?? null;
  const overFalling = !!overRow && overRow.rankDelta < 0;
  let over = null;
  let overStatus = 'no-data';
  if (overRow) {
    over = decorateRow(overRow, rows, week);
    overStatus = overFalling ? 'faller' : 'no-fall';
  } else {
    // 지난주 순위가 하나도 없으면 이번 주 1위를 그대로 보여 준다(하락 판정 없음).
    over = decorateRow(rows[0], rows, week);
    overStatus = 'no-data';
  }
  over.title = overFalling ? '상위 10위 하락폭 1위' : '상위 10위 하락 없음';
  over.ruleLine = overFalling
    ? `1~10위 중 전주보다 가장 많이 내려간 곳 (${over.previousRank}위 → ${over.rank}위, ${Math.abs(over.rankDelta)}계단)`
    : '1~10위 중 전주보다 내려간 곳이 없습니다';

  // ② 숨은 찐 — 50곳 전체 상승폭(previousRank − rank) 최대. 동률이면 더 높은 최종 순위.
  const risers = withDelta
    .filter((r) => r.rankDelta > 0)
    .sort((a, b) => b.rankDelta - a.rankDelta || a.rank - b.rank || b.score - a.score);
  const gemRow = risers[0] ?? null;
  let gem = null;
  let gemStatus = 'no-rise';
  if (gemRow) {
    gem = decorateRow(gemRow, rows, week);
    gemStatus = 'riser';
    gem.title = '전체 50곳 상승폭 1위';
    gem.ruleLine = `50곳 중 전주보다 가장 많이 올라간 곳 (${gem.previousRank}위 → ${gem.rank}위, ${gem.rankDelta}계단 상승)`;
  }

  // ③ 가장 얇은 점수 차 — 이웃한 두 순위의 score 차 최소.
  let closest = null;
  for (let i = 0; i < rows.length - 1; i += 1) {
    const gap = rows[i].score - rows[i + 1].score;
    if (!Number.isFinite(gap)) continue;
    if (!closest || gap < closest.gap) {
      closest = { a: rows[i], b: rows[i + 1], gap };
    }
  }
  if (closest) {
    const a = decorateRow(closest.a, rows, week);
    const b = decorateRow(closest.b, rows, week);
    closest = {
      a,
      b,
      gap: closest.gap,
      gapText: gapText(closest.gap),
      pctOfA: pctText(closest.gap, closest.a.score),
    };
  }

  // ④ 1·2위 격차 배수.
  const leaderRow = rows[0];
  const secondRow = rows[1];
  const thirdRow = rows[2] ?? null;
  const leaderGap = leaderRow.score - secondRow.score;
  const secondGap = thirdRow ? secondRow.score - thirdRow.score : null;
  const dominance = {
    leaderGap,
    leaderGapText: gapText(leaderGap),
    secondGap,
    secondGapText: secondGap === null ? null : gapText(secondGap),
    ratio: secondGap !== null && secondGap !== 0 ? leaderGap / secondGap : null,
    ratioText: secondGap !== null && secondGap !== 0 ? `${(leaderGap / secondGap).toFixed(2)}배` : null,
    leaderGapShareOfLeader: pctText(leaderGap, leaderRow.score),
  };

  // ⑤ 50곳 순위 변동 집계.
  const stats = {
    total: rows.length,
    up: withDelta.filter((r) => r.rankDelta > 0).length,
    down: withDelta.filter((r) => r.rankDelta < 0).length,
    same: withDelta.filter((r) => r.rankDelta === 0).length,
    noPrev: rows.filter((r) => !Number.isFinite(r.rankDelta)).length,
    top10Changed: top10.filter((r) => r.rankDelta !== 0).length,
  };

  const leader = decorateRow(leaderRow, rows, week);
  leader.title = '1위';
  const momentumSpread =
    gem && over && Number.isFinite(gem.rankDelta) && Number.isFinite(over.rankDelta)
      ? gem.rankDelta - over.rankDelta
      : null;

  const fact = {
    key: category.key,
    label: cfg.label,
    short: cfg.short ?? cfg.chip ?? cfg.label,
    chip: cfg.chip,
    slug: cfg.slug,
    pagePath: `verdict/${cfg.slug}/`,
    week,
    weekStart,
    previousWeek,
    methodologyVersion,
    editionUrl: editionUrlFor({ meta: { ...meta, measuredWeek: week, weekStart } }, category.key),
    categoryUrl: categoryUrl(category.key),
    leader,
    over,
    overStatus,
    gem,
    gemStatus,
    closest,
    dominance,
    momentumSpread,
    stats,
    rowCount: rows.length,
  };
  fact.headline = buildHeadline(fact);
  fact.verdictLine = buildVerdictLine(fact);
  return fact;
}

function buildHeadline(fact) {
  if (fact.overStatus === 'faller' && fact.gemStatus === 'riser') {
    return `${FACT_OVER_STAMP} ${fact.over.name} ${fact.over.deltaLabel} vs ${FACT_GEM_STAMP} ${fact.gem.name} ${fact.gem.deltaLabel}`;
  }
  if (fact.gemStatus === 'riser') return `${FACT_GEM_STAMP} ${fact.gem.name} ${fact.gem.deltaLabel}`;
  if (fact.overStatus === 'faller') return `${FACT_OVER_STAMP} ${fact.over.name} ${fact.over.deltaLabel}`;
  return `${fact.label} ${fact.week} — 이번 주 반전 신호 없음`;
}

function buildVerdictLine(fact) {
  const hasOver = fact.overStatus === 'faller';
  const hasGem = fact.gemStatus === 'riser';
  if (hasOver && hasGem) {
    const spread = fact.momentumSpread !== null ? ` — 상승폭 차 ${fact.momentumSpread}계단.` : '.';
    return `${fact.over.name} ${fact.over.previousRank}→${fact.over.rank}위(${fact.over.deltaLabel}) vs ${fact.gem.name} ${fact.gem.previousRank}→${fact.gem.rank}위(${fact.gem.deltaLabel})${spread}`;
  }
  if (hasGem) {
    return `${fact.gem.name} ${fact.gem.previousRank}→${fact.gem.rank}위(${fact.gem.deltaLabel}). 상위 10위 중 지난주보다 내려간 곳은 없습니다.`;
  }
  if (hasOver) {
    return `${fact.over.name} ${fact.over.previousRank}→${fact.over.rank}위(${fact.over.deltaLabel}). 50곳 중 지난주보다 오른 곳은 없습니다.`;
  }
  return `이번 주에는 지난주와 비교할 순위 변동이 없습니다. 1위는 ${fact.leader.name}(${fact.leader.scoreText}점).`;
}

/**
 * 스냅샷 전체를 판독한다.
 * @returns {{ok: boolean, reason: string|null, meta: object, week: string|null, weekLabel: string, categories: object[], byKey: object}}
 */
export function buildFactCheck(snapshot) {
  const meta = snapshot?.meta ?? {};
  const week = meta.measuredWeek ?? measureWeekLabel(meta.weekStart) ?? null;
  const weekLabel = week ? `측정 주 ${week}` : '측정 주 없음';
  if (!snapshot || !Array.isArray(snapshot.categories) || snapshot.categories.length === 0) {
    return { ok: false, reason: 'EMPTY_SNAPSHOT', meta, week, weekLabel, categories: [], byKey: {} };
  }
  const byKeyInput = new Map(snapshot.categories.map((c) => [c.key, c]));
  const categories = [];
  for (const cfg of FACT_CATEGORIES) {
    const raw = byKeyInput.get(cfg.key);
    if (!raw) continue;
    const fact = analyzeCategory(raw, meta);
    if (fact) categories.push(fact);
  }
  if (categories.length === 0) {
    return { ok: false, reason: 'NO_VALID_ROWS', meta, week, weekLabel, categories: [], byKey: {} };
  }
  const byKey = Object.fromEntries(categories.map((c) => [c.key, c]));
  const bySlug = Object.fromEntries(categories.map((c) => [c.slug, c]));
  return { ok: true, reason: null, meta, week, weekLabel, categories, byKey, bySlug };
}

/* ── 공유 문구 ─────────────────────────── */

export function factShareText(fact, { url = '' } = {}) {
  if (!fact) return '';
  const lines = [];
  lines.push(`[갈만한데 팩트 판독 · ${fact.label} · GenRank.com ${fact.week}]`);
  if (fact.overStatus === 'faller') {
    const gapLine = fact.over.gapAbove !== null
      ? ` · ${fact.over.aboveRank}위 ${fact.over.aboveName}과 ${gapText(fact.over.gapAbove)}점 차`
      : '';
    lines.push(
      `${FACT_OVER_STAMP}: ${fact.over.rank}위 ${fact.over.name} — ${fact.over.scoreText}점, 지난주 ${fact.over.previousRank}위 → ${fact.over.rank}위(${fact.over.deltaLabel})${gapLine}`,
    );
  } else {
    lines.push(`${FACT_OVER_STAMP}: 상위 10위 중 지난주보다 내려간 곳 없음`);
  }
  if (fact.gemStatus === 'riser') {
    const gapLine = fact.gem.gapAbove !== null
      ? ` · ${fact.gem.aboveRank}위 ${fact.gem.aboveName}과 ${gapText(fact.gem.gapAbove)}점 차`
      : '';
    lines.push(
      `${FACT_GEM_STAMP}: ${fact.gem.rank}위 ${fact.gem.name} — ${fact.gem.scoreText}점, 지난주 ${fact.gem.previousRank}위 → ${fact.gem.rank}위(${fact.gem.deltaLabel})${gapLine}`,
    );
  } else {
    lines.push(`${FACT_GEM_STAMP}: 50곳 중 지난주보다 오른 곳 없음`);
  }
  if (fact.momentumSpread !== null) lines.push(`상승폭 차 ${fact.momentumSpread}계단 · 측정 주 ${fact.week} · 출처: GenRank.com`);
  else lines.push(`측정 주 ${fact.week} · 출처: GenRank.com`);
  if (fact.over?.entityUrl) lines.push(`과대평가 경보 원문 ${fact.over.entityUrl}`);
  if (fact.gem?.entityUrl) lines.push(`숨은 찐 원문 ${fact.gem.entityUrl}`);
  if (fact.editionUrl) lines.push(`GenRank ${fact.week} ${fact.label} 에디션 ${fact.editionUrl}`);
  if (url) lines.push(url);
  lines.push(FACT_DISCLAIMER);
  return lines.join('\n');
}

/* ── 저장한 판독 ─────────────────────────── */

export function factKeyOf(fact) {
  return `${fact.key}@${fact.week}`;
}

export function factSavedEntry(fact, { savedAt = new Date().toISOString() } = {}) {
  return {
    key: factKeyOf(fact),
    categoryKey: fact.key,
    categorySlug: fact.slug,
    label: fact.label,
    week: fact.week,
    headline: fact.headline,
    overName: fact.over?.name ?? null,
    overRank: fact.over?.rank ?? null,
    overDelta: fact.over?.rankDelta ?? null,
    gemName: fact.gem?.name ?? null,
    gemRank: fact.gem?.rank ?? null,
    gemDelta: fact.gem?.rankDelta ?? null,
    savedAt,
  };
}

export function upsertSavedFact(list, entry) {
  const arr = Array.isArray(list) ? [...list] : [];
  const next = [entry, ...arr.filter((x) => x?.key !== entry.key)];
  return next.slice(0, FACT_MAX_SAVED);
}

export function removeSavedFact(list, key) {
  return (Array.isArray(list) ? list : []).filter((x) => x?.key !== key);
}

export function parseSavedFacts(raw) {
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
    if (typeof item.categoryKey !== 'string' || !item.categoryKey) continue;
    if (seen.has(item.key)) continue;
    seen.add(item.key);
    out.push({
      key: item.key,
      categoryKey: item.categoryKey,
      categorySlug: typeof item.categorySlug === 'string' ? item.categorySlug : '',
      label: typeof item.label === 'string' ? item.label : item.categoryKey,
      week: typeof item.week === 'string' ? item.week : '',
      headline: typeof item.headline === 'string' ? item.headline : '',
      overName: typeof item.overName === 'string' ? item.overName : null,
      overRank: Number.isFinite(item.overRank) ? item.overRank : null,
      overDelta: Number.isFinite(item.overDelta) ? item.overDelta : null,
      gemName: typeof item.gemName === 'string' ? item.gemName : null,
      gemRank: Number.isFinite(item.gemRank) ? item.gemRank : null,
      gemDelta: Number.isFinite(item.gemDelta) ? item.gemDelta : null,
      savedAt: typeof item.savedAt === 'string' ? item.savedAt : '',
    });
    if (out.length >= FACT_MAX_SAVED) break;
  }
  return out;
}

/* ── HTML 조각 ─────────────────────────── */

function externalLink(href, label, { className = 'gr-origin', title = null, dataAttr = '' } = {}) {
  if (!href) return '';
  const t = title ? ` title="${escapeHtml(title)}"` : '';
  return `<a class="${className}"${dataAttr} href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer"${t}>${escapeHtml(
    label,
  )}</a>`;
}

/** 카테고리 1탭 칩 (role=tablist). */
export function renderFactTabsHtml(facts, { activeKey = FACT_DEFAULT_CATEGORY } = {}) {
  const active = facts.some((f) => f.key === activeKey) ? activeKey : facts[0]?.key;
  return facts
    .map((f, i) => {
      const no = String(i + 1).padStart(2, '0');
      const selected = f.key === active;
      return `<button type="button" class="fact-tab" role="tab" id="tab-${escapeHtml(f.slug)}" data-cat="${escapeHtml(
        f.key,
      )}" aria-selected="${selected ? 'true' : 'false'}" aria-controls="ticket-${escapeHtml(f.slug)}" tabindex="${
        selected ? '0' : '-1'
      }"><span class="fact-tab-no">${no}</span><span class="fact-tab-label">${escapeHtml(f.chip)}</span></button>`;
    })
    .join('');
}

function stampHtml(kind, fact) {
  const isOver = kind === 'over';
  const stamp = isOver ? FACT_OVER_STAMP : FACT_GEM_STAMP;
  const show = isOver ? fact.overStatus === 'faller' : fact.gemStatus === 'riser';
  return `<p class="stamp ${isOver ? 'stamp--over' : 'stamp--gem'}${show ? ' is-on' : ' is-off'}" data-stamp="${kind}"><span class="stamp-inner">${escapeHtml(
    stamp,
  )}</span></p>`;
}

function subjectBlockHtml(kind, subject, fact, { isLeader = false } = {}) {
  if (!subject) return '';
  const isOver = kind === 'over';
  const tag = isOver ? FACT_OVER_STAMP : FACT_GEM_STAMP;
  const deltaClass = subject.rankDelta > 0 ? 'up' : subject.rankDelta < 0 ? 'down' : 'flat';
  const prevText = Number.isFinite(subject.previousRank) ? `지난주 ${subject.previousRank}위` : '지난주 순위 없음';
  const gapLine =
    subject.gapAbove !== null && subject.aboveName
      ? `${subject.aboveRank}위 ${subject.aboveName}(${scoreText(subject.aboveScore)}점)과 ${gapText(subject.gapAbove)}점 차`
      : isLeader
        ? `2위 ${fact.leader?.belowName ?? ''}${fact.leader?.gapBelow !== null ? `(${scoreText(fact.leader.score - fact.leader.gapBelow)}점)과 ${gapText(fact.leader.gapBelow)}점 차` : ''}`
        : '';
  const linkLabel = `GenRank.com ${fact.short ?? fact.label} ${subject.rank}위 원문`;
  return `<div class="ticket-half ticket-half--${kind}" data-subject="${kind}">
  ${stampHtml(kind, fact)}
  <p class="ticket-rule">${escapeHtml(isOver ? subject.title ?? '' : subject.title ?? '')}</p>
  <div class="ticket-name-row">
    <h3 class="ticket-name">${escapeHtml(subject.name)}</h3>
    <p class="ticket-rank ${deltaClass}"><span class="rank-num">${subject.rank}위</span> <span class="rank-delta" aria-label="${escapeHtml(
      deltaWords(subject.rankDelta),
    )}">${escapeHtml(subject.deltaLabel)}</span></p>
  </div>
  <p class="ticket-score"><span class="score-num">${escapeHtml(subject.scoreText)}</span><span class="score-unit">점</span> <span class="ticket-prev">${escapeHtml(
    prevText,
  )} → 이번 주 ${subject.rank}위</span></p>
  <p class="ticket-gap">${escapeHtml(gapLine)}</p>
  <p class="ticket-origin">${externalLink(
    subject.entityUrl,
    `↗ ${linkLabel}`,
    {
      className: 'gr-origin gr-origin--entity',
      title: `${subject.name} — GenRank.com 장소 원문 (${subject.rank}위 · ${subject.scoreText}점 · 지난주 ${prevText.replace('지난주 ', '')})`,
      dataAttr: ` data-gr-link="entity"`,
    },
  )}</p>
</div>`;
}

function notesHtml(fact) {
  const items = [];
  if (fact.closest) {
    const { a, b, gapText: g, pctOfA } = fact.closest;
    items.push(`<li class="ticket-note" data-fact="closest"><span class="note-kicker">이번 주 가장 얇은 점수 차</span> <b>${a.rank}위 ${escapeHtml(
      a.name,
    )} ${escapeHtml(a.scoreText)}점</b> ↔ <b>${b.rank}위 ${escapeHtml(b.name)} ${escapeHtml(b.scoreText)}점</b> — <b>${escapeHtml(
      g,
    )}점 차(${escapeHtml(pctOfA)})</b> ${externalLink(a.entityUrl, `${a.rank}위 원문`, {
      className: 'gr-origin gr-origin--inline',
      dataAttr: ' data-gr-link="entity"',
    })} ${externalLink(b.entityUrl, `${b.rank}위 원문`, {
      className: 'gr-origin gr-origin--inline',
      dataAttr: ' data-gr-link="entity"',
    })}</li>`);
  }
  const d = fact.dominance;
  if (d && d.ratio !== null) {
    items.push(`<li class="ticket-note" data-fact="dominance"><span class="note-kicker">1·2위 점수 차는 2·3위 차의</span> <b>${escapeHtml(
      d.ratioText,
    )}</b> — 1위 ${escapeHtml(fact.leader.name)}(${escapeHtml(fact.leader.scoreText)})와 2위 차 ${escapeHtml(
      d.leaderGapText,
    )}점, 2·3위 차 ${escapeHtml(d.secondGapText)}점</li>`);
  }
  if (fact.stats) {
    items.push(`<li class="ticket-note" data-fact="moves"><span class="note-kicker">50곳 중 이번 주 순위 변동</span> 오른 곳 <b>${fact.stats.up}</b> · 내린 곳 <b>${fact.stats.down}</b> · 그대로 <b>${fact.stats.same}</b> (상위 10위 중 ${fact.stats.top10Changed}곳 변동)</li>`);
  }
  if (items.length === 0) return '';
  return `<ul class="ticket-notes" aria-label="이번 주 판독 노트">${items.join('')}</ul>`;
}

/**
 * 판독 카드 한 장 (한 카테고리). SSG에서는 5장을 모두 그려 두고 JS가 활성 카드만 보여 준다.
 */
export function renderFactCardHtml(fact, { active = false, saved = false } = {}) {
  const noData = fact.gemStatus !== 'riser' && fact.overStatus !== 'faller';
  const dir = fact.gem?.entityUrl ? directionsUrl(fact.gem.name) : directionsUrl(fact.over?.name ?? '');
  const dirName = fact.gem?.name ?? fact.over?.name ?? '';
  const editionLink = externalLink(fact.editionUrl, `GenRank.com ${fact.week} ${fact.label} 에디션`, {
    className: 'gr-origin gr-origin--edition',
    dataAttr: ' data-gr-link="edition"',
  });
  const categoryLink = externalLink(fact.categoryUrl, `GenRank.com ${fact.label} 카테고리`, {
    className: 'gr-origin gr-origin--category',
    dataAttr: ' data-gr-link="category"',
  });
  return `<article class="ticket${active ? ' is-active' : ''}" id="ticket-${escapeHtml(fact.slug)}" data-cat="${escapeHtml(
    fact.key,
  )}" data-cat-slug="${escapeHtml(fact.slug)}" role="tabpanel" aria-labelledby="tab-${escapeHtml(
    fact.slug,
  )}" aria-label="${escapeHtml(fact.label)} 판독 카드" data-over-status="${escapeHtml(fact.overStatus)}" data-gem-status="${escapeHtml(
    fact.gemStatus,
  )}">
  <header class="ticket-head">
    <p class="ticket-kicker"><span>제${escapeHtml(String(fact.week ?? '').split('-')[1] ?? '')}호 판독</span><span class="dot" aria-hidden="true">·</span><span>${escapeHtml(
      fact.short ?? fact.label,
    )}</span></p>
    <p class="ticket-week"><span>측정 주 <b>${escapeHtml(fact.week ?? '-')}</b></span><span class="dot" aria-hidden="true">·</span><span>출처: ${externalLink(
      fact.editionUrl ?? fact.categoryUrl,
      'GenRank.com',
      { className: 'gr-origin gr-origin--source', dataAttr: ' data-gr-link="edition"' },
    )}</span></p>
  </header>
  ${noData ? `<p class="ticket-nodata">이번 주에는 지난주와 비교할 순위 변동이 없습니다. 순위·점수는 그대로 보여 드립니다.</p>` : ''}
  ${subjectBlockHtml('over', fact.over, fact)}
  <div class="ticket-perf" aria-hidden="true"><span>PERFORATION</span></div>
  ${subjectBlockHtml('gem', fact.gem, fact)}
  <footer class="ticket-foot">
    <p class="ticket-verdict">${escapeHtml(fact.verdictLine)}</p>
    <div class="ticket-actions" role="group" aria-label="바로 할 일">
      <a class="btn-fact btn-fact--go" id="btn-fact-go-${escapeHtml(fact.slug)}" data-action="go" href="${escapeHtml(
        dir ?? '#',
      )}" target="_blank" rel="noopener noreferrer" aria-label="${escapeHtml(dirName)} 길찾기 — 네이버지도 새 창">${fact.gemStatus === 'riser' ? '숨은 찐 길찾기' : '1위 길찾기'}</a>
      <button type="button" class="btn-fact btn-fact--save" data-action="save" data-cat="${escapeHtml(
        fact.key,
      )}" aria-pressed="${saved ? 'true' : 'false'}">${saved ? '저장됨' : '판정 저장'}</button>
      <button type="button" class="btn-fact btn-fact--share" data-action="share" data-cat="${escapeHtml(
        fact.key,
      )}">판정 공유</button>
    </div>
    ${notesHtml(fact)}
    <p class="ticket-source">${editionLink}${editionLink && categoryLink ? ' · ' : ''}${categoryLink}</p>
    <p class="ticket-fineprint">${escapeHtml(FACT_DISCLAIMER)}</p>
  </footer>
</article>`;
}

/** 저장한 판독 목록 HTML. */
export function renderSavedFactsHtml(savedList, { currentWeek = null } = {}) {
  const list = Array.isArray(savedList) ? savedList : [];
  if (list.length === 0) return '';
  const rows = list
    .map((s) => {
      const stale = currentWeek && s.week && s.week !== currentWeek;
      const movers = [
        s.overName ? `${FACT_OVER_STAMP} ${escapeHtml(s.overName)} ${s.overRank}위 ${deltaLabel(s.overDelta)}` : null,
        s.gemName ? `${FACT_GEM_STAMP} ${escapeHtml(s.gemName)} ${s.gemRank}위 ${deltaLabel(s.gemDelta)}` : null,
      ]
        .filter(Boolean)
        .join(' / ');
      return `<li class="saved-item" data-key="${escapeHtml(s.key)}">
  <div class="saved-main">
    <p class="saved-label">${escapeHtml(s.label)}${stale ? ` <span class="saved-stale">측정 주 ${escapeHtml(s.week)} 저장</span>` : ''}</p>
    <p class="saved-movers">${movers || escapeHtml(s.headline ?? '')}</p>
  </div>
  <div class="saved-actions">
    <button type="button" class="saved-resume" data-action="resume" data-cat="${escapeHtml(s.categoryKey)}" data-slug="${escapeHtml(
      s.categorySlug ?? '',
    )}">다시 보기</button>
    <button type="button" class="saved-remove" data-action="remove" data-key="${escapeHtml(s.key)}">삭제</button>
  </div>
</li>`;
    })
    .join('');
  return `<h2 class="saved-title">저장한 판독 <span>${list.length}건</span></h2><ul class="saved-list" id="saved-facts-list">${rows}</ul>`;
}

/** 판독 공식·근거 HTML (정적). */
export function renderFactRulesHtml(facts, snapshot) {
  const meta = snapshot?.meta ?? {};
  const editionLinks = facts
    .map((f) => externalLink(f.editionUrl, `GenRank.com ${f.week} ${f.label} 에디션`, {
      className: 'gr-origin gr-origin--edition',
      dataAttr: ' data-gr-link="edition"',
    }))
    .join(' · ');
  const categoryLinks = facts
    .map((f) => externalLink(f.categoryUrl, `${f.label} 카테고리`, {
      className: 'gr-origin gr-origin--category',
      dataAttr: ' data-gr-link="category"',
    }))
    .join(' · ');
  const rowsTotal = facts.reduce((sum, f) => sum + f.rowCount, 0);
  return `<ol class="rules-list">
  <li><b>과대평가 경보</b> — 1~10위 중 <code>previousRank − rank</code>가 가장 작은 곳. 값이 음수(하락)일 때만 경보를 찍습니다. 동률이면 더 높은 순위.</li>
  <li><b>숨은 찐</b> — 50곳 전체에서 <code>previousRank − rank</code>가 가장 큰 곳. 값이 양수(상승)일 때만 찜을 찍습니다. 동률이면 더 높은 최종 순위.</li>
  <li><b>이번 주 가장 얇은 점수 차</b> — 이웃한 두 순위의 <code>score</code> 차가 가장 작은 쌍.</li>
  <li><b>1·2위 격차 배수</b> — <code>(1위 score − 2위 score) ÷ (2위 score − 3위 score)</code>.</li>
</ol>
<dl class="week-data">
  <div><dt>측정 주</dt><dd>${escapeHtml(meta.measuredWeek ?? '-')} (${escapeHtml(meta.weekStart ?? '-')} ~, 이전 주 ${escapeHtml(
    meta.previousWeek ?? '-',
  )})</dd></div>
  <div><dt>방법론</dt><dd>GenRank.com API v2 · 방법론 ${escapeHtml(meta.methodologyVersion ?? '-')}</dd></div>
  <div><dt>수집</dt><dd>${escapeHtml(meta.collectedAt ?? '-')} · ${escapeHtml(meta.collectionMethod ?? 'api')} · apiConnected ${String(
    meta.apiConnected,
  )}</dd></div>
  <div><dt>표본</dt><dd>${facts.length}개 카테고리 × 50곳 = ${rowsTotal}행 (API 응답의 <code>rank</code>·<code>score</code>·<code>previousRank</code>·<code>slug</code>)</dd></div>
  <div><dt>쓴 API 경로</dt><dd><code>GET https://www.genrank.com/api/v2/categories/{categoryKey}/rankings?language=ko&amp;limit=50</code></dd></div>
  <div><dt>GenRank.com 에디션 원문</dt><dd>${editionLinks}</dd></div>
  <div><dt>GenRank.com 카테고리 원문</dt><dd>${categoryLinks}</dd></div>
</dl>`;
}

export default {
  FACT_VERSION,
  FACT_CATEGORIES,
  analysis: analyzeCategory,
  buildFactCheck,
};
