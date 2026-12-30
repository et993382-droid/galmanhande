// 갈만한데 — 조건(출발·동행·연령) → 지도 경로 + 경로 타임라인 비교.

import snapshot from './data/genrank-snapshot.json';
import catalog from './data/catalog.json';
import departureIndex from './data/departure-index.json';
import {
  buildResult,
  normalizeSelection,
  ageBandsFor,
  MODES,
  ROUTE_BUDGET_DEFAULT,
  DEPARTURE_BASIS_LABEL,
  CUSTOM_DEPARTURE_ID,
} from './lib/course.js';
import {
  NEAR_PRESET_KM,
  CUSTOM_ZONE_MAX_KM,
  labelForCoords,
  resolveCustomDeparture,
  zoneLabelFor,
} from './lib/departure.js';
import {
  buildDepartureSearchEntries,
  searchDepartureEntries,
  normalizeQuery,
} from './lib/departure-search.js';
import { createNominatimSearch } from './lib/nominatim.js';
import { getDevicePosition } from './lib/geolocation.js';
import {
  formatKm,
  formatMinutes,
  formatLegSummary,
  formatTransfers,
  escapeHtml,
} from './lib/format.js';
import { createMapController } from './lib/map.js';
import { downloadShareCard, shareCardDataUrl, downloadReceiptCard, receiptCardDataUrl } from './lib/share-card.js';
import { computeFindings, renderFindingsTeaser } from './lib/findings.js';
import { renderFactStripHtml } from './lib/fact-strip.js';
import {
  buildVerdict,
  renderVerdictHtml,
  renderVerdictErrorHtml,
  renderVerdictQuickHtml,
  renderSavedVerdictsHtml,
  verdictShareText,
  verdictSavedEntry,
  upsertSavedVerdict,
  removeSavedVerdict,
  parseSavedVerdicts,
  VERDICT_STORAGE_KEY,
} from './lib/verdict.js';
import { buildCourseIcs, icsFileName } from './lib/ics.js';
import {
  computeReceipt,
  receiptText,
  renderReceiptHtml,
  blindSpotForResult,
  blindSpotRowsForSelection,
  renderBlindSpotTableHtml,
} from './lib/receipt.js';
import {
  loadGenrankSnapshot,
  sourceInfo,
  formatKstDateTime,
  SOURCE_LABEL,
  editionUrl,
  entityUrl,
  GENRANK_ORIGIN,
  isLiveApiSnapshot,
} from './lib/genrank.js';
import { buildEvidence, renderEvidenceHtml, ESTIMATE_BADGE_TEXT } from './lib/evidence.js';
import './styles.css';

const RANK_SHORT = {
  'places-travel-attractions': '관광 명소',
  'places-shopping': '쇼핑',
  'places-cultural': '박물관·문화',
  'places-entertainment': '엔터',
  'events-cultural': '문화 이벤트',
};

const ROUTE_BUDGET = { ...ROUTE_BUDGET_DEFAULT, ...(catalog.routeBudget ?? {}) };

// 내장 출발지 검색 항목(대표 출발지 6곳 + 카탈로그 장소 + 주요 서울·수도권 역·동네)과 Nominatim 폴백
const departureSearchEntries = buildDepartureSearchEntries(catalog, departureIndex.entries ?? []);
const nominatimSearch = createNominatimSearch();

const state = {
  selection: { departureId: 'sangdo', custom: null, companionId: 'family', mode: 'both', age: 'young' },
  result: null,
  // 지금 화면에 쓰는 순위 스냅샷: 번들된 정적 스냅샷 → (라이브 프록시가 있으면) API 응답 스냅샷
  snapshot,
  source: sourceInfo(snapshot),
  live: null,
  refreshing: false,
  findings: null,
  recent: null,
  recentUpdate: null,
  evidence: null,
  // v6 「지금 가면 손해?」 역전 판정기 결과 + 저장(북마크)한 판정
  verdict: null,
  savedVerdicts: [],
  // 3종 상태 UI(v4): empty(빈 결과) · slow(느린 응답) · error(요청 실패)
  uiState: 'ready',
  slowTimer: null,
  // 출발지 선택 시트 상태
  depPanel: {
    open: false,
    query: '',
    builtin: [],
    nominatim: { status: 'idle', results: [], reason: null },
    shown: [],
    statusMessage: '',
    lastAction: null,
  },
};

let mapController = null;
let toastTimer = null;
let depSearchSeq = 0;
let depSearchTimer = null;
let gpsPending = false;

const $ = (id) => document.getElementById(id);

/* ── localStorage: 최근 출발지·동행·연령·관심 코스 자동 저장/복원 ── */
const RECENT_KEY = 'galmanhande:v2:recent';

function readRecent() {
  try {
    const raw = window.localStorage.getItem(RECENT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || !parsed.selection) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeRecent(payload) {
  try {
    window.localStorage.setItem(RECENT_KEY, JSON.stringify(payload));
  } catch {
    /* 저장소를 못 쓰는 브라우저에서는 조용히 넘어간다 */
  }
}

/* ── localStorage: 저장(북마크)한 판정 — v6 ── */
function readSavedVerdicts() {
  try {
    return parseSavedVerdicts(window.localStorage.getItem(VERDICT_STORAGE_KEY));
  } catch {
    return [];
  }
}

function writeSavedVerdicts(list) {
  try {
    window.localStorage.setItem(VERDICT_STORAGE_KEY, JSON.stringify(list));
    return true;
  } catch {
    return false;
  }
}

function saveRecent(res) {
  if (!res || res.error) return;
  const prev = state.recent;
  state.recentUpdate = prev?.week && prev.week !== res.week ? { from: prev.week, to: res.week } : null;
  const payload = {
    selection: selectionRaw(state.selection),
    week: res.week,
    savedAt: new Date().toISOString(),
    departureName: res.departure.name,
    profileLabel: res.profileLabel,
    mode: res.mode,
    routeSummary: res.route.stops.map((s) => s.name).join(' → '),
    routeTotal: `${res.route.totalKmLabel} · ${res.route.totalTimeLabel}`,
    aiSummary: res.ai ? res.ai.stops.map((s) => s.name).join(' → ') : '',
    aiTotal: res.ai ? `${res.ai.totalKmLabel} · ${res.ai.totalTimeLabel}` : '',
  };
  state.recent = payload;
  writeRecent(payload);
  renderRecentStrip();
}

function selectionSignatureOf(rawLike) {
  const raw = rawLike?.selection ?? rawLike ?? {};
  return JSON.stringify([
    raw.departureId ?? raw.from,
    raw.companionId ?? raw.with,
    raw.mode ?? 'both',
    raw.age ?? null,
    raw.lat ?? raw.custom?.lat ?? null,
    raw.lng ?? raw.custom?.lng ?? null,
  ]);
}

function currentSelectionSignature() {
  return selectionSignatureOf(state.selection);
}

function renderRecentStrip() {
  const el = $('signal-recent');
  if (!el) return;
  const week = state.snapshot?.meta?.measuredWeek ?? '2026-53';
  const rec = state.recent;
  if (!rec) {
    el.innerHTML = `<span class="signal-label">측정 주 ${escapeHtml(week)} 업데이트</span><span class="signal-recent-text">GenRank ${escapeHtml(
      week,
    )} 주간 순위로 코스를 계산했습니다. 조건을 바꾸면 최근 조건이 자동 저장됩니다.</span>`;
    return;
  }
  const updated = state.recentUpdate
    ? `측정 주 ${state.recentUpdate.from} → ${state.recentUpdate.to} 업데이트`
    : rec.week && rec.week !== week
      ? `측정 주 ${rec.week} → ${week} 업데이트`
      : `측정 주 ${week} 업데이트`;
  const same = currentSelectionSignature() === selectionSignatureOf(rec);
  el.innerHTML = `<span class="signal-label">${escapeHtml(updated)}</span><span class="signal-recent-text">${
    same ? '지금 본 코스' : '지난번에 본 코스'
  }: ${escapeHtml(rec.departureName)} · ${escapeHtml(rec.profileLabel)} — ${escapeHtml(rec.routeSummary)} (${
    escapeHtml(rec.routeTotal)
  })</span><button type="button" id="btn-resume-recent">지난번에 본 코스 이어 보기</button>`;
  $('btn-resume-recent')?.addEventListener('click', () => resumeRecent());
}

function resumeRecent() {
  const rec = state.recent;
  if (!rec?.selection) return;
  state.selection = normalizeSelection(catalog, rec.selection);
  renderConditionBar();
  generate({ scroll: true });
  toast(`${state.recent.departureName} · ${state.recent.profileLabel} 코스를 다시 불러왔습니다.`);
}

function renderFindings() {
  state.findings = computeFindings({ snapshot: state.snapshot, catalog });
  const el = $('signal-findings');
  if (el && state.findings) el.innerHTML = renderFindingsTeaser(state.findings, { base: './' });
}

/* ── v6 「지금 가면 손해?」 역전 판정기 ───────────
 * 출발지 1탭 칩 → 판정 카드(인기 1위 vs 내 동네 10분컷 대안) → 실행 3종(길찾기·저장·공유) → 저장한 판정 다시 보기.
 * 판정에 실패해도(범위 밖·대안 없음·계산 오류) 판정 카드 자리에 안내와 제안 버튼을 보여 주고 코스 비교는 이어 간다.
 */
function renderVerdictQuickBar() {
  const el = $('verdict-quick');
  if (!el) return;
  el.innerHTML = renderVerdictQuickHtml({ catalog, activeId: state.selection.departureId });
}

function syncVerdictQuick() {
  const el = $('verdict-quick');
  if (!el) return;
  el.querySelectorAll('.vq-chip[data-preset]').forEach((btn) => {
    const active = btn.dataset.preset === state.selection.departureId;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', String(active));
  });
  const more = $('vq-more');
  if (more) {
    const active = state.selection.departureId === CUSTOM_DEPARTURE_ID && Boolean(state.selection.custom);
    more.classList.toggle('is-active', active);
    more.setAttribute('aria-pressed', String(active));
  }
}

function paintVerdictContent(innerHtml) {
  const el = $('verdict');
  if (!el) return;
  const listHtml = renderSavedVerdictsHtml(state.savedVerdicts, {
    week: state.snapshot?.meta?.measuredWeek ?? null,
  });
  el.innerHTML = `${innerHtml}<div class="saved-verdicts" id="saved-verdicts"${listHtml ? '' : ' hidden'}>${listHtml}</div>`;
  bindVerdictActions();
}

function renderVerdict(res) {
  try {
    const verdict = buildVerdict({
      snapshot: state.snapshot,
      catalog,
      departure: res.departure,
      profileKey: res.profileKey,
      profileLabel: res.profileLabel,
    });
    state.verdict = verdict;
    const saved = Boolean(verdict.available && state.savedVerdicts.some((e) => e.key === verdict.key));
    paintVerdictContent(renderVerdictHtml(verdict, { saved, catalog }));
  } catch (err) {
    console.warn('[verdict]', err);
    state.verdict = null;
    paintVerdictContent(
      renderVerdictErrorHtml(
        { code: 'VERDICT_FAILED', message: '판정을 계산하는 중 문제가 생겼습니다. 다시 시도해 주세요.' },
        { week: state.snapshot?.meta?.measuredWeek ?? null, catalog },
      ),
    );
  }
}

function renderVerdictError(err) {
  state.verdict = null;
  paintVerdictContent(renderVerdictErrorHtml(err, { week: state.snapshot?.meta?.measuredWeek ?? null, catalog }));
}

function toggleSavedVerdict(verdict) {
  if (!verdict?.available) return;
  const exists = state.savedVerdicts.some((e) => e.key === verdict.key);
  if (exists) {
    state.savedVerdicts = removeSavedVerdict(state.savedVerdicts, verdict.key);
    const ok = writeSavedVerdicts(state.savedVerdicts);
    toast(ok ? '저장한 판정을 삭제했습니다.' : '삭제를 저장하지 못했습니다.');
  } else {
    const entry = verdictSavedEntry(verdict);
    state.savedVerdicts = upsertSavedVerdict(state.savedVerdicts, entry);
    const ok = writeSavedVerdicts(state.savedVerdicts);
    toast(
      ok
        ? '판정을 저장했습니다. 판정기 아래 ‘저장한 판정’에서 다시 볼 수 있습니다.'
        : '브라우저 저장소를 쓸 수 없어 이번 화면에서만 기억합니다.',
    );
  }
  const saved = state.savedVerdicts.some((e) => e.key === verdict.key);
  paintVerdictContent(renderVerdictHtml(verdict, { saved, catalog }));
}

async function shareVerdict(verdict) {
  if (!verdict?.available) return;
  const text = verdictShareText(verdict, { url: window.location.href });
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({ title: `[갈만한데] ${verdict.departure.name} — ${verdict.answerTag}`, text, url: window.location.href });
      return;
    } catch (err) {
      if (err?.name === 'AbortError') return;
      /* 공유가 막힌 환경에서는 아래 복사로 대체한다 */
    }
  }
  const ok = await copyText(text);
  toast(ok ? '판정 카드 문구를 복사했습니다. 붙여넣어 보내 보세요.' : '공유·복사에 실패했습니다. 주소창의 주소를 복사해 주세요.');
}

