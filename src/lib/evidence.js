// GenRank 지표 근거 (v4) — GenRank API v2 실제 응답 필드(rank · score · previousRank ·
// 주간 순위 변동폭 · 카테고리별 Top 10)가 코스 선정·추천 순서를 어떻게 바꿨는지 계산하고 렌더한다.
//
// - 모든 값은 스냅샷(API v2 응답)과 buildResult() 결과에서만 나온다. 추정·지어낸 값 없음.
// - 이동 시간·거리는 GenRank 지표가 아니라 앱의 추정 모델(직선거리 × 1.32 → 도로km, 대중교통 5 + 2.7×도로km)이라는 점을
//   화면에서 '추정' 배지(.est-badge)로 분리해 표시한다.

import { buildResult } from './course.js';
import { entityUrl, editionUrl } from './genrank.js';
import { escapeHtml } from './format.js';
import { computeReversalStats } from './reversal.js';

export const CATEGORY_SHORT = {
  'places-travel-attractions': '관광 명소',
  'places-shopping': '쇼핑',
  'places-cultural': '박물관·문화',
  'places-entertainment': '엔터',
  'events-cultural': '문화 이벤트',
};

export const ESTIMATE_BADGE_TEXT = '추정 · 직선거리×1.32 → 도로km · 대중교통 5+2.7×도로km';

/** 순위 변동 표기 — previousRank(지난주)와 rank(이번 주)의 차이. */
export function rankChangeOf(g) {
  const prev = g?.previousRank;
  const rank = g?.rank;
  if (!Number.isFinite(prev) || !Number.isFinite(rank)) {
    return { diff: null, dir: 0, arrow: '', label: '지난주 순위 없음' };
  }
  const diff = prev - rank;
  if (diff > 0) return { diff, dir: 1, arrow: `▲${diff}`, label: `지난주 ${prev}위 → 이번 주 ${rank}위 (▲${diff})` };
  if (diff < 0)
    return { diff, dir: -1, arrow: `▼${Math.abs(diff)}`, label: `지난주 ${prev}위 → 이번 주 ${rank}위 (▼${Math.abs(diff)})` };
  return { diff: 0, dir: 0, arrow: '변동 없음', label: `지난주 ${prev}위 → 이번 주 ${rank}위 (변동 없음)` };
}

/** 카테고리별 Top N (기본 10) — API 응답의 rank·name·slug·score·previousRank 그대로. */
export function categoryTopN(snapshot, n = 10) {
  const week = snapshot?.meta?.measuredWeek ?? null;
  return (snapshot?.categories ?? []).map((c) => {
    const rows = (c.rankings ?? []).slice(0, n).map((r) => {
      const ch = rankChangeOf(r);
      const slug = r.slug ?? r.id ?? null;
      return {
        rank: r.rank,
        name: r.name,
        slug,
        entityHref: entityUrl(slug),
        score: r.score,
        previousRank: Number.isFinite(r.previousRank) ? r.previousRank : null,
        change: ch.diff,
        arrow: ch.arrow,
        changeDir: ch.dir,
        changeLabel: ch.label,
      };
    });
    const movers = rows.filter((r) => Number.isFinite(r.change) && r.change !== 0).length;
    const top = rows[0] ?? null;
    return {
      key: c.key,
      name: c.name,
      short: CATEGORY_SHORT[c.key] ?? c.name,
      editionHref: editionUrl(week, c.key),
      rows,
      movers,
      top,
    };
  });
}

/**
 * 선택한 조건(출발지·동행·연령)에서 GenRank 실측 지표가 코스 선정에 들어간 근거.
 * 서울 인기 코스 3칸의 후보 점수·적합도만 볼 때와의 차이 + 카테고리별 Top 10·순위 변동.
 */
