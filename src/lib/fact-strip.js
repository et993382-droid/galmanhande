// v5 첫 화면 팩트 스트립 — 비교 카드 바로 아래에 펼쳐 두는 '이번 주 실측 숫자 3'.
// v4에서 details.fold 안에 숨어 있던 데이터 발견·역설을 접지 않고 꺼내, 첫 화면(390×844)에서
// 의외의 실수치가 바로 보이게 한다. 모든 숫자는 evidence(GenRank API v2 스냅샷)와
// findings(computeFindings)의 계산 결과를 그대로 쓴다 — 하드코딩 없음.

import { escapeHtml } from './format.js';

/**
 * @param {object} args
 * @param {object} args.evidence  buildEvidence() 결과 (moverCount·top10Count·reversals 포함)
 * @param {object} args.findings  computeFindings() 결과 (paradox 포함)
 * @param {string} [args.base]    정적 리포트 상대 경로 ('./' 홈, '../' 하위)
 * @param {string} [args.idPrefix]
 */
export function renderFactStripHtml({ evidence, findings, base = './', idPrefix = '' } = {}) {
  if (!evidence) return '';
  const movers = Number(evidence.moverCount ?? 0);
  const top = Number(evidence.top10Count ?? 0);
  const moverPct = top ? Math.round((movers / top) * 100) : 0;
  const rev = evidence.reversals;
  const paradox = findings?.paradox ?? [];
  const roundtrip = paradox.find((p) => p.id === 'roundtrip-2h') ?? null;
  let rtMin = null;
  let rtMax = null;
  if (roundtrip?.rows?.length) {
    rtMin = [...roundtrip.rows].sort((a, b) => a.count - b.count || a.departureId.localeCompare(b.departureId))[0];
    rtMax = [...roundtrip.rows].sort((a, b) => b.count - a.count || a.departureId.localeCompare(b.departureId))[0];
  }
  const shortDep = (name) => String(name ?? '').replace(/역$/, '');

  const cells = [];
  if (top > 0) {
    cells.push(`<a class="fact" id="${idPrefix}fact-movers" href="${base}findings/#genrank-weight-flips">
      <span class="fact-num">${movers}<span class="fact-den">/${top}</span></span>
      <span class="fact-label">Top 10 순위 변동<br><b>${moverPct}%</b>가 지난주와 다름</span>
    </a>`);
  }
  if (rev && rev.pairsTotal > 0) {
    cells.push(`<a class="fact" id="${idPrefix}fact-reversal" href="${base}findings/#reversals">
      <span class="fact-num">${rev.invertedPairs}<span class="fact-den">/${rev.pairsTotal}</span></span>
      <span class="fact-label">${escapeHtml(evidence.departureName ?? '')} 출발<br>도착 순서 역전 <b>${rev.percent}%</b></span>
    </a>`);
  }
  if (rtMin && rtMax) {
    cells.push(`<a class="fact" id="${idPrefix}fact-roundtrip" href="${base}findings/#roundtrip-2h">
      <span class="fact-num">${rtMin.count}<span class="fact-arrow">↔</span>${rtMax.count}</span>
      <span class="fact-label">왕복 2시간↑<br>${escapeHtml(shortDep(rtMin.departureName))} ${rtMin.count} · ${escapeHtml(shortDep(rtMax.departureName))} ${rtMax.count}곳</span>
    </a>`);
  }
  if (cells.length === 0) return '';

  const ex = rev?.example;
  const foot = ex
    ? `<p class="fact-foot" id="${idPrefix}fact-foot"><b>${escapeHtml(evidence.departureName ?? '')} 최대 역전</b> ${ex.higher.rank}위 ${escapeHtml(
        ex.higher.name,
      )} ${ex.higher.minutes}분 ↔ ${ex.lower.rank}위 ${escapeHtml(ex.lower.name)} ${ex.lower.minutes}분 <span class="fact-diff">${
        ex.diff
      }분 차이</span></p>`
    : '';

  const week = escapeHtml(String(evidence.week ?? ''));
  return `<section class="fact-strip" id="${idPrefix}fact-strip" aria-label="이번 주 실측 숫자">
  <header class="fact-head">
    <span class="fact-kicker">이번 주 실측 숫자</span>
    <a class="fact-source" href="${base}findings/">GenRank ${week} · 근거와 표 →</a>
  </header>
  <div class="fact-grid">${cells.join('')}</div>
  ${foot}
</section>`;
}
