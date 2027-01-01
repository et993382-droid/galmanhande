// 갈만한데 v7 — 「과대평가 경보 vs 숨은 찐」 팩트 판독기 (클라이언트)
//
// 첫 화면: 한 줄 타깃 → 카테고리 1탭 칩 → 판독 카드 한 장(스탬프 판정 + 길찾기·저장·공유).
// 모든 숫자는 buildFactCheck(snapshot)로 스냅샷에서 그때그때 계산한다(하드코딩 0).
// 라이브 API는 Vite dev/preview 프록시가 있을 때만 시도하고(키는 서버에만), 실패하면 저장 스냅샷으로 계속한다.

import staticSnapshot from './data/genrank-snapshot.json';
import {
  buildFactCheck,
  renderFactTabsHtml,
  renderFactCardHtml,
  renderSavedFactsHtml,
  renderFactRulesHtml,
  factShareText,
  factSavedEntry,
  factKeyOf,
  upsertSavedFact,
  removeSavedFact,
  parseSavedFacts,
  deltaLabel,
  FACT_STORAGE_KEY,
  FACT_PREF_KEY,
  FACT_DEFAULT_CATEGORY,
  FACT_CATEGORIES,
  FACT_OVER_STAMP,
  FACT_GEM_STAMP,
  FACT_DISCLAIMER,
} from './lib/factcheck.js';
import {
  loadGenrankSnapshot,
  sourceInfo,
  isLiveApiSnapshot,
  formatKstDateTime,
  GENRANK_CATEGORIES,
} from './lib/genrank.js';
import { escapeHtml } from './lib/format.js';
import './styles.css';
import './v7.css';

export const SLOW_RESPONSE_DELAY_MS = 600;

const $ = (id) => (typeof document === 'undefined' ? null : document.getElementById(id));

const state = {
  snapshot: staticSnapshot,
  facts: buildFactCheck(staticSnapshot),
  activeKey: FACT_DEFAULT_CATEGORY,
  source: sourceInfo(staticSnapshot),
  live: null,
  refreshing: false,
  slowTimer: null,
  saved: [],
  toastTimer: null,
};

/* ── 저장(localStorage) ─────────────────── */
function readSaved() {
  try {
    return parseSavedFacts(localStorage.getItem(FACT_STORAGE_KEY));
  } catch {
    return [];
  }
}

function writeSaved(list) {
  try {
    localStorage.setItem(FACT_STORAGE_KEY, JSON.stringify(list));
    return true;
  } catch {
    return false;
  }
}

function readPref() {
  try {
    return localStorage.getItem(FACT_PREF_KEY);
  } catch {
    return null;
  }
}

