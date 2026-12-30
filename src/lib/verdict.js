// 갈만한데 v6 — 「지금 가면 손해?」 역전 판정기.
//
// 질문: GenRank.com 주간 1위(관광 명소 N서울타워)로 지금 가면, 내 동네에서 편도 10분 안에 닿는 대안보다
//       왕복 몇 분을 손해 볼까? (반대로 가까우면 이득)
//
// 모든 숫자는 snapshot(GenRank API v2 응답) · catalog(좌표) · estimateLeg(앱 이동 추정식)에서
// 계산한 값이다. 지어낸 값·하드코딩 없음 — 측정 주 스냅샷이 바뀌면 판정도 그대로 다시 계산된다.
// 이동 시간은 GenRank 값이 아니라 앱 추정 모델(직선×1.32→도로km · 대중교통 5+2.7×도로km / 도보 14분×km).

import { estimateLeg, haversineKm, round1 } from './geo.js';
import { formatKm, escapeHtml } from './format.js';
import { entityUrl, editionUrl, normalizePlaceId } from './genrank.js';
import { zoneLabelFor } from './departure.js';

export const VERDICT_CATEGORY_ORDER = ['places-travel-attractions', 'places-cultural', 'places-shopping'];
export const VERDICT_CATEGORY_SHORT = {
  'places-travel-attractions': '관광 명소',
  'places-cultural': '박물관·문화',
  'places-shopping': '쇼핑',
  'places-entertainment': '엔터',
  'events-cultural': '문화 이벤트',
};
/** 내 동네 대안의 '10분컷' 기준 — 편도 추정 이동 시간이 이 값 이하. */
export const TEN_MINUTE_CUT = 10;
/** 저장(북마크)한 판정 목록 localStorage 키. */
export const VERDICT_STORAGE_KEY = 'galmanhande:v6:saved-verdicts';
export const VERDICT_MAX_SAVED = 20;

/** 카테고리·slug(장소 ID)로 카탈로그 장소 찾기 — 순위 번호가 아니라 장소 ID로 연결한다. */
function catalogPlaceBySlug(catalog, categoryKey, slug) {
  const target = normalizePlaceId(slug);
  if (!target) return null;
  for (const [placeId, place] of Object.entries(catalog?.places ?? {})) {
    const refs = Array.isArray(place.genrank) ? place.genrank : [];
    if (refs.some((r) => r?.categoryKey === categoryKey && normalizePlaceId(r?.placeId) === target)) {
      return { placeId, place };
    }
  }
  return null;
}

/**
 * GenRank 주간 1위 인기 명소 — 카테고리 순서대로 그 주 1위를 찾고, 카탈로그에 좌표가 있는 1위를 고른다.
 * (1위가 카탈로그에 없으면 다음 카테고리의 1위로 넘어간다 — 순위를 지어내지 않는다.)
 */
export function findPopularTop({ snapshot, catalog, categoryOrder = VERDICT_CATEGORY_ORDER } = {}) {
  const week = snapshot?.meta?.measuredWeek ?? null;
  for (const categoryKey of categoryOrder) {
    const cat = (snapshot?.categories ?? []).find((c) => c.key === categoryKey);
    if (!cat) continue;
    const rows = [...(cat.rankings ?? [])]
      .filter((r) => Number.isFinite(r?.rank))
      .sort((a, b) => a.rank - b.rank);
    const top = rows.find((r) => r.rank === 1) ?? rows[0];
    if (!top) continue;
    const slug = top.slug ?? top.id ?? null;
    const match = catalogPlaceBySlug(catalog, categoryKey, slug);
    if (!match) continue;
    const place = match.place;
    const categoryShort = VERDICT_CATEGORY_SHORT[categoryKey] ?? cat.name ?? categoryKey;
    const rank = top.rank;
    const previousRank = Number.isFinite(top.previousRank) ? top.previousRank : null;
    return {
      categoryKey,
      categoryShort,
      categoryName: cat.name ?? categoryShort,
      rank,
      rankLabel: `GenRank ${categoryShort} ${rank}위`,
      tag: rank === 1 ? '인기 1위' : `인기 ${rank}위`,
      isTop1: rank === 1,
      name: top.name ?? place.name,
      score: Number.isFinite(top.score) ? top.score : null,
      previousRank,
      slug: slug ? String(slug) : null,
      entityHref: entityUrl(slug),
      editionHref: editionUrl(week, categoryKey),
      placeId: match.placeId,
      searchName: place.searchName ?? place.name,
      category: place.category ?? '',
      area: place.area ?? '',
      lat: place.lat,
      lng: place.lng,
      week,
    };
  }
  return null;
}

