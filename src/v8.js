// 갈만한데 v8 — 「지금 갈 수 있는 곳」 날씨 × GenRank 실시간 교차 판독기 (클라이언트)
//
// 흐름: 지역·상황 선택 → Open-Meteo 실시간 호출(실패 시 내장 스냅샷) → 기상 관측값 표시 →
//       GenRank 인기·변동 × 실내/야외/혼합 교차 판정 → 오늘의 결정 1곳(길찾기 1개 강조) + 대체 1곳 + 야외 1위 카드.
// 모든 숫자는 스냅샷·Open-Meteo 응답·place-env.json에서 그때그때 계산한다(하드코딩 0).

import staticSnapshot from './data/genrank-snapshot.json';
import weatherSnapshot from './data/weather-snapshot.json';
import placeEnvData from './data/place-env.json';
import {
  REGIONS,
  SCENARIOS,
  WEATHER_DEFAULT_REGION,
  WEATHER_DEFAULT_SCENARIO,
  WEATHER_FETCH_TIMEOUT_MS,
  WEATHER_SLOW_DELAY_MS,
  regionById,
  scenarioById,
  buildForecastUrl,
  parseOpenMeteoResponse,
  readingsForRegion,
  readingFromParsed,
  formatLocalStamp,
  formatKstStamp,
  WEATHER_THRESHOLDS,
} from './lib/weather.js';
import {
  buildWeatherVerdict,
  weatherShareText,
  weatherSavedEntry,
  weatherKeyOf,
  upsertSavedWeather,
  removeSavedWeather,
  parseSavedWeather,
  renderRegionTabsHtml,
  renderScenarioTabsHtml,
  renderReadoutHtml,
  renderDecisionHtml,
  renderCrossHtml,
  renderBoardHtml,
  renderRulesHtml,
  renderEvidenceHtml,
  renderOtherPagesHtml,
  renderSavedWeatherHtml,
  WV_STORAGE_KEY,
  WV_PREF_KEY,
  WV_DISCLAIMER,
} from './lib/weatherverdict.js';
import { sourceInfo, isLiveApiSnapshot } from './lib/genrank.js';
import './styles.css';
import './v7.css';
import './v8.css';

export const SLOW_RESPONSE_DELAY_MS = WEATHER_SLOW_DELAY_MS;

const $ = (id) => (typeof document === 'undefined' ? null : document.getElementById(id));

const state = {
  snapshot: staticSnapshot,
  placeEnvData,
  weatherSnapshot,
  regionId: WEATHER_DEFAULT_REGION,
  scenarioId: WEATHER_DEFAULT_SCENARIO,
  readingsByRegion: {}, // regionId → { [scenarioId]: reading }
  weatherStatusByRegion: {}, // regionId → { mode:'live'|'snapshot', fetchedAt, live, error, attempted }
  verdict: null,
  saved: [],
  slowTimer: null,
  toastTimer: null,
  refreshing: false,
  genSource: sourceInfo(staticSnapshot),
};

/* ── 기상 관측값 준비 ─────────────────────── */

function snapshotReadings(regionId) {
  const regionSnap = state.weatherSnapshot?.regions?.[regionId];
  if (!regionSnap) return null;
  const parsed = parseSnapshotRegion(regionSnap);
  if (!parsed) return null;
  return readingsForRegion(parsed, { mode: 'snapshot' });
}

function parseSnapshotRegion(regionSnap) {
  // weather-snapshot.json은 parseOpenMeteoResponse와 같은 모양(current/hourly/daily)으로 저장되어 있다.
  if (!regionSnap?.current || !Number.isFinite(Number(regionSnap.current.temperature))) return null;
  return {
    current: regionSnap.current,
    hourly: regionSnap.hourly,
    daily: regionSnap.daily,
    timezone: state.weatherSnapshot?.meta?.timezone ?? 'Asia/Seoul',
  };
}

function ensureReadings(regionId) {
  if (!state.readingsByRegion[regionId]) {
    const snap = snapshotReadings(regionId);
    if (snap) {
      // 내장 스냅샷에는 수집 시각(meta.fetchedAt)을 붙인다.
      for (const k of Object.keys(snap)) {
        snap[k] = { ...snap[k], fetchedAt: state.weatherSnapshot?.meta?.fetchedAt ?? null };
      }
      state.readingsByRegion[regionId] = snap;
      state.weatherStatusByRegion[regionId] = {
        mode: 'snapshot',
        live: false,
        fetchedAt: state.weatherSnapshot?.meta?.fetchedAt ?? null,
        error: null,
        attempted: false,
      };
    }
  }
  return state.readingsByRegion[regionId] ?? null;
}

