// 갈만한데? — 메인 스크립트. 조건 칩 → 코스 비교 카드 → 지도 → 공유.

import snapshot from './data/genrank-snapshot.json';
import catalog from './data/catalog.json';
import { buildResult, normalizeSelection } from './lib/course.js';
import { formatKm, formatMinutes, formatTimeRange, escapeHtml } from './lib/format.js';
import { createMapController } from './lib/map.js';
import { downloadShareCard, shareCardDataUrl } from './lib/share-card.js';
import './styles.css';

const MODES = [
  {
    id: 'compare',
    name: 'AI 환상 vs 현실 비교',
    hint: '순위만 보고 이은 환상 코스와 출발 동네 기준 현실 동선 코스를 나란히 비교해요.',
  },
  {
    id: 'safe',
    name: '만장일치 안전픽',
    hint: '출발지에서 가깝고 GenRank 상위권인 곳만 골라 무난한 한 코스로 추천해요.',
  },
];

const WEEK = snapshot.meta?.measuredWeek ?? '2026-52';

const state = {
  selection: { departureId: 'sangdo', companionId: 'family', mode: 'compare' },
  result: null,
};

let mapController = null;
let busy = false;
let toastTimer = null;

const $ = (id) => document.getElementById(id);

/* ── 칩 렌더 ─────────────────────────────── */
function renderChips() {
  const depEl = $('chips-departure');
  depEl.innerHTML = catalog.departures
    .map(
      (d) => `<button type="button" class="chip" data-value="${escapeHtml(d.id)}" aria-pressed="${
        state.selection.departureId === d.id
      }" title="${escapeHtml(d.detail ?? '')}">${escapeHtml(d.name)}</button>`,
    )
    .join('');

  const compEl = $('chips-companion');
  compEl.innerHTML = catalog.companions
    .map(
      (c) => `<button type="button" class="chip" data-value="${escapeHtml(c.id)}" aria-pressed="${
        state.selection.companionId === c.id
      }">${escapeHtml(c.name)}</button>`,
    )
    .join('');

  const modeEl = $('chips-mode');
  modeEl.innerHTML = MODES.map(
    (m) =>
      `<button type="button" class="chip ${
        m.id === 'compare' ? 'chip--fantasy' : 'chip--reality'
      }" data-value="${m.id}" aria-pressed="${state.selection.mode === m.id}">${escapeHtml(
        m.name,
      )}</button>`,
  ).join('');

  const companion = catalog.companions.find((c) => c.id === state.selection.companionId);
  $('companion-hint').textContent = companion?.tagline ?? '';
  const mode = MODES.find((m) => m.id === state.selection.mode);
  $('mode-hint').textContent = mode?.hint ?? '';

  depEl.querySelectorAll('button').forEach((btn) =>
    btn.addEventListener('click', () => {
      state.selection.departureId = btn.dataset.value;
      afterSelectionChange();
    }),
  );
  compEl.querySelectorAll('button').forEach((btn) =>
    btn.addEventListener('click', () => {
      state.selection.companionId = btn.dataset.value;
      afterSelectionChange();
    }),
  );
  modeEl.querySelectorAll('button').forEach((btn) =>
    btn.addEventListener('click', () => {
      state.selection.mode = btn.dataset.value;
      afterSelectionChange();
    }),
  );
}

function afterSelectionChange() {
  renderChips();
  generate();
}