function writePref(key) {
  try {
    localStorage.setItem(FACT_PREF_KEY, key);
  } catch {
    /* 저장소를 못 쓰면 URL의 ?cat= 만으로 동작한다 */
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

/* ── 활성 카테고리 ───────────────────────── */
function resolveCategoryKey(raw) {
  if (!raw) return null;
  const facts = state.facts.categories ?? [];
  const hit =
    facts.find((f) => f.key === raw || f.slug === raw) ??
    FACT_CATEGORIES.find((c) => c.key === raw || c.slug === raw);
  return hit ? hit.key : null;
}

function activeFact() {
  return state.facts.byKey?.[state.activeKey] ?? state.facts.categories?.[0] ?? null;
}

function syncUrl() {
  if (typeof window === 'undefined' || !window.history?.replaceState) return;
  const fact = activeFact();
  if (!fact) return;
  const url = new URL(window.location.href);
  if (fact.slug && fact.key !== FACT_DEFAULT_CATEGORY) url.searchParams.set('cat', fact.slug);
  else url.searchParams.delete('cat');
  window.history.replaceState(null, '', url.toString());
}

function syncChrome() {
  const fact = activeFact();
  const week = state.facts.week ?? state.snapshot?.meta?.measuredWeek ?? '-';
  const weekEl = $('source-strip-week');
  if (weekEl) weekEl.textContent = `측정 주 ${week}`;
  const footWeek = $('foot-week');
  if (footWeek) footWeek.textContent = week;
  const link = $('source-link');
  if (link) {
    const href = fact?.editionUrl ?? state.snapshot?.meta?.sourceUrl ?? 'https://www.genrank.com';
    link.href = href;
    link.title = `GenRank.com ${week} ${fact?.label ?? ''} 에디션 새 창으로 열기`;
  }
  const badge = $('api-badge');
  if (badge) {
    badge.textContent = state.source.label;
    badge.dataset.source = state.source.kind;
    badge.title = `${state.source.detail} — 눌러서 데이터 안내 보기`;
  }
  const apiStrip = $('source-strip-api');
  if (apiStrip) apiStrip.textContent = `${state.source.label} · GenRank API v2`;
}

function syncTabs() {
  document.querySelectorAll('#fact-tabs [role="tab"]').forEach((btn) => {
    const on = btn.dataset.cat === state.activeKey;
    btn.setAttribute('aria-selected', on ? 'true' : 'false');
    btn.tabIndex = on ? 0 : -1;
  });
}

function syncCards() {
  const savedKeys = new Set(state.saved.map((s) => s.key));
  document.querySelectorAll('#fact-cards .ticket').forEach((card) => {
    const on = card.dataset.cat === state.activeKey;
    card.classList.toggle('is-active', on);
    const fact = state.facts.byKey?.[card.dataset.cat];
    if (!fact) return;
    const saveBtn = card.querySelector('[data-action="save"]');
    if (saveBtn) {
      const pressed = savedKeys.has(factKeyOf(fact));
      saveBtn.setAttribute('aria-pressed', pressed ? 'true' : 'false');
      saveBtn.textContent = pressed ? '저장됨' : '판정 저장';
      saveBtn.classList.toggle('is-saved', pressed);
    }
  });
}

function renderSaved() {
  const wrap = $('saved-facts');
  if (!wrap) return;
  if (state.saved.length === 0) {
    wrap.innerHTML = '';
    wrap.hidden = true;
    return;
  }
  wrap.innerHTML = renderSavedFactsHtml(state.saved, { currentWeek: state.facts.week });
  wrap.hidden = false;
}

function renderOther(facts) {
  const list = $('other-list');
  if (!list) return;
  list.innerHTML = (facts.categories ?? [])
    .map(
      (f) =>
        `<li><a href="./${escapeHtml(f.pagePath)}"><b>${escapeHtml(f.label)}</b> — ${escapeHtml(
          f.overStatus === 'faller' ? `${FACT_OVER_STAMP} ${f.over.name} ${f.over.deltaLabel}` : '상위 10위 하락 없음',
        )} / ${escapeHtml(
          f.gemStatus === 'riser' ? `${FACT_GEM_STAMP} ${f.gem.name} ${f.gem.deltaLabel}` : '상승 없음',
        )}</a></li>`,
    )
    .join('');
}

function renderFacts() {
  const facts = state.facts;
  const tabs = $('fact-tabs');
  const cards = $('fact-cards');
  const rules = $('fact-rules');
  const empty = $('state-empty');
  if (!facts.ok) {
    if (empty) empty.hidden = false;
    if (tabs) tabs.hidden = true;
    if (cards) cards.hidden = true;
    return;
  }
  if (empty) empty.hidden = true;
  if (tabs) {
    tabs.hidden = false;
    tabs.innerHTML = renderFactTabsHtml(facts.categories, { activeKey: state.activeKey });
  }
  if (cards) {
    cards.hidden = false;
    const savedKeys = new Set(state.saved.map((s) => s.key));
    cards.innerHTML = facts.categories
      .map((f) => renderFactCardHtml(f, { active: f.key === state.activeKey, saved: savedKeys.has(factKeyOf(f)) }))
      .join('');
  }
  if (rules) rules.innerHTML = renderFactRulesHtml(facts.categories, state.snapshot);
  renderOther(facts);
  syncTabs();
  syncCards();
  syncChrome();
  renderSaved();
}

function selectCategory(key, { updateUrl = true, focusTab = false } = {}) {
  const resolved = resolveCategoryKey(key);
  if (!resolved) return false;
  state.activeKey = resolved;
  writePref(resolved);
  syncTabs();
  syncCards();
  syncChrome();
  if (updateUrl) syncUrl();
  if (focusTab) {
    document.querySelector(`#fact-tabs [data-cat="${CSS.escape(resolved)}"]`)?.focus();
  }
  return true;
}

/* ── 저장 토글 ───────────────────────────── */
function toggleSavedFact(categoryKey) {
  const key = resolveCategoryKey(categoryKey) ?? state.activeKey;
  const fact = state.facts.byKey?.[key];
  if (!fact) return { ok: false, saved: false, reason: 'no-fact' };
  const factKey = factKeyOf(fact);
  const exists = state.saved.some((s) => s.key === factKey);
  const next = exists
    ? removeSavedFact(state.saved, factKey)
    : upsertSavedFact(state.saved, factSavedEntry(fact));
  state.saved = next;
  const stored = writeSaved(next);
  syncCards();
  renderSaved();
  if (!stored) toast('브라우저 저장소를 쓸 수 없어 이번 화면에서만 기억합니다.');
  else toast(exists ? '저장한 판독에서 뺐습니다.' : '이 판독을 저장했습니다. 다음에 열면 ‘저장한 판독’에 남아 있습니다.');
  return { ok: true, saved: !exists, stored };
}

function clearSavedFacts() {
  state.saved = [];
  writeSaved([]);
  syncCards();
  renderSaved();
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

function factUrl(fact) {
  if (typeof window === 'undefined') return '';
  const url = new URL(window.location.href);
  url.searchParams.delete('cat');
  if (fact?.slug && fact.key !== FACT_DEFAULT_CATEGORY) url.searchParams.set('cat', fact.slug);
  url.hash = '';
  return url.toString();
}

function getFactText(categoryKey = null) {
  const fact = categoryKey ? state.facts.byKey?.[resolveCategoryKey(categoryKey) ?? categoryKey] : activeFact();
  if (!fact) return '';
  return factShareText(fact, { url: factUrl(fact) });
}

async function shareFact(categoryKey = null) {
  const fact = categoryKey ? state.facts.byKey?.[resolveCategoryKey(categoryKey) ?? categoryKey] : activeFact();
  if (!fact) return { ok: false, method: 'none' };
  const text = getFactText(fact.key);
  if (navigator.share) {
    try {
      await navigator.share({ title: `${FACT_OVER_STAMP} vs ${FACT_GEM_STAMP} · ${fact.label}`, text, url: factUrl(fact) });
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
  $('state-slow') && ($('state-slow').hidden = true);
  $('state-error') && ($('state-error').hidden = true);
  $('fallback-banner') && ($('fallback-banner').hidden = true);
}

export function showSlowState(text = 'GenRank API 주간 순위를 불러오는 중입니다… 잠시만 기다려 주세요.') {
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
function showFallback(message) {
  const el = $('fallback-banner');
  if (!el) return;
  $('fallback-text').textContent = message;
  el.hidden = false;
}

export function demoState(kind) {
  hideStates();
  if ($('state-empty')) $('state-empty').hidden = kind !== 'empty';
  if (kind === 'empty') {
    if ($('state-empty')) $('state-empty').hidden = false;
    if ($('fact-cards')) $('fact-cards').hidden = true;
  } else if (kind === 'slow') {
    showSlowState();
  } else if (kind === 'error') {
    showErrorState('요청을 마치지 못했습니다. 저장된 스냅샷으로 판독을 계속 보여 드립니다.');
    showFallback('지난 수집본 2026-53 스냅샷 기준으로 보여 드립니다.');
  } else {
    if ($('state-empty')) $('state-empty').hidden = true;
    renderFacts();
  }
  return kind;
}

/* ── 라이브 API(로컬 프록시) ─────────────── */
async function refreshLive({ silent = false, fresh = false } = {}) {
  if (state.refreshing) return state.live;
  const hint = typeof window !== 'undefined' ? window.__GENRANK_LIVE_PROXY__ : null;
  if (!hint) {
    state.live = { snapshot: staticSnapshot, source: sourceInfo(staticSnapshot), live: false, attempted: false, reason: 'no-proxy' };
    return state.live;
  }
  if (!hint.available) {
    state.live = { snapshot: staticSnapshot, source: sourceInfo(staticSnapshot), live: false, attempted: false, reason: hint.reason || 'no-key' };
    if (!silent) toast('로컬 .env에 GENRANK_API_KEY를 넣고 다시 열면 GenRank API 순위를 바로 불러옵니다.');
    return state.live;
  }
  state.refreshing = true;
  const badge = $('api-badge');
  if (badge) {
    badge.textContent = '불러오는 중';
    badge.dataset.source = 'loading';
  }
  beginSlowWatch('GenRank API 주간 순위를 불러오는 중입니다… 응답이 없으면 8초 뒤 저장된 스냅샷으로 계속 보여 드립니다.');
  try {
    const out = await loadGenrankSnapshot({
      staticSnapshot,
      fetchImpl: typeof window.fetch === 'function' ? window.fetch.bind(window) : null,
      baseUrl: document.baseURI,
      fresh,
    });
    state.live = out;
    if (out.live) {
      state.snapshot = out.snapshot;
      state.source = out.source;
      state.facts = buildFactCheck(out.snapshot);
      hideStates();
      syncChrome();
      renderFacts();
      if (!silent) toast(`GenRank API에서 ${out.snapshot?.meta?.measuredWeek ?? ''}주 순위를 불러왔습니다.`);
    } else {
      state.snapshot = staticSnapshot;
      state.source = sourceInfo(staticSnapshot);
      state.facts = buildFactCheck(staticSnapshot);
      syncChrome();
      if (out.attempted || /^(live-unavailable|network|invalid-live)/.test(out.reason ?? '')) {
        const timedOut = /timeout/.test(out.reason ?? '');
        showErrorState(
          timedOut
            ? '응답이 느려(8초 시간 초과) 저장된 스냅샷으로 계속 보여 드립니다.'
            : '실시간 API를 불러오지 못해 저장된 스냅샷으로 계속 보여 드립니다.',
        );
        showFallback(
          timedOut
            ? `응답이 느려 지난 수집본 ${staticSnapshot?.meta?.measuredWeek ?? '2026-53'} 스냅샷으로 계속 보여 드립니다 — 다시 시도해 보세요.`
            : `요청 실패 — 실시간 API를 불러오지 못해 지난 수집본 ${staticSnapshot?.meta?.measuredWeek ?? '2026-53'} 스냅샷 기준으로 보여 드립니다.`,
        );
      }
      if (!silent) toast('저장된 스냅샷으로 판독을 이어서 보여 드립니다.');
    }
    return out;
  } finally {
    state.refreshing = false;
    endSlowWatch();
  }
}

/* ── 이벤트 ─────────────────────────────── */
function bindEvents() {
  const tabs = $('fact-tabs');
  tabs?.addEventListener('click', (e) => {
    const btn = e.target.closest('[role="tab"]');
    if (!btn) return;
    selectCategory(btn.dataset.cat);
  });
  tabs?.addEventListener('keydown', (e) => {
    const tabsList = [...tabs.querySelectorAll('[role="tab"]')];
    const i = tabsList.indexOf(document.activeElement);
    if (i < 0) return;
    let next = null;
    if (e.key === 'ArrowRight') next = (i + 1) % tabsList.length;
    else if (e.key === 'ArrowLeft') next = (i - 1 + tabsList.length) % tabsList.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = tabsList.length - 1;
    if (next === null) return;
    e.preventDefault();
    selectCategory(tabsList[next].dataset.cat, { focusTab: true });
  });

  $('fact-cards')?.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-action]');
    if (!btn) return;
    const cat = btn.dataset.cat;
    if (btn.dataset.action === 'save') toggleSavedFact(cat);
    if (btn.dataset.action === 'share') shareFact(cat);
  });

  $('saved-facts')?.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-action]');
    if (!btn) return;
    if (btn.dataset.action === 'resume') {
      selectCategory(btn.dataset.cat);
      $('fact-cards')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else if (btn.dataset.action === 'remove') {
      state.saved = removeSavedFact(state.saved, btn.dataset.key);
      if (!writeSaved(state.saved)) toast('브라우저 저장소를 쓸 수 없습니다.');
      syncCards();
      renderSaved();
      toast('저장한 판독에서 뺐습니다.');
    }
  });

  $('api-badge')?.addEventListener('click', () => {
    toast(`${state.source.label} — ${state.source.detail}`);
  });
  $('btn-slow-cancel')?.addEventListener('click', () => {
    endSlowWatch();
    showFallback('저장 스냅샷으로 계속 보여 드립니다.');
  });
  const retry = () => {
    hideStates();
    if (!state.facts.ok) {
      state.facts = buildFactCheck(state.snapshot);
      renderFacts();
      if (state.facts.ok) {
        toast('저장된 스냅샷으로 판독을 다시 그렸습니다.');
        return;
      }
    }
    refreshLive({ fresh: true });
  };
  $('btn-state-retry')?.addEventListener('click', retry);
  $('btn-fallback-retry')?.addEventListener('click', retry);
  $('btn-empty-retry')?.addEventListener('click', retry);
}

function init() {
  state.saved = readSaved();
  const params = new URLSearchParams(window.location.search);
  const fromUrl = resolveCategoryKey(params.get('cat'));
  const fromPref = resolveCategoryKey(readPref());
  state.activeKey = fromUrl ?? fromPref ?? FACT_DEFAULT_CATEGORY;
  if (!state.facts.byKey?.[state.activeKey]) state.activeKey = state.facts.categories?.[0]?.key ?? FACT_DEFAULT_CATEGORY;
  renderFacts();
  bindEvents();
  refreshLive({ silent: true });
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
}

/* ── 화면 비노출 확인용 훅 ───────────────── */
if (typeof window !== 'undefined') {
  window.__galmanhande = {
    version: 'v7',
    getFacts: () => state.facts,
    getFact: (cat = null) => (cat ? state.facts.byKey?.[resolveCategoryKey(cat) ?? cat] : activeFact()),
    getActiveCategory: () => state.activeKey,
    selectCategory: (cat) => selectCategory(cat),
    getSavedFacts: () => state.saved,
    toggleSavedFact: (cat) => toggleSavedFact(cat),
    clearSavedFacts: () => clearSavedFacts(),
    getFactText: (cat) => getFactText(cat),
    shareFact: (cat) => shareFact(cat),
    demoState,
    getSource: () => state.source,
    refreshLive: () => refreshLive({ fresh: true }),
    DELTA_LABEL: deltaLabel,
    DISCLAIMER: FACT_DISCLAIMER,
    CATEGORIES: GENRANK_CATEGORIES,
    _sourceIsLiveApi: isLiveApiSnapshot(staticSnapshot),
    _formatKst: formatKstDateTime,
  };
}
