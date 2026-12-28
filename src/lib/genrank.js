// GenRank.com API v2 순위 데이터 ↔ 장소 카탈로그 연결
//
// 핵심 규칙:
// - 장소 배지는 '순위 번호'가 아니라 GenRank.com의 안정적인 장소 ID(엔티티 slug, 없으면 id)로 찾는다.
//   그래서 한 주 사이에 순위가 뒤바뀌거나 새 장소가 1위로 들어오거나 장소가 top 50 밖으로 밀려도
//   배지가 다른 장소에 붙거나 지난주 순위가 남지 않는다.
// - 스냅샷은 두 가지 출처를 가진다: 공개 페이지에서 옮긴 '스냅샷'(apiConnected=false)과
//   API v2(/categories/{key}/rankings)로 받은 '라이브 API'(apiConnected=true, collectionMethod='api').
// - 브라우저는 GenRank.com API를 직접 부를 수 없다(CORS 헤더 없음, 키를 페이지에 두면 노출).
//   그래서 라이브 호출은 (a) 빌드 전 `npm run fetch:genrank`(키는 .env, 서버 측) 또는
//   (b) `npm run dev`/`preview` 때 Vite가 제공하는 서버 측 프록시(/__genrank/*)를 통해서만 한다.

export const GENRANK_ORIGIN = 'https://www.genrank.com';
export const GENRANK_API_PREFIX = '/api/v2';
export const GENRANK_LANGUAGE = 'ko';
export const GENRANK_RANKING_LIMIT = 50;

/** 관광·나들이 코스에 쓰는 5개 카테고리 (GenRank 카테고리 key). */
export const GENRANK_CATEGORIES = [
  { key: 'places-travel-attractions', name: '관광 명소', group: '장소 및 위치' },
  { key: 'places-shopping', name: '쇼핑 거리 및 쇼핑 명소', group: '장소 및 위치' },
  { key: 'places-cultural', name: '박물관 및 문화 명소', group: '장소 및 위치' },
  { key: 'places-entertainment', name: '엔터테인먼트 시설', group: '장소 및 위치' },
  { key: 'events-cultural', name: '문화 이벤트', group: '이벤트 및 경험' },
];

export const SOURCE_LABEL = { live: '라이브 API', snapshot: '스냅샷' };

/**
 * GenRank.com 카테고리 에디션 영구 주소 — 주차 라벨(`measuredWeek`, 예: 2026-53)을 쓴다.
 * 주 시작 날짜(`weekStart`, 예: 2026-12-27)를 넣으면 404가 나므로 쓰지 않는다.
 * 예: https://www.genrank.com/ko-kr/w/2026-53/c/places-travel-attractions
 */
export function editionUrl(measuredWeek, categoryKey) {
  const week = typeof measuredWeek === 'string' ? measuredWeek.trim() : '';
  const key = typeof categoryKey === 'string' ? categoryKey.trim() : '';
  if (!week || !key) return null;
  return `${GENRANK_ORIGIN}/ko-kr/w/${encodeURIComponent(week)}/c/${encodeURIComponent(key)}`;
}

/** GenRank.com 장소(브랜드) 페이지 주소 — /ko-kr/e/{slug} (slug = API v2 rankings[].slug). */
export function entityUrl(slug) {
  const id = typeof slug === 'string' ? slug.trim().normalize('NFC') : '';
  if (!id) return null;
  return `${GENRANK_ORIGIN}/ko-kr/e/${encodeURIComponent(id)}`;
}

/** 스냅샷의 측정 주(measuredWeek, 없으면 weekStart로 계산) 기준 카테고리 에디션 주소. */
export function editionUrlFor(snapshot, categoryKey) {
  const m = snapshot?.meta ?? {};
  return editionUrl(m.measuredWeek || measureWeekLabel(m.weekStart), categoryKey);
}

/**
 * GenRank 장소 ID 정규화. API의 slug는 한글 유니코드(NFC) 또는 ASCII 소문자이고,
 * 공개 페이지 URL에서는 퍼센트 인코딩돼 있을 수 있어 둘을 같은 값으로 맞춘다.
 */
export function normalizePlaceId(value) {
  if (typeof value !== 'string') return '';
  let s = value.trim();
  if (!s) return '';
  if (/%[0-9a-fA-F]{2}/.test(s)) {
    try {
      s = decodeURIComponent(s);
    } catch {
      /* 잘못된 인코딩은 원문 그대로 비교한다 */
    }
  }
  return s.normalize('NFC').toLowerCase();
}