/* ── 결과 렌더 ───────────────────────────── */
function stopHtml(stop, courseKind) {
  const links = stop.mapLinks;
  const leaders = stop.leaders
    .map((l) => `<li><span>${l.rank}위</span> ${escapeHtml(l.name)}</li>`)
    .join('');
  const sampleNote =
    stop.coordinateKind === 'sample-branch'
      ? `<p class="stop-note">${escapeHtml(
          stop.note ?? '고정된 매장이 아니라 앞 장소 인근에 있다고 가정한 예시 좌표예요.',
        )}</p>`
      : '';
  return `
    <li class="stop">
      <div class="slot slot--${courseKind}">${escapeHtml(stop.slot)}</div>
      <div class="stop-body">
        <div class="stop-head">
          <h4>${escapeHtml(stop.name)}</h4>
          <span class="badge-rank">${escapeHtml(stop.categoryName)} ${stop.rank}위</span>
        </div>
        <p class="stop-meta">${escapeHtml(stop.coordinateLabel)}${
          stop.areaHint ? ` · ${escapeHtml(stop.areaHint)}` : ''
        } · 측정 주 ${escapeHtml(WEEK)}</p>
        <p class="stop-leg">${escapeHtml(stop.fromLabel)}에서 <b>${formatKm(
          stop.leg.km,
        )}</b> · ${escapeHtml(stop.leg.mode)} ${formatTimeRange(stop.leg.minutes)} <span class="est">추정</span></p>
        <div class="stop-links">
          <a href="${links.naver}" target="_blank" rel="noopener">네이버지도</a>
          <a href="${links.kakao}" target="_blank" rel="noopener">카카오맵</a>
          <a href="${links.google}" target="_blank" rel="noopener">구글맵</a>
        </div>
        ${sampleNote}
        <details class="leaders">
          <summary>${escapeHtml(stop.categoryName)} 순위 자세히</summary>
          <ol>${leaders}</ol>
        </details>
      </div>
    </li>`;
}

function courseCardHtml(course, { tag, theme }) {
  const themeClass = `course--${theme}`;
  return `
    <article class="course ${themeClass}">
      <header class="course-head">
        <span class="course-tag">${escapeHtml(tag)}</span>
        <h3>${escapeHtml(course.title)}</h3>
        <p class="course-sub">${escapeHtml(course.subtitle)}</p>
      </header>
      <dl class="metrics">
        <div><dt>총 직선거리</dt><dd>${course.totalKmLabel}</dd></div>
        <div><dt>예상 이동시간</dt><dd>${escapeHtml(course.totalTimeLabel)}</dd></div>
        <div class="metric-score">
          <dt>동선 현실성 (앱 추정)</dt>
          <dd><b>${course.realismScore}</b><span>/100</span></dd>
          <div class="bar"><i style="width:${course.realismScore}%"></i></div>
        </div>
      </dl>
      <ol class="stops">
        ${course.stops.map((s) => stopHtml(s, theme)).join('')}
      </ol>
    </article>`;
}

function compareBannerHtml(res) {
  const c = res.compare;
  const ratio =
    c.kmRatio >= 10 ? `약 ${Math.round(c.kmRatio)}배` : `${c.kmRatio.toFixed(1)}배`;
  return `
    <div class="compare-banner">
      <p class="banner-big">현실 코스는 환상 코스보다 <em>${formatKm(
        c.kmSaved,
      )}</em> 가깝고, <em>${formatMinutes(c.minutesSaved)}</em> 덜 걸려요.</p>
      <p class="banner-sub">이동 거리 ${ratio} 차이 · 현실성 점수 ${res.reality.realismScore} vs ${
        res.fantasy.realismScore
      }</p>
    </div>`;
}

function runnersUpHtml(res) {
  const labels = { morning: '오전', lunch: '점심', afternoon: '오후' };
  const rows = Object.entries(res.runnersUp ?? {})
    .map(([key, list]) => {
      if (!list?.length) return '';
      const items = list
        .map(
          (r) =>
            `${escapeHtml(r.name)} <small>${escapeHtml(r.categoryName)} ${r.rank}위</small>`,
        )
        .join(' · ');
      return `<li><span class="ru-slot">${labels[key] ?? key}</span>${items}</li>`;
    })
    .join('');
  if (!rows) return '';
  return `
    <div class="runners">
      <h4>이 자리의 다른 후보</h4>
      <ul>${rows}</ul>
      <p class="runners-note">AI별 응답 분할(6곳 중 몇 곳이 1위로 꼽았는지)은 공개 API 연동 후 표시돼요. 지금은 GenRank 주간 종합 순위 기준이에요.</p>
    </div>`;
}

