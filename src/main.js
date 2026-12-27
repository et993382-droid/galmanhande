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
import { loadGenrankSnapshot, sourceInfo, formatKstDateTime, SOURCE_LABEL } from './lib/genrank.js';
import './styles.css';

const RANK_SHORT = {
  'places-travel-attractions': '관광 명소',
  'places-shopping': '쇼핑',
  'places-cultural': '박물관·문화',
  'places-entertainment': '엔터',
  'events-cultural': '문화 이벤트',
};

const ROUTE_BUDGET = { ...ROUTE_BUDGET_DEFAULT, ...(catalog.routeBudget ?? {}) };

const state = {
  selection: { departureId: 'sangdo', companionId: 'family', mode: 'both', age: 'young' },
  result: null,
  // 지금 화면에 쓰는 순위 스냅샷: 번들된 정적 스냅샷 → (라이브 프록시가 있으면) API 응답 스냅샷
  snapshot,
  source: sourceInfo(snapshot),
  live: null,
  refreshing: false,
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
function badgeTitle(g) {
  const parts = [`GenRank.com ${g.name}`];
  if (g.score !== null && g.score !== undefined) parts.push(`점수 ${g.score}`);
  if (Number.isFinite(g.previousRank)) {
    const diff = g.previousRank - g.rank;
    parts.push(`지난주 ${g.previousRank}위${diff > 0 ? ` (▲${diff})` : diff < 0 ? ` (▼${Math.abs(diff)})` : ' (변동 없음)'}`);
  } else if (g.previousRank === null) {
    parts.push('지난주 순위 없음');
  }
  return parts.join(' · ');
}

function badgesHtml(stop) {
  return (stop.genrank ?? [])
    .slice(0, 2)
    .map(
      (g) =>
        `<span class="badge-rank" title="${escapeHtml(badgeTitle(g))}">GenRank ${escapeHtml(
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
  const same = c.kmDiff === 0 && c.minutesDiff === 0;
  const note = same
    ? '지금 출발지가 바로 서울 인기 코스 권역이라 두 코스의 이동 거리·시간이 같습니다.'
    : `같은 출발지 기준으로 내 동네 동선 코스가 이동 <b>${escapeHtml(formatMinutes(c.minutesDiff))}</b> ·
        <b>${escapeHtml(formatKm(c.kmDiff))}</b> 짧습니다. 왕복 기준 약
        ${escapeHtml(formatMinutes(c.roundTripMinutesDiff))} 차이 (추정).${
          c.minutesDiff < 10 ? ' 출발지가 인기 코스 권역과 가까우면 차이가 작아집니다.' : ''
        }`;
  return `
    <section class="compare" aria-label="이동 비교">
      <div class="compare-row">
        <span class="course-key course-key--route" aria-hidden="true"></span>
        <span class="cmp-name">내 동네 동선</span>
        <span class="cmp-val">${escapeHtml(res.route.totalKmLabel)} · ${escapeHtml(res.route.totalTimeLabel)}</span>
      </div>
      <div class="compare-row">
        <span class="course-key course-key--ai" aria-hidden="true"></span>
        <span class="cmp-name">서울 인기 코스</span>
        <span class="cmp-val">${escapeHtml(res.ai.totalKmLabel)} · ${escapeHtml(res.ai.totalTimeLabel)}</span>
      </div>
      <p class="compare-note">${note}</p>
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
      `<div class="ms-row"><i class="course-key course-key--route"></i><span>내 동네 동선</span><b>${escapeHtml(
        res.route.totalKmLabel,
      )} · ${escapeHtml(res.route.totalTimeLabel)}</b></div>`,
    );
  }
  if ((mode === 'ai' || mode === 'both') && res.ai) {
    rows.push(
      `<div class="ms-row"><i class="course-key course-key--ai"></i><span>서울 인기 코스</span><b>${escapeHtml(
        res.ai.totalKmLabel,
      )} · ${escapeHtml(res.ai.totalTimeLabel)}</b></div>`,
    );
  }
  $('map-summary').innerHTML = rows.join('');

  const legend = [];
  if (mode === 'route' || mode === 'both') {
    legend.push(
      '<span class="lg-item"><i class="lg-line lg-line--route"></i>내 동네 동선</span>',
    );
  }
  if ((mode === 'ai' || mode === 'both') && res.ai) {
    legend.push(
      '<span class="lg-item"><i class="lg-line lg-line--ai"></i>서울 인기 코스</span>',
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
function liveStatusLine() {
  const live = state.live;
  if (!live) return '';
  if (live.live) {
    return `<p class="data-source-note" data-live="ok"><b>${escapeHtml(SOURCE_LABEL.live)}</b> — 방금 GenRank.com API에서 ${escapeHtml(
      live.snapshot.meta?.measuredWeek ?? '-',
    )}주 순위를 불러와 배지를 다시 연결했습니다.</p>`;
  }
  if (live.attempted) {
    return `<p class="data-source-note data-source-note--warn" data-live="failed"><b>${escapeHtml(SOURCE_LABEL.snapshot)}</b> — 실시간 API를 불러오지 못해 저장된 스냅샷으로 보여드립니다 (${escapeHtml(
      live.reason ?? 'error',
    )}).</p>`;
  }
  if (live.reason === 'no-key' || live.reason === 'invalid-key-format') {
    return `<p class="data-source-note" data-live="no-key"><b>${escapeHtml(SOURCE_LABEL.snapshot)}</b> — 로컬 .env에 <code>GENRANK_API_KEY</code>를 넣고 <code>npm run dev</code>로 열면 지금 GenRank API 순위를 바로 불러옵니다.</p>`;
  }
  return `<p class="data-source-note" data-live="static"><b>${escapeHtml(SOURCE_LABEL.snapshot)}</b> — 정적 배포에는 API 프록시가 없어 저장된 스냅샷을 사용합니다. (<code>npm run fetch:genrank</code>로 API에서 갱신)</p>`;
}

function renderDataNote() {
  const snap = state.snapshot;
  const m = snap.meta ?? {};
  const src = state.source;
  const cats = (snap.categories ?? []).map((c) => c.name).join(' · ');
  const week = m.measuredWeek ?? '-';
  $('data-note-body').innerHTML = `
    <p class="data-source-note" data-source="${escapeHtml(src.kind)}"><b>출처 배지: ${escapeHtml(src.label)}</b> — ${escapeHtml(src.detail)}</p>
    <ul>
      <li><b>실제 공개 값</b>: GenRank.com ${escapeHtml(week)}주 주간 순위(수집 ${
        src.kind === 'live' && src.collectedAtTime
          ? escapeHtml(formatKstDateTime(src.collectedAtTime))
          : escapeHtml(m.collectedAt ?? '-')
      }). 카테고리: ${escapeHtml(cats)}. 장소 카드·지도 핀·공유 카드의 <b>GenRank 순위 배지</b>는 이 순위표의 실제 값입니다.</li>
      <li><b>장소 연결</b>: 배지는 순위 번호가 아니라 GenRank 장소 ID(slug)로 찾습니다. 순위가 뒤바뀌거나 새 장소가 들어오거나 순위권 밖으로 빠져도 각 장소에 현재 순위만 붙고, 빠진 장소는 배지가 사라집니다.</li>
      <li><b>예시·추정 값</b>: 장소 좌표(근사치), 직선거리를 도로 거리로 환산한 값(×1.32), 대중교통·차량 예상 시간, 환승 횟수, 주의 메모, 동행·연령대별 적합도.</li>
      <li><b>서울 인기 명소 코스</b>: 출발지를 묻지 않았을 때 AI가 흔히 추천하는 서울 인기 명소를 실제로 하루에 갈 만한 한 권역 안의 오전·점심·오후 순서로 엮은 예시입니다(출발지 미고려). 출발지를 고려하지 않아 모든 출발지에서 같은 코스를 보여 주며, 출발지와 멀면 이동이 길어집니다.</li>
      <li><b>내 동네 권역 동선 코스</b>: 선택한 출발지 반경 ${escapeHtml(
        String(catalog.routeMaxKm ?? 3),
      )}km 안의 실제 장소 중 프로필에 맞는 곳을 오전·점심·오후 순서로 이어, 총 이동 ${escapeHtml(
        `${ROUTE_BUDGET.minKm}~${ROUTE_BUDGET.maxKm}km · ${ROUTE_BUDGET.minMinutes}~${ROUTE_BUDGET.maxMinutes}분`,
      )} 안에 드는 2~3곳 조합을 고릅니다. 3곳이 예산 안에 들면 3곳 알찬 코스, 아니면 가까운 2곳 반나절 코스가 됩니다.</li>
      <li>측정 주 ${escapeHtml(week)} (주 시작 ${escapeHtml(
        m.weekStart ?? '-',
      )}) · 출처: GenRank.com · GenRank 개발·영상 공모전 2027 출품작</li>
    </ul>
    ${liveStatusLine()}
    <p class="data-refresh-row"><button type="button" class="btn-line" id="btn-refresh-rank">GenRank API로 지금 다시 불러오기</button></p>`;
  $('btn-refresh-rank')?.addEventListener('click', () => refreshLiveRanks({ silent: false, fresh: true }));
}

function syncSourceChrome() {
  const badge = $('api-badge');
  if (!badge) return;
  const src = state.source;
  badge.textContent = src.label;
  badge.dataset.source = src.kind;
  badge.title = `${src.detail} — 눌러서 데이터 안내 보기`;
  const week = state.snapshot.meta?.measuredWeek ?? '-';
  $('foot-week').textContent = `측정 주: ${week}`;
}

/* ── 라이브 API(로컬 프록시) — 없으면 조용히 스냅샷 유지 ── */
async function refreshLiveRanks({ silent = false, fresh = false } = {}) {
  if (state.refreshing) return state.live;
  // Vite 개발/preview 서버의 프록시 플러그인이 심어 둔 힌트. 정적 배포에는 없으므로 404 요청도 생기지 않는다.
  const hint = typeof window !== 'undefined' ? window.__GENRANK_LIVE_PROXY__ : null;
  if (!hint) {
    state.live = { snapshot, source: sourceInfo(snapshot), live: false, attempted: false, reason: 'no-proxy' };
    renderDataNote();
    if (!silent) toast('정적 페이지에서는 저장된 스냅샷을 사용합니다. 로컬 npm run dev(키 설정)에서는 API 순위를 바로 불러옵니다.');
    return state.live;
  }
  if (!hint.available) {
    state.live = { snapshot, source: sourceInfo(snapshot), live: false, attempted: false, reason: hint.reason || 'no-key' };
    state.snapshot = snapshot;
    state.source = sourceInfo(snapshot);
    syncSourceChrome();
    renderDataNote();
    if (!silent) toast('로컬 .env에 GENRANK_API_KEY를 넣고 다시 열면 GenRank API 순위를 바로 불러옵니다.');
    return state.live;
  }
  state.refreshing = true;
  const badge = $('api-badge');
  if (!silent && badge) {
    badge.textContent = '불러오는 중';
    badge.dataset.source = 'loading';
  }
  try {
    const out = await loadGenrankSnapshot({
      staticSnapshot: snapshot,
      fetchImpl: typeof window.fetch === 'function' ? window.fetch.bind(window) : null,
      baseUrl: document.baseURI,
      fresh,
    });
    state.live = out;
    if (out.live) {
      state.snapshot = out.snapshot;
      state.source = out.source;
      syncSourceChrome();
      renderDataNote();
      generate();
      if (!silent) toast(`GenRank API에서 ${out.snapshot.meta?.measuredWeek ?? ''}주 순위를 불러왔습니다.`);
    } else {
      state.snapshot = snapshot;
      state.source = sourceInfo(snapshot);
      syncSourceChrome();
      if (!silent) {
        if (out.attempted) {
          renderDataNote();
          toast('실시간 API를 불러오지 못해 저장된 스냅샷으로 보여드립니다.');
        } else if (out.reason === 'no-key' || out.reason === 'invalid-key-format') {
          renderDataNote();
          toast('로컬 .env에 GENRANK_API_KEY를 넣고 npm run dev로 열면 API 순위를 바로 불러옵니다.');
        } else {
          renderDataNote();
          toast('정적 페이지에서는 저장된 스냅샷을 사용합니다. npm run dev에서는 API 순위를 바로 불러옵니다.');
        }
      }
    }
    return out;
  } finally {
    state.refreshing = false;
  }
}

/* ── 생성 ────────────────────────────────── */
function generate({ scroll = false } = {}) {
  try {
    const res = buildResult({
      snapshot: state.snapshot,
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
    `내 동네 동선 코스: ${res.route.stops.map((s) => s.name).join(' → ')} (${res.route.totalKmLabel} · ${res.route.totalTimeLabel})`,
  );
  if (res.ai) {
    lines.push(
      `서울 인기 코스: ${res.ai.stops.map((s) => s.name).join(' → ')} (${res.ai.totalKmLabel} · ${res.ai.totalTimeLabel})`,
    );
  }
  if (res.compare) {
    const same = res.compare.kmDiff === 0 && res.compare.minutesDiff === 0;
    lines.push(
      same
        ? '이동 차이 없음 (지금 출발지가 서울 인기 코스 권역)'
        : `이동 ${formatMinutes(res.compare.minutesDiff)} · ${formatKm(res.compare.kmDiff)} 차이 (편도 추정)`,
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
  syncSourceChrome();

  // 출처 배지를 누르면 데이터 안내를 펼쳐 보여준다.
  $('api-badge').addEventListener('click', () => {
    const details = document.querySelector('details.data-note');
    if (!details) return;
    details.open = true;
    details.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  });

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
    getSource: () => state.source,
    getSnapshotMeta: () => state.snapshot.meta ?? {},
    refreshLive: (opts) => refreshLiveRanks({ silent: false, fresh: true, ...(opts ?? {}) }),
    shareCardDataUrl: async () => shareCardDataUrl(state.result),
    select: (patch) => {
      setSelection(patch);
      return state.result;
    },
    modes: MODES,
  };

  // 로컬 API 프록시가 있으면(키 설정 + npm run dev/preview) 지금 GenRank API 순위를 받아 다시 그린다.
  // 없거나 실패하면 번들된 스냅샷을 그대로 쓴다.
  refreshLiveRanks({ silent: true });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