function resumeSavedVerdict(btn) {
  const dep = btn.dataset.departure;
  const [withId, ageId] = String(btn.dataset.profile ?? '').split(':');
  const patch = {};
  if (withId) patch.with = withId;
  if (ageId) patch.age = ageId;
  if (dep === CUSTOM_DEPARTURE_ID && btn.dataset.lat && btn.dataset.lng) {
    patch.from = CUSTOM_DEPARTURE_ID;
    patch.custom = {
      lat: Number(btn.dataset.lat),
      lng: Number(btn.dataset.lng),
      label: btn.dataset.label || '선택한 위치',
    };
  } else if (dep) {
    patch.from = dep;
  }
  setSelection(patch);
  $('verdict')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  toast(`${btn.dataset.label || btn.querySelector('.sv-dep')?.textContent || '출발지'} 판정을 다시 불러왔습니다.`);
}

function removeSavedByKey(key) {
  state.savedVerdicts = removeSavedVerdict(state.savedVerdicts, key);
  writeSavedVerdicts(state.savedVerdicts);
  paintVerdictContent(renderVerdictHtml(state.verdict, { saved: false, catalog }));
  toast('저장한 판정을 삭제했습니다.');
}

function bindVerdictActions() {
  $('btn-verdict-retry')?.addEventListener('click', () => generate());
  document.querySelectorAll('#verdict .verdict-suggest[data-preset]').forEach((btn) =>
    btn.addEventListener('click', () => setSelection({ from: btn.dataset.preset })),
  );
  if (state.verdict?.available) {
    $('btn-verdict-save')?.addEventListener('click', () => toggleSavedVerdict(state.verdict));
    $('btn-verdict-share')?.addEventListener('click', () => shareVerdict(state.verdict));
  }
  document.querySelectorAll('#verdict [data-sv-resume]').forEach((btn) =>
    btn.addEventListener('click', () => resumeSavedVerdict(btn)),
  );
  document.querySelectorAll('#verdict [data-sv-remove]').forEach((btn) =>
    btn.addEventListener('click', () => removeSavedByKey(btn.dataset.svRemove)),
  );
}

/* ── 조건 바 ─────────────────────────────── */
function departureValueText(selection) {
  if (selection.departureId === CUSTOM_DEPARTURE_ID && selection.custom) return selection.custom.label;
  const d = catalog.departures.find((x) => x.id === selection.departureId);
  return d?.name ?? '출발지';
}

function renderConditionBar() {
  const depValue = $('departure-value');
  depValue.textContent = departureValueText(state.selection);
  $('btn-departure').dataset.custom = String(
    state.selection.departureId === CUSTOM_DEPARTURE_ID && Boolean(state.selection.custom),
  );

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
  syncVerdictQuick();
}

function bindConditionBar() {
  $('btn-departure').addEventListener('click', () => openDepartureSheet());
  $('sel-companion').addEventListener('change', (e) => setSelection({ with: e.target.value }));
  $('sel-age').addEventListener('change', (e) => setSelection({ age: e.target.value }));
  $('tabs')
    .querySelectorAll('button')
    .forEach((btn) =>
      btn.addEventListener('click', () => setSelection({ mode: btn.dataset.mode })),
    );
  bindDepartureSheet();
}

function selectionRaw(selection) {
  return {
    from: selection.departureId,
    with: selection.companionId,
    mode: selection.mode,
    age: selection.age,
    lat: selection.custom?.lat,
    lng: selection.custom?.lng,
    label: selection.custom?.label,
  };
}

function setSelection(patch) {
  const raw = selectionRaw(state.selection);
  if ('from' in patch) {
    raw.from = patch.from;
    if (patch.from === CUSTOM_DEPARTURE_ID) {
      raw.lat = patch.custom?.lat;
      raw.lng = patch.custom?.lng;
      raw.label = patch.custom?.label;
    } else {
      raw.lat = undefined;
      raw.lng = undefined;
      raw.label = undefined;
    }
  }
  if ('with' in patch) raw.with = patch.with;
  if ('mode' in patch) raw.mode = patch.mode;
  if ('age' in patch) raw.age = patch.age;
  state.selection = normalizeSelection(catalog, raw);
  renderConditionBar();
  generate();
}

/* ── 출발지 선택 시트(검색·내 위치) ─────────── */
function zoneHintForEntry(entry) {
  if (entry.presetId) return `대표 출발지 · ${entry.kind}`;
  const resolved = resolveCustomDeparture(catalog, { lat: entry.lat, lng: entry.lng, label: entry.name });
  if (resolved.outOfRange) return `${entry.kind} · 지원 범위 밖`;
  const zoneName = zoneLabelFor(catalog, resolved.departure.zone);
  return resolved.departure.zoneBasis === 'near-preset'
    ? `${entry.kind} · ${zoneName} 권역 안`
    : `${entry.kind} · 가까운 ${zoneName} 권역 기준`;
}