function readingFor(regionId, scenarioId) {
  const readings = ensureReadings(regionId);
  if (!readings) return null;
  if (readings[scenarioId]) return readings[scenarioId];
  const regionSnap = state.weatherSnapshot?.regions?.[regionId];
  if (regionSnap) {
    const parsed = parseSnapshotRegion(regionSnap);
    if (parsed) {
      const r = readingFromParsed(parsed, scenarioId, { mode: 'snapshot' });
      return { ...r, fetchedAt: state.weatherSnapshot?.meta?.fetchedAt ?? null };
    }
  }
  return null;
}

function recompute() {
  const reading = readingFor(state.regionId, state.scenarioId);
  state.verdict = buildWeatherVerdict({
    snapshot: state.snapshot,
    placeEnvData: state.placeEnvData,
    reading,
    regionId: state.regionId,
    scenarioId: state.scenarioId,
    weatherMeta: state.weatherSnapshot?.meta ?? null,
  });
  return state.verdict;
}

/* ── 저장(localStorage) ─────────────────────── */
function readSaved() {
  try {
    return parseSavedWeather(localStorage.getItem(WV_STORAGE_KEY));
  } catch {
    return [];
  }
}
function writeSaved(list) {
  try {
    localStorage.setItem(WV_STORAGE_KEY, JSON.stringify(list));
    return true;
  } catch {
    return false;
  }
}
function readPref() {
  try {
    const raw = localStorage.getItem(WV_PREF_KEY);
    if (!raw) return null;
    const [regionId, scenarioId] = raw.split(':');
    return { regionId, scenarioId };
  } catch {
    return null;
  }
}
function writePref() {
  try {
    localStorage.setItem(WV_PREF_KEY, `${state.regionId}:${state.scenarioId}`);
  } catch {
    /* 저장소를 못 쓰면 URL 파라미터만으로 동작한다 */
  }
}

/* ── 토스트 ─────────────────────────────── */
function toast(message) {
  const el = $('toast');
  if (!el) return;
  el.textContent = message;
  el.classList.add('is-on');
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => el.classList.remove('is-on'), 2800);
}

/* ── URL·선택 상태 ───────────────────────── */
function syncUrl() {
  if (typeof window === 'undefined' || !window.history?.replaceState) return;
  const url = new URL(window.location.href);
  if (state.regionId !== WEATHER_DEFAULT_REGION) url.searchParams.set('region', state.regionId);
  else url.searchParams.delete('region');
  if (state.scenarioId !== WEATHER_DEFAULT_SCENARIO) url.searchParams.set('scenario', state.scenarioId);
  else url.searchParams.delete('scenario');
  window.history.replaceState(null, '', url.toString());
}

function syncControls() {
  document.querySelectorAll('#region-tabs [role="tab"]').forEach((btn) => {
    const on = btn.dataset.region === state.regionId;
    btn.setAttribute('aria-selected', on ? 'true' : 'false');
    btn.tabIndex = on ? 0 : -1;
  });
  document.querySelectorAll('#scenario-tabs [role="tab"]').forEach((btn) => {
    const on = btn.dataset.scenario === state.scenarioId;
    btn.setAttribute('aria-selected', on ? 'true' : 'false');
    btn.tabIndex = on ? 0 : -1;
  });
}

function syncChrome() {
  const v = state.verdict;
  const reading = v?.reading;
  const week = v?.week ?? state.weatherSnapshot?.meta?.week ?? '-';
  const weekEl = $('source-strip-week');
  if (weekEl) weekEl.textContent = `측정 주 ${week}`;
  const footWeek = $('foot-week');
  if (footWeek) footWeek.textContent = week;
  const sourceWeather = $('source-strip-weather');
  if (sourceWeather && reading) {
    sourceWeather.textContent = reading.mode === 'preset' ? '가상 시나리오' : reading.sourceLabel;
  }
  const sourceObs = $('source-strip-obs');
  if (sourceObs && reading) {
    sourceObs.textContent = reading.mode === 'preset' ? '실측 아님' : `관측 ${reading.observedStamp ?? '-'} KST`;
  }
  const link = $('source-link');
  if (link) {
    const href = v?.decision?.editionUrl ?? state.snapshot?.meta?.sourceUrl ?? 'https://www.genrank.com';
    link.href = href;
    link.title = `GenRank.com ${week} ${v?.decision?.categoryLabel ?? ''} 에디션 새 창으로 열기`;
  }
  const badge = $('api-badge');
  if (badge && reading) {
    badge.textContent = reading.modeLabel;
    badge.dataset.source = reading.mode;
    badge.title = `${reading.sourceLabel} — ${reading.stampLine} (눌러서 데이터 안내 보기)`;
  }
  const genStrip = $('source-strip-api');
  if (genStrip) genStrip.textContent = `${state.genSource.label} · GenRank API v2`;
  const decisionCat = $('source-strip-cat');
  if (decisionCat && v?.decision) decisionCat.textContent = `${v.decision.categoryLabel}`;
}

