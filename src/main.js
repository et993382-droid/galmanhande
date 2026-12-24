// 갈만한데 — 조건(출발·동행·연령) → 지도 경로 + 경로 타임라인 비교.

import snapshot from './data/genrank-snapshot.json';
import catalog from './data/catalog.json';
import {
  buildResult,
  normalizeSelection,
  ageBandsFor,
  MODES,
  ROUTE_BUDGET_DEFAULT,
} from './lib/course.js';
import {
  formatKm,
  formatMinutes,
  formatLegSummary,
  formatTransfers,
  escapeHtml,
} from './lib/format.js';
import { createMapController } from './lib/map.js';
import { downloadShareCard, shareCardDataUrl } from './lib/share-card.js';
import './styles.css';

const RANK_SHORT = {
  'places-travel-attractions': '관광 명소',
  'places-shopping': '쇼핑',
  'places-cultural': '박물관·문화',
  'places-entertainment': '엔터',
  'events-cultural': '문화 이벤트',
};

const WEEK = snapshot.meta?.measuredWeek ?? '2026-52';
const ROUTE_BUDGET = { ...ROUTE_BUDGET_DEFAULT, ...(catalog.routeBudget ?? {}) };

const state = {
  selection: { departureId: 'sangdo', companionId: 'family', mode: 'both', age: 'young' },
  result: null,
};

let mapController = null;
let toastTimer = null;

const $ = (id) => document.getElementById(id);