function renderDepPresets() {
  const activeId = state.selection.departureId;
  const wrap = $('dep-presets');
  wrap.innerHTML = catalog.departures
    .map((d) => {
      const active = d.id === activeId;
      return `<button type="button" class="dep-preset${active ? ' is-active' : ''}" data-preset="${escapeHtml(
        d.id,
      )}" aria-pressed="${active}">${escapeHtml(d.name)}</button>`;
    })
    .join('');
  wrap.querySelectorAll('button').forEach((btn) =>
    btn.addEventListener('click', () => {
      setSelection({ from: btn.dataset.preset });
      closeDepartureSheet();
      toast(`${btn.textContent}에서 출발합니다.`);
    }),
  );
}

function renderDepStatus() {
  const el = $('dep-status');
  const message = state.depPanel.statusMessage;
  const nom = state.depPanel.nominatim;
  const retryBtn = '<button type="button" class="btn-line dep-retry-btn" data-retry="1">다시 시도</button>';
  if (message) {
    el.innerHTML = `<span>${escapeHtml(message)}</span> ${retryBtn}`;
    el.dataset.tone = 'warn';
    return;
  }
  if (nom.status === 'loading') {
    el.textContent = state.depPanel.slow
      ? 'OpenStreetMap 검색이 느립니다 — 응답을 기다리는 중… (최대 6초, 기다리지 않으려면 다시 시도)'
      : 'OpenStreetMap에서 더 찾는 중…';
    el.dataset.tone = 'muted';
    return;
  }
  if (nom.status === 'error') {
    el.innerHTML = `<span>OpenStreetMap 검색은 지금 쓸 수 없어 내장 목록 결과만 보여 드립니다.</span> ${retryBtn}`;
    el.dataset.tone = 'muted';
    return;
  }
  el.textContent = '';
  delete el.dataset.tone;
}

function retryDepartureSearch() {
  const q = state.depPanel.query.trim();
  if (!q) {
    openDepartureSheet();
    return;
  }
  state.depPanel.statusMessage = '';
  state.depPanel.lastAction = null;
  if (state.depPanel.builtin.length === 0 && normalizeQuery(q).length >= 2) {
    runNominatimSearch(q);
  } else {
    runLocalDepartureSearch(q);
  }
}

function renderDepResults() {
  const q = state.depPanel.query.trim();
  const builtin = state.depPanel.builtin;
  const nom = state.depPanel.nominatim;
  const labelEl = $('dep-results-label');
  const moreBtn = $('dep-nominatim-more');
  const list = $('dep-results');

  const extras = (nom.results ?? []).filter(
    (r) =>
      !builtin.some(
        (b) =>
          normalizeQuery(b.name) === normalizeQuery(r.name) &&
          Math.abs(b.lat - r.lat) < 0.002 &&
          Math.abs(b.lng - r.lng) < 0.002,
      ),
  );
  const shown = [...builtin, ...extras];
  state.depPanel.shown = shown;

  if (!normalizeQuery(q)) {
    labelEl.textContent = '검색 결과';
    list.innerHTML = '<li class="dep-empty">동네나 역 이름을 입력하세요. (예: 잠실역, 망원동, 보라매공원)</li>';
    moreBtn.hidden = true;
    renderDepStatus();
    return;
  }

  labelEl.textContent = `검색 결과${shown.length ? ` ${shown.length}곳` : ''}`;
  if (shown.length === 0) {
    list.innerHTML =
      nom.status === 'loading'
        ? '<li class="dep-empty">지도(OpenStreetMap)에서 찾는 중…</li>'
        : '<li class="dep-empty">맞는 곳을 찾지 못했습니다. 다른 이름으로 검색해 보세요. (예: 동 이름·역 이름) <button type="button" class="btn-line dep-retry-btn" data-retry="1">다시 시도</button></li>';
  } else {
    list.innerHTML = shown
      .map((r, i) => {
        const hint =
          r.source === 'nominatim'
            ? `OpenStreetMap 검색${r.displayName ? ` · ${r.displayName}` : ''}`
            : zoneHintForEntry(r);
        return `<li><button type="button" class="dep-result" data-idx="${i}"><span class="dep-result-name">${escapeHtml(
          r.name,
        )}</span><span class="dep-result-meta">${escapeHtml(hint)}</span></button></li>`;
      })
      .join('');
    list.querySelectorAll('.dep-result').forEach((btn) =>
      btn.addEventListener('click', () => {
        const r = state.depPanel.shown[Number(btn.dataset.idx)];
        if (r) selectDepartureResult(r);
      }),
    );
  }
  moreBtn.hidden = !(builtin.length > 0 && nom.status === 'idle' && normalizeQuery(q).length >= 2);
  renderDepStatus();
}

function selectDepartureResult(result) {
  if (result.presetId) {
    setSelection({ from: result.presetId });
  } else {
    setSelection({
      from: CUSTOM_DEPARTURE_ID,
      custom: { lat: result.lat, lng: result.lng, label: result.name },
    });
  }
  closeDepartureSheet();
  toast(`${result.name}에서 출발합니다.`);
}

function runLocalDepartureSearch(query) {
  const q = String(query ?? '').trim();
  state.depPanel.query = q;
  state.depPanel.statusMessage = '';
  state.depPanel.lastAction = null;
  depSearchSeq += 1;
  window.clearTimeout(depSearchTimer);
  const builtin = searchDepartureEntries(departureSearchEntries, q, { limit: 8 });
  state.depPanel.builtin = builtin;
  state.depPanel.nominatim = { status: 'idle', results: [], reason: null };
  renderDepResults();
  // 내장 인덱스에 결과가 없고 검색어가 2글자 이상이면 잠시 멈췄을 때만 Nominatim으로 폴백한다.
  if (normalizeQuery(q).length >= 2 && builtin.length === 0) {
    depSearchTimer = window.setTimeout(() => runNominatimSearch(q), 420);
  }
}

async function runNominatimSearch(query) {
  const seq = ++depSearchSeq;
  state.depPanel.nominatim = { status: 'loading', results: [], reason: null };
  state.depPanel.slow = false;
  renderDepResults();
  // ② 느린 응답: 600ms 넘게 기다리면 시트 안 상태 문구를 '느립니다' 안내로 바ꝩ다.
  window.clearTimeout(state.depPanel.slowTimer);
  state.depPanel.slowTimer = window.setTimeout(() => {
    if (seq !== depSearchSeq) return;
    state.depPanel.slow = true;
    renderDepStatus();
  }, SLOW_RESPONSE_DELAY_MS);
  const out = await nominatimSearch.search(query);
  window.clearTimeout(state.depPanel.slowTimer);
  state.depPanel.slow = false;
  if (seq !== depSearchSeq) return;
  if (normalizeQuery(state.depPanel.query) !== normalizeQuery(query)) return;
  if (out.ok) {
    state.depPanel.nominatim = { status: 'done', results: out.results, reason: null };
  } else {
    // aborted(시간 초과 포함)·네트워크·HTTP 오류 모두 조용한 안내로 끝낸다(더 새로운 검색은 위 seq 검사에서 무시).
    state.depPanel.nominatim = { status: 'error', results: [], reason: out.reason };
  }
  renderDepResults();
}

async function handleGpsClick() {
  if (gpsPending) return;
  gpsPending = true;
  const btn = $('btn-gps');
  const labelEl = $('btn-gps-label');
  btn.disabled = true;
  labelEl.textContent = '확인 중';
  state.depPanel.statusMessage = '';
  state.depPanel.lastAction = 'gps';
  renderDepStatus();
  try {
    const out = await getDevicePosition();
    if (out.ok) {
      state.depPanel.lastAction = null;
      const label = labelForCoords(departureSearchEntries, out.lat, out.lng);
      setSelection({
        from: CUSTOM_DEPARTURE_ID,
        custom: { lat: out.lat, lng: out.lng, label },
      });
      closeDepartureSheet();
      toast(`${label}에서 출발합니다.`);
    } else {
      state.depPanel.statusMessage = out.message;
      renderDepStatus();
    }
  } finally {
    gpsPending = false;
    btn.disabled = false;
    labelEl.textContent = '내 위치';
  }
}

function openDepartureSheet() {
  state.depPanel.open = true;
  state.depPanel.query = '';
  state.depPanel.builtin = [];
  state.depPanel.nominatim = { status: 'idle', results: [], reason: null };
  state.depPanel.shown = [];
  state.depPanel.statusMessage = '';
  state.depPanel.lastAction = null;
  window.clearTimeout(depSearchTimer);
  depSearchSeq += 1;
  $('dep-search').value = '';
  renderDepPresets();
  renderDepResults();
  $('dep-backdrop').hidden = false;
  $('dep-sheet').hidden = false;
  $('btn-departure').setAttribute('aria-expanded', 'true');
  $('dep-sheet').focus({ preventScroll: true });
}

function closeDepartureSheet() {
  state.depPanel.open = false;
  window.clearTimeout(depSearchTimer);
  depSearchSeq += 1;
  $('dep-backdrop').hidden = true;
  $('dep-sheet').hidden = true;
  $('btn-departure').setAttribute('aria-expanded', 'false');
}

