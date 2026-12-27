// 출발지 동네·역 검색 + 내 위치(GPS) + 커스텀 출발지 처리 단위 테스트
// 실행: npm run test:unit (또는 npm test)
//
// 범위:
//   ① 내장 출발지 검색 인덱스·검색 점수
//   ② 커스텀 출발지 URL/라벨 입력 검증·길이 제한·XSS 방어
//   ③ 커스텀 출발지 코스 계산 (프리셋 3km 이내 권역 유지 · 권역 밖 가까운 권역 매칭 · 수도권 밖 안내)
//   ④ Nominatim 폴백 (URL·User-Agent·캐시·최소 간격·오류 시 조용한 실패)
//   ⑤ 내 위치(GPS) 래퍼 (성공·거부·타임아웃·미지원 안내)

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import {
  CUSTOM_DEPARTURE_ID,
  NEAR_PRESET_KM,
  CUSTOM_ZONE_MAX_KM,
  sanitizeLabel,
  parseCoordinate,
  normalizeCustom,
  resolveCustomDeparture,
  zoneLabelFor,
  labelForCoords,
} from '../src/lib/departure.js';
import {
  buildDepartureSearchEntries,
  searchDepartureEntries,
  scoreDepartureEntry,
  normalizeQuery,
} from '../src/lib/departure-search.js';
import {
  buildNominatimUrl,
  parseNominatimResults,
  createNominatimSearch,
} from '../src/lib/nominatim.js';
import { getDevicePosition, GEOLOCATION_MESSAGES } from '../src/lib/geolocation.js';
import {
  buildResult,
  normalizeSelection,
  departureNoteFor,
} from '../src/lib/course.js';
import { haversineKm, estimateLeg, round1 } from '../src/lib/geo.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const SNAPSHOT = JSON.parse(readFileSync(join(root, 'src/data/genrank-snapshot.json'), 'utf8'));
const CATALOG = JSON.parse(readFileSync(join(root, 'src/data/catalog.json'), 'utf8'));
const INDEX = JSON.parse(readFileSync(join(root, 'src/data/departure-index.json'), 'utf8'));
const ENTRIES = buildDepartureSearchEntries(CATALOG, INDEX.entries);

const customResult = (lat, lng, label = '테스트 출발지', extra = {}) =>
  buildResult({
    snapshot: SNAPSHOT,
    catalog: CATALOG,
    departureId: CUSTOM_DEPARTURE_ID,
    custom: { lat, lng, label },
    companionId: 'family',
    mode: 'both',
    age: 'young',
    ...extra,
  });

/* ─────────────────────────────────────────────────────────────
 * ① 내장 출발지 검색 인덱스·검색
 * ───────────────────────────────────────────────────────────── */
test('내장 인덱스: 역·동네 200곳 이상, 좌표·이름 유효, 프리셋 6곳과 겹치지 않는다', () => {
  assert.ok(Array.isArray(INDEX.entries));
  assert.ok(INDEX.entries.length >= 200, `${INDEX.entries.length}곳`);
  const presetNames = new Set(CATALOG.departures.map((d) => d.name));
  const names = new Set();
  for (const e of INDEX.entries) {
    assert.ok(typeof e.name === 'string' && e.name.length > 0, JSON.stringify(e));
    assert.ok(Number.isFinite(e.lat) && Number.isFinite(e.lng), e.name);
    assert.ok(e.lat > 33 && e.lat < 38.5 && e.lng > 125 && e.lng < 130, `${e.name} 좌표 범위`);
    assert.ok(['역', '동네', '랜드마크'].includes(e.kind), `${e.name} kind=${e.kind}`);
    assert.ok(!presetNames.has(e.name), `${e.name}은(는) 프리셋과 겹침`);
    assert.ok(!names.has(e.name), `${e.name} 중복`);
    names.add(e.name);
  }
});