function syncFallbackBanner() {
  const status = state.weatherStatusByRegion[state.regionId];
  const banner = $('fallback-banner');
  const text = $('fallback-text');
  if (!banner || !text) return;
  if (status && status.mode === 'snapshot' && status.error) {
    const snapMeta = state.weatherSnapshot?.meta ?? {};
    const stamp = snapMeta.fetchedAt ? formatKstStamp(snapMeta.fetchedAt) : '-';
    const obs = state.weatherSnapshot?.regions?.[state.regionId]?.current?.time;
    text.textContent = `Open-Meteo 실시간 호출에 실패해(${status.error}) 내장 스냅샷으로 계속 보여 드립니다 — 관측 ${obs ? formatLocalStamp(obs) : '-'} KST · 스냅샷 수집 ${stamp} KST.`;
    banner.hidden = false;
  } else {
    banner.hidden = true;
  }
}

/* ── 렌더 ─────────────────────────────── */
function renderVerdict({ keepFocus = false } = {}) {
  const v = state.verdict;
  const readout = $('wx-readout');
  const decision = $('wx-decision-wrap');
  const cross = $('wx-cross');
  const board = $('wx-board');
  const rules = $('wx-rules');
  const evidence = $('wx-evidence');
  const other = $('other-list');
  const empty = $('state-empty');
  if (!v?.ok) {
    if (empty) empty.hidden = false;
    for (const el of [readout, decision, cross, board, rules, evidence]) if (el) el.innerHTML = '';
    return;
  }
  if (empty) empty.hidden = true;
  const savedKeys = new Set(state.saved.map((s) => s.key));
  const saved = savedKeys.has(weatherKeyOf(v));
  if (readout) readout.innerHTML = renderReadoutHtml(v);
  if (decision) decision.innerHTML = renderDecisionHtml(v, { saved });
  if (cross) cross.innerHTML = renderCrossHtml(v);
  if (board) board.innerHTML = renderBoardHtml(v);
  if (rules) rules.innerHTML = renderRulesHtml(v);
  if (evidence) evidence.innerHTML = renderEvidenceHtml(v, { weatherSnapshot: state.weatherSnapshot, placeEnvData: state.placeEnvData });
  if (other) other.innerHTML = renderOtherPagesHtml(v);
  syncControls();
  syncChrome();
  syncFallbackBanner();
  renderSaved();
  if (keepFocus) $('decision-card')?.focus?.({ preventScroll: true });
}

function renderSaved() {
  const wrap = $('saved-facts');
  if (!wrap) return;
  if (state.saved.length === 0) {
    wrap.innerHTML = '';
    wrap.hidden = true;
    return;
  }
  wrap.innerHTML = renderSavedWeatherHtml(state.saved, { currentWeek: state.verdict?.week ?? null });
  wrap.hidden = false;
}

/* ── 선택 ─────────────────────────────── */
function selectRegion(regionId, { updateUrl = true, fetchLive = true } = {}) {
  const region = regionById(regionId);
  if (!region) return false;
  state.regionId = region.id;
  writePref();
  recompute();
  renderVerdict();
  if (updateUrl) syncUrl();
  if (fetchLive) refreshWeather({ silent: true });
  return true;
}

function selectScenario(scenarioId, { updateUrl = true } = {}) {
  const scenario = scenarioById(scenarioId);
  if (!scenario) return false;
  state.scenarioId = scenario.id;
  writePref();
  recompute();
  renderVerdict();
  if (updateUrl) syncUrl();
  return true;
}