function bindDepartureSheet() {
  $('dep-close').addEventListener('click', () => closeDepartureSheet());
  $('dep-backdrop').addEventListener('click', () => closeDepartureSheet());
  $('dep-sheet').addEventListener('click', (e) => {
    const btn = e.target?.closest?.('.dep-retry-btn');
    if (!btn) return;
    e.preventDefault();
    if (state.depPanel.lastAction === 'gps') handleGpsClick();
    else retryDepartureSearch();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && state.depPanel.open) closeDepartureSheet();
  });
  $('dep-search').addEventListener('input', (e) => runLocalDepartureSearch(e.target.value));
  $('dep-search').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const first = state.depPanel.shown?.[0];
      if (first) selectDepartureResult(first);
    }
  });
  $('dep-nominatim-more').addEventListener('click', () => {
    const q = state.depPanel.query.trim();
    if (q) runNominatimSearch(q);
  });
  $('btn-gps').addEventListener('click', () => handleGpsClick());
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

function genrankBrandHref(stop) {
  return entityUrl(stop.genrankSlug ?? stop.genrank?.[0]?.placeId);
}

/**
 * 장소 데이터 바로 옆에 붙는 인라인 GenRank.com 원문 링크 (v4 최우선).
 * - slug가 있으면 장소 원문 페이지(/ko-kr/e/{slug}), 없으면 해당 카테고리 주간 순위표(edition)로 연결.
 * - 순위권 밖 장소도 '↗ GenRank 순위표' 링크를 남긴다.
 */
function inlineGrLink(stop, week, { compact = false } = {}) {
  const g = stop.genrankSignal ?? stop.genrank?.[0] ?? null;
  const slug = stop.genrankSlug ?? g?.placeId ?? null;
  const entityHref = slug ? entityUrl(slug) : null;
  const editionHref = editionUrl(week, g?.categoryKey ?? 'places-travel-attractions');
  const href = entityHref ?? editionHref;
  if (!href) return '';
  const kind = entityHref ? 'entity' : 'edition';
  const label = entityHref
    ? g
      ? `↗ GenRank ${RANK_SHORT[g.categoryKey] ?? g.categoryName} ${g.rank}위`
      : '↗ GenRank 장소 페이지'
    : compact
      ? '↗ 순위표'
      : `↗ GenRank ${week ?? ''} 순위표`;
  const title = entityHref
    ? `${stop.name} — GenRank.com 원문 장소 페이지${
        g
          ? ` · ${g.categoryName ?? RANK_SHORT[g.categoryKey] ?? ''} ${g.rank}위 (${g.score}점, 지난주 ${
              Number.isFinite(g.previousRank) ? `${g.previousRank}위` : '-'
            })`
          : ''
      }`
    : `${stop.name} — GenRank.com ${week ?? ''} 주간 순위표`;
  return `<a class="gr-link gr-link--${kind}${compact ? ' gr-link--compact' : ''}" data-gr-inline="${kind}" href="${escapeHtml(
    href,
  )}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(title)}">${escapeHtml(label)}</a>`;
}

function badgesHtml(stop, week) {
  const items = stop.genrank ?? [];
  if (items.length === 0) return inlineGrLink(stop, week, { compact: true });
  return items
    .slice(0, 2)
    .map((g) => {
      const label = `GenRank ${RANK_SHORT[g.categoryKey] ?? g.categoryName} ${g.rank}위`;
      // 장소 ID(slug) 원문 페이지를 최우선으로 연결하고, slug가 없을 때만 카테고리 순위표로 연결한다.
      const entityHref = entityUrl(stop.genrankSlug ?? g.placeId);
      const fallbackHref = editionUrl(week, g.categoryKey);
      const href = entityHref ?? fallbackHref;
      if (!href) return `<span class="badge-rank">${escapeHtml(label)}</span>`;
      const kind = entityHref ? 'entity' : 'edition';
      const text = entityHref ? `↗ ${label}` : label;
      return `<a class="badge-rank" href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer" data-gr-inline="${kind}" title="${escapeHtml(
        `${badgeTitle(g)} — ${entityHref ? `GenRank.com 장소 원문 페이지 (/ko-kr/e/${stop.genrankSlug ?? g.placeId})` : `GenRank.com ${week} 에디션에서 보기`}`,
      )}">${escapeHtml(text)}</a>`;
    })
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

  const week = res.week ?? res.meta?.measuredWeek ?? null;
  course.stops.forEach((stop, index) => {
    const brandHref = genrankBrandHref(stop);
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
            ${inlineGrLink(stop, week)}
          </div>
          <p class="stop-meta">${escapeHtml(stop.category)} · ${escapeHtml(stop.area)} ${badgesHtml(stop, week)}</p>
          ${stop.note ? `<p class="stop-note">${escapeHtml(stop.note)}</p>` : ''}
          ${stop.caution ? `<p class="stop-caution"><b>주의</b> ${escapeHtml(stop.caution)}</p>` : ''}
          ${stop.selectionReason ? `<p class="stop-reason">${escapeHtml(stop.selectionReason)}</p>` : ''}
          <p class="stop-links">
            <a href="${stop.mapLinks.naver}" target="_blank" rel="noopener">네이버지도</a>
            <a href="${stop.mapLinks.kakao}" target="_blank" rel="noopener">카카오맵</a>
            <a href="${stop.mapLinks.google}" target="_blank" rel="noopener">구글맵</a>
            ${
              brandHref
                ? `<a href="${escapeHtml(brandHref)}" target="_blank" rel="noopener noreferrer">GenRank.com</a>`
                : ''
            }
          </p>
        </div>
      </li>`);
  });

  return `<ol class="timeline timeline--${tone}">${rows.join('')}</ol>`;
}

function reasonBoxHtml(course) {
  const sel = course?.selection;
  if (!sel) return '';
  const lines = [];
  if (sel.method === 'ai-genrank-weighted-slate') {
    for (const slot of sel.slots ?? []) {
      const ch = slot.chosen;
      const run = slot.candidates?.[1];
      const change = !ch.genrank
        ? 'GenRank 순위권 밖(0점 가정)'
        : `GenRank ${escapeHtml(ch.genrank.categoryName)} ${ch.genrank.rank}위·${ch.genrank.score}점(정규화 ${Number(ch.norm).toFixed(2)}, ${
            ch.genrank.rankChange > 0
              ? `▲${ch.genrank.rankChange} 상승`
              : ch.genrank.rankChange < 0
                ? `▼${Math.abs(ch.genrank.rankChange)} 하락`
                : '변동 없음'
          })`;
      lines.push(
        `<p class="reason-line"><b>${escapeHtml(slot.slot)} ${escapeHtml(ch.name)}</b> ${Number(ch.score).toFixed(3)}점 — ${change}, 적합도 ${escapeHtml(String(ch.fit))}${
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
          .map((g) => `${escapeHtml(g.name)} ${escapeHtml(g.categoryName)} ${g.rank}위·${g.score}점`)
          .join(', ')}</p>`,
      );
    } else {
      lines.push(
        `<p class="reason-line">이 조합 장소들은 GenRank ${escapeHtml(String(sel.week ?? ''))} 순위권 밖이라 정규화 점수 0으로 계산했습니다(추정 값 없음).</p>`,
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
  return `<details class="reason-box" data-reason="${escapeHtml(sel.method)}"><summary>GenRank 가중 계산 근거 (측정 주 ${escapeHtml(
    String(sel.week ?? ''),
  )})</summary>${lines.join('')}<p class="reason-formula">${escapeHtml(sel.formula)} · 출처: GenRank.com</p></details>`;
}

function actionBarHtml(res) {
  const dep = res.departure;
  const first = (res.mode === 'ai' && res.ai ? res.ai.stops[0] : res.route.stops[0]) ?? res.ai?.stops?.[0];
  if (!first) return '';
  const destName = first.searchName ?? first.name;
  const naver = `https://map.naver.com/p/directions/${dep.lng},${dep.lat},${encodeURIComponent(
    dep.name,
  )}/${first.coord.lng},${first.coord.lat},${encodeURIComponent(destName)}/-/transit`;
  const kakao = `https://map.kakao.com/link/from/${encodeURIComponent(dep.name)},${dep.lat},${dep.lng}/to/${encodeURIComponent(
    destName,
  )},${first.coord.lat},${first.coord.lng}`;
  const google = `https://www.google.com/maps/dir/?api=1&origin=${dep.lat},${dep.lng}&destination=${first.coord.lat},${first.coord.lng}&travelmode=transit`;
  return `<div class="action-bar" aria-label="이 코스로 바로 하기">
      <button type="button" class="action-btn action-btn--primary" id="btn-add-ics">캘린더에 추가 (.ics)</button>
      <span class="action-group"><span>출발지 → ${escapeHtml(first.name)} 길찾기</span>
        <a href="${escapeHtml(naver)}" target="_blank" rel="noopener noreferrer">네이버지도</a>
        <a href="${escapeHtml(kakao)}" target="_blank" rel="noopener noreferrer">카카오맵</a>
        <a href="${escapeHtml(google)}" target="_blank" rel="noopener noreferrer">구글맵</a>
      </span>
      <button type="button" class="action-btn" id="btn-share-course">동행에게 링크 보내기</button>
    </div>`;
}