/** 순위 행에서 장소 ID를 꺼낸다. 안정 ID인 slug 우선, 없으면 id. 둘 다 없으면 ''. */
export function rankingPlaceId(ranking) {
  return normalizePlaceId(ranking?.slug) || normalizePlaceId(ranking?.id);
}

/**
 * 스냅샷의 카테고리별 순위표를 placeId → 순위 행 색인으로 바꾼다.
 * - ID가 없는 행은 색인하지 않고 diagnostics.missingPlaceIds에 남긴다. (이름·순위로 대신 찾지 않는다)
 * - 같은 카테고리에 같은 ID가 두 번 나오면 가장 좋은(숫자가 작은) 순위 하나만 남기고 diagnostics에 남긴다.
 */
export function indexRankings(snapshot) {
  const index = new Map();
  const diagnostics = { duplicatePlaceIds: [], missingPlaceIds: [] };
  for (const category of snapshot?.categories ?? []) {
    const map = new Map();
    for (const ranking of category?.rankings ?? []) {
      const placeId = rankingPlaceId(ranking);
      if (!placeId) {
        diagnostics.missingPlaceIds.push({
          categoryKey: category.key ?? null,
          rank: ranking?.rank ?? null,
          name: ranking?.name ?? null,
        });
        continue;
      }
      if (map.has(placeId)) {
        const prev = map.get(placeId);
        const keepNew =
          Number.isFinite(ranking.rank) && (!Number.isFinite(prev.rank) || ranking.rank < prev.rank);
        diagnostics.duplicatePlaceIds.push({
          categoryKey: category.key ?? null,
          placeId,
          keptRank: keepNew ? ranking.rank : prev.rank,
          droppedRank: keepNew ? prev.rank : ranking.rank,
        });
        if (keepNew) map.set(placeId, ranking);
        continue;
      }
      map.set(placeId, ranking);
    }
    index.set(category.key, map);
  }
  return { index, diagnostics };
}

/**
 * 장소에 붙는 현재 순위 배지 목록.
 * 카탈로그 장소의 genrank 참조는 `{ categoryKey, placeId }` — placeId가 없는 옛 `{rank}` 참조는
 * 순위로 추측하지 않고 무시한다(잘못된 배지 방지).
 * 순위권(top 50) 밖으로 빠진 장소는 배지가 붙지 않는다.
 */
export function genrankBadges(snapshot, place, prebuiltIndex = null) {
  const index = prebuiltIndex ?? indexRankings(snapshot).index;
  const categories = new Map((snapshot?.categories ?? []).map((c) => [c.key, c]));
  const out = [];
  const seen = new Set();
  for (const ref of place?.genrank ?? []) {
    const categoryKey = ref?.categoryKey;
    const placeId = normalizePlaceId(ref?.placeId || ref?.placeSlug || ref?.slug || ref?.id);
    if (!categoryKey || !placeId) continue;
    const category = categories.get(categoryKey);
    if (!category) continue;
    const dedupeKey = `${categoryKey}\u0000${placeId}`;
    if (seen.has(dedupeKey)) continue;
    const ranking = index.get(categoryKey)?.get(placeId);
    if (!ranking) continue;
    seen.add(dedupeKey);
    out.push({
      categoryKey,
      categoryName: category.name,
      placeId,
      rank: ranking.rank,
      name: ranking.name,
      score: Number.isFinite(ranking.score) ? ranking.score : null,
      previousRank: Number.isFinite(ranking.previousRank)
        ? ranking.previousRank
        : Number.isFinite(ranking.previous_rank)
          ? ranking.previous_rank
          : null,
    });
  }
  out.sort((a, b) => a.rank - b.rank || a.categoryKey.localeCompare(b.categoryKey));
  return out;
}

/**
 * 카테고리별 최고 점수 — 정규화 점수(0~1)를 계산하는 기준.
 * GenRank 점수는 카테고리마다 스케일이 달라(예: 2026-53 문화 1위 204.5 vs 쇼핑 1위 98.9)
 * 카테고리 안 최고 점수로 나눠 서로 비교한다.
 */
