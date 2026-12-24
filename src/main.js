// 갈만한데? — 메인 스크립트. 조건 칩 → 한눈에 비교 → 코스 카드 → 지도 → 공유.

import snapshot from './data/genrank-snapshot.json';
import catalog from './data/catalog.json';
import { buildResult, normalizeSelection, ageBandsFor } from './lib/course.js';
import { formatKm, formatMinutes, formatTimeRange, escapeHtml } from './lib/format.js';
import { createMapController } from './lib/map.js';
import { downloadShareCard, shareCardDataUrl } from './lib/share-card.js';
import './styles.css';

const MODES = [
  {
    id: 'compare',
    name: '나란히 비교',
    hint: 'AI가 막 고른 코스와 집 근처 현실 코스를 거리·시간으로 바로 비교해요.',
  },
  {
    id: 'safe',
    name: '안전픽 한 코스',
    hint: '출발지에서 가깝고 순위도 높은 곳만 모아 무난한 한 코스로 보여드려요.',
  },
];

const WEEK = snapshot.meta?.measuredWeek ?? '2026-52';

const state = {
  selection: { departureId: 'sangdo', companionId: 'family', mode: 'compare', age: 'young' },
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

  const companion = catalog.companions.find((c) => c.id === state.selection.companionId);
  $('companion-hint').textContent = companion?.tagline ?? '';

  // 아이랑일 때만 아이 연령대 3단계를 보여 준다.
  const bands = ageBandsFor(catalog, companion);
  const agePicker = $('age-picker');
  agePicker.hidden = bands.length === 0;
  if (bands.length > 0) {
    $('chips-age').innerHTML = bands
      .map(
        (b) => `<button type="button" class="chip chip--age" data-value="${escapeHtml(
          b.id,
        )}" aria-pressed="${state.selection.age === b.id}" title="${escapeHtml(b.desc ?? '')}">${escapeHtml(
          b.name,
        )}</button>`,
      )
      .join('');
    const selectedBand = bands.find((b) => b.id === state.selection.age);
    $('age-hint').textContent = selectedBand?.desc ?? '';
    $('chips-age')
      .querySelectorAll('button')
      .forEach((btn) =>
        btn.addEventListener('click', () => setSelection({ age: btn.dataset.value })),
      );
  }

  const modeEl = $('chips-mode');
  modeEl.innerHTML = MODES.map(
    (m) =>
      `<button type="button" class="chip" data-value="${m.id}" aria-pressed="${
        state.selection.mode === m.id
      }">${escapeHtml(m.name)}</button>`,
  ).join('');
  const mode = MODES.find((m) => m.id === state.selection.mode);
  $('mode-hint').textContent = mode?.hint ?? '';

  depEl.querySelectorAll('button').forEach((btn) =>
    btn.addEventListener('click', () => setSelection({ from: btn.dataset.value })),
  );
  compEl.querySelectorAll('button').forEach((btn) =>
    btn.addEventListener('click', () => setSelection({ with: btn.dataset.value })),
  );
  modeEl.querySelectorAll('button').forEach((btn) =>
    btn.addEventListener('click', () => setSelection({ mode: btn.dataset.value })),
  );
}

function setSelection(patch) {
  state.selection = normalizeSelection(catalog, {
    from: patch.from ?? state.selection.departureId,
    with: patch.with ?? state.selection.companionId,
    mode: patch.mode ?? state.selection.mode,
    age: patch.age ?? state.selection.age,
  });
  renderChips();
  generate();
}