function downloadIcsForResult(res) {
  try {
    const ics = buildCourseIcs({ result: res, date: new Date(), pageUrl: window.location.href });
    const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = icsFileName(res);
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 4000);
    toast('캘린더(.ics) 파일을 저장했습니다 — 다음 토요일 오전 10:00~오후 4:00');
  } catch (err) {
    console.warn(err);
    toast('일정 파일을 만들지 못했습니다. 다시 시도해 주세요.');
  }
}

async function shareCourseLink(res) {
  const url = window.location.href;
  const title = `[갈만한데] ${res.departure.name} · ${res.profileLabel} 주말 코스`;
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({ title, text: shareText(res), url });
      return;
    } catch (err) {
      if (err?.name === 'AbortError') return;
    }
  }
  const ok = await copyText(url);
  toast(ok ? '이 조건의 링크를 복사했습니다. 동행에게 붙여넣어 보내세요.' : '공유에 실패했습니다. 주소창의 주소를 복사해 주세요.');
}

function bindResultActions(res) {
  $('btn-add-ics')?.addEventListener('click', () => downloadIcsForResult(res));
  $('btn-share-course')?.addEventListener('click', () => shareCourseLink(res));
  $('btn-receipt-png')?.addEventListener('click', async () => {
    try {
      const { bytes } = await downloadReceiptCard(res);
      toast(`주말 시간 도둑 영수증 PNG를 저장했습니다 (${Math.max(1, Math.round(bytes / 1024))}KB).`);
    } catch (err) {
      console.warn(err);
      toast('영수증 카드 저장에 실패했습니다. 브라우저 다운로드 설정을 확인해 주세요.');
    }
  });
  $('btn-receipt-copy')?.addEventListener('click', async () => {
    const receipt = computeReceipt(res);
    if (!receipt) return;
    const ok = await copyText(receiptText(receipt, { url: window.location.href }));
    toast(ok ? '주말 시간 도둑 영수증 텍스트를 복사했습니다.' : '영수증 복사에 실패했습니다.');
  });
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
      ${reasonBoxHtml(course)}
      ${timelineHtml(course, res)}
    </section>`;
}

function compareStopsHtml(course, week, tone) {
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
      )}</span>${inlineGrLink(stop, week, { compact: true })}${score}</li>`;
    })
    .join('')}</ol>`;
}

function compareHtml(res) {
  const c = res.compare;
  const week = res.week ?? res.meta?.measuredWeek ?? null;
  const same = c.kmDiff === 0 && c.minutesDiff === 0;
  const note = same
    ? '지금 출발지가 바로 서울 인기 코스 권역이라 두 코스의 이동 거리·시간이 같습니다.'
    : `같은 출발지 기준으로 내 동네 동선 코스가 이동 <b>${escapeHtml(formatMinutes(c.minutesDiff))}</b> ·
        <b>${escapeHtml(formatKm(c.kmDiff))}</b> 짧습니다. 왕복 기준 약
        ${escapeHtml(formatMinutes(c.roundTripMinutesDiff))} 차이 (추정).${
          c.minutesDiff < 10 ? ' 출발지가 인기 코스 권역과 가까우면 차이가 작아집니다.' : ''
        }`;
  return `
    <section class="compare compare--v4" aria-label="이동 비교">
      <div class="compare-head">
        <span class="compare-kicker">같은 출발지 · 대조표</span>
        <span class="est-badge" data-est="move-model" title="${escapeHtml(ESTIMATE_BADGE_TEXT)}">이동 추정 · 직선×1.32→도로km · 5+2.7×도로km</span>
      </div>
      <div class="compare-row compare-row--route">
        <span class="course-key course-key--route" aria-hidden="true"></span>
        <span class="cmp-name">내 동네 동선 <small>${res.route.stops.length}곳</small></span>
        <span class="cmp-val">${escapeHtml(res.route.totalKmLabel)} · ${escapeHtml(res.route.totalTimeLabel)}</span>
      </div>
      ${compareStopsHtml(res.route, week, 'route')}
      ${
        res.ai
          ? `<div class="compare-row compare-row--ai">
        <span class="course-key course-key--ai" aria-hidden="true"></span>
        <span class="cmp-name">서울 인기 코스 <small>${res.ai.stops.length}곳</small></span>
        <span class="cmp-val">${escapeHtml(res.ai.totalKmLabel)} · ${escapeHtml(res.ai.totalTimeLabel)}</span>
      </div>
      ${compareStopsHtml(res.ai, week, 'ai')}`
          : ''
      }
      <p class="compare-note">${note}</p>
    </section>`;
}

/** 헤드라인을 지금 출발지에 맞춰 바꾼다 — 「인기 1위, 상도동에선 손해일까?」 (질문 한 줄 유지). */
function syncHeroLine(res) {
  const el = document.querySelector('.hero-line');
  if (!el || !res || res.error) return;
  const place = res.departure?.custom ? '내 동네' : res.departure?.name || '내 동네';
  el.textContent = `인기 1위, ${place}에선 손해일까?`;
}

function departureNoteHtml(res) {
  const note = res.departureNote;
  if (!note) return '';
  return `
    <section class="departure-note" data-basis="${escapeHtml(note.basis)}" aria-label="출발지 기준 안내">
      <span class="departure-note-tag">${escapeHtml(DEPARTURE_BASIS_LABEL[note.basis] ?? '직접 선택한 출발지')}</span>
      <p>${escapeHtml(note.text)}</p>
    </section>`;
}

function receiptSectionHtml(res) {
  const receipt = computeReceipt(res);
  if (!receipt) return '';
  const bs = receipt.blindSpot;
  const table = blindSpotRowsForSelection({
    snapshot: state.snapshot,
    catalog,
    companionId: res.selection?.companionId ?? state.selection.companionId,
    age: res.selection?.age ?? state.selection.age,
  });
  const isCustom = res.departure?.custom === true || res.departure?.id === CUSTOM_DEPARTURE_ID;
  const tableHtml = renderBlindSpotTableHtml(table, {
    currentDepartureId: isCustom ? null : res.departure?.id ?? null,
    currentLabel: isCustom ? res.departure?.name ?? null : null,
    currentIndex: bs?.index ?? null,
    currentLevel: bs?.level ?? null,
  });
  const summary = `왕복 ${receipt.stolen.roundTripMinutesLabel}${bs ? ` · 맹점 ${bs.index}` : ''}`;
  return `<details class="fold fold--receipt" id="fold-receipt">
  <summary><span class="fold-kicker">주말 시간 도둑 영수증</span><b>${escapeHtml(summary)}</b><span class="fold-cta">자세히</span></summary>
  <div class="fold-body receipt-wrap" data-receipt-wrap="1">${renderReceiptHtml(receipt, { interactive: true })}${tableHtml}</div>
</details>`;
}

function evidenceFoldHtml() {
  const ev = state.evidence;
  if (!ev) return '';
  return `<details class="fold fold--evidence" id="fold-evidence">
  <summary><span class="fold-kicker">GenRank 지표 근거</span><b>${ev.slotCount}칸 중 ${ev.flipCount}칸 선택 변경 · Top 10 ${ev.top10Count}곳 중 ${ev.moverCount}곳 순위 변동</b><span class="fold-cta">자세히</span></summary>
  <div class="fold-body">${renderEvidenceHtml(ev, { top10Open: false })}</div>