test('검색 항목: 대표 출발지 6곳 + 카탈로그 장소 + 내장 인덱스, 프리셋 별칭과 같은 장소는 합친다', () => {
  const presets = ENTRIES.filter((e) => e.presetId);
  assert.equal(presets.length, 6);
  assert.deepEqual(
    presets.map((e) => e.name),
    ['상도동', '서울역', '강남역', '홍대입구', '판교역', '수원역'],
  );
  // '홍대'는 홍대입구 프리셋의 별칭이므로 카탈로그 장소 '홍대'는 따로 나오지 않는다.
  assert.ok(!ENTRIES.some((e) => e.name === '홍대' && e.kind === '장소'));
  const presetHongdae = presets.find((e) => e.presetId === 'hongdae');
  assert.ok(presetHongdae.aliases.includes('홍대'));
  assert.ok(ENTRIES.some((e) => e.name === '보라매공원' && e.kind === '장소'));
  assert.ok(ENTRIES.some((e) => e.name === '잠실역' && e.kind === '역'));
});

test('검색: 동네·역 이름·역 접미사 무시·별칭·정확 일치 우선', () => {
  const first = (q) => searchDepartureEntries(ENTRIES, q)[0];

  assert.equal(first('잠실').name, '잠실역');
  assert.equal(first('잠실역').name, '잠실역');
  assert.equal(first('서울숲').name, '서울숲');
  assert.equal(first('서울숲역').name, '서울숲역');
  assert.equal(first('보라매공원').name, '보라매공원');
  assert.equal(first('강남').name, '강남역');
  assert.equal(first('강남').presetId, 'gangnam');
  assert.equal(first('홍대').name, '홍대입구');
  assert.equal(first('DDP').name, '동대문역사문화공원역');
  assert.equal(first('상도역').name, '상도역');
  assert.equal(first('상도역').presetId, undefined);
  assert.ok(searchDepartureEntries(ENTRIES, '망원').some((r) => r.name === '망원역'));

  // 공백·기호를 무시한다
  assert.equal(first(' 잠실 역 ').name, '잠실역');
  // 빈 검색어·없는 이름은 빈 배열
  assert.deepEqual(searchDepartureEntries(ENTRIES, '   '), []);
  assert.deepEqual(searchDepartureEntries(ENTRIES, '존재하지않는동네이름'), []);
  // limit
  assert.ok(searchDepartureEntries(ENTRIES, '역', { limit: 3 }).length <= 3);
  // 점수: 정확 일치가 포함 일치보다 높다
  assert.ok(
    scoreDepartureEntry({ name: '강남역' }, '강남') > scoreDepartureEntry({ name: '강남대로입구' }, '강남'),
  );
  assert.equal(normalizeQuery(' 잠실 역 '), '잠실역');
});

/* ─────────────────────────────────────────────────────────────
 * ② URL·라벨 입력 검증 (길이 제한·XSS 방어)
 * ───────────────────────────────────────────────────────────── */
