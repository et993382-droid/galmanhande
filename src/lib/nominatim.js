// OpenStreetMap Nominatim 공개 검색 폴백 — 키 없이 쓰는 무료 검색.
// 정책: 호출 간 최소 간격(기본 1.2초), 같은 검색어 캐시, 브라우저에서는 페이지 Referer가 자동으로 붙는다.
//      (Node·도구에서 부를 때는 userAgent 옵션으로 식별 가능한 User-Agent를 보낸다.)
// 오류(네트워크·HTTP·JSON)는 던지지 않고 { ok:false, reason }으로 조용히 돌려준다.

import { sanitizeLabel, parseCoordinate, LABEL_MAX_LEN } from './departure.js';

export const NOMINATIM_ENDPOINT = 'https://nominatim.openstreetmap.org/search';
export const NOMINATIM_MIN_INTERVAL_MS = 1200;
export const NOMINATIM_LIMIT = 5;
export const NOMINATIM_MIN_QUERY_LEN = 2;

/** 한글 검색어를 Nominatim search 쿼리 URL로 만든다. */
export function buildNominatimUrl(query, { endpoint = NOMINATIM_ENDPOINT, limit = NOMINATIM_LIMIT } = {}) {
  const q = String(query ?? '').trim().slice(0, 30);
  const params = new URLSearchParams({
    q,
    format: 'jsonv2',
    limit: String(limit),
    countrycodes: 'kr',
    'accept-language': 'ko',
    addressdetails: '0',
  });
  return `${endpoint}?${params.toString()}`;
}

/** Nominatim jsonv2 응답 배열을 앱에서 쓰는 결과 모양으로 바꾼다. */
export function parseNominatimResults(rows, { limit = NOMINATIM_LIMIT } = {}) {
  if (!Array.isArray(rows)) return [];
  const out = [];
  const seen = new Set();
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const lat = parseCoordinate(row.lat, { min: -90, max: 90 });
    const lng = parseCoordinate(row.lon ?? row.lng, { min: -180, max: 180 });
    if (lat === null || lng === null) continue;
    const display = typeof row.display_name === 'string' ? row.display_name : '';
    const rawName = typeof row.name === 'string' && row.name.trim() ? row.name : display.split(',')[0];
    const name = sanitizeLabel(rawName, { maxLen: Math.min(20, LABEL_MAX_LEN), fallback: '검색한 위치' });
    const key = `${lat.toFixed(3)},${lng.toFixed(3)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      name,
      lat,
      lng,
      displayName: display.slice(0, 120),
      source: 'nominatim',
    });
    if (out.length >= limit) break;
  }
  return out;
}

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Nominatim 검색 클라이언트.
 * - 최소 간격(minIntervalMs)을 지켜 과도한 호출을 막는다.
 * - 검색어별 결과를 캐시한다(빈 결과 포함).
 * - fetchImpl·now·sleep을 주입할 수 있어 테스트에서 네트워크 없이 검증한다.
 */
export function createNominatimSearch({
  fetchImpl = typeof fetch === 'function' ? fetch : null,
  endpoint = NOMINATIM_ENDPOINT,
  userAgent = null,
  minIntervalMs = NOMINATIM_MIN_INTERVAL_MS,
  limit = NOMINATIM_LIMIT,
  timeoutMs = 6000,
  now = () => Date.now(),
  sleep = defaultSleep,
} = {}) {
  let lastAt = -Infinity;
  const cache = new Map();

  async function search(query, { signal } = {}) {
    const q = String(query ?? '').normalize('NFC').trim().replace(/\s+/g, ' ');
    if (Array.from(q).length < NOMINATIM_MIN_QUERY_LEN) {
      return { ok: true, results: [], reason: 'too-short', cached: false };
    }
    const key = q.toLowerCase();
    if (cache.has(key)) {
      return { ok: true, results: cache.get(key), reason: null, cached: true };
    }
    if (!fetchImpl) {
      return { ok: false, results: [], reason: 'no-fetch', cached: false };
    }
    const wait = Math.max(0, minIntervalMs - (now() - lastAt));
    if (wait > 0) await sleep(wait);
    lastAt = now();

    const headers = { Accept: 'application/json' };
    if (userAgent) headers['User-Agent'] = userAgent;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    if (signal) {
      if (signal.aborted) controller.abort();
      else signal.addEventListener('abort', () => controller.abort(), { once: true });
    }
    try {
      const res = await fetchImpl(buildNominatimUrl(q, { endpoint, limit }), {
        method: 'GET',
        headers,
        signal: controller.signal,
      });
      if (!res || !res.ok) {
        return { ok: false, results: [], reason: `http-${res?.status ?? 'error'}`, cached: false };
      }
      const data = await res.json();
      const results = parseNominatimResults(data, { limit });
      cache.set(key, results);
      return { ok: true, results, reason: null, cached: false };
    } catch (err) {
      const aborted = err?.name === 'AbortError' || controller.signal.aborted;
      return { ok: false, results: [], reason: aborted ? 'aborted' : 'network', cached: false };
    } finally {
      clearTimeout(timer);
    }
  }

  return { search, clearCache: () => cache.clear() };
}