function candidateFrom(placeId, place, from, { profileKey, zone }) {
  const leg = estimateLeg(from, { lat: place.lat, lng: place.lng });
  const oneWayMinutes = leg.transitMinutes ?? leg.minutes;
  const fitKey = profileKey ? (String(profileKey).includes(':') ? String(profileKey).split(':')[1] : String(profileKey)) : null;
  const fit = fitKey ? (place.profiles?.[fitKey]?.fit ?? 0) : 0;
  return {
    placeId,
    name: place.name,
    category: place.category ?? '',
    area: place.area ?? '',
    region: place.region ?? '',
    searchName: place.searchName ?? place.name,
    lat: place.lat,
    lng: place.lng,
    fit,
    inZone: Boolean(zone != null && Array.isArray(place.zones) && place.zones.includes(zone)),
    oneWayMinutes,
    oneWayKm: leg.km,
    straightKm: round1(haversineKm(from, { lat: place.lat, lng: place.lng })),
    mode: leg.mode,
    transfers: leg.transfers ?? 0,
    isTenMinuteCut: oneWayMinutes <= TEN_MINUTE_CUT,
  };
}

function sortFastest(list) {
  return [...list].sort(
    (a, b) =>
      a.oneWayMinutes - b.oneWayMinutes ||
      b.fit - a.fit ||
      a.oneWayKm - b.oneWayKm ||
      a.name.localeCompare(b.name, 'ko'),
  );
}

function sortBestFit(list) {
  return [...list].sort(
    (a, b) =>
      b.fit - a.fit ||
      a.oneWayMinutes - b.oneWayMinutes ||
      a.oneWayKm - b.oneWayKm ||
      a.name.localeCompare(b.name, 'ko'),
  );
}

/**
 * 내 동네 대안 — 출발지 권역(zone) + 반경(기본 3km) 안 장소 중
 *   ① 편도 추정 10분 이내('10분컷')가 있으면 그중 프로필 적합도가 가장 높은 곳
 *   ② 없으면 프로필 적합도가 있는 곳 중 가장 빠른 곳
 *   ③ 그것도 없으면 가장 빠른 곳
 */
export function findLocalAlternative({ catalog, departure, profileKey = null, excludePlaceId = null, maxKm = null } = {}) {
  if (!departure || !Number.isFinite(departure.lat) || !Number.isFinite(departure.lng)) return null;
  const zone = departure.zone ?? departure.id ?? null;
  const limit = maxKm ?? catalog?.routeMaxKm ?? 3;
  const from = { lat: departure.lat, lng: departure.lng };
  const pool = [];
  const seen = new Set();
  for (const [placeId, place] of Object.entries(catalog?.places ?? {})) {
    if (placeId === excludePlaceId) continue;
    if (!Number.isFinite(place?.lat) || !Number.isFinite(place?.lng)) continue;
    const inZone = Boolean(zone != null && Array.isArray(place.zones) && place.zones.includes(zone));
    const straight = haversineKm(from, { lat: place.lat, lng: place.lng });
    const near = straight <= limit + 1e-9;
    if (!inZone && !near) continue;
    if (seen.has(placeId)) continue;
    seen.add(placeId);
    pool.push(candidateFrom(placeId, place, from, { profileKey, zone }));
  }
  if (pool.length === 0) return null;
  const tenMinute = pool.filter((c) => c.isTenMinuteCut);
  let chosen;
  let basis;
  if (tenMinute.length > 0) {
    chosen = sortBestFit(tenMinute)[0];
    basis = 'ten-minute';
  } else {
    const fitPool = pool.filter((c) => c.fit > 0);
    if (fitPool.length > 0) {
      chosen = sortFastest(fitPool)[0];
      basis = 'profile';
    } else {
      chosen = sortFastest(pool)[0];
      basis = 'nearest';
    }
  }
  return {
    ...chosen,
    basis,
    zoneName: zoneLabelFor(catalog, zone),
    tag: chosen.isTenMinuteCut ? '내 동네 10분컷 대안' : '내 동네 가까운 대안',
  };
}