test('sanitizeLabel: 태그·따옴표 문자 제거, 길이 제한, 빈 값 기본값', () => {
  const xss = sanitizeLabel('<img src=x onerror=alert(1)>');
  assert.ok(!/[<>"'`\\]/.test(xss), xss);
  assert.ok(xss.length <= 24, `${xss.length}`);
  assert.ok(xss.includes('img'));

  const long = sanitizeLabel('가'.repeat(80));
  assert.equal(Array.from(long).length, 24);
  assert.equal(sanitizeLabel('   '), '선택한 위치');
  assert.equal(sanitizeLabel(null), '선택한 위치');
  assert.equal(sanitizeLabel('잠실\u0000역\u0007', { maxLen: 24 }), '잠실 역');
  assert.equal(sanitizeLabel('상도\t\n역'), '상도 역');
});

test('parseCoordinate/normalizeCustom: 좌표 범위·숫자 검증, 5자리 반올림, (0,0) 거부', () => {
  assert.equal(parseCoordinate('37.5127', { min: -90, max: 90 }), 37.5127);
  assert.equal(parseCoordinate('', { min: -90, max: 90 }), null);
  assert.equal(parseCoordinate('  ', { min: -90, max: 90 }), null);
  assert.equal(parseCoordinate('abc', { min: -90, max: 90 }), null);
  assert.equal(parseCoordinate('91', { min: -90, max: 90 }), null);
  assert.equal(parseCoordinate('181', { min: -180, max: 180 }), null);
  assert.equal(parseCoordinate(Infinity, { min: -90, max: 90 }), null);
  assert.equal(parseCoordinate(37.123456789, { min: -90, max: 90 }), 37.12346);

  assert.deepEqual(normalizeCustom({ lat: '37.5127', lng: '127.0973', label: '<b>잠실역</b>' }), {
    lat: 37.5127,
    lng: 127.0973,
    label: 'b 잠실역 /b',
  });
  assert.equal(normalizeCustom({ lat: 0, lng: 0, label: 'x' }), null);
  assert.equal(normalizeCustom(null), null);
  assert.equal(normalizeCustom({ lat: '', lng: '', label: 'x' }), null);
});

test('normalizeSelection: 기존 프리셋 URL과 커스텀 URL(from=custom&lat&lng&label)을 모두 읽는다', () => {
  const preset = normalizeSelection(CATALOG, { from: 'gangnam', with: 'family', mode: 'both', age: 'young' });
  assert.equal(preset.departureId, 'gangnam');
  assert.equal(preset.custom, null);

  const custom = normalizeSelection(CATALOG, {
    from: 'custom',
    lat: '37.5127',
    lng: '127.0973',
    label: '잠실역',
    with: 'couple',
    mode: 'route',
  });
  assert.equal(custom.departureId, 'custom');
  assert.deepEqual(custom.custom, { lat: 37.5127, lng: 127.0973, label: '잠실역' });
  assert.equal(custom.companionId, 'couple');
  assert.equal(custom.age, null);

  // 잘못된 좌표면 기존 프리셋 기본값으로 안전하게 되돌린다
  for (const bad of [
    { lat: '999', lng: '127' },
    { lat: 'abc', lng: 'abc' },
    { lat: '', lng: '' },
    {},
  ]) {
    const sel = normalizeSelection(CATALOG, { from: 'custom', ...bad, label: 'X' });
    assert.equal(sel.departureId, 'sangdo');
    assert.equal(sel.custom, null);
  }

  // XSS 문자열 라벨은 정리되고, URLSearchParams로 공유해도 그대로 복원된다
  const dirty = normalizeSelection(CATALOG, {
    from: 'custom',
    lat: 37.5127,
    lng: 127.0973,
    label: '<script>alert(1)</script>',
    with: 'friends',
    mode: 'both',
  });
  assert.ok(!/[<>]/.test(dirty.custom.label));
  const p = new URLSearchParams();
  p.set('from', dirty.departureId);
  p.set('lat', dirty.custom.lat.toFixed(5));
  p.set('lng', dirty.custom.lng.toFixed(5));
  p.set('label', dirty.custom.label);
  p.set('with', dirty.companionId);
  p.set('mode', dirty.mode);
  const back = normalizeSelection(CATALOG, {
    from: p.get('from'),
    lat: p.get('lat'),
    lng: p.get('lng'),
    label: p.get('label'),
    with: p.get('with'),
    mode: p.get('mode'),
  });
  assert.equal(back.departureId, 'custom');
  assert.deepEqual(back.custom, dirty.custom);
  assert.ok(p.toString().includes('from=custom'));
});

/* ─────────────────────────────────────────────────────────────
 * ③ 커스텀 출발지 코스 계산 — 거짓 결과 금지
 * ───────────────────────────────────────────────────────────── */
test('프리셋 3km 이내: 해당 권역(zone)을 유지하고 출발 좌표·표시명은 선택한 곳으로 계산', () => {
  for (const d of CATALOG.departures) {
    const lat = Math.round((d.lat + 0.01) * 1e4) / 1e4; // 약 1.1km 북쪽
    const lng = d.lng;
    const km = haversineKm({ lat, lng }, d);
    assert.ok(km <= NEAR_PRESET_KM, `${d.name} ${km}`);
    const res = customResult(lat, lng, `${d.name} 근처`);
    assert.equal(res.error, null, res.error?.message);
    assert.equal(res.departure.custom, true);
    assert.equal(res.departure.zone, d.zone);
    assert.equal(res.departure.zoneBasis, 'near-preset');
    assert.equal(res.departure.lat, lat);
    assert.equal(res.departure.lng, lng);
    assert.equal(res.departure.name, `${d.name} 근처`);
    assert.equal(res.route.stops[0].fromLabel, `${d.name} 근처`);
    assert.ok(['custom-near-direct', 'custom-near-anchor'].includes(res.departureNote.basis));
    assert.match(res.departureNote.text, new RegExp(d.name));
    assert.match(res.departureNote.text, /선택한 출발지/);
    assert.match(res.departureNote.text, /기준|재계산/);
    // 내 동네 동선 장소는 그 권역(zone) 안이어야 한다
    assert.ok(res.route.stops.every((s) => CATALOG.places[s.placeId].zones.includes(d.zone)));
    // 첫 구간은 선택한 좌표에서 계산
    const first = res.route.stops[0];
    assert.deepEqual(first.leg, estimateLeg({ lat, lng }, first.coord));
    // 서울 인기 명소 코스 제목·내 동네 동선 제목은 기존 라벨 유지
    assert.equal(res.route.title, '내 동네 권역 동선 코스');
    assert.equal(res.ai.title, '서울 인기 명소 코스');
  }
});

test('프리셋 3km 경계: 2.9km는 권역 유지, 3.3km는 권역 밖(가까운 권역 매칭)으로 갈라진다', () => {
  const base = CATALOG.departures.find((d) => d.id === 'sangdo');
  const inside = { lat: base.lat + 2.9 / 111, lng: base.lng };
  const outside = { lat: base.lat + 3.3 / 111, lng: base.lng };
  assert.ok(haversineKm(inside, base) <= 3 && haversineKm(outside, base) > 3);

  const rIn = resolveCustomDeparture(CATALOG, { lat: inside.lat, lng: inside.lng, label: '경계 안' });
  const rOut = resolveCustomDeparture(CATALOG, { lat: outside.lat, lng: outside.lng, label: '경계 밖' });
  assert.equal(rIn.departure.zoneBasis, 'near-preset');
  assert.equal(rIn.departure.zone, 'sangdo');
  assert.notEqual(rOut.departure.zoneBasis, 'near-preset');
  assert.ok(['nearest-zone', 'out-of-range'].includes(rOut.departure.zoneBasis));
});

test('6개 권역 밖(수도권): 오류 없이 가장 가까운 권역 장소 기준으로 동선을 짜고 UI에 솔직히 표시한다', () => {
  // 잠실역 — 6개 프리셋에서 3km 밖, 수도권 안
  const lat = 37.5127;
  const lng = 127.0973;
  assert.ok(CATALOG.departures.every((d) => haversineKm({ lat, lng }, d) > NEAR_PRESET_KM));

  const res = customResult(lat, lng, '잠실역');
  assert.equal(res.error, null, res.error?.message);
  assert.equal(res.departure.zoneBasis, 'nearest-zone');
  assert.equal(res.departure.zone, 'gangnam');
  assert.ok(['custom-zone-direct', 'custom-zone-anchor'].includes(res.departureNote.basis));
  assert.match(res.departureNote.text, /권역 밖|권역 장소/);
  assert.match(res.departureNote.text, /선택한 출발지 기준/);
  assert.match(res.route.subtitle, /잠실역 출발/);
  assert.match(res.route.subtitle, /가까운 강남역 권역/);
  assert.equal(res.route.stops[0].fromLabel, '잠실역');
  // 합계 = 구간 합, 첫 구간은 선택한 좌표 기준으로 다시 계산된 값
  const first = res.route.stops[0];
  assert.deepEqual(first.leg, estimateLeg({ lat, lng }, first.coord));
  assert.equal(res.route.totalKm, round1(res.route.stops.reduce((s, x) => s + x.leg.km, 0)));
  assert.equal(
    res.route.totalMinutes,
    res.route.stops.reduce((s, x) => s + x.leg.minutes, 0),
  );
  const expectMax = round1(Math.max(...res.route.stops.map((s) => haversineKm({ lat, lng }, s.coord))));
  assert.equal(res.route.maxFromDepartureKm, expectMax);
  // 서울 인기 코스도 선택한 출발지 기준 첫 구간으로 계산된다(출발지 미고려 코스 자체는 그대로)
  const aiFirst = res.ai.stops[0];
  assert.equal(aiFirst.fromLabel, '잠실역');
  assert.deepEqual(aiFirst.leg, estimateLeg({ lat, lng }, aiFirst.coord));
  // 비교 수치도 같은 출발지 기준
  assert.equal(res.compare.minutesDiff, Math.max(0, res.ai.totalMinutes - res.route.totalMinutes));
});

test('수도권 여러 지점(잠실·부천·광교·일산·수지)이 오류로 죽지 않고 커스텀 기준을 남긴다', () => {
  const points = {
    잠실역: [37.5127, 127.0973],
    부천시청역: [37.5048, 126.763],
    광교호수공원: [37.2855, 127.056],
    정발산역: [37.6584, 126.7745],
    수지구청역: [37.3222, 127.0943],
    서울숲역: [37.5437, 127.0452],
    김포공항역: [37.5624, 126.8012],
  };
  const profiles = [
    ['family', 'toddler'],
    ['family', 'young'],
    ['family', 'older'],
    ['couple', null],
    ['friends', null],
  ];
  for (const [name, [lat, lng]] of Object.entries(points)) {
    for (const [companionId, age] of profiles) {
      const res = customResult(lat, lng, name, { companionId, age });
      assert.equal(res.error, null, `${name}·${companionId}:${age} ${res.error?.message}`);
      assert.equal(res.departure.name, name);
      assert.ok(res.departureNote, `${name} 기준 안내 없음`);
      assert.match(res.departureNote.text, /선택한 출발지 기준/);
      assert.ok(res.route.stops.length >= 2 && res.route.stops.length <= 3);
      assert.equal(new Set(res.route.stops.map((s) => s.placeId)).size, res.route.stops.length);
      assert.ok(res.route.totalKm >= 0.1 && res.route.totalMinutes > 0);
      assert.equal(res.route.totalKm, round1(res.route.stops.reduce((s, x) => s + x.leg.km, 0)));
    }
  }
});

test('수도권 밖(부산·제주·도쿄·대전): OUT_OF_RANGE 안내와 가까운 출발지 제안을 돌려준다', () => {
  const cases = {
    부산해운대: [35.1587, 129.1604, 'suwon'],
    제주: [33.4996, 126.5312, 'suwon'],
    대전: [36.3504, 127.3845, 'suwon'],
    도쿄: [35.6762, 139.6503, null],
  };
  for (const [name, [lat, lng, expectedFirst]] of Object.entries(cases)) {
    const res = customResult(lat, lng, name);
    assert.equal(res.error?.code, 'OUT_OF_RANGE', name);
    assert.ok(res.error.message.includes('현재 서울·수도권 장소 데이터만 지원합니다'), res.error.message);
    assert.ok(res.error.message.includes(name));
    assert.equal(res.route, null);
    assert.equal(res.ai, null);
    assert.ok(Array.isArray(res.error.suggestions));
    assert.equal(res.error.suggestions.length, 2);
    if (expectedFirst) assert.equal(res.error.suggestions[0].id, expectedFirst, name);
    assert.ok(res.error.suggestions[0].km > 50);
    assert.ok(res.error.suggestions[0].km <= res.error.suggestions[1].km);
    assert.equal(res.departure.zoneBasis, 'out-of-range');
    assert.equal(res.departure.zone, null);
  }
  // 20km 경계 밖 수도권 외곽(송도)도 오류 패널로 안내한다
  const songdo = customResult(37.3825, 126.6563, '송도');
  assert.equal(songdo.error?.code, 'OUT_OF_RANGE');
  assert.ok(songdo.error.nearestPlace.km > CUSTOM_ZONE_MAX_KM);
});

test('커스텀 출발지에서도 GenRank 순위 배지(placeId 매칭)·프로필 규칙이 그대로 작동한다', () => {
  const res = customResult(37.5127, 127.0973, '잠실역');
  const stops = [...res.route.stops, ...res.ai.stops];
  assert.ok(stops.some((s) => s.genrank.length > 0), '배지가 하나도 없음');
  for (const s of stops) {
    const place = CATALOG.places[s.placeId];
    assert.equal(s.genrank.length, (place.genrank ?? []).length, `${s.name} 배지 수`);
  }
  // 서울 인기 코스 장소는 모든 출발지에서 동일(출발지 미고려)
  const base = buildResult({
    snapshot: SNAPSHOT,
    catalog: CATALOG,
    departureId: 'sangdo',
    companionId: 'family',
    mode: 'both',
    age: 'young',
  });
  assert.deepEqual(
    res.ai.stops.map((s) => s.placeId),
    base.ai.stops.map((s) => s.placeId),
  );
  // 동행·연령대 프로필을 벗어나는 장소가 없다
  for (const s of res.route.stops) {
    assert.ok(CATALOG.places[s.placeId].profiles.young, `${s.name} young 프로필 없음`);
  }
});

test('zoneLabelFor/departureNoteFor: 권역 표시 이름과 프리셋 출발지의 안내 없음', () => {
  assert.equal(zoneLabelFor(CATALOG, 'sangdo'), '상도동');
  assert.equal(zoneLabelFor(CATALOG, 'gangnam'), '강남역');
  assert.equal(zoneLabelFor(CATALOG, 'unknown'), 'unknown');
  const preset = CATALOG.departures[0];
  assert.equal(departureNoteFor(CATALOG, preset, null), null);
});

/* ─────────────────────────────────────────────────────────────
 * ④ Nominatim 폴백
 * ───────────────────────────────────────────────────────────── */
test('Nominatim URL: 한글 검색어 인코딩·한국 한정·jsonv2·5건·한국어 응답', () => {
  const url = buildNominatimUrl('잠실역');
  const u = new URL(url);
  assert.equal(u.origin + u.pathname, 'https://nominatim.openstreetmap.org/search');
  assert.equal(u.searchParams.get('q'), '잠실역');
  assert.equal(u.searchParams.get('format'), 'jsonv2');
  assert.equal(u.searchParams.get('limit'), '5');
  assert.equal(u.searchParams.get('countrycodes'), 'kr');
  assert.equal(u.searchParams.get('accept-language'), 'ko');
  assert.equal(u.searchParams.get('addressdetails'), '0');
  assert.ok(url.includes(encodeURIComponent('잠실역')));
  // 아주 긴 검색어는 30자로 제한해 URL 길이를 묶어 둔다
  const longUrl = buildNominatimUrl('가'.repeat(200));
  assert.equal(new URL(longUrl).searchParams.get('q').length, 30);
  assert.ok(longUrl.length < 400, `${longUrl.length}`);
});

test('parseNominatimResults: 유효 좌표만, 이름 정리·중복 제거·개수 제한', () => {
  const rows = [
    { lat: '37.5127', lon: '127.0973', name: '잠실역', display_name: '잠실역, 송파구, 서울' },
    { lat: '37.5127', lon: '127.0973', name: '잠실역 중복' },
    { lat: 'bad', lon: '127', name: '잘못된 좌표' },
    { lat: '37.5', lon: '127.1', name: '<b>잠실</b> 새내', display_name: 'x' },
    { lat: '37.6', lon: '127.2', display_name: '이름없음동, 어딘가' },
  ];
  const out = parseNominatimResults(rows);
  assert.equal(out.length, 3);
  assert.deepEqual(out[0], {
    name: '잠실역',
    lat: 37.5127,
    lng: 127.0973,
    displayName: '잠실역, 송파구, 서울',
    source: 'nominatim',
  });
  assert.ok(!/[<>]/.test(out[1].name), out[1].name);
  assert.equal(out[2].name, '이름없음동');
  assert.ok(Array.from(out[1].name).length <= 20);
  assert.deepEqual(parseNominatimResults(null), []);
  assert.equal(parseNominatimResults(rows, { limit: 1 }).length, 1);
});

test('createNominatimSearch: User-Agent·캐시·최소 간격·오류 시 조용한 실패', async () => {
  const calls = [];
  const sleeps = [];
  let now = 10_000;
  const fetchImpl = async (url, opts) => {
    calls.push({ url, opts });
    return {
      ok: true,
      status: 200,
      json: async () => [
        { lat: '37.5127', lon: '127.0973', name: '잠실역', display_name: '잠실역, 서울' },
      ],
    };
  };
  const client = createNominatimSearch({
    fetchImpl,
    userAgent: 'galmanhande-test/0.1',
    now: () => now,
    sleep: async (ms) => {
      sleeps.push(ms);
      now += ms;
    },
    minIntervalMs: 1200,
  });

  // 첫 호출: URL·헤더 확인
  const a = await client.search('잠실역');
  assert.equal(a.ok, true);
  assert.equal(a.cached, false);
  assert.equal(a.results[0].name, '잠실역');
  assert.equal(calls.length, 1);
  assert.equal(new URL(calls[0].url).searchParams.get('q'), '잠실역');
  assert.equal(calls[0].opts.headers['User-Agent'], 'galmanhande-test/0.1');
  assert.equal(calls[0].opts.method, 'GET');
  assert.deepEqual(sleeps, []);

  // 같은 검색어는 캐시에서 바로 (fetch 없음)
  const b = await client.search('잠실역');
  assert.equal(b.cached, true);
  assert.equal(calls.length, 1);

  // 다른 검색어는 최소 간격(1.2초)만큼 기다렸다 호출
  now += 200;
  const c = await client.search('망원동');
  assert.equal(c.ok, true);
  assert.equal(calls.length, 2);
  assert.deepEqual(sleeps, [1000]);

  // 두 글자 미만은 호출하지 않는다
  const short = await client.search('잠');
  assert.equal(short.reason, 'too-short');
  assert.equal(calls.length, 2);
});

test('createNominatimSearch: HTTP 오류·네트워크 오류는 던지지 않고 ok:false로 돌려준다', async () => {
  const httpErr = createNominatimSearch({
    fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({}) }),
    minIntervalMs: 0,
  });
  const r1 = await httpErr.search('잠실역');
  assert.deepEqual({ ok: r1.ok, reason: r1.reason, results: r1.results }, { ok: false, reason: 'http-503', results: [] });

  const netErr = createNominatimSearch({
    fetchImpl: async () => {
      throw new Error('offline');
    },
    minIntervalMs: 0,
  });
  const r2 = await netErr.search('잠실역');
  assert.equal(r2.ok, false);
  assert.equal(r2.reason, 'network');
  assert.deepEqual(r2.results, []);

  const abortErr = createNominatimSearch({
    fetchImpl: async () => {
      const e = new Error('aborted');
      e.name = 'AbortError';
      throw e;
    },
    minIntervalMs: 0,
  });
  assert.equal((await abortErr.search('잠실역')).reason, 'aborted');

  const noFetch = createNominatimSearch({ fetchImpl: null });
  assert.equal((await noFetch.search('잠실역')).reason, 'no-fetch');

  // User-Agent를 주지 않으면 헤더에 넣지 않는다(브라우저가 Referer를 자동으로 붙인다)
  let seen = null;
  const browserLike = createNominatimSearch({
    fetchImpl: async (url, opts) => {
      seen = opts.headers;
      return { ok: true, status: 200, json: async () => [] };
    },
    minIntervalMs: 0,
  });
  await browserLike.search('잠실역');
  assert.deepEqual(seen, { Accept: 'application/json' });
});