/* ── 결과 렌더 ───────────────────────────── */
function stopHtml(stop, courseKind) {
  const links = stop.mapLinks;
  const leaders = stop.leaders
    .map((l) => `<li><span>${l.rank}위</span> ${escapeHtml(l.name)}</li>`)
    .join('');
  const metaParts = [];
  if (stop.areaHint) metaParts.push(escapeHtml(stop.areaHint));
  if (stop.ageNote) metaParts.push(`<b class="age-note">${escapeHtml(stop.ageNote)}</b>`);
  const metaHtml = metaParts.length
    ? `<p class="stop-meta">${metaParts.join(' · ')}</p>`
    : '';
  const detailNote = `${escapeHtml(stop.coordinateLabel)}${
    stop.note ? ` — ${escapeHtml(stop.note)}` : ''
  }`;
  return `
    <li class="stop">
      <div class="slot slot--${courseKind}">${escapeHtml(stop.slot)}</div>
      <div class="stop-body">
        <div class="stop-head">
          <h4>${escapeHtml(stop.name)}</h4>
          <span class="badge-rank">${escapeHtml(stop.categoryName)} ${stop.rank}위</span>
        </div>
        ${metaHtml}
        <p class="stop-leg">${escapeHtml(stop.fromLabel)}에서 <b>${formatKm(
          stop.leg.km,
        )}</b> · ${escapeHtml(stop.leg.mode)} ${formatTimeRange(stop.leg.minutes)} <span class="est">추정</span></p>
        <div class="stop-links">
          <a href="${links.naver}" target="_blank" rel="noopener">네이버지도</a>
          <a href="${links.kakao}" target="_blank" rel="noopener">카카오맵</a>
          <a href="${links.google}" target="_blank" rel="noopener">구글맵</a>
        </div>
        <details class="leaders">
          <summary>순위·좌표 자세히</summary>
          <p class="stop-note">${detailNote}</p>
          <ol>${leaders}</ol>
        </details>
      </div>
    </li>`;
}

function courseCardHtml(course, { label, badge, theme, ageBand = null }) {
  return `
    <article class="course course--${theme}">
      <header class="course-head">
        <div class="course-tags">
          <span class="course-label">${escapeHtml(label)}</span>
          <span class="course-badge">${escapeHtml(badge)}</span>
        </div>
        <h3>${escapeHtml(course.title)}</h3>
        <p class="course-sub">${escapeHtml(course.subtitle)}</p>
        ${
          ageBand
            ? `<p class="age-fit"><b>${escapeHtml(ageBand.short)} 맞춤</b> · ${escapeHtml(ageBand.fitLine)}</p>`
            : ''
        }
      </header>
      <dl class="metrics">
        <div><dt>총 거리</dt><dd>${escapeHtml(course.totalKmLabel)}</dd></div>
        <div><dt>이동 시간</dt><dd>${escapeHtml(formatMinutes(course.totalMinutes))}</dd></div>
        <div class="metric-score">
          <dt>갈 만한 점수 (앱 추정)</dt>
          <dd><b>${course.realismScore}</b><span>/100</span></dd>
          <div class="bar"><i style="width:${course.realismScore}%"></i></div>
        </div>
      </dl>
      <ol class="stops">
        ${course.stops.map((s) => stopHtml(s, theme)).join('')}
      </ol>
    </article>`;
}