</details>`;
}

function renderResult(res) {
  const el = $('result');
  const note = departureNoteHtml(res);
  const actions = actionBarHtml(res);
  // GenRank 지표 근거(선택한 조건 기준)를 먼저 계산해 비교 카드와 접힘 패널이 같은 값을 쓴다.
  try {
    state.evidence = buildEvidence({
      snapshot: state.snapshot,
      catalog,
      departureId: state.selection.departureId,
      companionId: state.selection.companionId,
      age: state.selection.age,
      custom: state.selection.custom,
    });
  } catch (err) {
    console.warn('[evidence]', err);
    state.evidence = null;
  }
  const receipt = receiptSectionHtml(res);
  const evidence = evidenceFoldHtml();
  const fact = renderFactStripHtml({ evidence: state.evidence, findings: state.findings, base: './' });
  syncHeroLine(res);
  const disclaimer = `<p class="result-note"><span class="est-badge" data-est="move-model">${escapeHtml(
    ESTIMATE_BADGE_TEXT,
  )}</span> 이동 시간은 직선거리를 도로 거리로 환산한 추정치이며, 주말 교통 상황·대기 시간은 반영하지 않았습니다. 장소 순위·점수·순위 변동은 GenRank.com API v2 실측값입니다.</p>`;
  if (res.mode === 'route') {
    el.innerHTML = `${note}${fact}${actions}${evidence}${receipt}${courseHtml(res.route, res)}${disclaimer}`;
  } else if (res.mode === 'ai') {
    el.innerHTML = `${note}${fact}${actions}${evidence}${receipt}${res.ai ? courseHtml(res.ai, res) : ''}${disclaimer}`;
  } else {
    el.innerHTML = `
      ${note}
      ${compareHtml(res)}
      ${fact}
      ${actions}
      ${evidence}
      ${receipt}
      ${courseHtml(res.route, res)}
      ${res.ai ? courseHtml(res.ai, res) : ''}
      ${disclaimer}`;
  }
  bindResultActions(res);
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

/* ── 3종 상태 UI (v4) ────────────────────────
 * ① 빈 결과: `.state-panel.state-empty` — 검색·조건에 맞는 곳이 없을 때 안내 + 다른 출발지 제안 + 다시 시도
 * ② 느린 응답: `.state-panel.state-slow` — 600ms 넘게 걸리면 로딩 인디케이터, 8초 타임아웃이면 스냅샷으로 계속 안내
 * ③ 요청 실패: `.state-panel.state-error` + #fallback-banner — 에러 배너 + 다시 시도 + 지난 수집본 스냅샷 폴백
 */
export const SLOW_RESPONSE_DELAY_MS = 600;

export function showSlowState(text = '최신 순위를 불러오는 중입니다… 잠시만 기다려 주세요.') {
  const el = $('state-slow');
  if (!el) return;
  const label = $('state-slow-text');
  if (label) label.textContent = text;
  el.hidden = false;
  state.uiState = 'slow';
}

export function hideSlowState() {
  const el = $('state-slow');
  if (el) el.hidden = true;
  if (state.uiState === 'slow') state.uiState = 'ready';
}

function beginSlowWatch(text) {
  window.clearTimeout(state.slowTimer);
  state.slowTimer = window.setTimeout(
    () => showSlowState(text ?? 'GenRank API 주간 순위를 불러오는 중입니다… 응답이 없으면 8초 뒤 저장된 스냅샷으로 계속 보여 드립니다.'),
    SLOW_RESPONSE_DELAY_MS,
  );
}

function endSlowWatch() {
  window.clearTimeout(state.slowTimer);
  state.slowTimer = null;
  hideSlowState();
}

/** 상태 UI 시연·검증용 — `demoState('empty' | 'slow' | 'error' | 'ready')`. */
function demoState(kind) {
  window.clearTimeout(state.slowTimer);
  if (kind === 'slow') {
    // 이전 시연(빈 결과·오류) 화면이 남아 있으면 정상 결과를 먼저 그린 뒤 느린 응답 배너를 띄운다.
    hideSlowState();
    state.uiState = 'ready';
    generate({ save: false });
    showSlowState('GenRank API 주간 순위를 불러오는 중입니다… (느린 응답 상태 — 8초 뒤 저장된 스냅샷으로 계속)');
    return state.uiState;
  }
  hideSlowState();
  if (kind === 'empty') {
    state.uiState = 'empty';
    renderEmptyState({
      code: 'NO_CANDIDATE',
      message: '선택한 조건에 맞는 권역 안 장소를 찾지 못했습니다. 다른 출발지나 동행을 골라 주세요.',
    });
  } else if (kind === 'error') {
    state.uiState = 'error';
    showFallbackBanner(
      `요청 실패 — 실시간 API를 불러오지 못해 지난 수집본 ${state.snapshot?.meta?.measuredWeek ?? '2026-53'} 스냅샷으로 보여 드립니다.`,
    );
    renderError({ code: 'REQUEST_FAILED', message: '요청에 실패했습니다 (시연). 다시 시도해 주세요.' });
  } else {
    state.uiState = 'ready';
    hideFallbackBanner();
    generate();
  }
  return state.uiState;
}

function renderEmptyState(err) {
  const buttons = catalog.departures
    .map(
      (d) =>
        `<button type="button" class="btn-line" data-preset="${escapeHtml(d.id)}">${escapeHtml(d.name)}으로 바꾸기</button>`,
    )
    .join('');
  $('result').innerHTML = `
    <div class="state-panel state-empty notice-panel" id="state-empty" role="status" data-state="empty">
      <h3>조건에 맞는 코스가 없습니다</h3>
      <p>${escapeHtml(err?.message ?? '다른 동네나 동행을 골라 주세요.')}</p>
      <p class="error-fallback">검색·필터(출발지·동행·연령)를 바꾸면 바로 다시 계산합니다. 지난 수집본 ${escapeHtml(
        state.snapshot?.meta?.measuredWeek ?? '2026-53',
      )} 스냅샷 기준입니다.</p>
      <div class="notice-actions">${buttons}<button type="button" class="btn-line" id="btn-retry">다시 시도</button></div>
    </div>`;
  $('result')
    .querySelectorAll('[data-preset]')
    .forEach((btn) => btn.addEventListener('click', () => setSelection({ from: btn.dataset.preset })));
  $('btn-retry')?.addEventListener('click', () => generate());
  mapController?.render(null);
}

function renderError(err) {
  if (err?.code === 'OUT_OF_RANGE') {
    const buttons = (err.suggestions ?? [])
      .map(
        (s) =>
          `<button type="button" class="btn-line" data-preset="${escapeHtml(s.id)}">${escapeHtml(
            s.name,
          )}으로 바꾸기 · 약 ${escapeHtml(String(s.km))}km</button>`,
      )
      .join('');
    $('result').innerHTML = `
      <div class="notice-panel state-panel state-empty" id="state-empty" role="status" data-state="empty">
        <h3>서울·수도권 장소 데이터만 지원합니다</h3>
        <p>${escapeHtml(err.message)}</p>
        <div class="notice-actions">${buttons}</div>
      </div>`;
    $('result')
      .querySelectorAll('[data-preset]')
      .forEach((btn) => btn.addEventListener('click', () => setSelection({ from: btn.dataset.preset })));
    return;
  }
  if (err?.code === 'NO_CANDIDATE' || err?.code === 'NO_DATA') {
    state.uiState = 'empty';
    renderEmptyState(err);
    return;
  }
  state.uiState = 'error';
  $('result').innerHTML = `
    <div class="state-panel state-error error-panel" id="state-error" role="alert" data-state="error">
      <h3>코스를 만들지 못했습니다</h3>
      <p>${escapeHtml(err?.message ?? '잠시 후 다시 시도해 주세요.')}</p>
      <p class="error-fallback">지난 수집본 ${escapeHtml(state.snapshot?.meta?.measuredWeek ?? '2026-53')} 스냅샷 기준입니다. '<b>다시 시도</b>'를 누르면 같은 조건으로 다시 계산합니다.</p>
      <button type="button" class="btn-line" id="btn-retry">다시 시도</button>
    </div>`;
  $('btn-retry')?.addEventListener('click', () => generate());
}

/* ── 오프라인·API 실패 폴백 배너 ─────────── */
function showFallbackBanner(message) {
  const el = $('fallback-banner');
  if (!el) return;
  const text = $('fallback-text');
  if (text) text.textContent = message;
  el.hidden = false;
}

function hideFallbackBanner() {
  const el = $('fallback-banner');
  if (el) el.hidden = true;
}

function updateOfflineBanner() {
  const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
  if (offline) {
    showFallbackBanner(
      `오프라인 상태입니다 — 지난 수집본 ${state.snapshot?.meta?.measuredWeek ?? '2026-53'} 스냅샷 기준으로 보여 드립니다.`,
    );
  } else {
    hideFallbackBanner();
  }
  return offline;
}

async function retryFallback() {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    toast('아직 오프라인입니다. 연결된 뒤 다시 시도해 주세요.');
    return;
  }
  hideFallbackBanner();
  const hint = typeof window !== 'undefined' ? window.__GENRANK_LIVE_PROXY__ : null;
  if (hint?.available) {
    const out = await refreshLiveRanks({ silent: false, fresh: true });
    if (out?.live) toast(`GenRank API에서 ${out.snapshot?.meta?.measuredWeek ?? ''}주 순위를 다시 불러왔습니다.`);
  } else {
    generate();
    toast(
      `측정 주 ${state.snapshot?.meta?.measuredWeek ?? '2026-53'} 저장 스냅샷으로 다시 계산했습니다.`,
    );
  }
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
  // 정적 배포: 저장된 스냅샷이 API로 받은 라이브 스냅샷이면 그대로 라이브 API로 안내한다.
  if (isLiveApiSnapshot(state.snapshot)) {
    const m = state.snapshot.meta ?? {};
    const collected = m.collectedAtTime ? formatKstDateTime(m.collectedAtTime) : m.collectedAt ?? '-';
    return `<p class="data-source-note" data-live="static"><b>${escapeHtml(SOURCE_LABEL.live)}</b> — GenRank.com API v2로 받아 저장한 ${escapeHtml(
      m.measuredWeek ?? '-',
    )}주 주간 순위입니다 (수집 ${escapeHtml(collected)}). 이 정적 페이지에는 API 프록시가 없어 저장된 순위를 그대로 보여 주며, 로컬 <code>npm run dev</code>에서는 지금 GenRank API 순위를 바로 다시 불러옵니다.</p>`;
  }
  return `<p class="data-source-note" data-live="static"><b>${escapeHtml(SOURCE_LABEL.snapshot)}</b> — 정적 배포에는 API 프록시가 없어 저장된 스냅샷을 사용합니다. (<code>npm run fetch:genrank</code>로 API에서 갱신)</p>`;
}

function renderDataNote() {
  const snap = state.snapshot;
  const m = snap.meta ?? {};
  const src = state.source;
  const cats = (snap.categories ?? []).map((c) => c.name).join(' · ');
  const week = m.measuredWeek ?? '-';
  const editionLinks = (snap.categories ?? [])
    .map((c) => {
      const href = editionUrl(week, c.key);
      return href
        ? `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(c.name)} ${escapeHtml(week)} 에디션</a>`
        : escapeHtml(c.name);
    })
    .join(' · ');
  const entityPattern = m.entityUrlPattern ?? `${GENRANK_ORIGIN}/ko-kr/e/{slug}`;
  $('data-note-body').innerHTML = `
    <p class="data-source-note" data-source="${escapeHtml(src.kind)}"><b>출처 배지: ${escapeHtml(src.label)}</b> — ${escapeHtml(src.detail)}</p>
    <ul>
      <li><b>GenRank.com 원문</b>: ${editionLinks}. 카테고리 에디션 영구 주소는 <code>/ko-kr/w/{measuredWeek}/c/{categoryKey}</code>(${escapeHtml(
        week,
      )} 같은 주차 라벨), 장소(브랜드) 페이지는 <a href="${escapeHtml(
        entityUrl('명동') ?? '#',
      )}" target="_blank" rel="noopener noreferrer">${escapeHtml(entityPattern)}</a> 형식입니다. 장소 배지와 카드의 GenRank 링크를 누르면 새 창으로 열립니다.</li>
      <li><b>실제 공개 값</b>: GenRank.com ${escapeHtml(week)}주 주간 순위(수집 ${
        src.kind === 'live' && src.collectedAtTime
          ? escapeHtml(formatKstDateTime(src.collectedAtTime))
          : escapeHtml(m.collectedAt ?? '-')
      }). 카테고리: ${escapeHtml(cats)}. 장소 카드·지도 핀·공유 카드의 <b>GenRank 순위 배지</b>는 이 순위표의 실제 값입니다.</li>
      <li><b>장소 연결</b>: 배지는 순위 번호가 아니라 GenRank 장소 ID(slug)로 찾습니다. 순위가 뒤바뀌거나 새 장소가 들어오거나 순위권 밖으로 빠져도 각 장소에 현재 순위만 붙고, 빠진 장소는 배지가 사라집니다.</li>
      <li><b>예시·추정 값</b>: 장소 좌표(근사치), 직선거리를 도로 거리로 환산한 값(×1.32), 대중교통·차량 예상 시간, 환승 횟수, 주의 메모, 동행·연령대별 적합도.</li>
      <li><b>서울 인기 명소 코스</b>: 출발지를 묻지 않았을 때 AI가 흔히 추천하는 서울 인기 명소를 실제로 하루에 갈 만한 한 권역 안의 오전·점심·오후 순서로 엮은 예시입니다(출발지 미고려). 프로필·슬롯별 후보 목록(카탈로그 aiCandidates)에서 <b>GenRank 가중 점수</b>(0.1×프로필 적합도 + 1.0×GenRank 정규화 점수 + 0.05×변동 가중)가 가장 높은 장소를 고르며, 왜 그 곳이 뽑혔는지 코스 아래 'GenRank 가중 계산 근거'에 보여 줍니다. 순위권(top 50) 밖 장소는 0점으로 두고 추정하지 않습니다.</li>
      <li><b>내 동네 권역 동선 코스</b>: 선택한 출발지 반경 ${escapeHtml(
        String(catalog.routeMaxKm ?? 3),
      )}km 안의 실제 장소 중 프로필에 맞는 곳을 오전·점심·오후 순서로 이어, 총 이동 ${escapeHtml(
        `${ROUTE_BUDGET.minKm}~${ROUTE_BUDGET.maxKm}km · ${ROUTE_BUDGET.minMinutes}~${ROUTE_BUDGET.maxMinutes}분`,
      )} 안에 드는 2~3곳 조합을 고릅니다. 3곳이 예산 안에 들면 3곳 알찬 코스, 아니면 가까운 2곳 반나절 코스가 됩니다. 조합 점수는 <b>총 도로km − 0.55×적합도 합 − (3곳이면 0.9) − 1.0×GenRank 정규화 점수 합 − 0.1×변동 가중 합</b>이며, GenRank ${escapeHtml(
        week,
      )} 순위·점수·지난주 순위 변동을 실제 입력으로 씁니다.</li>
      <li><b>직접 고른 출발지(검색·내 위치)</b>: 대표 출발지 6곳에서 직선 ${escapeHtml(
        String(NEAR_PRESET_KM),
      )}km 안이면 그 권역(zone) 장소로 동선을 짭니다. 6개 권역 밖이면 가장 가까운 권역 장소(${escapeHtml(
        String(CUSTOM_ZONE_MAX_KM),
      )}km 이내)를 기준으로 조합을 고르고, 이동 거리·시간은 선택한 출발지를 기준으로 다시 계산합니다(결과 상단에 기준 표시). 그보다 멀면 가까운 출발지를 제안합니다. 내장 검색 목록은 주요 서울·수도권 역·동네·장소 ${
        departureSearchEntries.length
      }곳이고, 없으면 OpenStreetMap Nominatim 공개 검색을 씁니다. GPS 위치는 브라우저 안에서만 쓰고 저장·전송하지 않습니다.</li>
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
  // 첫 화면 상시 노출 스트립(상단 조건 바 바로 아래) — 측정 주와 GenRank.com 원문 링크를 함께 갱신한다.
  const stripWeek = $('source-strip-week');
  if (stripWeek) stripWeek.textContent = `측정 주 ${week}`;
  const stripLink = $('source-link');
  if (stripLink) {
    const firstKey = state.snapshot.categories?.[0]?.key ?? null;
    const href = editionUrl(week, firstKey) ?? state.snapshot.meta?.sourceUrl ?? GENRANK_ORIGIN;
    stripLink.href = href;
    stripLink.title = `GenRank.com ${week}주 주간 순위 에디션 새 창으로 열기`;
  }
}