/* ── 조건 바 ─────────────────────────────── */
function renderConditionBar() {
  const depEl = $('sel-departure');
  depEl.innerHTML = catalog.departures
    .map(
      (d) =>
        `<option value="${escapeHtml(d.id)}">${escapeHtml(d.name)}</option>`,
    )
    .join('');
  depEl.value = state.selection.departureId;

  const compEl = $('sel-companion');
  compEl.innerHTML = catalog.companions
    .map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`)
    .join('');
  compEl.value = state.selection.companionId;

  const companion = catalog.companions.find((c) => c.id === state.selection.companionId);
  const bands = ageBandsFor(catalog, companion);
  const ageWrap = $('age-wrap');
  ageWrap.hidden = bands.length === 0;
  if (bands.length > 0) {
    const ageEl = $('sel-age');
    ageEl.innerHTML = bands
      .map((b) => `<option value="${escapeHtml(b.id)}" title="${escapeHtml(b.name)}">${escapeHtml(b.short)}</option>`)
      .join('');
    ageEl.value = state.selection.age ?? bands[0].id;
  }

  $('tabs')
    .querySelectorAll('button')
    .forEach((btn) =>
      btn.setAttribute('aria-selected', String(btn.dataset.mode === state.selection.mode)),
    );
}

function bindConditionBar() {
  $('sel-departure').addEventListener('change', (e) => setSelection({ from: e.target.value }));
  $('sel-companion').addEventListener('change', (e) => setSelection({ with: e.target.value }));
  $('sel-age').addEventListener('change', (e) => setSelection({ age: e.target.value }));
  $('tabs')
    .querySelectorAll('button')
    .forEach((btn) =>
      btn.addEventListener('click', () => setSelection({ mode: btn.dataset.mode })),
    );
}

function setSelection(patch) {
  state.selection = normalizeSelection(catalog, {
    from: patch.from ?? state.selection.departureId,
    with: patch.with ?? state.selection.companionId,
    mode: patch.mode ?? state.selection.mode,
    age: patch.age ?? state.selection.age,
  });
  renderConditionBar();
  generate();
}

/* ── 결과 렌더 ───────────────────────────── */
function badgesHtml(stop) {
  return (stop.genrank ?? [])
    .slice(0, 2)
    .map(
      (g) =>
        `<span class="badge-rank">GenRank ${escapeHtml(
          RANK_SHORT[g.categoryKey] ?? g.categoryName,
        )} ${g.rank}위</span>`,
    )
    .join('');
}

function timelineHtml(course, res) {
  const tone = course.kind;
  const rows = [];
  rows.push(`
    <li class="tl-origin">
      <span class="tl-dot tl-dot--origin" aria-hidden="true"></span>
      <div class="tl-text">
        <strong>${escapeHtml(res.departure.name)}</strong>
        <span>출발${res.departure.detail ? ` · ${escapeHtml(res.departure.detail)}` : ''}</span>
      </div>
    </li>`);

  course.stops.forEach((stop, index) => {
    rows.push(`
      <li class="tl-leg tl-leg--${tone}">
        <span class="tl-line" aria-hidden="true"></span>
        <div class="tl-text">
          <p class="leg-main">${escapeHtml(formatLegSummary(stop.leg))}</p>
          ${
            stop.transitHint
              ? `<p class="leg-hint">${escapeHtml(stop.transitHint)}</p>`
              : ''
          }
        </div>
      </li>
      <li class="tl-stop tl-stop--${tone}">
        <span class="tl-dot tl-dot--num" aria-hidden="true">${index + 1}</span>
        <div class="tl-text">
          <div class="stop-head">
            <span class="stop-slot">${escapeHtml(stop.slot)}</span>
            <h3>${escapeHtml(stop.name)}</h3>
          </div>
          <p class="stop-meta">${escapeHtml(stop.category)} · ${escapeHtml(stop.area)} ${badgesHtml(stop)}</p>
          ${stop.note ? `<p class="stop-note">${escapeHtml(stop.note)}</p>` : ''}
          ${stop.caution ? `<p class="stop-caution"><b>주의</b> ${escapeHtml(stop.caution)}</p>` : ''}
          <p class="stop-links">
            <a href="${stop.mapLinks.naver}" target="_blank" rel="noopener">네이버지도</a>
            <a href="${stop.mapLinks.kakao}" target="_blank" rel="noopener">카카오맵</a>
            <a href="${stop.mapLinks.google}" target="_blank" rel="noopener">구글맵</a>
          </p>
        </div>
      </li>`);
  });

  return `<ol class="timeline timeline--${tone}">${rows.join('')}</ol>`;
}

function courseHtml(course, res) {
  const tone = course.kind;
  const carLabel = Number.isFinite(course.totalCarMinutes)
    ? ` · 차량 ${formatMinutes(course.totalCarMinutes)}`
    : '';
  return `
    <section class="course course--${tone}" aria-label="${escapeHtml(course.title)}">
      <header class="course-head">
        <div class="course-title-row">
          <span class="course-key course-key--${tone}" aria-hidden="true"></span>
          <h2>${escapeHtml(course.title)}</h2>
        </div>
        <p class="course-total">${escapeHtml(course.totalKmLabel)} · ${escapeHtml(course.totalTimeLabel)}</p>
        <p class="course-sub">${escapeHtml(course.subtitle)}</p>
        <p class="course-meta">대중교통 기준 · ${escapeHtml(formatTransfers(course.totalTransfers))}${carLabel}</p>
      </header>
      ${timelineHtml(course, res)}
    </section>`;
}

function compareHtml(res) {
  const c = res.compare;
  return `
    <section class="compare" aria-label="이동 비교">
      <div class="compare-row">
        <span class="course-key course-key--route" aria-hidden="true"></span>
        <span class="cmp-name">동선 정리</span>
        <span class="cmp-val">${escapeHtml(res.route.totalKmLabel)} · ${escapeHtml(res.route.totalTimeLabel)}</span>
      </div>
      <div class="compare-row">
        <span class="course-key course-key--ai" aria-hidden="true"></span>
        <span class="cmp-name">일반 AI 추천</span>
        <span class="cmp-val">${escapeHtml(res.ai.totalKmLabel)} · ${escapeHtml(res.ai.totalTimeLabel)}</span>
      </div>
      <p class="compare-note">
        동선 정리 코스가 이동 <b>${escapeHtml(formatMinutes(c.minutesDiff))}</b> ·
        <b>${escapeHtml(formatKm(c.kmDiff))}</b> 짧습니다. 왕복 기준 약
        ${escapeHtml(formatMinutes(c.roundTripMinutesDiff))} 차이 (추정).
      </p>
    </section>`;
}

function renderResult(res) {
  const el = $('result');
  if (res.mode === 'route') {
    el.innerHTML = courseHtml(res.route, res);
    return;
  }
  if (res.mode === 'ai') {
    el.innerHTML = res.ai ? courseHtml(res.ai, res) : '';
    return;
  }
  el.innerHTML = `
    ${compareHtml(res)}
    ${courseHtml(res.route, res)}
    ${res.ai ? courseHtml(res.ai, res) : ''}
    <p class="result-note">이동 시간은 직선거리를 도로 거리로 환산한 추정치이며, 주말 교통 상황·대기 시간은 반영하지 않았습니다.</p>`;
}

function renderMapOverlay(res) {
  const mode = res.mode;
  const rows = [];
  if (mode === 'route' || mode === 'both') {
    rows.push(
      `<div class="ms-row"><i class="course-key course-key--route"></i><span>동선 정리</span><b>${escapeHtml(
        res.route.totalKmLabel,
      )} · ${escapeHtml(res.route.totalTimeLabel)}</b></div>`,
    );
  }
  if ((mode === 'ai' || mode === 'both') && res.ai) {
    rows.push(
      `<div class="ms-row"><i class="course-key course-key--ai"></i><span>일반 AI 추천</span><b>${escapeHtml(
        res.ai.totalKmLabel,
      )} · ${escapeHtml(res.ai.totalTimeLabel)}</b></div>`,
    );
  }
  $('map-summary').innerHTML = rows.join('');

  const legend = [];
  if (mode === 'route' || mode === 'both') {
    legend.push(
      '<span class="lg-item"><i class="lg-line lg-line--route"></i>동선 정리</span>',
    );
  }
  if ((mode === 'ai' || mode === 'both') && res.ai) {
    legend.push(
      '<span class="lg-item"><i class="lg-line lg-line--ai"></i>일반 AI 추천</span>',
    );
  }
  legend.push('<span class="lg-item"><i class="lg-dot"></i>출발</span>');
  $('map-legend').innerHTML = legend.join('');
}

function renderError(err) {
  $('result').innerHTML = `
    <div class="error-panel" role="alert">
      <h3>코스를 만들지 못했습니다</h3>
      <p>${escapeHtml(err?.message ?? '잠시 후 다시 시도해 주세요.')}</p>
      <button type="button" class="btn-line" id="btn-retry">다시 시도</button>
    </div>`;
  $('btn-retry')?.addEventListener('click', () => generate());
}

/* ── 데이터 안내 ─────────────────────────── */
function renderDataNote() {
  const m = snapshot.meta ?? {};
  const cats = (snapshot.categories ?? []).map((c) => c.name).join(' · ');
  $('data-note-body').innerHTML = `
    <ul>
      <li><b>실제 공개 값</b>: GenRank.com에 공개된 <b>${escapeHtml(
        m.measuredWeek ?? WEEK,
      )}</b> 주간 순위(수집일 ${escapeHtml(m.collectedAt ?? '-')}). 카테고리: ${escapeHtml(cats)}. 장소 카드의 <b>GenRank 순위 배지</b>는 이 순위표의 실제 값입니다.</li>
      <li><b>예시·추정 값</b>: 장소 좌표(근사치), 직선거리를 도로 거리로 환산한 값(×1.32), 대중교통·차량 예상 시간, 환승 횟수, 주의 메모, 동행·연령대별 적합도.</li>
      <li><b>일반 AI 추천 코스</b>: 출발지를 묻지 않았을 때 흔히 나오는 서울 인기 장소 3곳 조합을 프로필별 예시로 정리한 것입니다.</li>
      <li><b>동선 정리 코스</b>: 출발지 반경 ${escapeHtml(
        String(catalog.routeMaxKm ?? 3),
      )}km 안의 실제 장소 중 프로필에 맞는 곳을 오전·점심·오후 순서로 이어, 총 이동 ${escapeHtml(
        `${ROUTE_BUDGET.minKm}~${ROUTE_BUDGET.maxKm}km · ${ROUTE_BUDGET.minMinutes}~${ROUTE_BUDGET.maxMinutes}분`,
      )} 안에 드는 2~3곳 조합을 고릅니다. 3곳이 예산 안에 들면 3곳 알찬 코스, 아니면 가까운 2곳 반나절 코스가 됩니다.</li>
      <li>측정 주 ${escapeHtml(m.measuredWeek ?? WEEK)} (주 시작 ${escapeHtml(
        m.weekStart ?? '-',
      )}) · 출처: GenRank.com · GenRank 개발·영상 공모전 2027 출품작</li>
    </ul>`;
}

/* ── 생성 ────────────────────────────────── */
function generate({ scroll = false } = {}) {
  try {
    const res = buildResult({
      snapshot,
      catalog,
      departureId: state.selection.departureId,
      companionId: state.selection.companionId,
      mode: state.selection.mode,
      age: state.selection.age,
    });
    state.result = res;
    if (res.error) {
      renderError(res.error);
      mapController?.render(null);
      return;
    }
    renderResult(res);
    renderMapOverlay(res);
    mapController?.render(res);
    updateUrl();
    if (scroll) $('result').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (err) {
    console.error(err);
    renderError({ message: '계산 중 문제가 생겼습니다. 다시 시도해 주세요.' });
  }
}

/* ── URL 상태 ────────────────────────────── */
function updateUrl() {
  const p = new URLSearchParams();
  p.set('from', state.selection.departureId);
  p.set('with', state.selection.companionId);
  p.set('mode', state.selection.mode);
  if (state.selection.age) p.set('age', state.selection.age);
  window.history.replaceState(null, '', `${window.location.pathname}?${p.toString()}`);
}

function readSelectionFromUrl() {
  const sp = new URLSearchParams(window.location.search);
  return normalizeSelection(catalog, {
    from: sp.get('from'),
    with: sp.get('with'),
    mode: sp.get('mode'),
    age: sp.get('age'),
  });
}

/* ── 공유 ────────────────────────────────── */
function toast(message) {
  const el = $('toast');
  el.textContent = message;
  el.classList.add('is-show');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el.classList.remove('is-show'), 2600);
}

async function copyText(text) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* 아래 대체 경로 시도 */
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

function shareText(res) {
  const lines = [`[갈만한데] ${res.departure.name} 출발 · ${res.profileLabel}`];
  lines.push(
    `동선 정리 코스: ${res.route.stops.map((s) => s.name).join(' → ')} (${res.route.totalKmLabel} · ${res.route.totalTimeLabel})`,
  );
  if (res.ai) {
    lines.push(
      `일반 AI 추천: ${res.ai.stops.map((s) => s.name).join(' → ')} (${res.ai.totalKmLabel} · ${res.ai.totalTimeLabel})`,
    );
  }
  if (res.compare) {
    lines.push(
      `이동 ${formatMinutes(res.compare.minutesDiff)} · ${formatKm(res.compare.kmDiff)} 차이 (편도 추정)`,
    );
  }
  lines.push(`측정 주: ${res.week} · 출처: GenRank.com`);
  lines.push(window.location.href);
  return lines.join('\n');
}

function bindShareButtons() {
  $('btn-copy-link').addEventListener('click', async () => {
    const ok = await copyText(window.location.href);
    toast(ok ? '이 조건의 링크를 복사했습니다.' : '링크 복사에 실패했습니다. 주소창의 주소를 복사해 주세요.');
  });

  $('btn-copy-text').addEventListener('click', async () => {
    if (!state.result || state.result.error) return;
    const ok = await copyText(shareText(state.result));
    toast(ok ? '코스 요약 텍스트를 복사했습니다.' : '텍스트 복사에 실패했습니다.');
  });

  $('btn-save-card').addEventListener('click', async () => {
    if (!state.result || state.result.error) return;
    try {
      const { bytes } = await downloadShareCard(state.result);
      toast(`요약 카드 PNG를 저장했습니다 (${Math.max(1, Math.round(bytes / 1024))}KB).`);
    } catch (err) {
      console.warn(err);
      toast('카드 저장에 실패했습니다. 브라우저 다운로드 설정을 확인해 주세요.');
    }
  });
}

/* ── 초기화 ──────────────────────────────── */
function init() {
  state.selection = readSelectionFromUrl();
  renderConditionBar();
  bindConditionBar();
  renderDataNote();

  $('api-badge').textContent = snapshot.meta?.apiConnected === true ? 'API 연동' : '데모';
  $('foot-week').textContent = `측정 주: ${WEEK}`;

  const mapNote = $('map-note');
  mapController = createMapController($('map'), {
    onTileError: () => {
      mapNote.textContent =
        '지도 타일을 불러오지 못했습니다 — 오른쪽 코스 타임라인으로 확인해 주세요. · 지도 © OpenStreetMap';
    },
  });
  if (!mapController.ok) {
    mapNote.textContent = '지도를 불러오지 못해 코스 타임라인으로 보여드립니다.';
  }

  bindShareButtons();
  window.addEventListener('resize', () => mapController?.invalidate());
  generate();

  // 테스트·검증용 훅 (화면에는 노출되지 않음)
  window.__galmanhande = {
    getState: () => state,
    shareCardDataUrl: async () => shareCardDataUrl(state.result),
    select: (patch) => {
      setSelection(patch);
      return state.result;
    },
    modes: MODES,
  };
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