/** 출발지 → 장소 길찾기 링크 (네이버지도·카카오맵·구글맵). */
export function verdictDirectionLinks(departure, place) {
  const name = departure?.name ?? '출발지';
  const destName = place?.searchName ?? place?.name ?? '도착지';
  const naver = `https://map.naver.com/p/directions/${departure.lng},${departure.lat},${encodeURIComponent(
    name,
  )}/${place.lng},${place.lat},${encodeURIComponent(destName)}/-/transit`;
  const kakao = `https://map.kakao.com/link/from/${encodeURIComponent(name)},${departure.lat},${departure.lng}/to/${encodeURIComponent(
    destName,
  )},${place.lat},${place.lng}`;
  const google = `https://www.google.com/maps/dir/?api=1&origin=${departure.lat},${departure.lng}&destination=${place.lat},${place.lng}&travelmode=transit`;
  return { naver, kakao, google };
}

const CHANGE_LABEL = (prev, rank) => {
  if (!Number.isFinite(prev)) return '지난주 순위 없음';
  if (prev === rank) return `지난주 ${prev}위 유지`;
  const diff = prev - rank;
  return diff > 0 ? `지난주 ${prev}위 → ${rank}위 ▲${diff}` : `지난주 ${prev}위 → ${rank}위 ▼${Math.abs(diff)}`;
};

/**
 * 판정 계산 — 인기 1위 왕복 분 vs 내 동네 대안 왕복 분.
 * 반환: { available:true, verdict:'loss'|'tie'|'gain', savedMinutes, ... } 또는 { available:false, reason, ... }
 */
export function buildVerdict({ snapshot, catalog, departure, profileKey = null, profileLabel = '' } = {}) {
  const week = snapshot?.meta?.measuredWeek ?? null;
  const departureName = departure?.name ?? '';
  if (!departure || !Number.isFinite(departure.lat) || !Number.isFinite(departure.lng)) {
    return { available: false, reason: 'NO_DEPARTURE', week, departureName, profileKey, profileLabel };
  }
  const popularRaw = findPopularTop({ snapshot, catalog });
  if (!popularRaw) {
    return { available: false, reason: 'NO_POPULAR', week, departureName, profileKey, profileLabel };
  }
  const popularLeg = estimateLeg({ lat: departure.lat, lng: departure.lng }, { lat: popularRaw.lat, lng: popularRaw.lng });
  const popularOneWay = popularLeg.transitMinutes ?? popularLeg.minutes;
  const popular = {
    ...popularRaw,
    oneWayMinutes: popularOneWay,
    roundTripMinutes: popularOneWay * 2,
    km: popularLeg.km,
    straightKm: popularLeg.straightKm,
    mode: popularLeg.mode,
    transfers: popularLeg.transfers ?? 0,
    changeLabel: CHANGE_LABEL(popularRaw.previousRank, popularRaw.rank),
  };
  const localRaw = findLocalAlternative({
    catalog,
    departure,
    profileKey,
    excludePlaceId: popularRaw.placeId,
  });
  if (!localRaw) {
    return { available: false, reason: 'NO_LOCAL', week, departureName, profileKey, profileLabel, popular };
  }
  const local = {
    ...localRaw,
    roundTripMinutes: localRaw.oneWayMinutes * 2,
    zoneName: localRaw.zoneName || '',
  };
  const savedMinutes = popular.roundTripMinutes - local.roundTripMinutes; // +면 인기 1위가 그만큼 손해
  const savedKm = round1((popular.km - local.oneWayKm) * 2);
  let verdict;
  let verdictLabel;
  let answerTag;
  let answerText;
  if (savedMinutes > 0) {
    verdict = 'loss';
    verdictLabel = '손해';
    answerTag = '손해 판정';
    answerText = `왕복 ${savedMinutes}분 손해`;
  } else if (savedMinutes === 0) {
    verdict = 'tie';
    verdictLabel = '차이 없음';
    answerTag = '차이 없음';
    answerText = '왕복 이동 시간 같음';
  } else {
    verdict = 'gain';
    verdictLabel = '이득';
    answerTag = '이득 판정';
    answerText = `왕복 ${Math.abs(savedMinutes)}분 절약`;
  }

  const result = {
    available: true,
    week,
    verdict,
    verdictLabel,
    answerTag,
    answerText,
    savedMinutes,
    savedKm,
    popular,
    local,
    departure: {
      id: departure.custom ? 'custom' : (departure.id ?? 'preset'),
      name: departureName,
      lat: departure.lat,
      lng: departure.lng,
      custom: Boolean(departure.custom),
      zone: departure.zone ?? null,
    },
    profileKey: profileKey ?? null,
    profileLabel: profileLabel ?? '',
    question: '인기 1위, 내 동네에선 손해일까?',
  };
  result.key = verdictKeyOf(result);
  result.directions = {
    popular: verdictDirectionLinks(departure, popular),
    local: verdictDirectionLinks(departure, local),
  };
  return result;
}