function renderResult(res) {
  const el = $('result');
  const tip = `<p class="companion-tip"><b>${escapeHtml(res.companion.name)} 팁</b>${escapeHtml(
    res.companion.tip,
  )}</p>`;

  if (res.mode === 'compare' && res.fantasy) {
    el.innerHTML = `
      <div class="course-grid">
        ${courseCardHtml(res.fantasy, { tag: 'AI 환상 코스 · 순위만 보고 이어 붙임', theme: 'fantasy' })}
        ${courseCardHtml(res.reality, { tag: '현실 동선 코스 · 출발지 기준', theme: 'reality' })}
      </div>
      ${compareBannerHtml(res)}
      ${tip}`;
  } else {
    el.innerHTML = `
      ${courseCardHtml(res.reality, { tag: '만장일치 안전픽 · 상위권 + 출발지 근처', theme: 'reality' })}
      ${tip}
      ${runnersUpHtml(res)}`;
  }
}

function skeletonHtml() {
  return `<div class="course-grid" aria-hidden="true"><div class="skeleton-card"></div><div class="skeleton-card"></div></div>`;
}

function renderError(err) {
  const el = $('result');
  el.innerHTML = `
    <div class="error-panel" role="alert">
      <h3>코스를 만들지 못했어요</h3>
      <p>${escapeHtml(err?.message ?? '잠시 후 다시 시도해 주세요.')}</p>
      <button type="button" class="btn-chip" id="btn-retry">다시 시도</button>
    </div>`;
  $('btn-retry')?.addEventListener('click', () => generateWithSkeleton());
}