export function buildEvidence({
  snapshot,
  catalog,
  departureId = 'sangdo',
  companionId = 'family',
  age = 'young',
  custom = null,
} = {}) {
  const week = snapshot?.meta?.measuredWeek ?? null;
  const res = buildResult({ snapshot, catalog, departureId, companionId, mode: 'both', age, custom });
  const categories = categoryTopN(snapshot, 10);
  // v5: 선택한 출발지 기준 '순위 vs 도착 순서 역전' 실측 통계 (출발지가 바뀌면 함께 바뀐다).
  let reversals = null;
  try {
    if (!res.error && res.departure && Number.isFinite(res.departure.lat) && Number.isFinite(res.departure.lng)) {
      reversals = computeReversalStats({
        snapshot,
        catalog,
        point: { lat: res.departure.lat, lng: res.departure.lng },
      });
    }
  } catch {
    reversals = null;
  }
  const allRows = categories.flatMap((c) =>
    c.rows.map((r) => ({ ...r, categoryKey: c.key, categoryShort: c.short })),
  );
  const movers = allRows
    .filter((r) => Number.isFinite(r.change) && r.change !== 0)
    .sort((a, b) => Math.abs(b.change) - Math.abs(a.change) || a.rank - b.rank || a.name.localeCompare(b.name, 'ko'));

  const slots = (res.ai?.selection?.slots ?? []).map((slot) => {
    const ch = slot.chosen;
    const g = ch.genrank;
    const ch2 = g ? rankChangeOf(g) : null;
    const slug = g?.placeId ?? null;
    const entityHref = g ? entityUrl(slug) : null;
    const editionHref = g ? editionUrl(week, g.categoryKey) : editionUrl(week, 'places-travel-attractions');
    const runner = slot.candidates?.[1] ?? null;
    const runnerG = runner?.genrank ?? null;
    return {
      slot: slot.slot,
      chosen: {
        placeId: ch.placeId,
        name: ch.name,
        fit: ch.fit,
        score: ch.score,
        norm: ch.norm,
        momentum: ch.momentum,
        categoryKey: g?.categoryKey ?? null,
        categoryShort: g ? (CATEGORY_SHORT[g.categoryKey] ?? g.categoryName) : '순위권 밖',
        rank: g?.rank ?? null,
        scoreValue: g?.score ?? null,
        previousRank: g?.previousRank ?? null,
        changeLabel: ch2 ? ch2.label : 'GenRank 순위권 밖(0점 가정)',
        arrow: ch2 ? ch2.arrow : '',
        entityHref,
        editionHref,
      },
      fitOnly: { name: slot.fitOnly.name, fit: slot.fitOnly.fit, score: slot.fitOnly.score },
      runnerUp: runner
        ? {
            name: runner.name,
            score: runner.score,
            fit: runner.fit,
            rank: runnerG?.rank ?? null,
            scoreValue: runnerG?.score ?? null,
            categoryShort: runnerG ? (CATEGORY_SHORT[runnerG.categoryKey] ?? runnerG.categoryName) : null,
            entityHref: runnerG ? entityUrl(runnerG.placeId) : null,
          }
        : null,
      flip: Boolean(slot.genrankFlip),
    };
  });
  const flips = slots
    .filter((s) => s.flip)
    .map((s) => ({
      slot: s.slot,
      from: s.fitOnly.name,
      to: s.chosen.name,
      categoryShort: s.chosen.categoryShort,
      rank: s.chosen.rank,
      score: s.chosen.scoreValue,
      changeLabel: s.chosen.changeLabel,
      entityHref: s.chosen.entityHref,
    }));

  return {
    week,
    departureId,
    departureName: res.departure?.name ?? '',
    profileLabel: res.profileLabel ?? '',
    categories,
    allTopRows: allRows,
    top10Count: allRows.length,
    movers,
    moverCount: movers.length,
    slots,
    flips,
    flipCount: flips.length,
    slotCount: slots.length,
    selectedSlots: slots.length,
    reversals,
    source: 'GenRank.com API v2',
  };
}

/**
 * 프로필 5종 × 3칸(15칸)에서 GenRank 가중이 적합도 1위 선택을 바꾼 칸 수.
 * findings.js의 buildWeightFlipFinding과 같은 계산을 가볍게 다시 센다.
 */