/* ── 저장 토글 ───────────────────────────── */
function toggleSaved() {
  const v = state.verdict;
  if (!v?.ok) return { ok: false, saved: false, reason: 'no-verdict' };
  const key = weatherKeyOf(v);
  const exists = state.saved.some((s) => s.key === key);
  const next = exists ? removeSavedWeather(state.saved, key) : upsertSavedWeather(state.saved, weatherSavedEntry(v));
  state.saved = next;
  const stored = writeSaved(next);
  renderVerdict();
  if (!stored) toast('브라우저 저장소를 쓸 수 없어 이번 화면에서만 기억합니다.');
  else toast(exists ? '저장한 결정에서 뺐습니다.' : '오늘의 결정을 저장했습니다. 다음에 열면 ‘저장한 결정’에 남아 있습니다.');
  return { ok: true, saved: !exists, stored };
}

function clearSaved() {
  state.saved = [];
  writeSaved([]);
  renderVerdict();
}

/* ── 공유 ─────────────────────────────── */
async function copyToClipboard(text) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through */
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
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

function verdictUrl() {
  if (typeof window === 'undefined') return '';
  const url = new URL(window.location.href);
  url.searchParams.delete('region');
  url.searchParams.delete('scenario');
  if (state.regionId !== WEATHER_DEFAULT_REGION) url.searchParams.set('region', state.regionId);
  if (state.scenarioId !== WEATHER_DEFAULT_SCENARIO) url.searchParams.set('scenario', state.scenarioId);
  url.hash = '';
  return url.toString();
}

function getVerdictText() {
  return state.verdict?.ok ? weatherShareText(state.verdict, { url: verdictUrl() }) : '';
}

async function shareVerdict() {
  const v = state.verdict;
  if (!v?.ok) return { ok: false, method: 'none' };
  const text = getVerdictText();
  if (navigator.share) {
    try {
      await navigator.share({ title: `갈만한데 날씨 교차 판독 · ${v.region.name} · ${v.reading.scenarioLabel}`, text, url: verdictUrl() });
      return { ok: true, method: 'share' };
    } catch (err) {
      if (err && err.name === 'AbortError') return { ok: false, method: 'cancelled' };
      /* 공유 실패 시 복사로 폴백 */
    }
  }
  const copied = await copyToClipboard(text);
  toast(copied ? '판정 문구를 복사했습니다. 붙여 넣어 보내세요.' : '공유·복사에 실패했습니다. 주소창의 주소를 복사해 주세요.');
  return { ok: copied, method: 'clipboard' };
}

/* ── 상태(빈 결과·느린 응답·요청 실패) ──── */
function hideStates() {
  for (const id of ['state-slow', 'state-error']) {
    const el = $(id);
    if (el) el.hidden = true;
  }
}
export function showSlowState(text = 'Open-Meteo에서 실시간 날씨를 불러오는 중입니다… 잠시만 기다려 주세요.') {
  const el = $('state-slow');
  if (!el) return;
  $('state-slow-text').textContent = text;
  el.hidden = false;
}
export function hideSlowState() {
  const el = $('state-slow');
  if (el) el.hidden = true;
}
function beginSlowWatch(text) {
  clearTimeout(state.slowTimer);
  state.slowTimer = setTimeout(() => showSlowState(text), SLOW_RESPONSE_DELAY_MS);
}
function endSlowWatch() {
  clearTimeout(state.slowTimer);
  hideSlowState();
}
function showErrorState(message) {
  const el = $('state-error');
  if (!el) return;
  $('state-error-text').textContent = message;
  el.hidden = false;
}

export function demoState(kind) {
  hideStates();
  const empty = $('state-empty');
  if (kind === 'empty') {
    if (empty) empty.hidden = false;
    for (const id of ['wx-readout', 'wx-decision-wrap', 'wx-cross', 'wx-board', 'wx-rules', 'wx-evidence']) {
      const el = $(id);
      if (el) el.innerHTML = '';
    }
  } else if (kind === 'slow') {
    if (empty) empty.hidden = true;
    renderVerdict();
    showSlowState();
  } else if (kind === 'error') {
    if (empty) empty.hidden = true;
    renderVerdict();
    showErrorState('Open-Meteo 실시간 날씨를 불러오지 못했습니다. 내장 스냅샷으로 판독을 계속 보여 드립니다.');
    const banner = $('fallback-banner');
    if (banner) {
      const snapMeta = state.weatherSnapshot?.meta ?? {};
      $('fallback-text').textContent = `Open-Meteo 실시간 호출에 실패해 내장 스냅샷(수집 ${formatKstStamp(snapMeta.fetchedAt)} KST)으로 계속 보여 드립니다.`;
      banner.hidden = false;
    }
  } else {
    if (empty) empty.hidden = true;
    renderVerdict();
  }
  return kind;
}