/** 저장·중복 판정용 키 — 출발지·프로필·인기 1위·대안·절약 분·측정 주가 모두 같으면 같은 판정. */
export function verdictKeyOf(verdict) {
  if (!verdict?.available) return null;
  return [
    verdict.departure?.name ?? '',
    verdict.profileKey ?? '',
    `${verdict.popular?.categoryKey}:${verdict.popular?.slug}`,
    verdict.local?.placeId ?? '',
    verdict.savedMinutes,
    verdict.week ?? '',
  ].join('|');
}

/** 화면·복사·공유에 쓰는 판정 한 문단. */
export function verdictShareText(verdict, { url = '' } = {}) {
  if (!verdict?.available) return '';
  const { popular, local, departure } = verdict;
  const localSaving =
    verdict.savedMinutes > 0
      ? `${verdict.savedMinutes}분 절약`
      : verdict.savedMinutes < 0
        ? `인기 1위보다 ${Math.abs(verdict.savedMinutes)}분 더 걸림`
        : '차이 없음';
  const lines = [
    `[갈만한데] ${departure.name}에서 지금 가면 손해? — ${verdict.answerTag} · ${verdict.answerText}`,
    `인기 1위 ${popular.name} (${popular.rankLabel} · ${popular.score}점): 여기 가면 왕복 ${popular.roundTripMinutes}분 (편도 ${popular.oneWayMinutes}분 · ${formatKm(popular.km)} 추정)`,
    `${local.tag} ${local.name}: 여기 가면 왕복 ${local.roundTripMinutes}분 (편도 ${local.oneWayMinutes}분 · ${formatKm(local.oneWayKm)} 추정) · ${localSaving}`,
    `출처: GenRank.com 측정 주 ${verdict.week} · ${popular.entityHref ?? popular.editionHref ?? ''}`,
  ];
  if (url) lines.push(url);
  return lines.join('\n');
}

/** 판정을 저장(북마크) 항목으로 추린다 — localStorage에 그대로 넣는 작은 레코드. */
export function verdictSavedEntry(verdict, { savedAt = new Date().toISOString() } = {}) {
  if (!verdict?.available) return null;
  return {
    key: verdict.key ?? verdictKeyOf(verdict),
    savedAt,
    week: verdict.week,
    departureId: verdict.departure?.id ?? 'preset',
    departureName: verdict.departure?.name ?? '',
    departureCustom: Boolean(verdict.departure?.custom),
    departureLat: verdict.departure?.lat ?? null,
    departureLng: verdict.departure?.lng ?? null,
    profileKey: verdict.profileKey ?? null,
    profileLabel: verdict.profileLabel ?? '',
    popularName: verdict.popular?.name ?? '',
    popularTag: verdict.popular?.tag ?? '인기 1위',
    popularRoundTrip: verdict.popular?.roundTripMinutes ?? null,
    localPlaceId: verdict.local?.placeId ?? '',
    localName: verdict.local?.name ?? '',
    localTag: verdict.local?.tag ?? '',
    localRoundTrip: verdict.local?.roundTripMinutes ?? null,
    savedMinutes: verdict.savedMinutes,
    verdict: verdict.verdict,
    answerTag: verdict.answerTag,
    answerText: verdict.answerText,
  };
}