function compareHeroHtml(res) {
  const c = res.compare;
  const ratio =
    c.kmRatio >= 10 ? `약 ${Math.round(c.kmRatio)}배 차이!` : `약 ${c.kmRatio.toFixed(1)}배 차이!`;
  return `
    <section class="compare-hero" aria-label="한눈에 비교">
      <div class="compare-top">
        <span class="compare-eyebrow">한눈에 비교</span>
        <span class="ratio-badge">${escapeHtml(ratio)}</span>
      </div>
      <div class="compare-grid">
        <div class="compare-col compare-col--fantasy">
          <span class="cc-label">AI가 막 고른 코스</span>
          <strong class="cc-time"><small>이동</small> ${escapeHtml(
            formatMinutes(res.fantasy.totalMinutes),
          )}</strong>
          <span class="cc-km">총 ${escapeHtml(res.fantasy.totalKmLabel)}</span>
        </div>
        <span class="compare-vs" aria-hidden="true">vs</span>
        <div class="compare-col compare-col--reality">
          <span class="cc-label">집 근처 현실 코스</span>
          <strong class="cc-time"><small>이동</small> ${escapeHtml(
            formatMinutes(res.reality.totalMinutes),
          )}</strong>
          <span class="cc-km">총 ${escapeHtml(res.reality.totalKmLabel)}</span>
        </div>
      </div>
      <p class="compare-save">집 근처 현실 코스가 <b>${escapeHtml(
        formatKm(c.kmSaved),
      )}</b> 더 가깝고 <b>${escapeHtml(formatMinutes(c.minutesSaved))}</b> 덜 걸려요.</p>
    </section>`;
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

function tipHtml(res) {
  const who = res.ageBand ? `${res.companion.name} · ${res.ageBand.short}` : res.companion.name;
  return `<p class="companion-tip"><b>${escapeHtml(who)} 팁</b>${escapeHtml(
    res.companion.tip,
  )}</p>`;
}

function renderResult(res) {
  const el = $('result');
  const realityBadge = `총 ${formatMinutes(res.reality.totalMinutes)} ✅`;

  if (res.mode === 'compare' && res.fantasy) {
    el.innerHTML = `
      ${compareHeroHtml(res)}
      <div class="course-grid">
        ${courseCardHtml(res.fantasy, {
          label: 'AI가 막 고른 코스',
          badge: `이동만 ${formatMinutes(res.fantasy.totalMinutes)} 😱`,
          theme: 'fantasy',
        })}
        ${courseCardHtml(res.reality, {
          label: '집 근처 현실 코스',
          badge: realityBadge,
          theme: 'reality',
          ageBand: res.ageBand,
        })}
      </div>
      ${tipHtml(res)}`;
  } else {
    el.innerHTML = `
      ${courseCardHtml(res.reality, {
        label: '안전픽 · 가깝고 순위 높은 곳',
        badge: realityBadge,
        theme: 'reality',
        ageBand: res.ageBand,
      })}
      ${tipHtml(res)}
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
  const bandLines = (catalog.ageBands ?? [])
    .map((b) => `${escapeHtml(b.name)} — ${escapeHtml(b.desc)}`)
    .join(' / ');
  $('data-note-body').innerHTML = `
    <ul>
      <li><b>실제 공개 값</b>: 카테고리별 순위와 장소 이름 — GenRank.com <a href="${escapeHtml(
        m.sourceUrl ?? 'https://www.genrank.com/ko-kr/contest',
      )}" target="_blank" rel="noopener">공모전 페이지</a>에 공개된 <b>${escapeHtml(
        m.measuredWeek ?? WEEK,
      )}</b> 주간 순위(수집일 ${escapeHtml(m.collectedAt ?? '-')}).</li>
      <li><b>예시·추정 값</b>: 장소 좌표(근사치), 프랜차이즈·활동의 인근 지점 예시 좌표, 직선거리 기준 이동시간, 갈 만한 점수(앱 추정), 동행별 가중치(앱 기획 규칙).</li>
      <li><b>아이 연령대 기준</b>: ${bandLines}. 연령대에 맞지 않거나 해외·너무 먼 곳은 집 근처 현실 코스 후보에서 빠져요.</li>
      <li><b>미연동</b>: GenRank 공개 API는 아직 연결하지 않았어요. 지금은 키 없이 공개 페이지 스냅샷으로 동작하고, AI별 응답 분할은 API 연동 후 표시됩니다.</li>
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
  const cond = `${res.companion.name}${res.ageBand ? ` · ${res.ageBand.name}` : ''}`;
  const lines = [`[갈만한데?] ${res.departure.name} 출발 · ${cond}`];
  if (res.fantasy) {
    lines.push(
      `AI가 막 고른 코스: ${res.fantasy.stops.map((s) => s.name).join(' → ')} (${res.fantasy.totalKmLabel} · ${res.fantasy.totalTimeLabel})`,
    );
  }
  lines.push(
    `집 근처 현실 코스: ${res.reality.stops.map((s) => s.name).join(' → ')} (${res.reality.totalKmLabel} · ${res.reality.totalTimeLabel})`,
  );
  if (res.compare) {
    lines.push(
      `집 근처 현실 코스가 ${formatKm(res.compare.kmSaved)} · ${formatMinutes(res.compare.minutesSaved)} 아껴요.`,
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
      : '데모 버전 · 일부 정보는 예시';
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
        age: patch?.age ?? state.selection.age,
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