export function categoryMaxScores(snapshot) {
  const out = {};
  for (const category of snapshot?.categories ?? []) {
    const scores = (category.rankings ?? []).map((r) => r.score).filter((s) => Number.isFinite(s));
    out[category.key] = scores.length ? Math.max(...scores) : 1;
  }
  return out;
}

/**
 * 장소 하나의 GenRank 가중 신호 — 코스 후보 점수·정렬·추천 이유의 입력.
 * - 순위(rank)·점수(score)·이전 순위(previousRank)를 함께 돌려준다.
 * - norm: 가장 높은 배지의 `score / 카테고리 최고 점수`(0~1)
 * - momentum: 이전 순위 대비 변동폭을 -1~1로 정규화 (상승 +, 하락 -)
 * - 순위권(top 50) 밖이면 null (0점으로 추정하지 않는다).
 */
export function genrankSignal(snapshot, place, { index = null, categories = null, maxScores = null } = {}) {
  const badges = genrankBadges(snapshot, place, index);
  if (badges.length === 0) return null;
  const idx = index ?? indexRankings(snapshot).index;
  const catMap = categories ?? new Map((snapshot?.categories ?? []).map((c) => [c.key, c]));
  const max = maxScores ?? categoryMaxScores(snapshot);
  const scored = badges.map((b) => {
    const scale = max[b.categoryKey] ?? 0;
    const norm = scale > 0 && Number.isFinite(b.score) ? Math.min(1, b.score / scale) : 0;
    const momentum = Number.isFinite(b.previousRank)
      ? Math.max(-1, Math.min(1, (b.previousRank - b.rank) / 10))
      : 0;
    const rankChange = Number.isFinite(b.previousRank) ? b.previousRank - b.rank : null;
    return { ...b, norm, momentum, rankChange };
  });
  scored.sort(
    (a, b) => b.norm - a.norm || a.rank - b.rank || a.categoryKey.localeCompare(b.categoryKey),
  );
  const best = scored[0];
  return {
    categoryKey: best.categoryKey,
    categoryName: best.categoryName,
    placeId: best.placeId,
    rank: best.rank,
    score: best.score,
    previousRank: best.previousRank,
    rankChange: best.rankChange,
    norm: best.norm,
    momentum: best.momentum,
    allBadges: badges,
    rankedBadges: scored,
  };
}

/** 이 스냅샷이 GenRank API 응답으로 만들어졌는지. */
export function isLiveApiSnapshot(snapshot) {
  const m = snapshot?.meta ?? {};
  return m.apiConnected === true && m.collectionMethod === 'api';
}

function collectedText(meta) {
  if (meta?.collectedAtTime) {
    const d = new Date(meta.collectedAtTime);
    if (!Number.isNaN(d.getTime())) return formatKstDateTime(d.toISOString());
  }
  return meta?.collectedAt ?? '-';
}

/** ISO 시각 → 한국 시간 표기 (예: 2026-12-28 07:13 KST). */
export function formatKstDateTime(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '-'; 
  const kst = new Date(d.getTime() + 9 * 3600 * 1000);
  return `${kst.toISOString().slice(0, 16).replace('T', ' ')} KST`;
}

/** 화면에 표시할 데이터 출처(배지) 정보. '라이브 API' 또는 '스냅샷'. */
export function sourceInfo(snapshot) {
  const m = snapshot?.meta ?? {};
  const week = m.measuredWeek ?? '-';
  if (isLiveApiSnapshot(snapshot)) {
    return {
      kind: 'live',
      label: SOURCE_LABEL.live,
      detail: `GenRank.com API v2로 받은 ${week}주 주간 순위 (수집 ${collectedText(m)})`,
      measuredWeek: m.measuredWeek ?? null,
      collectedAt: m.collectedAt ?? null,
      collectedAtTime: m.collectedAtTime ?? null,
      method: 'api',
    };
  }
  return {
    kind: 'snapshot',
    label: SOURCE_LABEL.snapshot,
    detail: `GenRank.com 공개 페이지에서 옮긴 ${week}주 주간 순위 (수집일 ${m.collectedAt ?? '-'}) · API 키를 연결해 갱신하면 라이브 API가 됩니다`,
    measuredWeek: m.measuredWeek ?? null,
    collectedAt: m.collectedAt ?? null,
    collectedAtTime: m.collectedAtTime ?? null,
    method: m.collectionMethod ?? 'static',
  };
}