/* ── 라이브 API(로컬 프록시) — 없으면 조용히 스냅샷 유지 ── */
async function refreshLiveRanks({ silent = false, fresh = false } = {}) {
  if (state.refreshing) return state.live;
  // Vite 개발/preview 서버의 프록시 플러그인이 심어 둔 힌트. 정적 배포에는 없으므로 404 요청도 생기지 않는다.
  const hint = typeof window !== 'undefined' ? window.__GENRANK_LIVE_PROXY__ : null;
  if (!hint) {
    state.live = { snapshot, source: sourceInfo(snapshot), live: false, attempted: false, reason: 'no-proxy' };
    renderDataNote();
    updateOfflineBanner();
    if (!silent) {
      toast(
        isLiveApiSnapshot(state.snapshot)
          ? '정적 페이지에서는 API로 받아 저장한 순위를 그대로 보여 드립니다. 로컬 npm run dev(키 설정)에서는 지금 GenRank API 순위를 다시 불러옵니다.'
          : '정적 페이지에서는 저장된 스냅샷을 사용합니다. 로컬 npm run dev(키 설정)에서는 API 순위를 바로 불러옵니다.',
      );
    }
    return state.live;
  }
  if (!hint.available) {
    state.live = { snapshot, source: sourceInfo(snapshot), live: false, attempted: false, reason: hint.reason || 'no-key' };
    state.snapshot = snapshot;
    state.source = sourceInfo(snapshot);
    syncSourceChrome();
    renderDataNote();
    updateOfflineBanner();
    if (!silent) toast('로컬 .env에 GENRANK_API_KEY를 넣고 다시 열면 GenRank API 순위를 바로 불러옵니다.');
    return state.live;
  }
  state.refreshing = true;
  const badge = $('api-badge');
  if (!silent && badge) {
    badge.textContent = '불러오는 중';
    badge.dataset.source = 'loading';
  }
  // ② 느린 응답: 600ms 넘게 걸리면 로딩 인디케이터를 띄우고, 8초 타임아웃이면 스냅샷으로 계속 안내한다.
  beginSlowWatch('GenRank API 주간 순위를 불러오는 중입니다… 응답이 없으면 8초 뒤 저장된 스냅샷으로 계속 보여 드립니다.');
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
      renderFindings();
      renderRecentStrip();
      hideFallbackBanner();
      generate();
      if (!silent) toast(`GenRank API에서 ${out.snapshot.meta?.measuredWeek ?? ''}주 순위를 불러왔습니다.`);
    } else {
      state.snapshot = snapshot;
      state.source = sourceInfo(snapshot);
      syncSourceChrome();
      renderFindings();
      renderRecentStrip();
      if (out.attempted) {
        const timedOut = /timeout/.test(out.reason ?? '');
        showFallbackBanner(
          timedOut
            ? `응답이 느려(8초 시간 초과) 지난 수집본 ${state.snapshot?.meta?.measuredWeek ?? '2026-53'} 스냅샷으로 계속 보여 드립니다 — 다시 시도해 보세요.`
            : `요청 실패 — 실시간 API를 불러오지 못해 지난 수집본 ${state.snapshot?.meta?.measuredWeek ?? '2026-53'} 스냅샷 기준으로 보여 드립니다.`,
        );
      } else if (/^(live-unavailable|network|invalid-live|invalid-live-payload)/.test(out.reason ?? '')) {
        // 프록시는 available:true라고 했는데 상태 확인·응답이 실패한 경우도 API 실패로 알린다.
        showFallbackBanner(
          `실시간 API를 불러오지 못해 지난 수집본 ${state.snapshot?.meta?.measuredWeek ?? '2026-53'} 스냅샷 기준으로 보여 드립니다.`,
        );
      }
      if (!silent) {
        if (out.attempted) {
          renderDataNote();
          toast('실시간 API를 불러오지 못해 저장된 스냅샷으로 보여드립니다.');
        } else if (out.reason === 'no-key' || out.reason === 'invalid-key-format') {
          renderDataNote();
          toast('로컬 .env에 GENRANK_API_KEY를 넣고 npm run dev로 열면 API 순위를 바로 불러옵니다.');
        } else {
          renderDataNote();
          toast(
            isLiveApiSnapshot(state.snapshot)
              ? '정적 페이지에서는 API로 받아 저장한 순위를 그대로 보여 드립니다. npm run dev에서는 API 순위를 바로 불러옵니다.'
              : '정적 페이지에서는 저장된 스냅샷을 사용합니다. npm run dev에서는 API 순위를 바로 불러옵니다.',
          );
        }
      }
    }
    return out;
  } finally {
    state.refreshing = false;
    endSlowWatch();
  }
}