export function countFlipsAcrossProfiles({ snapshot, catalog, departureId = 'sangdo' } = {}) {
  const profiles = [
    ['family', 'toddler'],
    ['family', 'young'],
    ['family', 'older'],
    ['couple', null],
    ['friends', null],
  ];
  let total = 0;
  const flips = [];
  for (const [companionId, age] of profiles) {
    const res = buildResult({ snapshot, catalog, departureId, companionId, mode: 'ai', age });
    if (res.error || !res.ai?.selection) continue;
    for (const slot of res.ai.selection.slots) {
      total += 1;
      if (slot.genrankFlip) {
        flips.push({
          profile: res.profileLabel,
          slot: slot.slot,
          from: slot.fitOnly.name,
          to: slot.chosen.name,
          categoryShort: slot.chosen.genrank
            ? (CATEGORY_SHORT[slot.chosen.genrank.categoryKey] ?? slot.chosen.genrank.categoryName)
            : '순위권 밖',
          rank: slot.chosen.genrank?.rank ?? null,
          score: slot.chosen.genrank?.score ?? null,
          changeLabel: slot.chosen.genrank ? rankChangeOf(slot.chosen.genrank).label : '순위권 밖',
        });
      }
    }
  }
  return { total, count: flips.length, flips };
}

/** 장소 이름 옆에 붙는 인라인 GenRank.com 원문 링크. slug가 없으면 카테고리 순위표(edition)로 연결. */
export function inlineGenrankLinkHtml({
  slug = null,
  categoryKey = null,
  week = null,
  categoryShort = null,
  rank = null,
  score = null,
  previousRank = null,
  kind = null,
  className = 'gr-link',
} = {}) {
  const entity = slug ? entityUrl(slug) : null;
  const edition = editionUrl(week, categoryKey ?? 'places-travel-attractions');
  const href = entity ?? edition;
  if (!href) return '';
  const linkKind = entity ? 'entity' : 'edition';
  const text = entity
    ? rank
      ? `↗ GenRank ${categoryShort ?? ''} ${rank}위`.replace(/\s+/g, ' ').trim()
      : `↗ GenRank ${categoryShort ? `${categoryShort} ` : ''}장소 페이지`
    : `↗ GenRank ${week ?? ''} 순위표`;
  return `<a class="${className} gr-link--${linkKind}" data-gr-inline="${linkKind}" href="${escapeHtml(
    href,
  )}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(
    `${text} — GenRank.com 원문 ${linkKind === 'entity' ? '장소 페이지' : '주간 순위표'} 새 창으로 열기`,
  )}">${escapeHtml(text)}</a>`;
}

function estimateBadgeHtml() {
  return `<span class="est-badge" data-est="move-model">${escapeHtml(ESTIMATE_BADGE_TEXT)}</span>`;
}

/**
 * GenRank 지표 근거 HTML — 홈(접힘)·비교 페이지·/findings/가 같은 마크업을 쓴다.
 * options.top10Open: 카테고리별 Top 10 접힘을 펼쳐 둘지.
 */