/* ── Open-Meteo 라이브 호출 ─────────────── */
async function refreshWeather({ silent = false, fresh = false } = {}) {
  const region = regionById(state.regionId);
  if (!region) return null;
  if (state.refreshing && !fresh) return state.weatherStatusByRegion[region.id] ?? null;
  const status = state.weatherStatusByRegion[region.id] ?? { mode: 'snapshot', live: false, error: null, attempted: false };
  if (status.live && !fresh) return status;
  if (typeof fetch !== 'function') {
    state.weatherStatusByRegion[region.id] = { ...status, attempted: true, error: 'fetch 없음' };
    syncFallbackBanner();
    return state.weatherStatusByRegion[region.id];
  }
  state.refreshing = true;
  const badge = $('api-badge');
  if (badge) {
    badge.textContent = '불러오는 중';
    badge.dataset.source = 'loading';
  }
  beginSlowWatch('Open-Meteo에서 실시간 날씨를 불러오는 중입니다… 응답이 없으면 8초 뒤 내장 스냅샷으로 계속 보여 드립니다.');
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = setTimeout(() => controller?.abort(), WEATHER_FETCH_TIMEOUT_MS);
  try {
    const url = buildForecastUrl({ lat: region.lat, lng: region.lng });
    const res = await fetch(url, { signal: controller?.signal, headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    const parsed = parseOpenMeteoResponse(json);
    if (!parsed || !parsed.current?.time) throw new Error('응답 형식이 예상과 다릅니다');
    const fetchedAt = new Date().toISOString();
    const readings = readingsForRegion(parsed, { mode: 'live' });
    for (const k of Object.keys(readings)) readings[k] = { ...readings[k], fetchedAt };
    state.readingsByRegion[region.id] = readings;
    state.weatherStatusByRegion[region.id] = { mode: 'live', live: true, fetchedAt, error: null, attempted: true };
    hideStates();
    if (state.regionId === region.id) {
      recompute();
      renderVerdict();
      if (!silent) toast(`Open-Meteo에서 ${region.name} 실시간 날씨를 불러왔습니다.`);
    }
    return state.weatherStatusByRegion[region.id];
  } catch (err) {
    const timedOut = err?.name === 'AbortError' || /timeout|aborted/i.test(String(err?.message));
    const reason = timedOut ? '8초 시간 초과' : err?.message || '네트워크 오류';
    // 실패해도 내장 스냅샷은 이미 화면에 있으므로 빈 화면이 되지 않는다.
    state.weatherStatusByRegion[region.id] = {
      mode: 'snapshot',
      live: false,
      fetchedAt: state.weatherSnapshot?.meta?.fetchedAt ?? null,
      error: reason,
      attempted: true,
    };
    if (state.regionId === region.id) {
      recompute();
      renderVerdict();
      if (!silent) {
        showErrorState(
          timedOut
            ? '응답이 느려(8초 시간 초과) 내장 스냅샷으로 계속 보여 드립니다.'
            : 'Open-Meteo 실시간 날씨를 불러오지 못해 내장 스냅샷으로 계속 보여 드립니다.',
        );
        toast('실시간 날씨 호출 실패 — 내장 스냅샷으로 계속 보여 드립니다.');
      }
    }
    return state.weatherStatusByRegion[region.id];
  } finally {
    clearTimeout(timer);
    state.refreshing = false;
    endSlowWatch();
  }
}

/* ── 이벤트 ─────────────────────────────── */
function bindEvents() {
  const regionTabs = $('region-tabs');
  regionTabs?.addEventListener('click', (e) => {
    const btn = e.target.closest('[role="tab"]');
    if (!btn) return;
    selectRegion(btn.dataset.region);
  });
  regionTabs?.addEventListener('keydown', (e) => {
    const list = [...regionTabs.querySelectorAll('[role="tab"]')];
    const i = list.indexOf(document.activeElement);
    if (i < 0) return;
    let next = null;
    if (e.key === 'ArrowRight') next = (i + 1) % list.length;
    else if (e.key === 'ArrowLeft') next = (i - 1 + list.length) % list.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = list.length - 1;
    if (next === null) return;
    e.preventDefault();
    selectRegion(list[next].dataset.region);
    list[next].focus();
  });

  const scenarioTabs = $('scenario-tabs');
  scenarioTabs?.addEventListener('click', (e) => {
    const btn = e.target.closest('[role="tab"]');
    if (!btn) return;
    selectScenario(btn.dataset.scenario);
  });
  scenarioTabs?.addEventListener('keydown', (e) => {
    const list = [...scenarioTabs.querySelectorAll('[role="tab"]')];
    const i = list.indexOf(document.activeElement);
    if (i < 0) return;
    let next = null;
    if (e.key === 'ArrowRight') next = (i + 1) % list.length;
    else if (e.key === 'ArrowLeft') next = (i - 1 + list.length) % list.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = list.length - 1;
    if (next === null) return;
    e.preventDefault();
    selectScenario(list[next].dataset.scenario);
    list[next].focus();
  });

  document.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-action]');
    if (btn) {
      if (btn.dataset.action === 'save') toggleSaved();
      else if (btn.dataset.action === 'share') shareVerdict();
      else if (btn.dataset.action === 'resume') {
        if (btn.dataset.region) selectRegion(btn.dataset.region);
        if (btn.dataset.scenario) selectScenario(btn.dataset.scenario);
        $('decision-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } else if (btn.dataset.action === 'remove') {
        state.saved = removeSavedWeather(state.saved, btn.dataset.key);
        if (!writeSaved(state.saved)) toast('브라우저 저장소를 쓸 수 없습니다.');
        renderVerdict();
        toast('저장한 결정에서 뺐습니다.');
      }
      return;
    }
    const tab = e.target.closest('#region-tabs [role="tab"], #scenario-tabs [role="tab"]');
    if (tab) {
      if (tab.dataset.region) selectRegion(tab.dataset.region);
      else if (tab.dataset.scenario) selectScenario(tab.dataset.scenario);
    }
  });

  $('api-badge')?.addEventListener('click', () => {
    const r = state.verdict?.reading;
    if (r) toast(`${r.sourceLabel} — ${r.stampLine}`);
  });
  $('btn-slow-cancel')?.addEventListener('click', () => {
    endSlowWatch();
    toast('내장 스냅샷으로 계속 보여 드립니다.');
  });
  const retry = () => {
    hideStates();
    refreshWeather({ fresh: true });
  };
  $('btn-state-retry')?.addEventListener('click', retry);
  $('btn-fallback-retry')?.addEventListener('click', retry);
  $('btn-empty-retry')?.addEventListener('click', retry);
}