/* ─────────────────────────────────────────────────────────────
 * ⑤ 내 위치(GPS) 래퍼
 * ───────────────────────────────────────────────────────────── */
test('getDevicePosition: 성공 시 좌표·정확도, 옵션은 timeout·maximumAge·정확도 낮음', async () => {
  let seenOptions = null;
  const geo = {
    getCurrentPosition(ok, _err, opts) {
      seenOptions = opts;
      ok({ coords: { latitude: 37.50281234, longitude: 126.94801234, accuracy: 18.6 } });
    },
  };
  const out = await getDevicePosition({ geolocation: geo, timeoutMs: 5000, maximumAgeMs: 30000 });
  assert.deepEqual(out, { ok: true, lat: 37.50281, lng: 126.94801, accuracyM: 19 });
  assert.deepEqual(seenOptions, { enableHighAccuracy: false, timeout: 5000, maximumAge: 30000 });
});

test('getDevicePosition: 권한 거부·타임아웃·위치 불가·미지원은 친절한 한 줄 안내(기존 출발지 유지)', async () => {
  const makeGeo = (code) => ({
    getCurrentPosition(_ok, err) {
      err({ code });
    },
  });
  const denied = await getDevicePosition({ geolocation: makeGeo(1) });
  assert.equal(denied.ok, false);
  assert.equal(denied.reason, 'denied');
  assert.equal(denied.message, GEOLOCATION_MESSAGES.denied);
  assert.match(denied.message, /위치 권한이 거부/);
  assert.match(denied.message, /기존 출발지를 유지/);

  const timeout = await getDevicePosition({ geolocation: makeGeo(3) });
  assert.equal(timeout.reason, 'timeout');
  assert.match(timeout.message, /시간이 걸려/);
  assert.match(timeout.message, /기존 출발지를 유지/);

  const unavailable = await getDevicePosition({ geolocation: makeGeo(2) });
  assert.equal(unavailable.reason, 'unavailable');
  assert.match(unavailable.message, /확인할 수 없어/);

  const unknown = await getDevicePosition({ geolocation: makeGeo(99) });
  assert.equal(unknown.reason, 'unknown');

  const unsupported = await getDevicePosition({ geolocation: null });
  assert.equal(unsupported.reason, 'unsupported');
  assert.match(unsupported.message, /이 브라우저에서는 내 위치를 쓸 수 없어/);

  // 잘못된 좌표를 돌려주면 invalid
  const bad = await getDevicePosition({
    geolocation: {
      getCurrentPosition(ok) {
        ok({ coords: { latitude: 'no', longitude: 127 } });
      },
    },
  });
  assert.equal(bad.ok, false);
  assert.equal(bad.reason, 'invalid');

  // getCurrentPosition이 예외를 던져도 조용히 실패 안내
  const thrown = await getDevicePosition({
    geolocation: {
      getCurrentPosition() {
        throw new Error('blocked');
      },
    },
  });
  assert.equal(thrown.reason, 'unknown');
});

test('labelForCoords: GPS 좌표 근처 역·동네 이름을 덧붙이고 길이를 지킨다', () => {
  const nearSangdo = labelForCoords(ENTRIES, 37.5028, 126.948);
  assert.match(nearSangdo, /^내 위치 \(.+\)$/);
  assert.ok(Array.from(nearSangdo).length <= 24);
  assert.equal(labelForCoords(ENTRIES, 37.5028, 126.948, { fallback: '내 위치' }).startsWith('내 위치 ('), true);
  // 먼 바다 한가운데 → 이름 없이 '내 위치'
  assert.equal(labelForCoords(ENTRIES, 35.0, 129.0), '내 위치');
  assert.equal(labelForCoords(ENTRIES, NaN, 127), '내 위치');
  // 24자 제한
  const long = labelForCoords([{ name: '가'.repeat(40), lat: 37.5, lng: 127 }], 37.5, 127);
  assert.ok(Array.from(long).length <= 24);
});