/* ── 데이터 안내 ─────────────────────────── */
function renderDataNote() {
  const m = snapshot.meta ?? {};
  $('data-note-body').innerHTML = `
    <ul>
      <li><b>실제 공개 값</b>: 카테고리별 순위와 장소 이름 — GenRank.com <a href="${escapeHtml(
        m.sourceUrl ?? 'https://www.genrank.com/ko-kr/contest',
      )}" target="_blank" rel="noopener">공모전 페이지</a>에 공개된 <b>${escapeHtml(
        m.measuredWeek ?? WEEK,
      )}</b> 리더 순위(수집일 ${escapeHtml(m.collectedAt ?? '-')}).</li>
      <li><b>예시·추정 값</b>: 장소 좌표(근사치), 프랜차이즈·활동의 인근 지점 위치, 직선거리 기준 이동시간, 동선 현실성 점수, 동행별 가중치(앱 기획 규칙).</li>
      <li><b>미연동</b>: GenRank 공개 API는 아직 연결하지 않았어요. 지금은 키 없이 공개 페이지 스냅샷으로 동작하고, AI별 응답 분할은 API 연동 후 표시됩니다.</li>
      <li>측정 주 ${escapeHtml(m.measuredWeek ?? WEEK)} (주 시작 ${escapeHtml(
        m.weekStart ?? '-',
      )}) · 출처: GenRank.com · <a href="https://www.genrank.com/ko-kr/contest" target="_blank" rel="noopener">공모전 원문</a></li>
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
    });
    state.result = res;
    if (res.error) {
      renderError(res.error);
      mapController?.render(null);
      return;
    }
    renderResult(res);
    mapController?.render(res);
    updateMapTools(res);
    updateUrl();
    if (scroll) {
      $('result').scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  } catch (err) {
    console.error(err);
    renderError({ message: '계산 중 문제가 생겼어요. 다시 시도해 주세요.' });
  }
}

function generateWithSkeleton() {
  if (busy) return;
  busy = true;
  const el = $('result');
  el.innerHTML = skeletonHtml();
  el.setAttribute('aria-busy', 'true');
  const watchdog = window.setTimeout(() => {
    if (!busy) return;
    busy = false;
    el.removeAttribute('aria-busy');
    renderError({
      message: '응답이 조금 느려요. 기기나 네트워크 상태를 확인한 뒤 다시 시도해 주세요.',
    });
  }, 2500);
  window.setTimeout(() => {
    window.clearTimeout(watchdog);
    if (!busy) return;
    busy = false;
    el.removeAttribute('aria-busy');
    generate({ scroll: true });
  }, 320);
}

/* ── URL 상태 ────────────────────────────── */
function updateUrl() {
  const p = new URLSearchParams();
  p.set('from', state.selection.departureId);
  p.set('with', state.selection.companionId);
  p.set('mode', state.selection.mode);
  window.history.replaceState(null, '', `${window.location.pathname}?${p.toString()}`);
}

function readSelectionFromUrl() {
  const sp = new URLSearchParams(window.location.search);
  return normalizeSelection(catalog, {
    from: sp.get('from'),
    with: sp.get('with'),
    mode: sp.get('mode'),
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
  const lines = [`[갈만한데?] ${res.departure.name} 출발 · ${res.companion.name}`];
  if (res.fantasy) {
    lines.push(
      `AI 환상 코스: ${res.fantasy.stops.map((s) => s.name).join(' → ')} (${res.fantasy.totalKmLabel} · ${res.fantasy.totalTimeLabel})`,
    );
  }
  lines.push(
    `현실 동선 코스: ${res.reality.stops.map((s) => s.name).join(' → ')} (${res.reality.totalKmLabel} · ${res.reality.totalTimeLabel})`,
  );
  if (res.compare) {
    lines.push(
      `현실 코스가 ${formatKm(res.compare.kmSaved)} · ${formatMinutes(res.compare.minutesSaved)} 아껴요.`,
    );
  }
  lines.push(`측정 주: ${res.week} · 출처: GenRank.com`);
  lines.push(window.location.href);
  return lines.join('\n');
}

function bindShareButtons() {
  $('btn-copy-link').addEventListener('click', async () => {
    const ok = await copyText(window.location.href);
    toast(ok ? '이 조건의 링크를 복사했어요.' : '링크 복사가 안 됐어요. 주소창의 주소를 복사해 주세요.');
  });

  $('btn-copy-text').addEventListener('click', async () => {
    if (!state.result || state.result.error) return;
    const ok = await copyText(shareText(state.result));
    toast(ok ? '코스 요약 텍스트를 복사했어요.' : '텍스트 복사가 안 됐어요.');
  });

  $('btn-save-card').addEventListener('click', async () => {
    if (!state.result || state.result.error) return;
    try {
      const { bytes } = await downloadShareCard(state.result);
      toast(`요약 카드 PNG를 저장했어요 (${Math.max(1, Math.round(bytes / 1024))}KB).`);
    } catch (err) {
      console.warn(err);
      toast('카드 저장에 실패했어요. 브라우저 다운로드 설정을 확인해 주세요.');
    }
  });
}

function updateMapTools(res) {
  const tools = $('map-tools');
  const show = res.mode === 'compare' && Boolean(res.fantasy);
  tools.hidden = !show;
  tools.querySelectorAll('button').forEach((b) =>
    b.setAttribute('aria-pressed', String(b.dataset.focus === 'all')),
  );
}

function bindMapTools() {
  $('map-tools')
    .querySelectorAll('button')
    .forEach((btn) =>
      btn.addEventListener('click', () => {
        mapController?.focus(btn.dataset.focus);
        $('map-tools')
          .querySelectorAll('button')
          .forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
      }),
    );
}

/* ── 초기화 ──────────────────────────────── */
function init() {
  state.selection = readSelectionFromUrl();
  renderChips();
  renderDataNote();

  $('api-badge').textContent =
    snapshot.meta?.apiConnected === true
      ? `GenRank API 연동 · 측정 주 ${WEEK}`
      : 'AI 미연동 데모 · 일부 좌표 예시';
  $('foot-week').textContent = `측정 주: ${WEEK}`;

  const mapNote = $('map-note');
  mapController = createMapController($('map'), {
    onTileError: () => {
      mapNote.textContent =
        '지도 타일을 불러오지 못했어요 — 위 코스 목록으로 확인해 주세요. · 지도 © OpenStreetMap';
    },
  });
  if (!mapController.ok) {
    mapNote.textContent = '지도를 불러오지 못해 코스 목록으로 보여드려요.';
  }

  $('btn-generate').addEventListener('click', () => generateWithSkeleton());
  bindShareButtons();
  bindMapTools();

  window.addEventListener('hashchange', () => {}); // 해시 라우팅 없음
  window.addEventListener('resize', () => mapController?.invalidate());

  generate();

  // 테스트·검증용 훅 (화면에는 노출되지 않음)
  window.__galmanhande = {
    getState: () => state,
    shareCardDataUrl: async () => shareCardDataUrl(state.result),
    select: (patch) => {
      state.selection = normalizeSelection(catalog, {
        from: patch?.from ?? state.selection.departureId,
        with: patch?.with ?? state.selection.companionId,
        mode: patch?.mode ?? state.selection.mode,
      });
      renderChips();
      generate();
      return state.result;
    },
  };
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