function init() {
  state.saved = readSaved();
  const params = new URLSearchParams(window.location.search);
  const fromUrlRegion = regionById(params.get('region'))?.id ?? null;
  const fromUrlScenario = scenarioById(params.get('scenario'))?.id ?? null;
  const pref = readPref();
  state.regionId = fromUrlRegion ?? regionById(pref?.regionId)?.id ?? WEATHER_DEFAULT_REGION;
  state.scenarioId = fromUrlScenario ?? scenarioById(pref?.scenarioId)?.id ?? WEATHER_DEFAULT_SCENARIO;
  const tabsRegion = $('region-tabs');
  const tabsScenario = $('scenario-tabs');
  if (tabsRegion) tabsRegion.innerHTML = renderRegionTabsHtml({ regionId: state.regionId });
  if (tabsScenario) tabsScenario.innerHTML = renderScenarioTabsHtml({ scenarioId: state.scenarioId });
  recompute();
  renderVerdict();
  bindEvents();
  refreshWeather({ silent: true });
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
}

/* ── 화면 비노출 확인용 훅 ───────────────── */
if (typeof window !== 'undefined') {
  window.__galmanhande = {
    version: 'v8',
    getVerdict: () => state.verdict,
    getState: () => ({
      regionId: state.regionId,
      scenarioId: state.scenarioId,
      weatherStatus: state.weatherStatusByRegion[state.regionId] ?? null,
      savedCount: state.saved.length,
    }),
    selectRegion: (id) => selectRegion(id),
    selectScenario: (id) => selectScenario(id),
    getReading: (regionId = state.regionId, scenarioId = state.scenarioId) => readingFor(regionId, scenarioId),
    getSaved: () => state.saved,
    toggleSaved: () => toggleSaved(),
    clearSaved: () => clearSaved(),
    getVerdictText: () => getVerdictText(),
    shareVerdict: () => shareVerdict(),
    refreshWeather: (opts) => refreshWeather({ fresh: true, ...opts }),
    demoState,
    REGIONS,
    SCENARIOS,
    THRESHOLDS: WEATHER_THRESHOLDS,
    DISCLAIMER: WV_DISCLAIMER,
    _sourceIsLiveApi: isLiveApiSnapshot(staticSnapshot),
    _formatKst: formatKstStamp,
  };
}