export function renderEvidenceHtml(ev, { top10Open = false, includeTop10 = true, includeMovers = true } = {}) {
  if (!ev) return '';
  const slotRows = ev.slots
    .map((s) => {
      const c = s.chosen;
      const link = c.entityHref
        ? inlineGenrankLinkHtml({
            slug: c.placeId,
            categoryKey: c.categoryKey,
            week: ev.week,
            categoryShort: c.categoryShort,
            rank: c.rank,
          })
        : inlineGenrankLinkHtml({ week: ev.week, categoryKey: 'places-travel-attractions' });
      const gr = c.rank
        ? `${escapeHtml(c.categoryShort)} <b>${c.rank}위</b> · <span class="receipt-num">${escapeHtml(
            String(c.scoreValue),
          )}점</span> · ${escapeHtml(c.changeLabel)}`
        : '순위권 밖(0점 가정)';
      const math = `0.1×적합도 ${escapeHtml(String(c.fit))} + 1.0×정규화 ${Number(c.norm).toFixed(3)} + 0.05×변동 ${Number(
        c.momentum,
      ).toFixed(2)} = <b>${Number(c.score).toFixed(3)}점</b>`;
      return `<tr${s.flip ? ' class="ev-row--flip"' : ''}>
  <td data-label="칸"><b>${escapeHtml(s.slot)}</b>${s.flip ? ' <span class="ev-flip-tag">선택 변경</span>' : ''}</td>
  <td data-label="GenRank 가중 선택"><b>${escapeHtml(c.name)}</b> ${link}<br><span class="ssg-small">${math}</span></td>
  <td data-label="GenRank 실측값">${gr}${s.runnerUp ? `<br><span class="ssg-small">2위 ${escapeHtml(s.runnerUp.name)} ${Number(s.runnerUp.score).toFixed(3)}점${s.runnerUp.rank ? ` (${escapeHtml(s.runnerUp.categoryShort ?? '')} ${s.runnerUp.rank}위)` : ''}</span>` : ''}</td>
  <td data-label="적합도만 볼 때">${escapeHtml(s.fitOnly.name)} <span class="ssg-small">(적합도 ${escapeHtml(String(s.fitOnly.fit))})</span>${s.flip ? ' → GenRank 가중으로 변경' : ''}</td>
</tr>`;
    })
    .join('');

  const flipItems = ev.flips.length
    ? `<ul class="ev-flips">${ev.flips
        .map(
          (f) =>
            `<li><b>${escapeHtml(f.slot)}</b> 적합도만 보면 <span>${escapeHtml(
              f.from,
            )}</span> → GenRank 가중 <b>${escapeHtml(f.to)}</b> ${
              f.entityHref
                ? `<a class="gr-link gr-link--entity" data-gr-inline="entity" href="${escapeHtml(
                    f.entityHref,
                  )}" target="_blank" rel="noopener noreferrer">↗ ${escapeHtml(f.categoryShort ?? '')} ${f.rank ?? ''}위</a>`
                : ''
            } <span class="ssg-small">${escapeHtml(f.categoryShort ?? '')} ${f.rank ?? '-'}위 · ${escapeHtml(
              String(f.score ?? '-'),
            )}점 · ${escapeHtml(f.changeLabel ?? '')}</span></li>`,
        )
        .join('')}</ul>`
    : '<p class="ssg-small">이 조건의 서울 인기 코스 3칸은 적합도 1위와 GenRank 가중 1위가 같습니다(변경 없음).</p>';

  const moverRows = ev.movers
    .map(
      (m) => `<tr>
  <td data-label="장소"><b>${escapeHtml(m.name)}</b> ${
    m.entityHref
      ? `<a class="gr-link gr-link--entity" data-gr-inline="entity" href="${escapeHtml(
          m.entityHref,
        )}" target="_blank" rel="noopener noreferrer">↗ GenRank ${escapeHtml(m.categoryShort)} ${m.rank}위</a>`
      : ''
  }</td>
  <td data-label="카테고리">${escapeHtml(m.categoryShort)}</td>
  <td data-label="지난주 → 이번 주">${m.previousRank}위 → ${m.rank}위</td>
  <td data-label="변동"><b>${escapeHtml(m.arrow)}</b></td>
  <td data-label="점수"><span class="receipt-num">${escapeHtml(String(m.score))}</span></td>
</tr>`,
    )
    .join('');

  const moversBlock = includeMovers
    ? `<details class="fold fold--inner" data-evidence-movers="1"${ev.movers.length <= 4 ? ' open' : ''}>
  <summary>이번 주 순위 변동 — 카테고리별 Top 10 ${ev.top10Count}곳 중 <b>${ev.moverCount}곳</b> (previousRank → rank)</summary>
  ${
    ev.movers.length
      ? `<div class="ssg-table-wrap"><table class="ssg-table ssg-table--wide ev-table">
    <thead><tr><th>장소</th><th>카테고리</th><th>지난주 → 이번 주</th><th>변동</th><th>점수</th></tr></thead>
    <tbody>${moverRows}</tbody>
  </table></div>`
      : '<p class="ssg-small">이번 주 Top 10 순위 변동은 없습니다.</p>'
  }
