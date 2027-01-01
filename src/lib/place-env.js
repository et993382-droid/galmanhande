// 갈만한데 v8 — 장소 속성(실내/야외/혼합) · 권역 분류 도우미
//
// GenRank.com API는 장소의 실내/야외 여부나 위치 권역을 주지 않는다.
// src/data/place-env.json 은 228개 고유 slug를 사람이 하나씩 읽고 붙인 수동 분류표다(추정).
// 분류 기준과 한계는 README·화면 '데이터 출처·근거'에 그대로 적는다.

export const ENV_LABELS = { indoor: '실내', outdoor: '야외', mixed: '혼합' };
export const ENV_KEYS = ['indoor', 'outdoor', 'mixed'];
export const ENV_CLASS = { indoor: 'indoor', outdoor: 'outdoor', mixed: 'mixed' };

export const ENV_CRITERIA = [
  { key: 'indoor', label: '실내', text: '주요 동선이 건물 안 — 박물관·미술관·백화점·몰·아쿠아리움·공연장·전망대 실내층' },
  { key: 'outdoor', label: '야외', text: '주요 동선이 건물 밖 — 공원·거리·시장 골목·해변·산·궁궐 마당·야외 축제' },
  { key: 'mixed', label: '혼합', text: '실내와 실외가 섞여 날씨에 따라 이용 범위가 달라짐 — 테마파크·야외형 아울렛·지붕 시장·식물원' },
];

export const REGION_NOTE =
  '서울=서울·수도권(인천·경기), 부산=부산·경남권(진해 포함), 강릉=강원권(춘천·원주·속초 포함), 제주=제주, 경주=경주·대구권. other는 위 5개 권역 밖(해외·기타 지역)으로 후보에서 제외합니다.';

export function envLabel(env) {
  return ENV_LABELS[env] ?? '미분류';
}

export function placeMetaOf(placeEnvData, slug) {
  const meta = placeEnvData?.places?.[slug];
  if (!meta || !ENV_LABELS[meta.env]) return null;
  return meta;
}

export function classificationCounts(placeEnvData) {
  const places = placeEnvData?.places ?? {};
  const env = { indoor: 0, outdoor: 0, mixed: 0 };
  const region = {};
  let total = 0;
  for (const meta of Object.values(places)) {
    if (!meta) continue;
    total += 1;
    if (env[meta.env] !== undefined) env[meta.env] += 1;
    region[meta.region ?? 'other'] = (region[meta.region ?? 'other'] ?? 0) + 1;
  }
  return { total, env, region };
}

export function isPlaceSelectable(placeEnvData, slug, regionId) {
  const meta = placeMetaOf(placeEnvData, slug);
  return !!meta && meta.region === regionId;
}

export default {
  ENV_LABELS,
  ENV_KEYS,
  ENV_CRITERIA,
  envLabel,
  placeMetaOf,
  classificationCounts,
};