/**
 * Sunday(YYYY-MM-DD)이 속한 GenRank 주차 라벨. 예: 2026-12-20 → "2026-52", 2026-12-27 → "2026-53"
 * (GenRank.com 공개 에디션 페이지의 주차 표기와 일치: 그 주의 일요일이 속한 해 + 1월 1일이 든 주부터 세는 주차)
 */
export function measureWeekLabel(weekStartStr) {
  if (!weekStartStr) return null;
  const start = new Date(`${weekStartStr}T00:00:00Z`);
  if (Number.isNaN(start.getTime())) return null;
  const year = start.getUTCFullYear();
  const jan1 = new Date(Date.UTC(year, 0, 1));
  const week1 = new Date(jan1.getTime() - jan1.getUTCDay() * 864e5);
  const week = Math.round((start.getTime() - week1.getTime()) / (7 * 864e5)) + 1;
  return `${year}-${String(week).padStart(2, '0')}`;
}

export const ESTIMATE_NOTE =
  '장소 좌표(근사치), 도로 거리 환산, 이동시간(대중교통·차량), 서울 인기 명소 코스 예시, 주의 메모는 앱의 예시·추정 데이터입니다.';

/**
 * GenRank API v2 `/categories/{key}/rankings` 응답 배열 → 앱 스냅샷.
 * @param {Array<{key: string, name?: string, group?: string, data: object}>} categoryResponses
 */
export function buildSnapshotFromRankings(categoryResponses, options = {}) {
  const {
    collectedAtTime = new Date().toISOString(),
    estimateNote = ESTIMATE_NOTE,
    language = GENRANK_LANGUAGE,
  } = options;
  if (!Array.isArray(categoryResponses) || categoryResponses.length === 0) {
    throw new Error('GenRank API 응답이 비어 있습니다');
  }

  const duplicates = [];
  const missingIds = [];
  const categories = [];
  let weekStart = null;
  let previousWeek = null;
  let methodologyVersion = null;

  for (const entry of categoryResponses) {
    const key = entry?.key ?? entry?.data?.category?.key;
    const data = entry?.data;
    if (!key || !data || !Array.isArray(data.rankings)) {
      throw new Error(`GenRank API 응답 형식이 올바르지 않습니다 (${key ?? '?'})`);
    }
    const byPlaceId = new Map();
    for (const row of data.rankings) {
      if (!row || !Number.isFinite(row.rank) || typeof row.name !== 'string' || !row.name) {
        throw new Error(`순위 행 형식이 올바르지 않습니다 (${key})`);
      }
      const slug = typeof row.slug === 'string' && row.slug.trim() ? row.slug.trim().normalize('NFC') : null;
      const id = typeof row.id === 'string' && row.id.trim() ? row.id.trim() : null;
      const placeId = normalizePlaceId(slug) || normalizePlaceId(id);
      if (!placeId) {
        missingIds.push({ categoryKey: key, rank: row.rank, name: row.name });
      }
      const normalized = {
        rank: row.rank,
        name: row.name,
        score: Number.isFinite(row.score) ? row.score : null,
        ...(slug ? { slug } : {}),
        ...(id ? { id } : {}),
        previousRank: Number.isFinite(row.previous_rank) ? row.previous_rank : null,
      };
      if (!placeId) {
        // ID가 없는 행은 어떤 장소와도 연결할 수 없으므로 제외하고 quality에 남긴다.
        continue;
      }
      if (byPlaceId.has(placeId)) {
        const prev = byPlaceId.get(placeId);
        const keepNew = normalized.rank < prev.rank;
        duplicates.push({
          categoryKey: key,
          placeId,
          keptRank: keepNew ? normalized.rank : prev.rank,
          droppedRank: keepNew ? prev.rank : normalized.rank,
        });
        if (keepNew) byPlaceId.set(placeId, normalized);
        continue;
      }
      byPlaceId.set(placeId, normalized);
    }
    const rankings = [...byPlaceId.values()].sort((a, b) => a.rank - b.rank);
    if (rankings.length === 0) throw new Error(`(${key}) 순위가 비어 있습니다`);

    categories.push({
      key,
      name: data.category?.name_ko || entry.name || key,
      group: entry.group ?? '장소 및 위치',
      weekStart: data.week_start ?? null,
      previousWeek: data.previous_week ?? null,
      methodologyVersion: data.methodology_version ?? null,
      rankings,
    });
    weekStart = weekStart ?? data.week_start ?? null;
    previousWeek = previousWeek ?? data.previous_week ?? null;
    methodologyVersion = methodologyVersion ?? data.methodology_version ?? null;
  }

  const measuredWeek = measureWeekLabel(weekStart);
  return {
    meta: {
      source: 'GenRank.com',
      sourceUrl: 'https://www.genrank.com/ko-kr/contest',
      apiDocsUrl: `${GENRANK_ORIGIN}${GENRANK_API_PREFIX}/docs.md`,
      apiVersion: 'v2',
      language,
      measuredWeek,
      weekStart,
      previousWeek,
      methodologyVersion,
      collectionMethod: 'api',
      apiConnected: true,
      placeIdField: 'slug',
      editionUrlPattern: `${GENRANK_ORIGIN}/ko-kr/w/{measuredWeek}/c/{categoryKey}`,
      entityUrlPattern: 'https://www.genrank.com/ko-kr/e/{slug}',
      collectedAt: String(collectedAtTime).slice(0, 10),
      collectedAtTime,
      dataNote:
        'GenRank.com 공개 API v2(/api/v2/categories/{key}/rankings?language=ko)로 받은 주간 순위입니다. 순위·점수·이전 순위는 API 응답 값이고, slug는 API가 주는 안정적인 장소 ID입니다.',
      estimateNote,
      quality: { duplicatePlaceIds: duplicates, missingPlaceIds: missingIds },
    },
    categories,
  };
}