/* ── 생성 ────────────────────────────────── */
function generate({ scroll = false, save = true } = {}) {
  try {
    const res = buildResult({
      snapshot: state.snapshot,
      catalog,
      departureId: state.selection.departureId,
      custom: state.selection.custom,
      companionId: state.selection.companionId,
      mode: state.selection.mode,
      age: state.selection.age,
    });
    state.result = res;
    updateUrl();
    if (res.error) {
      renderError(res.error);
      renderVerdictError(res.error);
      mapController?.render(null);
      return;
    }
    state.uiState = 'ready';
    renderResult(res);
    renderVerdict(res);
    renderMapOverlay(res);
    mapController?.render(res);
    if (save) saveRecent(res);
    else renderRecentStrip();
    if (scroll) $('result').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (err) {
    console.error(err);
    renderError({ message: '계산 중 문제가 생겼습니다. 다시 시도해 주세요.' });
    renderVerdictError({ code: 'VERDICT_FAILED', message: '계산 중 문제가 생겼습니다. 다시 시도해 주세요.' });
  }
}

/* ── URL 상태 ────────────────────────────── */
function updateUrl() {
  const sel = state.selection;
  const p = new URLSearchParams();
  p.set('from', sel.departureId);
  if (sel.departureId === CUSTOM_DEPARTURE_ID && sel.custom) {
    p.set('lat', sel.custom.lat.toFixed(5));
    p.set('lng', sel.custom.lng.toFixed(5));
    p.set('label', sel.custom.label);
  }
  p.set('with', sel.companionId);
  p.set('mode', sel.mode);
  if (sel.age) p.set('age', sel.age);
  window.history.replaceState(null, '', `${window.location.pathname}?${p.toString()}`);
}

function readSelectionFromUrl() {
  const sp = new URLSearchParams(window.location.search);
  return normalizeSelection(catalog, {
    from: sp.get('from'),
    with: sp.get('with'),
    mode: sp.get('mode'),
    age: sp.get('age'),
    lat: sp.get('lat'),
    lng: sp.get('lng'),
    label: sp.get('label'),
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
  if (res.departureNote?.text) lines.push(`출발지 기준: ${res.departureNote.text}`);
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
    const receipt = computeReceipt(res);
    if (receipt) {
      lines.push(
        `왕복 도둑맞은 시간: ${receipt.stolen.roundTripMinutesLabel} · 추가 이동 거리(왕복): ${receipt.stolen.roundTripKmLabel}${
          receipt.blindSpot ? ` · AI 출발지 맹점 지수: ${receipt.blindSpot.index}/100 (${receipt.blindSpot.level})` : ''
        }`,
      );
    }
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
  state.recent = readRecent();
  state.savedVerdicts = readSavedVerdicts();
  const urlParams = new URLSearchParams(window.location.search);
  const urlHasFrom = urlParams.has('from');
  // URL에 출발지가 없으면 localStorage에 저장한 최근 출발지·동행·연령·관심 코스를 자동 복원한다.
  const urlSelection = readSelectionFromUrl();
  const restoredFromStorage = !urlHasFrom && Boolean(state.recent?.selection);
  state.selection = restoredFromStorage ? normalizeSelection(catalog, state.recent.selection) : urlSelection;
  // 공유 링크(?from=…)로 열었을 때 그 조건이 내가 지난번에 본 코스와 다르면,
  // 저장된 '지난번에 본 코스'를 덮어쓰지 않고 '지난번에 본 코스 이어 보기'로 돌아올 수 있게 둔다.
  const keepStoredRecent =
    urlHasFrom &&
    Boolean(state.recent?.selection) &&
    selectionSignatureOf(urlSelection) !== selectionSignatureOf(state.recent);
  renderVerdictQuickBar();
  $('verdict-quick')?.addEventListener('click', (e) => {
    const btn = e.target?.closest?.('button');
    if (!btn) return;
    if (btn.id === 'vq-more') {
      openDepartureSheet();
      return;
    }
    if (btn.dataset.preset) setSelection({ from: btn.dataset.preset });
  });
  renderConditionBar();
  bindConditionBar();
  renderDataNote();
  syncSourceChrome();
  renderFindings();
  renderRecentStrip();
  updateOfflineBanner();
  $('fallback-banner')?.querySelector('#btn-fallback-retry')?.addEventListener('click', () => retryFallback());
  window.addEventListener('offline', () => updateOfflineBanner());
  window.addEventListener('online', () => {
    hideFallbackBanner();
    const hint = window.__GENRANK_LIVE_PROXY__;
    if (hint?.available) refreshLiveRanks({ silent: false, fresh: true });
    else generate();
  });

  // ② 느린 응답 안내의 '저장 스냅샷으로 보기' 버튼 — 기다리지 않고 지금 스냅샷으로 계속한다.
  $('btn-slow-cancel')?.addEventListener('click', () => {
    endSlowWatch();
    toast(`측정 주 ${state.snapshot?.meta?.measuredWeek ?? '2026-53'} 저장 스냅샷으로 계속 보여 드립니다.`);
    generate();
  });

  // 출처 배지를 누르면 데이터 안내를 펼쳐 보여준다(접힌 상위 패널도 함께 연다).
  $('api-badge').addEventListener('click', () => {
    const details = document.querySelector('details.data-note');
    if (!details) return;
    let parent = details.parentElement?.closest('details');
    while (parent) {
      parent.open = true;
      parent = parent.parentElement?.closest('details');
    }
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
  // 공유 링크 조건이 저장된 최근 코스와 다르면 초기에는 저장을 건너뛰어 '지난번에 본 코스'를 남긴다.
  generate({ save: !keepStoredRecent });

  // 테스트·검증용 훅 (화면에는 노출되지 않음)
  window.__galmanhande = {
    getState: () => state,
    getSource: () => state.source,
    getSnapshotMeta: () => state.snapshot.meta ?? {},
    refreshLive: (opts) => refreshLiveRanks({ silent: false, fresh: true, ...(opts ?? {}) }),
    shareCardDataUrl: async () => shareCardDataUrl(state.result),
    receiptCardDataUrl: async () => receiptCardDataUrl(state.result),
    getReceipt: () => computeReceipt(state.result),
    getBlindSpot: () => blindSpotForResult(state.result),
    getReceiptText: () => receiptText(computeReceipt(state.result), { url: window.location.href }),
    getBlindSpotTable: () =>
      blindSpotRowsForSelection({
        snapshot: state.snapshot,
        catalog,
        companionId: state.selection.companionId,
        age: state.selection.age,
      }),
    select: (patch) => {
      setSelection(patch);
      return state.result;
    },
    openDepartureSheet: () => openDepartureSheet(),
    closeDepartureSheet: () => closeDepartureSheet(),
    searchDepartures: (q) => searchDepartureEntries(departureSearchEntries, q, { limit: 8 }),
    getSelection: () => state.selection,
    getDepartureNote: () => state.result?.departureNote ?? null,
    getFindings: () => state.findings,
    getRecent: () => state.recent,
    getIcs: () => buildCourseIcs({ result: state.result, date: new Date(), pageUrl: window.location.href }),
    showFallbackBanner: (msg) => showFallbackBanner(msg),
    hideFallbackBanner: () => hideFallbackBanner(),
    getEvidence: () => state.evidence,
    getVerdict: () => state.verdict,
    getSavedVerdicts: () => state.savedVerdicts,
    getVerdictText: () => (state.verdict?.available ? verdictShareText(state.verdict, { url: window.location.href }) : ''),
    toggleSavedVerdict: () => toggleSavedVerdict(state.verdict),
    shareVerdict: () => shareVerdict(state.verdict),
    clearSavedVerdicts: () => {
      state.savedVerdicts = [];
      writeSavedVerdicts([]);
      if (state.verdict) paintVerdictContent(renderVerdictHtml(state.verdict, { saved: false, catalog }));
    },
    getUiState: () => state.uiState,
    demoState: (kind) => demoState(kind),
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