/** 저장 목록에 추가(같은 출발지·프로필의 이전 저장은 새 판정으로 교체) — 최신이 위, 최대 20개. */
export function upsertSavedVerdict(list, entry) {
  const prev = Array.isArray(list) ? list : [];
  if (!entry?.key) return prev.slice(0, VERDICT_MAX_SAVED);
  const rest = prev.filter((e) => e?.key !== entry.key);
  return [entry, ...rest].slice(0, VERDICT_MAX_SAVED);
}

/** 저장 목록에서 제거. */
export function removeSavedVerdict(list, key) {
  if (!Array.isArray(list)) return [];
  return list.filter((e) => e?.key !== key);
}

/** localStorage에서 읽은 문자열/값을 안전한 배열로 — 깨진 JSON·이상한 항목은 버린다. */
export function parseSavedVerdicts(raw) {
  let value = raw;
  if (typeof raw === 'string') {
    try {
      value = JSON.parse(raw);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(value)) return [];
  return value
    .filter(
      (e) =>
        e &&
        typeof e === 'object' &&
        typeof e.key === 'string' &&
        typeof e.departureName === 'string' &&
        typeof e.answerText === 'string',
    )
    .slice(0, VERDICT_MAX_SAVED)
    .map((e) => ({
      key: e.key,
      savedAt: typeof e.savedAt === 'string' ? e.savedAt : '',
      week: typeof e.week === 'string' ? e.week : '',
      departureId: typeof e.departureId === 'string' ? e.departureId : 'preset',
      departureName: e.departureName,
      departureCustom: Boolean(e.departureCustom),
      departureLat: Number.isFinite(e.departureLat) ? e.departureLat : null,
      departureLng: Number.isFinite(e.departureLng) ? e.departureLng : null,
      profileKey: typeof e.profileKey === 'string' ? e.profileKey : null,
      profileLabel: typeof e.profileLabel === 'string' ? e.profileLabel : '',
      popularName: typeof e.popularName === 'string' ? e.popularName : '',
      popularTag: typeof e.popularTag === 'string' ? e.popularTag : '인기 1위',
      popularRoundTrip: Number.isFinite(e.popularRoundTrip) ? e.popularRoundTrip : null,
      localPlaceId: typeof e.localPlaceId === 'string' ? e.localPlaceId : '',
      localName: typeof e.localName === 'string' ? e.localName : '',
      localTag: typeof e.localTag === 'string' ? e.localTag : '',
      localRoundTrip: Number.isFinite(e.localRoundTrip) ? e.localRoundTrip : null,
      savedMinutes: Number.isFinite(e.savedMinutes) ? e.savedMinutes : 0,
      verdict: typeof e.verdict === 'string' ? e.verdict : 'loss',
      answerTag: typeof e.answerTag === 'string' ? e.answerTag : '손해 판정',
      answerText: e.answerText,
    }));
}

/** 출발지 1탭 칩 — 대표 출발지 6곳 + 검색·내 위치. */
export function renderVerdictQuickHtml({ catalog, activeId = null } = {}) {
  const departures = catalog?.departures ?? [];
  const chips = departures
    .map((d) => {
      const active = d.id === activeId;
      return `<button type="button" class="vq-chip${active ? ' is-active' : ''}" data-preset="${escapeHtml(
        d.id,
      )}" aria-pressed="${active}">${escapeHtml(d.name)}</button>`;
    })
    .join('');
  return `${chips}<button type="button" class="vq-chip vq-chip--more" id="vq-more" aria-label="출발지 검색 또는 내 위치">검색·내 위치</button>`;
}

/**
 * 판정 자체가 불가능할 때(지원 범위 밖·조건 불일치·계산 오류) 판정 카드 자리에 보여 주는 안내 패널.
 * 다른 출발지 제안 버튼과 다시 시도를 함께 둔다 — 코스 비교(#result)는 그대로 이어진다.
 */
export function renderVerdictErrorHtml(err, { week = null, catalog = null } = {}) {
  const outOfRange = err?.code === 'OUT_OF_RANGE';
  const suggestions = outOfRange ? (err?.suggestions ?? []) : [];
  const buttons = (suggestions.length ? suggestions : (catalog?.departures ?? []))
    .map(
      (s) =>
        `<button type="button" class="btn-line verdict-suggest" data-preset="${escapeHtml(s.id)}">${escapeHtml(s.name)}에서 보기${
          Number.isFinite(s.km) ? ` · 약 ${escapeHtml(String(s.km))}km` : ''
        }</button>`,
    )
    .join('');
  const message = outOfRange
    ? '선택한 위치는 서울·수도권 장소 데이터 밖이라 판정할 수 없습니다. 가까운 출발지를 한 번 누르면 바로 판정합니다.'
    : err?.message
      ? escapeHtml(err.message)
      : 'GenRank 순위 스냅샷이나 출발지 좌표를 읽지 못해 판정을 만들지 못했습니다.';
  return `<div class="state-panel state-error error-panel verdict-notice" id="verdict-error" role="alert" data-state="error" data-reason="${escapeHtml(
    String(err?.code ?? 'ERROR'),
  )}">
    <h3>${outOfRange ? '지원 범위 밖이라 판정할 수 없습니다' : '판정을 계산하지 못했습니다'}</h3>
    <p>${message}</p>
    <p class="error-fallback">지난 수집본 ${escapeHtml(String(week ?? '2026-53'))} 스냅샷 기준입니다. '<b>다시 시도</b>'를 누르면 같은 조건으로 다시 계산합니다.</p>
    <div class="notice-actions">${buttons}<button type="button" class="btn-line" id="btn-verdict-retry">다시 시도</button></div>
  </div>`;
}

function verdictUnavailableHtml(verdict, { catalog = null } = {}) {
  const presets = (catalog?.departures ?? [])
    .map(
      (d) =>
        `<button type="button" class="btn-line verdict-suggest" data-preset="${escapeHtml(d.id)}">${escapeHtml(
          d.name,
        )}에서 보기</button>`,
    )
    .join('');
  if (verdict?.reason === 'NO_LOCAL') {
    const p = verdict.popular;
    return `<div class="state-panel state-empty notice-panel verdict-notice" id="verdict-empty" role="status" data-state="empty" data-reason="NO_LOCAL">
      <h3>이 출발지 주변엔 대안 장소가 없습니다</h3>
      <p>${escapeHtml(verdict.departureName || '선택한 출발지')} 반경에서 비교할 동네 장소를 찾지 못해 판정을 만들지 못했습니다. 인기 1위 ${
        p ? escapeHtml(p.name) : ''
      }까지는 편도 ${p ? p.oneWayMinutes : '-'}분(추정)입니다.</p>
      <p class="error-fallback">다른 출발지를 한 번 누르면 바로 판정합니다. 지난 수집본 ${escapeHtml(
        String(verdict.week ?? '2026-53'),
      )} 스냅샷 기준입니다.</p>
      <div class="notice-actions">${presets}<button type="button" class="btn-line" id="btn-verdict-retry">다시 시도</button></div>
    </div>`;
  }
  return `<div class="state-panel state-error error-panel verdict-notice" id="verdict-error" role="alert" data-state="error" data-reason="${escapeHtml(
    String(verdict?.reason ?? 'NO_POPULAR'),
  )}">
    <h3>판정을 계산하지 못했습니다</h3>
    <p>GenRank 순위 스냅샷이나 출발지 좌표를 읽지 못했습니다. 잠시 후 다시 시도해 주세요.</p>
    <p class="error-fallback">지난 수집본 ${escapeHtml(String(verdict?.week ?? '2026-53'))} 스냅샷 기준입니다.</p>
    <div class="notice-actions">${presets}<button type="button" class="btn-line" id="btn-verdict-retry">다시 시도</button></div>
  </div>`;
}

/**
 * 판정 결과 카드 HTML — 첫 화면의 주인공.
 * 인기 1위(GenRank 주간 1위) vs 내 동네 10분컷 대안, 왕복 분 차이, 실행 3종(지도 열기·저장·공유).
 */
export function renderVerdictHtml(verdict, { saved = false, catalog = null } = {}) {
  if (!verdict || !verdict.available) return verdictUnavailableHtml(verdict ?? {}, { catalog });
  const { popular, local, departure } = verdict;
  const popRankTitle = `${popular.name} — GenRank.com 원문 장소 페이지 · ${popular.categoryName} ${popular.rank}위 (${
    popular.score ?? '-'
  }점, ${popular.changeLabel})`;
  const popLinkLabel = `↗ GenRank ${popular.categoryShort} ${popular.rank}위 · ${popular.score ?? '-'}점`;
  const localSaving =
    verdict.savedMinutes > 0
      ? `<span class="verdict-saving"><span class="vt-dot">·</span> <b class="verdict-save-num">${verdict.savedMinutes}분 절약</b></span>`
      : verdict.savedMinutes < 0
        ? `<span class="verdict-saving"><span class="vt-dot">·</span> <b class="verdict-save-num verdict-save-num--gain">인기 1위보다 ${Math.abs(
            verdict.savedMinutes,
          )}분 더</b></span>`
        : '<span class="verdict-saving"><span class="vt-dot">·</span> <b class="verdict-save-num verdict-save-num--tie">차이 없음</b></span>';
  const popChange = Number.isFinite(popular.previousRank) ? ` · ${escapeHtml(popular.changeLabel)}` : '';
  const sourceLink = popular.editionHref
    ? `<a class="verdict-src" href="${escapeHtml(popular.editionHref)}" target="_blank" rel="noopener noreferrer">GenRank.com ${escapeHtml(
        String(verdict.week ?? ''),
      )} ${escapeHtml(popular.categoryShort)} 순위표</a>`
    : 'GenRank.com';
  return `<section class="verdict-card verdict-card--${escapeHtml(verdict.verdict)}" id="verdict-card" data-verdict="${escapeHtml(
    verdict.verdict,
  )}" data-saved-minutes="${verdict.savedMinutes}" data-week="${escapeHtml(String(verdict.week ?? ''))}" aria-label="역전 판정 결과">
  <header class="verdict-head">
    <span class="verdict-kicker">지금 가면 손해? · 역전 판정</span>
    <span class="verdict-where">${escapeHtml(departure.name)} 출발${verdict.profileLabel ? ` · ${escapeHtml(verdict.profileLabel)}` : ''}</span>
  </header>
  <p class="verdict-answer" id="verdict-answer">
    <span class="verdict-answer-tag">${escapeHtml(verdict.answerTag)}</span>
    <span class="verdict-answer-num">${escapeHtml(verdict.answerText)}</span>
  </p>
  <div class="verdict-grid">
    <article class="verdict-side verdict-side--popular" id="verdict-popular" data-side="popular">
      <div class="verdict-side-top"><span class="verdict-tag verdict-tag--popular">${escapeHtml(popular.tag)}</span><span class="verdict-cat">${escapeHtml(
        popular.categoryShort,
      )}</span></div>
      <h2 class="verdict-name">${escapeHtml(popular.name)}</h2>
      <p class="verdict-rank"><a class="gr-link gr-link--entity" data-gr-inline="entity" href="${escapeHtml(
        popular.entityHref ?? popular.editionHref ?? '#',
      )}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(popRankTitle)}">${escapeHtml(popLinkLabel)}</a></p>
      <p class="verdict-time">여기 가면 왕복 <b>${popular.roundTripMinutes}분</b></p>
      <p class="verdict-sub">편도 ${popular.oneWayMinutes}분 · ${escapeHtml(formatKm(popular.km))} · ${escapeHtml(
        popular.mode,
      )} (추정)${popChange}</p>
    </article>
    <article class="verdict-side verdict-side--local" id="verdict-local" data-side="local">
      <div class="verdict-side-top"><span class="verdict-tag verdict-tag--local">${escapeHtml(
        local.tag,
      )}</span><span class="verdict-cat">${escapeHtml(local.zoneName ? `${local.zoneName} 생활권` : '내 동네')}</span></div>
      <h2 class="verdict-name">${escapeHtml(local.name)}</h2>
      <p class="verdict-rank verdict-rank--plain">${escapeHtml(local.category)}${
        local.area ? ` · ${escapeHtml(local.area)}` : ''
      }</p>
      <p class="verdict-time">여기 가면 왕복 <b>${local.roundTripMinutes}분</b> ${localSaving}</p>
      <p class="verdict-sub">편도 ${local.oneWayMinutes}분 · ${escapeHtml(formatKm(local.oneWayKm))} · ${escapeHtml(local.mode)} (추정) · <a class="verdict-alt-link" href="${escapeHtml(
        verdict.directions.local.naver,
      )}" target="_blank" rel="noopener noreferrer">대안 길찾기</a></p>
    </article>
  </div>
  <div class="verdict-actions" aria-label="판정 실행 — 길찾기·저장·공유">
    <a class="verdict-act verdict-act--primary" id="btn-verdict-map" href="${escapeHtml(
      verdict.directions.popular.naver,
    )}" target="_blank" rel="noopener noreferrer">길찾기 · 지도 열기</a>
    <button type="button" class="verdict-act${saved ? ' is-saved' : ''}" id="btn-verdict-save" aria-pressed="${saved}">${
      saved ? '저장됨' : '판정 저장'
    }</button>
    <button type="button" class="verdict-act" id="btn-verdict-share">판정 공유 · 복사</button>
  </div>
  <p class="verdict-note"><span class="est-badge" data-est="move-model" title="이동 시간은 GenRank 값이 아니라 앱 추정식입니다">추정 · 직선×1.32→도로km · 대중교통 5+2.7×도로km</span> 왕복 = 편도×2 · 출처 ${sourceLink}</p>
</section>`;
}

/** 저장(북마크)한 판정 목록 HTML — 다시 보기 버튼 + 삭제. 비어 있으면 ''를 돌려준다. */
export function renderSavedVerdictsHtml(savedList, { week = null } = {}) {
  const list = Array.isArray(savedList) ? savedList : [];
  if (list.length === 0) return '';
  const items = list
    .map((e) => {
      const stale = week && e.week && e.week !== week ? `<span class="sv-stale">측정 주 ${escapeHtml(e.week)}</span>` : '';
      const tone = e.verdict === 'gain' ? 'gain' : e.verdict === 'tie' ? 'tie' : 'loss';
      return `<li class="sv-item" data-key="${escapeHtml(e.key)}">
      <button type="button" class="sv-resume" data-sv-resume="${escapeHtml(e.key)}" data-departure="${escapeHtml(e.departureId)}" data-profile="${escapeHtml(
        e.profileKey ?? '',
      )}"${
        e.departureCustom && Number.isFinite(e.departureLat) && Number.isFinite(e.departureLng)
          ? ` data-lat="${e.departureLat}" data-lng="${e.departureLng}" data-label="${escapeHtml(e.departureName)}"`
          : ''
      }>
        <span class="sv-dep">${escapeHtml(e.departureName)}</span>
        <span class="sv-answer sv-answer--${tone}">${escapeHtml(e.answerTag)} · ${escapeHtml(e.answerText)}</span>
        <span class="sv-meta">${escapeHtml(e.popularName)} 왕복 ${e.popularRoundTrip ?? '-'}분 ↔ ${escapeHtml(e.localName)} 왕복 ${
          e.localRoundTrip ?? '-'
        }분${e.profileLabel ? ` · ${escapeHtml(e.profileLabel)}` : ''}</span>
      </button>
      <span class="sv-side">${stale}<button type="button" class="sv-remove" data-sv-remove="${escapeHtml(e.key)}" aria-label="${escapeHtml(
        e.departureName,
      )} 저장한 판정 삭제">삭제</button></span>
    </li>`;
    })
    .join('');
  return `<div class="saved-verdicts" id="saved-verdicts-body" data-count="${list.length}">
  <p class="sv-head"><b>저장한 판정 ${list.length}개</b> <span>누르면 그 출발지의 판정을 다시 불러옵니다</span></p>
  <ul class="sv-list">${items}</ul>
</div>`;
}