</details>`
    : '';

  const top10Block = includeTop10
    ? `<div class="ev-top10" data-evidence-top10="1">${ev.categories
        .map(
          (c) => `<details class="fold fold--inner"${top10Open ? ' open' : ''}>
  <summary>${escapeHtml(c.short)} Top 10 — 1위 ${escapeHtml(c.top?.name ?? '-')} <b>${escapeHtml(
    String(c.top?.score ?? '-'),
  )}점</b> · 순위 변동 ${c.movers}곳 · <a href="${escapeHtml(c.editionHref ?? '#')}" target="_blank" rel="noopener noreferrer">GenRank.com ${escapeHtml(
    String(ev.week ?? ''),
  )} 에디션 ↗</a></summary>
  <div class="ssg-table-wrap"><table class="ssg-table ssg-table--wide ev-table">
    <thead><tr><th>순위</th><th>장소 (GenRank.com 원문 링크)</th><th>점수</th><th>지난주</th><th>변동</th></tr></thead>
    <tbody>${c.rows
      .map(
        (r) => `<tr>
  <td data-label="순위"><b>${r.rank}</b></td>
  <td data-label="장소"><b>${escapeHtml(r.name)}</b> ${
    r.entityHref
      ? `<a class="gr-link gr-link--entity" data-gr-inline="entity" href="${escapeHtml(
          r.entityHref,
        )}" target="_blank" rel="noopener noreferrer">↗ GenRank ${r.rank}위</a>`
      : ''
  }</td>
  <td data-label="점수"><span class="receipt-num">${escapeHtml(String(r.score))}</span></td>
  <td data-label="지난주">${r.previousRank ?? '-'}위</td>
  <td data-label="변동"><b class="ev-dir ev-dir--${r.changeDir > 0 ? 'up' : r.changeDir < 0 ? 'down' : 'same'}">${escapeHtml(
    r.arrow,
  )}</b></td>
</tr>`,
      )
      .join('')}</tbody>
  </table></div>
</details>`,
        )
        .join('')}</div>`
    : '';

  return `<div class="evidence" data-evidence="genrank-v2" data-week="${escapeHtml(String(ev.week ?? ''))}">
  <p class="evidence-lead"><b>GenRank API v2 실측 필드</b> <code>rank</code> · <code>score</code> · <code>previousRank</code> → 서울 인기 코스 선택 점수 <code>0.1×적합도 + 1.0×정규화 점수 + 0.05×변동 가중</code>. ${estimateBadgeHtml()} <span class="ssg-small">(이동 시간·거리는 GenRank 값이 아니라 앱 추정 모델입니다)</span></p>
  <p class="evidence-stat">${escapeHtml(ev.departureName)} 출발 · ${escapeHtml(ev.profileLabel)} — 서울 인기 코스 <b>${ev.slotCount}칸</b> 중 <b>${ev.flipCount}칸</b>이 GenRank 가중으로 선택 변경 · 카테고리별 Top 10 <b>${ev.top10Count}곳</b> 중 <b>${ev.moverCount}곳</b> 순위 변동</p>
  <div class="ssg-table-wrap"><table class="ssg-table ssg-table--wide ev-table ev-table--slots">
    <thead><tr><th>칸</th><th>GenRank 가중 선택 (점수 계산)</th><th>GenRank 실측값</th><th>적합도만 볼 때</th></tr></thead>
    <tbody>${slotRows || '<tr><td colspan="4">표시할 선택 근거가 없습니다.</td></tr>'}</tbody>
  </table></div>
  <div class="ev-flip-block"><p class="ev-sub">GenRank 가중이 바꾼 칸 — 이 선택(${ev.flipCount}/${ev.slotCount}칸)</p>${flipItems}</div>
  ${moversBlock}
  ${top10Block}
</div>`;
}
