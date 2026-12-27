// 내장 출발지 빠른 검색 — 카탈로그의 6개 프리셋·장소와 내장 역/동네 인덱스(departure-index.json)를 합쳐
// 네트워크 없이 즉시 검색한다. 인덱스에 없는 곳만 OpenStreetMap Nominatim 폴백(nominatim.js)을 쓴다.

export const SEARCH_LIMIT = 8;

/** 검색어·이름 비교용 정규화: NFC, 소문자, 공백·구분기호 제거. */
export function normalizeQuery(text) {
  return String(text ?? '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/[\s·.\-_(),]/g, '');
}

function stripStationSuffix(s) {
  return s.length > 1 && s.endsWith('역') ? s.slice(0, -1) : s;
}

/** 프리셋(대표 출발지) → 카탈로그 장소 → 내장 역·동네 인덱스 순서로 검색 항목을 만든다. */
export function buildDepartureSearchEntries(catalog, indexEntries = []) {
  const out = [];
  const presetTokens = new Set();
  for (const d of catalog?.departures ?? []) {
    const aliases = Array.isArray(d.aliases) ? d.aliases : [];
    presetTokens.add(normalizeQuery(d.name));
    for (const a of aliases) presetTokens.add(normalizeQuery(a));
    out.push({
      id: `preset:${d.id}`,
      name: d.name,
      aliases,
      lat: d.lat,
      lng: d.lng,
      kind: '대표 출발지',
      presetId: d.id,
    });
  }
  for (const [placeId, p] of Object.entries(catalog?.places ?? {})) {
    // 프리셋 이름·별칭과 같은 이름의 장소(예: '홍대')는 프리셋 결과 하나로 합친다.
    if (presetTokens.has(normalizeQuery(p.name))) continue;
    const aliases = [];
    if (p.searchName && p.searchName !== p.name) aliases.push(p.searchName);
    out.push({
      id: `place:${placeId}`,
      name: p.name,
      aliases,
      lat: p.lat,
      lng: p.lng,
      kind: '장소',
    });
  }
  (Array.isArray(indexEntries) ? indexEntries : []).forEach((e, i) => {
    out.push({
      id: `index:${i}`,
      name: e?.name,
      aliases: Array.isArray(e?.aliases) ? e.aliases : [],
      lat: e?.lat,
      lng: e?.lng,
      kind: e?.kind ?? '동네',
    });
  });
  return out.filter(
    (e) => typeof e.name === 'string' && e.name.length > 0 && Number.isFinite(e.lat) && Number.isFinite(e.lng),
  );
}

/** 한 항목의 검색 점수(0이면 제외). 정확 일치 > 역 접미사 무시 일치 > 앞부분 > 포함 순. */
export function scoreDepartureEntry(entry, query) {
  const q = normalizeQuery(query);
  if (!q) return 0;
  const name = normalizeQuery(entry?.name);
  if (!name) return 0;
  const names = [{ text: name, isName: true }];
  for (const a of entry?.aliases ?? []) {
    const text = normalizeQuery(a);
    if (text) names.push({ text, isName: false });
  }
  let best = 0;
  for (const { text, isName } of names) {
    const variants = [text];
    const stripped = stripStationSuffix(text);
    if (stripped !== text && stripped.length >= 2) variants.push(stripped);
    for (const v of variants) {
      let score = 0;
      if (v === q) {
        score = isName ? 100 : 88;
      } else if (v.startsWith(q)) {
        score = (isName ? 76 : 68) - Math.min(10, (v.length - q.length) * 0.5);
      } else if (q.startsWith(v) && v.length >= 2) {
        score = (isName ? 64 : 56) - Math.min(10, (q.length - v.length) * 0.5);
      } else if (q.length >= 2 && v.includes(q)) {
        score = (isName ? 50 : 42) - Math.min(10, v.indexOf(q) * 0.5 + (v.length - q.length) * 0.3);
      }
      if (score > best) best = score;
    }
  }
  if (best <= 0) return 0;
  return best - Math.min(3, Math.max(0, (name.length - 1) * 0.1));
}

/** 내장 인덱스에서 검색어에 맞는 항목을 점수순으로 최대 limit개 돌려준다. */
export function searchDepartureEntries(entries, query, { limit = SEARCH_LIMIT } = {}) {
  const q = normalizeQuery(query);
  if (!q) return [];
  const scored = [];
  entries.forEach((entry, order) => {
    const score = scoreDepartureEntry(entry, q);
    if (score > 0) scored.push({ entry, score, order });
  });
  scored.sort(
    (a, b) =>
      b.score - a.score ||
      a.entry.name.length - b.entry.name.length ||
      a.order - b.order,
  );
  const seen = new Set();
  const out = [];
  for (const { entry, score } of scored) {
    const key = `${normalizeQuery(entry.name)}@${entry.lat.toFixed(3)},${entry.lng.toFixed(3)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ ...entry, score: Math.round(score * 10) / 10 });
    if (out.length >= limit) break;
  }
  return out;
}