/** 스냅샷 구조 검사 — 장소 ID 중복·누락 등 배지 정확성을 해칠 수 있는 문제를 모은다. */
export function validateSnapshot(snapshot) {
  const issues = [];
  if (!snapshot || !Array.isArray(snapshot.categories) || snapshot.categories.length === 0) {
    issues.push({ code: 'NO_CATEGORIES', detail: '카테고리가 없습니다' });
    return { ok: false, issues };
  }
  const { diagnostics } = indexRankings(snapshot);
  for (const d of diagnostics.duplicatePlaceIds) {
    issues.push({ code: 'DUPLICATE_PLACE_ID', detail: `${d.categoryKey}: ${d.placeId}`, ...d });
  }
  for (const m of diagnostics.missingPlaceIds) {
    issues.push({ code: 'MISSING_PLACE_ID', detail: `${m.categoryKey}: ${m.name}`, ...m });
  }
  for (const category of snapshot.categories) {
    if (!category?.key) issues.push({ code: 'CATEGORY_KEY_MISSING', detail: String(category?.name) });
    if (!Array.isArray(category?.rankings) || category.rankings.length === 0) {
      issues.push({ code: 'EMPTY_CATEGORY', detail: category?.key ?? '?' });
      continue;
    }
    const ranks = new Set();
    for (const r of category.rankings) {
      if (!Number.isInteger(r.rank) || r.rank < 1) {
        issues.push({ code: 'BAD_RANK', detail: `${category.key}: ${r.name}` });
      }
      if (ranks.has(r.rank)) {
        issues.push({ code: 'DUPLICATE_RANK', detail: `${category.key}: ${r.rank}위` });
      }
      ranks.add(r.rank);
    }
  }
  return { ok: issues.length === 0, issues };
}

/** 카탈로그의 장소별 GenRank 참조가 모두 장소 ID를 갖는지 검사. */
export function validateCatalogReferences(catalog) {
  const issues = [];
  for (const [placeKey, place] of Object.entries(catalog?.places ?? {})) {
    for (const ref of place?.genrank ?? []) {
      if (!ref?.categoryKey) {
        issues.push({ code: 'REF_CATEGORY_MISSING', placeKey });
      }
      if (!normalizePlaceId(ref?.placeId)) {
        issues.push({ code: 'REF_PLACE_ID_MISSING', placeKey, categoryKey: ref?.categoryKey ?? null });
      }
    }
  }
  return { ok: issues.length === 0, issues };
}

/** 카탈로그 참조 → 장소 ID별 색인 (API 호출 전 불러온다). */
export function catalogRefsByCategory(catalog) {
  const out = new Map();
  for (const [placeKey, place] of Object.entries(catalog?.places ?? {})) {
    for (const ref of place?.genrank ?? []) {
      const placeId = normalizePlaceId(ref?.placeId);
      if (!ref?.categoryKey || !placeId) continue;
      if (!out.has(ref.categoryKey)) out.set(ref.categoryKey, new Map());
      if (!out.get(ref.categoryKey).has(placeId)) {
        out.get(ref.categoryKey).set(placeId, place.name ?? placeKey);
      }
    }
  }
  return out;
}

function withTimeout(fetchImpl, url, { timeoutMs, signal, headers }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('timeout')), timeoutMs);
  const onAbort = () => controller.abort(signal?.reason);
  if (signal) {
    if (signal.aborted) controller.abort(signal.reason);
    else signal.addEventListener('abort', onAbort, { once: true });
  }
  const cleanup = () => {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onAbort);
  };
  return Promise.resolve()
    .then(() => fetchImpl(String(url), { headers, signal: controller.signal }))
    .finally(cleanup);
}

/**
 * 로컬 API 프록시(/__genrank/*)에서 지금 GenRank API 순위를 받아 스냅샷을 만든다.
 * 프록시가 없거나(정적 배포), 키가 없거나, 응답이 실패하면 조용히 기존 정적 스냅샷으로 폴백한다.
 * 일부 카테고리만 성공한 경우에는 주(週)가 섞이지 않도록 전체를 스냅샷으로 폴백한다.
 *
 * @returns {Promise<{snapshot: object, source: object, live: boolean, attempted: boolean, reason: string|null}>}
 */
export async function loadGenrankSnapshot({
  staticSnapshot,
  fetchImpl = globalThis.fetch,
  baseUrl = null,
  timeoutMs = 8000,
  categories = GENRANK_CATEGORIES,
  now = () => new Date(),
  signal,
  fresh = false,
} = {}) {
  const fallback = (reason, attempted) => ({
    snapshot: staticSnapshot,
    source: sourceInfo(staticSnapshot),
    live: false,
    attempted,
    reason,
  });

  if (!staticSnapshot || !baseUrl || typeof fetchImpl !== 'function') {
    return fallback('no-endpoint', false);
  }

  const resolve = (path) => new URL(path, baseUrl);
  let attempted = false;
  try {
    const statusRes = await withTimeout(fetchImpl, resolve('__genrank/status'), {
      timeoutMs: Math.min(timeoutMs, 4000),
      signal,
      headers: { Accept: 'application/json' },
    });
    if (!statusRes || !statusRes.ok) {
      return fallback(`live-unavailable:${statusRes?.status ?? 'error'}`, false);
    }
    const status = await statusRes.json();
    if (!status?.available) {
      return fallback(status?.reason || 'no-key', false);
    }

    attempted = true;
    const responses = [];
    for (const cat of categories) {
      const url = resolve(`__genrank/rankings/${encodeURIComponent(cat.key)}${fresh ? '?fresh=1' : ''}`);
      const res = await withTimeout(fetchImpl, url, {
        timeoutMs,
        signal,
        headers: { Accept: 'application/json' },
      });
      if (!res || !res.ok) {
        const body = res && typeof res.json === 'function' ? await res.json().catch(() => null) : null;
        return fallback(
          `api-error:${cat.key}:${res?.status ?? 'error'}${body?.code ? `:${body.code}` : ''}`,
          true,
        );
      }
      const data = await res.json();
      responses.push({ key: cat.key, name: cat.name, group: cat.group, data });
    }

    let liveSnapshot;
    try {
      liveSnapshot = buildSnapshotFromRankings(responses, {
        collectedAtTime: now().toISOString(),
        estimateNote: staticSnapshot.meta?.estimateNote ?? ESTIMATE_NOTE,
      });
    } catch (err) {
      return fallback(`invalid-live-payload:${err?.message ?? 'error'}`, true);
    }
    const check = validateSnapshot(liveSnapshot);
    if (!check.ok) {
      console.warn('[genrank] API 스냅샷 검사 실패 — 정적 스냅샷으로 폴백', check.issues.slice(0, 3));
      return fallback(`invalid-live-snapshot:${check.issues[0]?.code ?? 'unknown'}`, true);
    }
    return {
      snapshot: liveSnapshot,
      source: sourceInfo(liveSnapshot),
      live: true,
      attempted: true,
      reason: null,
    };
  } catch (err) {
    return fallback(`network:${err?.name === 'AbortError' ? 'timeout' : (err?.message ?? 'error')}`, attempted);
  }
}
