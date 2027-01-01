// 갈만한데 v8 「지금 갈 수 있는 곳」 날씨 × GenRank 실시간 교차 판독기 회귀 테스트
// ─ 날씨 파싱·임계값 · 교차 판정 계산 · 스냅샷 변동 재계산 · 공유·저장
// ─ SSG 92페이지(홈·날씨 30·출처 1·v7 판독 5·비교 30·장소 24·발견 1) SEO/OG 전수
// ─ GenRank 한글 slug 원문 링크(percent-encoding 0) · Open-Meteo 실제 호출 스냅샷 · README·스크린샷·QA JSON

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  OPEN_METEO_ENDPOINT,
  REGIONS,
  SCENARIOS,
  WEATHER_DEFAULT_REGION,
  WEATHER_DEFAULT_SCENARIO,
  WEATHER_THRESHOLDS,
  buildForecastUrl,
  parseOpenMeteoResponse,
  readingFromParsed,
  readingsForRegion,
  classifyWeather,
  verdictForEnv,
  VERDICT,
  regionById,
  scenarioById,
  formatKstStamp,
  formatLocalStamp,
} from '../src/lib/weather.js';
import {
  buildWeatherVerdict,
  buildCandidatePool,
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
  renderSavedWeatherHtml,
  WV_STORAGE_KEY,
  WV_MAX_SAVED,
  WV_DISCLAIMER,
  MODE_LABEL,
} from '../src/lib/weatherverdict.js';
import { ENV_LABELS, ENV_CRITERIA, classificationCounts, placeMetaOf } from '../src/lib/place-env.js';
import { plainEntityUrl, categoryUrl, directionsUrl } from '../src/lib/factcheck.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const docs = join(root, 'docs');
const SITE = 'https://et993382-droid.github.io/galmanhande';
const snapshot = JSON.parse(readFileSync(join(root, 'src/data/genrank-snapshot.json'), 'utf8'));
const weatherSnapshot = JSON.parse(readFileSync(join(root, 'src/data/weather-snapshot.json'), 'utf8'));
const placeEnvData = JSON.parse(readFileSync(join(root, 'src/data/place-env.json'), 'utf8'));
const clone = (o) => JSON.parse(JSON.stringify(o));
const stripHtml = (html) =>
  html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
const walk = (dir, filter = () => true, out = []) => {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) walk(full, filter, out);
    else if (filter(full)) out.push(full);
  }
  return out;
};

function snapshotReadings(regionId) {
  return readingsForRegion(weatherSnapshot.regions[regionId], { mode: 'snapshot' });
}
function verdictFor(regionId, scenarioId, opts = {}) {
  const readings = snapshotReadings(regionId);
  const v = buildWeatherVerdict({
    snapshot,
    placeEnvData,
    reading: readings[scenarioId],
    regionId,
    scenarioId,
    weatherMeta: weatherSnapshot.meta,
    ...opts,
  });
  return v;
}
const seoulNow = verdictFor('seoul', 'now');
const seoulClear = verdictFor('seoul', 'clear');
const seoulRain = verdictFor('seoul', 'rain-snow');
const busanRain = verdictFor('busan', 'rain-snow');
const jejuNow = verdictFor('jeju', 'now');
const gyeongjuNow = verdictFor('gyeongju', 'now');
const gangneungNow = verdictFor('gangneung', 'now');

/* ── 1. 기상 모듈 (Open-Meteo) ───────────── */

test('기상 ①: 지역 5개 실제 위경도 · 시나리오 6종 · Open-Meteo 요청 주소(키 없음·CORS·m/s·Asia/Seoul)', () => {
  assert.deepEqual(REGIONS.map((r) => r.id), ['seoul', 'busan', 'gangneung', 'jeju', 'gyeongju']);
  const byId = Object.fromEntries(REGIONS.map((r) => [r.id, r]));
  assert.equal(byId.seoul.lat, 37.5665);
  assert.equal(byId.seoul.lng, 126.978);
  assert.equal(byId.busan.lat, 35.1796);
  assert.equal(byId.busan.lng, 129.0756);
  assert.equal(byId.gangneung.lat, 37.7519);
  assert.equal(byId.gangneung.lng, 128.8761);
  assert.equal(byId.jeju.lat, 33.4996);
  assert.equal(byId.jeju.lng, 126.5312);
  assert.equal(byId.gyeongju.lat, 35.8562);
  assert.equal(byId.gyeongju.lng, 129.2247);
  for (const r of REGIONS) assert.ok(Math.abs(r.lat) <= 90 && Math.abs(r.lng) <= 180, r.id);

  assert.deepEqual(
    SCENARIOS.map((s) => [s.id, s.label]),
    [
      ['now', '지금 실시간'],
      ['tonight', '오늘 밤'],
      ['tomorrow', '내일'],
      ['coldwave', '한파'],
      ['rain-snow', '비·눈'],
      ['clear', '맑음'],
    ],
  );
  assert.equal(OPEN_METEO_ENDPOINT, 'https://api.open-meteo.com/v1/forecast');
  const url = buildForecastUrl({ lat: 37.5665, lng: 126.978 });
  assert.ok(url.startsWith('https://api.open-meteo.com/v1/forecast?'));
  const decoded = decodeURIComponent(url);
  assert.ok(decoded.includes('latitude=37.5665') && decoded.includes('longitude=126.978'));
  assert.ok(decoded.includes('current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m'));
  assert.ok(decoded.includes('hourly=temperature_2m,apparent_temperature,precipitation_probability,weather_code,wind_speed_10m'));
  assert.ok(decoded.includes('daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max'));
  assert.ok(decoded.includes('timezone=Asia/Seoul') && decoded.includes('forecast_days=3') && decoded.includes('wind_speed_unit=ms'));
  assert.ok(!/api[_-]?key|apikey/i.test(url), '키 없음');
  assert.equal(formatKstStamp('2027-01-01T22:50:28.113Z'), '2027-01-02 07:50:28');
  assert.equal(formatLocalStamp('2027-01-02T07:45'), '2027-01-02 07:45');
  assert.equal(MODE_LABEL.live, '실시간 호출');
  assert.equal(MODE_LABEL.snapshot, '내장 스냅샷');
  assert.equal(MODE_LABEL.preset, '가상 시나리오');
});

test('기상 ②: Open-Meteo 응답 파싱 — 현재·시간별·강수확률 연결, 잘못된 응답은 null, 내장 스냅샷은 실제 응답', () => {
  const raw = weatherSnapshot.regions.seoul.raw;
  const parsed = parseOpenMeteoResponse(raw);
  assert.ok(parsed);
  assert.equal(parsed.current.time, '2027-01-02T07:45');
  assert.equal(parsed.current.temperature, -9.1);
  assert.equal(parsed.current.apparent, -13.4);
  assert.equal(parsed.current.weatherCode, 0);
  assert.equal(parsed.current.windSpeed, 1.03);
  assert.ok(Number.isFinite(parsed.current.precipProb));
  assert.equal(parsed.current.precipProb, weatherSnapshot.regions.seoul.raw.hourly.precipitation_probability[raw.hourly.time.indexOf('2027-01-02T07:00')]);
  assert.ok(parsed.hourly.time.length >= 48 && parsed.hourly.temperature.length === parsed.hourly.time.length);
  assert.equal(parseOpenMeteoResponse(null), null);
  assert.equal(parseOpenMeteoResponse({}), null);
  assert.equal(parseOpenMeteoResponse({ current: {} }), null);
  // 스냅샷 파일 자체가 실제 Open-Meteo 응답 구조다
  assert.equal(weatherSnapshot.meta.source, 'Open-Meteo');
  assert.equal(weatherSnapshot.meta.endpoint, OPEN_METEO_ENDPOINT);
  assert.ok(weatherSnapshot.meta.fetchedAt && /^\d{4}-\d{2}-\d{2}T/.test(weatherSnapshot.meta.fetchedAt));
  for (const r of REGIONS) {
    const reg = weatherSnapshot.regions[r.id];
    assert.ok(reg, r.id);
    assert.equal(reg.lat, r.lat);
    assert.equal(reg.lng, r.lng);
    assert.ok(reg.requestUrl.startsWith(OPEN_METEO_ENDPOINT));
    assert.ok(reg.raw && reg.raw.current && reg.raw.hourly && reg.raw.daily, `${r.id} raw 응답`);
    assert.equal(reg.current.time, reg.raw.current.time);
    assert.ok(Array.isArray(reg.raw.hourly.time) && reg.raw.hourly.time.length >= 48);
  }
  // 서울 실측 스냅샷 값
  assert.equal(weatherSnapshot.regions.seoul.current.temperature, -9.1);
  assert.equal(weatherSnapshot.regions.seoul.current.apparent, -13.4);
  assert.equal(weatherSnapshot.meta.fetchedAt, '2027-01-01T22:50:28.113Z');
});

test('기상 ③: 시나리오별 관측값 — 지금(현재) · 오늘 밤(21시) · 내일(12시) · 한파/비·눈/맑음 가상 시나리오 구분', () => {
  const readings = snapshotReadings('seoul');
  const now = readings.now;
  assert.equal(now.mode, 'snapshot');
  assert.equal(now.isPreset, false);
  assert.equal(now.tempC, -9.1);
  assert.equal(now.feelsC, -13.4);
  assert.equal(now.precipProb, 0);
  assert.equal(now.windMs, 1);
  assert.equal(now.code, 0);
  assert.equal(now.condition, '맑음');
  assert.equal(now.observedAt, '2027-01-02T07:45');

  const tonight = readings.tonight;
  assert.equal(tonight.observedAt, '2027-01-02T21:00');
  assert.ok(tonight.tempC < 0 && Number.isFinite(tonight.feelsC));
  const tomorrow = readings.tomorrow;
  assert.equal(tomorrow.observedAt, '2027-01-03T12:00');
  assert.ok(Number.isFinite(tomorrow.tempC));

  const cold = readings.coldwave;
  assert.equal(cold.mode, 'preset');
  assert.equal(cold.isPreset, true);
  assert.equal(cold.isLive, false);
  assert.equal(cold.tempC, -8);
  assert.equal(cold.feelsC, -13);
  assert.equal(cold.precipProb, 10);
  assert.equal(cold.observedAt, null);
  const rain = readings['rain-snow'];
  assert.equal(rain.isPreset, true);
  assert.equal(rain.precipProb, 80);
  assert.equal(rain.code, 61);
  assert.equal(rain.condition, '약한 비');
  const clear = readings.clear;
  assert.equal(clear.isPreset, true);
  assert.equal(clear.feelsC, 19);
  assert.equal(clear.condition, '대체로 맑음');
  // 라이브 모드로 읽으면 mode가 live로 바뀐다
  const liveNow = readingFromParsed(weatherSnapshot.regions.seoul, 'now', { mode: 'live' });
  assert.equal(liveNow.mode, 'live');
  assert.equal(liveNow.isLive, true);
  // 시간별 값이 없는 응답도 빈 화면 없이 처리
  const broken = readingFromParsed({ current: null }, 'tomorrow');
  assert.equal(broken.mode, 'preset');
  assert.ok(Number.isFinite(broken.tempC));
});

test('기상 ④: 날씨 분류 임계값 — 한파·비·눈·강풍·폭염은 보류(✗), 추위·바람·더위는 주의(△), 맑음 19°C는 지금 고!(◎)', () => {
  assert.deepEqual(WEATHER_THRESHOLDS, { precipProb: 50, feelsCold: -5, feelsChilly: 2, feelsHot: 33, feelsWarm: 28, windStrong: 9, windBreezy: 6 });
  const clear = classifyWeather({ tempC: 19, feelsC: 19, precipProb: 5, windMs: 2, code: 1 });
  assert.equal(clear.level, 'good');
  assert.deepEqual(clear.reasons, []);
  const cold = classifyWeather({ tempC: -9.1, feelsC: -13.4, precipProb: 0, windMs: 1, code: 0 });
  assert.equal(cold.level, 'hold');
  assert.ok(cold.reasons.some((r) => r.includes('한파') && r.includes('-13.4')));
  const rain = classifyWeather({ tempC: 2, feelsC: -1, precipProb: 80, windMs: 6, code: 61 });
  assert.equal(rain.level, 'hold');
  assert.ok(rain.reasons[0].includes('비·눈') && rain.reasons[0].includes('80%'));
  assert.ok(rain.reasons.some((r) => r.includes('추위')) && rain.reasons.some((r) => r.includes('바람')));
  const snowCode = classifyWeather({ tempC: 1, feelsC: 3, precipProb: 10, windMs: 1, code: 71 });
  assert.equal(snowCode.level, 'hold'); // 강수확률이 낮아도 눈 코드면 보류
  const chilly = classifyWeather({ tempC: 0, feelsC: 1, precipProb: 0, windMs: 2, code: 0 });
  assert.equal(chilly.level, 'caution');
  const hot = classifyWeather({ tempC: 36, feelsC: 34, precipProb: 0, windMs: 2, code: 0 });
  assert.equal(hot.level, 'hold');
  const warm = classifyWeather({ tempC: 29, feelsC: 29, precipProb: 0, windMs: 2, code: 0 });
  assert.equal(warm.level, 'caution');
  const wind = classifyWeather({ tempC: 10, feelsC: 10, precipProb: 0, windMs: 10, code: 0 });
  assert.equal(wind.level, 'hold');
  assert.ok(wind.reasons[0].includes('강풍'));
  const breezy = classifyWeather({ tempC: 10, feelsC: 10, precipProb: 0, windMs: 7, code: 0 });
  assert.equal(breezy.level, 'caution');
  const chance = classifyWeather({ tempC: 10, feelsC: 10, precipProb: 35, windMs: 2, code: 0 });
  assert.equal(chance.level, 'caution');
  // 경계값
  assert.equal(classifyWeather({ feelsC: -5, precipProb: 0, windMs: 0, code: 0 }).level, 'hold');
  assert.equal(classifyWeather({ feelsC: -4.9, precipProb: 0, windMs: 0, code: 0 }).level, 'caution');
  assert.equal(classifyWeather({ feelsC: 2, precipProb: 0, windMs: 0, code: 0 }).level, 'caution');
  assert.equal(classifyWeather({ feelsC: 2.1, precipProb: 0, windMs: 0, code: 0 }).level, 'good');
  assert.equal(classifyWeather({ feelsC: 19, precipProb: 50, windMs: 0, code: 1 }).level, 'hold');
  // 속성별 판정
  assert.equal(verdictForEnv('indoor', cold).text, '지금 고!(◎)');
  assert.equal(verdictForEnv('indoor', rain).kind, 'go');
  assert.equal(verdictForEnv('outdoor', cold).text, '보류(✗)');
  assert.equal(verdictForEnv('outdoor', chilly).text, '주의(△)');
  assert.equal(verdictForEnv('outdoor', clear).text, '지금 고!(◎)');
  assert.equal(verdictForEnv('mixed', clear).kind, 'go');
  assert.equal(verdictForEnv('mixed', rain).text, '주의(△)');
  assert.equal(VERDICT.GO.text, '지금 고!(◎)');
  assert.equal(VERDICT.HOLD.text, '보류(✗)');
});

/* ── 2. 교차 판정 실측값 ───────────────────── */

test('판정 ①: 서울 지금 실시간(내장 스냅샷 -9.1°C·체감 -13.4°C) — 한파 → N서울타워 보류(✗) → 국립중앙박물관 지금 고!(◎) · 대체 신세계백화점 강남점', () => {
  const v = seoulNow;
  assert.equal(v.ok, true);
  assert.equal(v.week, '2026-53');
  assert.equal(v.region.id, 'seoul');
  assert.equal(v.scenario.id, 'now');
  assert.equal(v.weather.level, 'hold');
  assert.equal(v.reading.mode, 'snapshot');
  assert.equal(v.reading.tempC, -9.1);
  assert.equal(v.reading.feelsC, -13.4);
  assert.equal(v.reading.precipProb, 0);
  assert.equal(v.reading.windMs, 1);
  assert.equal(v.reading.condition, '맑음');
  assert.equal(v.reading.observedStamp, '2027-01-02 07:45');
  assert.equal(v.reading.fetchedAtStamp, '2027-01-02 07:50:28');
  assert.ok(v.reading.stampLine.includes('2027-01-02 07:45 KST') && v.reading.stampLine.includes('2027-01-02 07:50:28 KST'));
  assert.equal(v.reading.sourceLabel, 'Open-Meteo 내장 스냅샷');

  assert.equal(v.held.name, 'N서울타워');
  assert.equal(v.held.env, 'outdoor');
  assert.equal(v.held.rank, 1);
  assert.equal(v.held.scoreText, '116.1471');
  assert.equal(v.held.verdict.text, '보류(✗)');
  assert.ok(v.held.verdict.reason.includes('한파'));
  assert.equal(v.rejected.name, 'N서울타워');

  assert.equal(v.decision.name, '국립중앙박물관');
  assert.equal(v.decision.env, 'indoor');
  assert.equal(v.decision.categoryKey, 'places-cultural');
  assert.equal(v.decision.rank, 1);
  assert.equal(v.decision.scoreText, '204.5363');
  assert.equal(v.decision.popPct, '100.0%');
  assert.equal(v.decision.verdict.text, '지금 고!(◎)');
  assert.equal(v.decision.entityUrl, 'https://www.genrank.com/ko-kr/e/국립중앙박물관');

  assert.equal(v.alternate.name, '신세계백화점 강남점');
  assert.equal(v.alternate.env, 'indoor');
  assert.equal(v.alternate.scoreText, '98.8506');
  assert.equal(v.alternate.popPct, '100.0%');

  assert.equal(v.counts.total, 115);
  assert.equal(v.counts.indoor, 58);
  assert.equal(v.counts.outdoor, 36);
  assert.equal(v.counts.mixed, 21);
  assert.equal(v.board.length, 10);
  assert.ok(v.crossLine.includes('한파') && v.crossLine.includes('N서울타워 보류(✗)') && v.crossLine.includes('국립중앙박물관 지금 고!(◎)'));
  assert.ok(v.headline.startsWith('서울 한파') && v.headline.includes('N서울타워 보류(✗)'));
  assert.ok(v.whyDecision.includes('야외 1위 N서울타워') && v.whyDecision.includes('실내 후보 58곳'));
  assert.ok(v.whyAlternate.includes('다음 실내 후보'));
  // 후보 115곳 전부: 실내/야외/혼합 · 판정 · 한글 slug 주소
  for (const c of v.candidates) {
    assert.ok(['indoor', 'outdoor', 'mixed'].includes(c.env), c.slug);
    assert.ok(['go', 'caution', 'hold'].includes(c.verdict.kind), c.slug);
    assert.match(c.entityUrl, /^https:\/\/www\.genrank\.com\/ko-kr\/e\/[^%\s]+$/);
    assert.ok(c.popIndex > 0 && c.popIndex <= 1);
    assert.ok(c.rank >= 1 && c.rank <= 50);
    if (c.env === 'indoor') assert.equal(c.verdict.kind, 'go');
    if (c.env === 'outdoor') assert.equal(c.verdict.kind, 'hold');
    if (c.env === 'mixed') assert.equal(c.verdict.kind, 'caution');
  }
});

test('판정 ②: 서울 맑음(가상 19°C) — 야외 1위 N서울타워 지금 고!(◎) · 대체 국립중앙박물관 / 비·눈은 같은 야외 1위를 보류(✗)로 뒤집는다', () => {
  const good = seoulClear;
  assert.equal(good.weather.level, 'good');
  assert.equal(good.reading.mode, 'preset');
  assert.equal(good.reading.isPreset, true);
  assert.equal(good.reading.feelsC, 19);
  assert.equal(good.reading.sourceLabel, '가상 시나리오(실측 아님)');
  assert.ok(good.reading.stampLine.includes('실측 아님'));
  assert.equal(good.decision.name, 'N서울타워');
  assert.equal(good.decision.env, 'outdoor');
  assert.equal(good.decision.verdict.text, '지금 고!(◎)');
  assert.equal(good.decision.entityUrl, 'https://www.genrank.com/ko-kr/e/n서울타워');
  assert.equal(good.alternate.name, '국립중앙박물관');
  assert.equal(good.alternate.env, 'indoor');
  assert.equal(good.held.name, 'N서울타워');
  assert.equal(good.held.verdict.text, '지금 고!(◎)');
  assert.equal(good.rejected, null);
  assert.equal(good.counts.go, 115);
  assert.ok(good.crossLine.includes('야외 1위 N서울타워 지금 고!(◎)') && good.crossLine.includes('대체 국립중앙박물관'));

  const rain = seoulRain;
  assert.equal(rain.weather.level, 'hold');
  assert.ok(rain.weather.reasons[0].includes('비·눈') && rain.weather.reasons[0].includes('80%'));
  assert.equal(rain.decision.name, '국립중앙박물관');
  assert.equal(rain.held.name, 'N서울타워');
  assert.equal(rain.held.verdict.text, '보류(✗)');
  // 같은 스냅샷, 같은 지역인데 날씨 입력만 바꿔도 결정이 뒤집힌다
  assert.notEqual(good.decision.name, rain.decision.name);
});

test('판정 ③: 지역별 실측 판정 — 부산·강릉·제주·경주 (5개 지역 × 6개 상황 = 30조합 전수 불변식)', () => {
  assert.equal(busanRain.decision.name, 'SEA LIFE 아쿠아리움');
  assert.equal(busanRain.decision.env, 'indoor');
  assert.equal(busanRain.decision.scoreText, '56.6665');
  assert.equal(busanRain.decision.popPct, '52.0%');
  assert.equal(busanRain.alternate.name, '신세계백화점 센텀시티점');
  assert.equal(busanRain.held.name, '진해군항제');
  assert.equal(busanRain.held.verdict.text, '보류(✗)');
  assert.equal(busanRain.counts.total, 20);

  assert.equal(gangneungNow.decision.name, '설악 워터피아');
  assert.equal(gangneungNow.alternate.name, '뮤지엄 산');
  assert.equal(gangneungNow.held.name, '화천 산천어축제');
  assert.equal(gangneungNow.held.verdict.text, '보류(✗)');
  assert.equal(gangneungNow.counts.total, 12);

  assert.equal(jejuNow.decision.name, '아쿠아플라넷 제주');
  assert.equal(jejuNow.decision.popPct, '60.0%');
  assert.equal(jejuNow.alternate.name, '국립제주박물관');
  assert.equal(jejuNow.held.name, '제주');
  assert.equal(jejuNow.held.verdict.text, '보류(✗)');
  assert.ok(jejuNow.weather.reasons.some((r) => r.includes('비·눈')) && jejuNow.weather.reasons.some((r) => r.includes('강풍')));
  assert.equal(jejuNow.counts.total, 4);
  assert.equal(jejuNow.counts.indoor, 2);

  assert.equal(gyeongjuNow.decision.name, '국립경주박물관');
  assert.equal(gyeongjuNow.alternate.name, '대구 아쿠아리움');
  assert.equal(gyeongjuNow.held.name, '대릉원');
  assert.equal(gyeongjuNow.held.verdict.text, '보류(✗)');
  assert.equal(gyeongjuNow.counts.total, 14);

  // 30조합 전수 불변식
  for (const region of REGIONS) {
    for (const scenario of SCENARIOS) {
      const v = verdictFor(region.id, scenario.id);
      assert.equal(v.ok, true, `${region.id}/${scenario.id}`);
      assert.ok(v.decision && v.alternate && v.held, `${region.id}/${scenario.id} 카드 3종`);
      assert.notEqual(v.decision.slug, v.alternate.slug, `${region.id}/${scenario.id} 결정≠대체`);
      assert.equal(v.decision.verdict.kind, 'go');
      if (v.weather.level === 'good') {
        assert.equal(v.decision.env, 'outdoor', `${region.id}/${scenario.id} 맑으면 야외 1위가 결정`);
        assert.equal(v.decision.slug, v.held.slug, `${region.id}/${scenario.id} 맑으면 결정=야외 1위`);
        assert.equal(v.held.verdict.kind, 'go');
        assert.equal(v.rejected, null);
        assert.equal(v.alternate.env, 'indoor');
      } else {
        assert.equal(v.decision.env, 'indoor', `${region.id}/${scenario.id} 날씨 나쁘면 실내가 결정`);
        assert.notEqual(v.decision.slug, v.held.slug, `${region.id}/${scenario.id} 날씨 나쁘면 결정≠야외 1위`);
        assert.equal(v.held.env, 'outdoor');
        assert.notEqual(v.held.verdict.kind, 'go');
        assert.equal(v.alternate.env, 'indoor');
      }
      assert.ok(v.crossLine.includes(v.decision.name) && v.crossLine.includes('지금 고!(◎)'));
      assert.ok(v.board.length <= 10 && v.board.length === Math.min(10, v.candidates.length));
      assert.ok(v.candidates.every((c) => c.region === region.id));
      assert.ok(v.candidates.every((c) => !c.entityUrl.includes('%')));
      assert.equal(v.week, '2026-53');
    }
  }
});

test('판정 ④: 분류표·스냅샷이 바뀌면 판정이 다시 계산된다 — 228개 전 slug 분류 · 분류 변경·순위 변동·빈 입력', () => {
  // 분류표: 스냅샷 228개 고유 slug 전부 포함, 값 유효
  const slugs = new Set();
  for (const c of snapshot.categories) for (const r of c.rankings) slugs.add(r.slug);
  assert.equal(slugs.size, 228);
  const cls = classificationCounts(placeEnvData);
  assert.equal(cls.total, 228);
  assert.equal(Object.keys(placeEnvData.places).length, 228);
  assert.deepEqual(cls.env, { indoor: 80, outdoor: 107, mixed: 41 });
  assert.equal(cls.region.seoul, 115);
  assert.equal(cls.region.busan, 20);
  assert.equal(cls.region.gangneung, 12);
  assert.equal(cls.region.jeju, 4);
  assert.equal(cls.region.gyeongju, 14);
  assert.equal(cls.region.other, 63);
  for (const slug of slugs) {
    const m = placeMetaOf(placeEnvData, slug);
    assert.ok(m, `분류 누락 ${slug}`);
    assert.ok(['indoor', 'outdoor', 'mixed'].includes(m.env), slug);
    assert.ok(['seoul', 'busan', 'gangneung', 'jeju', 'gyeongju', 'other'].includes(m.region), slug);
  }
  assert.equal(ENV_LABELS.indoor, '실내');
  assert.equal(ENV_LABELS.outdoor, '야외');
  assert.equal(ENV_LABELS.mixed, '혼합');
  assert.equal(ENV_CRITERIA.length, 3);

  // ① 분류 변경: N서울타워를 실내로 바꾸면 맑음 판정의 결정이 다음 야외 1위 명동(쇼핑 2위 · 95.5231점)으로 바뀐다
  const env2 = clone(placeEnvData);
  env2.places['n서울타워'].env = 'indoor';
  const v2 = buildWeatherVerdict({ snapshot, placeEnvData: env2, reading: snapshotReadings('seoul').clear, regionId: 'seoul', scenarioId: 'clear', weatherMeta: weatherSnapshot.meta });
  assert.equal(v2.decision.name, '명동');
  assert.equal(v2.decision.env, 'outdoor');
  assert.equal(v2.held.name, '명동');

  // ② 순위 변동: 서울숲을 관광 1위(서울타워 2위)로 바꾸면 맑음 판정의 결정이 서울숲
  const snap2 = clone(snapshot);
  const travel = snap2.categories.find((c) => c.key === 'places-travel-attractions');
  const tower = travel.rankings.find((r) => r.slug === 'n서울타워');
  const forest = travel.rankings.find((r) => r.slug === '서울숲');
  tower.rank = 2;
  forest.rank = 1;
  forest.score = 116.9;
  snap2.meta.measuredWeek = '2027-01';
  const v3 = buildWeatherVerdict({ snapshot: snap2, placeEnvData, reading: snapshotReadings('seoul').clear, regionId: 'seoul', scenarioId: 'clear', weatherMeta: weatherSnapshot.meta });
  assert.equal(v3.week, '2027-01');
  assert.equal(v3.decision.name, '서울숲');
  assert.equal(v3.decision.scoreText, '116.9000');
  assert.equal(v3.decision.editionUrl, 'https://www.genrank.com/ko-kr/w/2027-01/c/places-travel-attractions');
  assert.equal(v3.held.deltaLabel, '▲2');

  // ③ 빈 입력은 솔직하게 실패 사유를 돌려준다
  assert.equal(buildWeatherVerdict({ snapshot: { meta: {}, categories: [] }, placeEnvData, reading: snapshotReadings('seoul').now }).reason, 'EMPTY_SNAPSHOT');
  assert.equal(buildWeatherVerdict({ snapshot, placeEnvData, reading: null }).reason, 'NO_WEATHER');
  assert.equal(buildWeatherVerdict({ snapshot, placeEnvData, reading: snapshotReadings('seoul').now, regionId: 'nowhere' }).reason, 'UNKNOWN_REGION');
  assert.equal(buildWeatherVerdict({ snapshot, placeEnvData, reading: snapshotReadings('seoul').now, scenarioId: 'nowhere' }).reason, 'UNKNOWN_SCENARIO');
  // 후보가 없는 권역(예: 기타 권역만 남겼을 때)
  const envEmpty = clone(placeEnvData);
  for (const p of Object.values(envEmpty.places)) if (p.region === 'jeju') p.region = 'other';
  assert.equal(buildWeatherVerdict({ snapshot, placeEnvData: envEmpty, reading: snapshotReadings('jeju').now, regionId: 'jeju', scenarioId: 'now' }).reason, 'NO_CANDIDATES');
  // 후보 풀: 상대 인기순, 여러 카테고리 장소는 최고 상대 인기 한 줄만
  const pool = buildCandidatePool(snapshot, placeEnvData, 'seoul');
  assert.equal(pool.length, 115);
  assert.equal(pool[0].name, '국립중앙박물관');
  assert.equal(pool.filter((c) => c.slug === '국립중앙박물관').length, 1);
  assert.equal(pool.find((c) => c.slug === '국립중앙박물관').categoryKey, 'places-cultural');
  for (let i = 1; i < pool.length; i += 1) assert.ok(pool[i - 1].popIndex >= pool[i].popIndex);
});

/* ── 3. 공유·저장·HTML ─────────────────────── */

test('공유 문구: 지역·상황·기상 수치·판정·결정·대체·원문 링크(한글 slug)·출처·면책 + 가상 시나리오 표시', () => {
  const text = weatherShareText(seoulNow, { url: 'https://et993382-droid.github.io/galmanhande/' });
  for (const token of [
    '서울', '지금 실시간', 'GenRank 2026-53', 'Open-Meteo 내장 스냅샷', '-9.1°C', '체감 -13.4°C', '강수확률 0%', '풍속 1.0m/s', '맑음',
    '관측 2027-01-02 07:45 KST', '한파', 'N서울타워 보류(✗)', '국립중앙박물관 지금 고!(◎)',
    '오늘의 결정 1곳: 국립중앙박물관', '204.5363점', '상대 인기 100.0%',
    'https://www.genrank.com/ko-kr/e/국립중앙박물관', 'https://www.genrank.com/ko-kr/e/n서울타워',
    '대체 1곳: 신세계백화점 강남점', '출처: GenRank.com (측정 주 2026-53)', 'Open-Meteo',
    'https://et993382-droid.github.io/galmanhande/', WV_DISCLAIMER,
  ]) {
    assert.ok(text.includes(token), `공유 문구 누락: ${token}`);
  }
  assert.equal(weatherShareText(null), '');
  const presetText = weatherShareText(seoulClear);
  assert.ok(presetText.includes('가상 시나리오'));
  assert.ok(presetText.includes('※ 한파·비·눈·맑음은 실측이 아닌 가상 시나리오 값입니다.'));
});

test('저장: weatherSavedEntry·upsert·remove·parse — 중복 교체·최신 우선·최대 20·깨진 값 버림', () => {
  assert.equal(WV_STORAGE_KEY, 'galmanhande:v8:saved-decisions');
  assert.equal(WV_MAX_SAVED, 20);
  const e = weatherSavedEntry(seoulNow, { savedAt: '2027-01-02T00:00:00.000Z' });
  assert.equal(e.key, weatherKeyOf(seoulNow));
  assert.equal(e.key, 'seoul:now@2026-53');
  assert.equal(e.regionName, '서울');
  assert.equal(e.scenarioLabel, '지금 실시간');
  assert.equal(e.decisionName, '국립중앙박물관');
  assert.equal(e.decisionEnv, 'indoor');
  assert.equal(e.heldName, 'N서울타워');
  assert.equal(e.heldVerdict, '보류(✗)');
  assert.ok(e.weatherLine.includes('-9.1°C') && e.weatherLine.includes('체감 -13.4°C'));
  let list = upsertSavedWeather([], e);
  assert.equal(list.length, 1);
  const e2 = weatherSavedEntry(busanRain, { savedAt: '2027-01-02T00:01:00.000Z' });
  assert.equal(e2.key, 'busan:rain-snow@2026-53');
  list = upsertSavedWeather(list, e2);
  assert.deepEqual(list.map((x) => x.key), ['busan:rain-snow@2026-53', 'seoul:now@2026-53']);
  list = upsertSavedWeather(list, { ...e, savedAt: '2027-01-02T00:02:00.000Z' });
  assert.equal(list.length, 2);
  assert.equal(list[0].key, e.key);
  list = removeSavedWeather(list, e.key);
  assert.deepEqual(list.map((x) => x.key), ['busan:rain-snow@2026-53']);
  let many = [];
  for (let i = 0; i < 25; i += 1) many = upsertSavedWeather(many, { ...e, key: `k-${i}` });
  assert.equal(many.length, 20);
  assert.equal(many[0].key, 'k-24');
  assert.deepEqual(parseSavedWeather('not-json'), []);
  assert.deepEqual(parseSavedWeather(null), []);
  const parsed = parseSavedWeather([{ key: 'x' }, null, { key: 'y', regionId: 'seoul' }, { key: 'y', regionId: 'seoul' }]);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].key, 'y');
  assert.equal(parsed[0].regionName, 'seoul');
  assert.equal(parsed[0].scenarioId, 'now');
  assert.equal(parseSavedWeather(JSON.stringify([e2])).length, 1);
  assert.equal(weatherSavedEntry({ ok: false }), null);
});

test('HTML 조각: 지역 5칩·상황 6칩 · 결정 카드(지금 고! ◎·길찾기 1개 강조·한글 slug 원문·저장/공유) · 야외 1위 보류(✗)·대체 1곳 · 판독표 10줄 · 공식 · 출처·근거', () => {
  const regions = renderRegionTabsHtml({ regionId: 'busan' });
  assert.equal((regions.match(/role="tab"/g) ?? []).length, 5);
  assert.equal((regions.match(/aria-selected="true"/g) ?? []).length, 1);
  assert.ok(regions.includes('data-region="busan" aria-selected="true"'));
  for (const r of REGIONS) assert.ok(regions.includes(`data-region="${r.id}"`) && regions.includes(`${r.lat.toFixed(2)}, ${r.lng.toFixed(2)}`), r.id);
  const scenarios = renderScenarioTabsHtml({ scenarioId: 'clear' });
  assert.equal((scenarios.match(/role="tab"/g) ?? []).length, 6);
  assert.ok(scenarios.includes('data-scenario="clear" aria-selected="true"'));
  for (const s of SCENARIOS) assert.ok(scenarios.includes(`data-scenario="${s.id}"`) && scenarios.includes(`>${s.label}<`), s.id);

  const readout = renderReadoutHtml(seoulNow);
  for (const t of ['서울 · 지금 실시간', '내장 스냅샷', '-9.1°C', '체감 -13.4°C', '강수확률 0%', '풍속 1.0m/s', '맑음', '야외 보류', '한파 (체감 -13.4°C)', '관측 2027-01-02 07:45 KST', '2027-01-02 07:50:28 KST']) {
    assert.ok(readout.includes(t), `readout 누락: ${t}`);
  }

  const card = renderDecisionHtml(seoulNow, { saved: true });
  for (const t of [
    '오늘의 결정 1곳', '서울 지금 실시간', '지금 고!(◎)', '한파 (체감 -13.4°C)', '야외 1위 N서울타워 보류(✗)', '국립중앙박물관',
    '실내', '박물관·문화 <b>1위</b>', '204.5363점', '100.0%', 'href="https://www.genrank.com/ko-kr/e/국립중앙박물관"',
    'data-gr-link="entity"', 'href="https://www.genrank.com/ko-kr/w/2026-53/c/places-cultural"', 'data-gr-link="edition"',
    '지금 고! 길찾기 →', 'href="https://map.naver.com/p/search/', '저장됨', '결정 공유', 'aria-pressed="true"',
    '다음 행동: <b>지금 고! 길찾기</b>',
  ]) {
    assert.ok(card.includes(t), `결정 카드 누락: ${t}`);
  }
  // 길찾기 주 버튼 1개만 wx-cta, 저장·공유는 보조 버튼
  assert.equal((card.match(/class="wx-cta"/g) ?? []).length, 1);
  assert.equal((card.match(/class="wx-subbtn/g) ?? []).length, 2);
  assert.ok(!card.includes('https://www.genrank.com/ko-kr/e/%'));
  const unsaved = renderDecisionHtml(seoulClear);
  assert.ok(unsaved.includes('결정 저장') && unsaved.includes('aria-pressed="false"'));
  assert.ok(unsaved.includes('N서울타워') && unsaved.includes('href="https://www.genrank.com/ko-kr/e/n서울타워"'));

  const cross = renderCrossHtml(seoulNow);
  assert.ok(cross.includes('data-role="held"') && cross.includes('data-held-verdict="hold"') && cross.includes('보류(✗)'));
  assert.ok(cross.includes('N서울타워') && cross.includes('href="https://www.genrank.com/ko-kr/e/n서울타워"'));
  assert.ok(cross.includes('data-role="alternate"') && cross.includes('신세계백화점 강남점'));
  assert.ok(cross.includes('href="https://www.genrank.com/ko-kr/e/신세계백화점-강남점"'));
  assert.ok(cross.includes('대체 신세계백화점 강남점 길찾기 열기'));
  const crossClear = renderCrossHtml(seoulClear);
  assert.ok(crossClear.includes('data-held-verdict="go"') && crossClear.includes('지금 고!(◎)') && crossClear.includes('N서울타워'));
  assert.ok(crossClear.includes('국립중앙박물관'));

  const board = renderBoardHtml(seoulNow);
  assert.equal((board.match(/class="wx-row"/g) ?? []).length, 10);
  assert.equal((board.match(/data-gr-link="entity"/g) ?? []).length, 10);
  assert.ok(board.includes('서울 후보 판독표') && board.includes('115곳 중 상대 인기 상위 10곳'));
  assert.ok(board.includes('실내 58 · 야외 36 · 혼합 21'));
  assert.ok(!board.includes('%EC') && !board.includes('%EB'), '한글 slug 그대로');

  const rules = renderRulesHtml(seoulNow);
  for (const t of ['상대 인기', 'score ÷ 그 카테고리 1위 score', '강수확률 ≥ 50%', '체감 ≤ -5°C', '체감 ≥ 33°C', '풍속 ≥ 9m/s', '체감 ≤ 2°C', '풍속 ≥ 6m/s', '지금 고!(◎)', '보류(✗)', '주의(△)', '오늘의 결정 1곳']) {
    assert.ok(rules.includes(t), `공식 누락: ${t}`);
  }

  const evidence = renderEvidenceHtml(seoulNow, { weatherSnapshot, placeEnvData });
  for (const t of [
    '측정 주 <b>2026-53</b>', '방법론', '7.3', 'api/v2/categories/{categoryKey}/rankings?language=ko', '250행',
    'https://api.open-meteo.com/v1/forecast', 'latitude=37.5665', 'longitude=126.978', 'API 키 없음 · CORS 허용',
    'Open-Meteo 내장 스냅샷', '관측 2027-01-02 07:45 KST', '2027-01-02 07:50:28 KST',
    '전체 228개 중 실내 80 · 야외 107 · 혼합 41', '이 권역(서울·수도권) 후보 115곳', '사람이 직접 읽고 붙인 수동 분류(추정)',
    'data-gr-link="category"', 'data-gr-link="edition"', 'data-gr-link="entity"',
    'data/weather-snapshot.json', 'Open-Meteo 실제 응답 샘플 보기', '2027-01-02T07:45',
    './evidence/', './weather/seoul/now/',
  ]) {
    assert.ok(evidence.includes(t), `근거 누락: ${t}`);
  }
  assert.ok(!evidence.includes('https://www.genrank.com/ko-kr/e/%'));

  const savedHtml = renderSavedWeatherHtml(
    [weatherSavedEntry(seoulNow), { ...weatherSavedEntry(busanRain), week: '2026-52' }],
    { currentWeek: '2026-53' },
  );
  assert.ok(savedHtml.includes('저장한 결정') && savedHtml.includes('2건'));
  assert.ok(savedHtml.includes('측정 주 2026-52 저장'));
  assert.ok(savedHtml.includes('data-action="resume"') && savedHtml.includes('data-action="remove"'));
  assert.equal(renderSavedWeatherHtml([], { currentWeek: '2026-53' }), '');
});

/* ── 4. SSG 홈 · 날씨 30장 · 출처 1장 ─────── */

test('SSG 홈: JS 없이 읽히는 v8 교차 판독 — 결정 1곳·야외 1위 보류(✗)·대체 1곳·판독표 10줄·공식·출처 + 한글 slug 원문 링크·상태 패널', () => {
  const html = readFileSync(join(docs, 'index.html'), 'utf8');
  const text = stripHtml(html);
  assert.ok(text.length >= 2500, `본문 ${text.length}자`);
  assert.ok(!html.includes('{{V8_') && !html.includes('{{SSG_'), '치환되지 않은 토큰');
  const title = html.match(/<title>([^<]+)<\/title>/)?.[1];
  assert.ok(title.includes('서울') && title.includes('한파') && title.includes('체감 -13.4°C'));
  assert.ok(title.includes('N서울타워 보류(✗)') && title.includes('국립중앙박물관 지금 고!(◎)') && title.includes('2026-53'));
  const desc = html.match(/<meta name="description" content="([^"]+)"/)?.[1];
  for (const t of ['서울 지금 실시간', 'Open-Meteo', '-9.1°C', '체감 -13.4°C', '강수확률 0%', '풍속 1.0m/s', '맑음', 'GenRank.com 2026-53', '국립중앙박물관', '실내', '신세계백화점 강남점', 'GenRank.com 원문 링크']) {
    assert.ok(desc.includes(t), `홈 description 누락: ${t}`);
  }
  assert.match(html, /<link rel="canonical" href="https:\/\/et993382-droid\.github\.io\/galmanhande\/"/);
  assert.match(html, /<meta property="og:url" content="https:\/\/et993382-droid\.github\.io\/galmanhande\/"/);
  assert.ok(html.includes('property="og:title"') && html.includes('property="og:description"'));
  assert.ok(html.includes('property="og:image" content="https://et993382-droid.github.io/galmanhande/og-image.png?v=2026-53"'));
  assert.ok(html.includes('name="twitter:card" content="summary_large_image"') && html.includes('name="twitter:title"') && html.includes('name="twitter:description"') && html.includes('name="twitter:image"'));
  assert.ok(html.includes('name="robots" content="index, follow"'));
  // 첫 화면 순서: 한 줄 타깃 → 출처 → 지역 칩 → 상황 칩 → 기상 관측 → 결정 카드
  const h1Idx = html.indexOf('class="lede-h1"');
  const sourceIdx = html.indexOf('id="source-strip"');
  const regionIdx = html.indexOf('id="region-tabs"');
  const scenarioIdx = html.indexOf('id="scenario-tabs"');
  const readoutIdx = html.indexOf('id="wx-readout"');
  const decisionIdx = html.indexOf('id="wx-decision-wrap"');
  assert.ok(h1Idx > 0 && h1Idx < sourceIdx && sourceIdx < regionIdx && regionIdx < scenarioIdx && scenarioIdx < readoutIdx && readoutIdx < decisionIdx);
  assert.ok(text.includes('지금 갈 수 있는 곳 — 인기 1위 × 실시간 날씨, 나서기 전 10초 판독'));
  assert.equal((html.match(/role="tab"/g) ?? []).length, 11); // 지역 5 + 상황 6
  assert.ok(html.includes('data-decision-slug="국립중앙박물관" data-decision-env="indoor"'));
  assert.ok(html.includes('id="decision-card"'));
  assert.ok(html.includes('data-held-slug="n서울타워" data-held-verdict="hold"'));
  assert.ok(html.includes('data-alt-slug="신세계백화점-강남점"'));
  assert.equal((html.match(/class="wx-row"/g) ?? []).length, 10);
  // 실제 스냅샷 수치
  for (const v of ['-9.1°C', '체감 -13.4°C', '강수확률 0%', '풍속 1.0m/s', '204.5363점', '116.1471점', '98.8506점', '상대 인기 100.0%', '오늘의 결정 1곳', '야외 1위', '대체 1곳', '보류(✗)', '지금 고!(◎)']) {
    assert.ok(html.includes(v), `홈 실측 수치 ${v}`);
  }
  // GenRank.com 정식 링크 — 한글 slug 그대로, percent-encoding 0, grk_ 0
  const grLinks = [...html.matchAll(/href="(https:\/\/www\.genrank\.com[^"]*)"/g)].map((m) => m[1]);
  assert.ok(grLinks.length >= 14, `GenRank 링크 ${grLinks.length}`);
  assert.equal(grLinks.filter((h) => h.includes('%')).length, 0, '한글 slug 링크는 percent-encoding 없이');
  assert.ok(grLinks.includes('https://www.genrank.com/ko-kr/e/국립중앙박물관'));
  assert.ok(grLinks.includes('https://www.genrank.com/ko-kr/e/n서울타워'));
  assert.ok(grLinks.includes('https://www.genrank.com/ko-kr/e/신세계백화점-강남점'));
  assert.ok(grLinks.includes('https://www.genrank.com/ko-kr/c/places-cultural'));
  assert.ok(grLinks.includes('https://www.genrank.com/ko-kr/w/2026-53/c/places-cultural'));
  assert.ok((html.match(/data-gr-link="entity"/g) ?? []).length >= 12);
  assert.ok((html.match(/data-gr-link="category"/g) ?? []).length >= 1);
  assert.ok((html.match(/data-gr-link="edition"/g) ?? []).length >= 1);
  assert.ok(!html.includes('grk_'));
  assert.ok(!html.includes('2026-52'));
  // 구조화 데이터
  const ld = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  assert.ok(Array.isArray(ld.citation) && ld.citation.includes('https://www.genrank.com/ko-kr/e/국립중앙박물관'));
  assert.ok(ld.isBasedOn.some((x) => x.url === 'https://open-meteo.com/'));
  // 데이터 출처·근거·상태 패널
  assert.ok(html.includes('https://api.open-meteo.com/v1/forecast'));
  assert.ok(html.includes('data/weather-snapshot.json'));
  assert.ok(html.includes('Open-Meteo 실제 응답 샘플 보기'));
  for (const id of ['state-empty', 'state-slow', 'state-error', 'fallback-banner', 'btn-state-retry', 'btn-fallback-retry', 'btn-empty-retry', 'btn-slow-cancel', 'toast', 'formula', 'evidence', 'saved-facts']) {
    assert.ok(html.includes(`id="${id}"`), `상태·섹션 요소 ${id}`);
  }
  // 바로 할 일: 길찾기 주 버튼 1개(네이버지도) + 저장·공유 보조
  assert.equal((html.match(/class="wx-cta"/g) ?? []).length, 1);
  assert.match(html, /href="https:\/\/map\.naver\.com\/p\/search\//);
  assert.ok(html.includes('지금 고! 길찾기') && html.includes('결정 저장') && html.includes('결정 공유'));
  // 첫 화면에서 걷어 낸 것
  for (const gone of ['id="map"', 'map-pane', 'class="compare', '대조표', 'fact-strip', '왕복 56분', '38분 손해', '이동 비교표', '코스 타임라인', 'time-theft-receipt']) {
    assert.ok(!html.includes(gone), `홈에 남아 있으면 안 됨: ${gone}`);
  }
  // 주간 알림·RSS·이전 호 링크
  assert.ok(html.includes('galmanhande-weekly-friday.ics') && html.includes('feed.xml'));
  assert.ok(html.includes('./evidence/') && html.includes('./verdict/travel/') && html.includes('./findings/'));
});

test('SSG 날씨 30장(weather/{region}/{scenario}/): 페이지마다 고유 title·description·canonical·og:url·실측 판정·한글 slug GenRank 링크·출처 시각', () => {
  const titles = new Set();
  const descs = new Set();
  let count = 0;
  for (const region of REGIONS) {
    for (const scenario of SCENARIOS) {
      const file = join(docs, 'weather', region.id, scenario.id, 'index.html');
      assert.ok(existsSync(file), `weather/${region.id}/${scenario.id}`);
      const html = readFileSync(file, 'utf8');
      const v = verdictFor(region.id, scenario.id);
      const canonical = `${SITE}/weather/${region.id}/${scenario.id}/`;
      const title = html.match(/<title>([^<]+)<\/title>/)?.[1];
      const desc = html.match(/<meta name="description" content="([^"]+)"/)?.[1];
      assert.ok(title && title.length >= 15, `${region.id}/${scenario.id} title`);
      assert.ok(desc && desc.length >= 40, `${region.id}/${scenario.id} description`);
      assert.ok(!titles.has(title), `title 중복 ${region.id}/${scenario.id}`);
      assert.ok(!descs.has(desc), `description 중복 ${region.id}/${scenario.id}`);
      titles.add(title);
      descs.add(desc);
      assert.ok(title.includes(v.decision.name) && title.includes(region.name) && title.includes(scenario.label), `${region.id}/${scenario.id} title 내용`);
      assert.ok(html.includes(`<link rel="canonical" href="${canonical}" />`));
      assert.ok(html.includes(`<meta property="og:url" content="${canonical}" />`));
      assert.ok(html.includes('property="og:title"') && html.includes('property="og:description"'));
      assert.ok(html.includes('name="twitter:description"') && html.includes('name="twitter:image"'));
      assert.ok(html.includes('name="robots" content="index, follow"'));
      assert.ok(html.includes(`<h1 class="ssg-h1">${v.headline.replace(/&/g, '&amp;')}</h1>`) || stripHtml(html).includes(v.headline), `${region.id}/${scenario.id} h1`);
      assert.ok(html.includes(v.decision.name) && html.includes(v.held.name) && html.includes(v.alternate.name), `${region.id}/${scenario.id} 카드 3종`);
      assert.ok(html.includes('보류(✗)') || html.includes('주의(△)'));
      assert.ok(html.includes('지금 고!(◎)'));
      assert.ok(html.includes('data-gr-link="entity"') && html.includes('data-gr-link="category"') && html.includes('data-gr-link="edition"'));
      assert.ok(html.includes(v.decision.entityUrl), `${region.id}/${scenario.id} 결정 원문 링크`);
      const gr = [...html.matchAll(/href="(https:\/\/www\.genrank\.com[^"]*)"/g)].map((m) => m[1]);
      assert.ok(gr.length >= 6, `${region.id}/${scenario.id} GenRank 링크 ${gr.length}`);
      assert.equal(gr.filter((h) => h.includes('%')).length, 0, `${region.id}/${scenario.id} 한글 slug 그대로`);
      assert.ok(!html.includes('grk_') && !html.includes('2026-52'));
      assert.ok(html.includes('https://api.open-meteo.com/v1/forecast'));
      if (scenario.kind === 'preset') {
        assert.ok(html.includes('가상 시나리오(실측 아님)') && html.includes('실측 아님'), `${region.id}/${scenario.id} 가상 시나리오 표기`);
      } else {
        assert.ok(html.includes(`관측 ${v.reading.observedStamp} KST`), `${region.id}/${scenario.id} 관측 시각 ${v.reading.observedStamp}`);
        assert.ok(html.includes('2027-01-02 07:50:28 KST'), `${region.id}/${scenario.id} 스냅샷 수집 시각`);
        if (scenario.id === 'now') assert.ok(html.includes('관측 2027-01-02 07:45 KST'));
      }
      assert.ok(html.includes('href="../../../data/weather-snapshot.json"') && html.includes('href="../../../evidence/"'));
      assert.ok(html.includes('href="../../../"') && html.includes('href="../../../evidence/"'));
      // CSS 상대 경로가 3단계 깊이에 맞다
      assert.match(html, /href="\.\.\/\.\.\/\.\.\/assets\/index-[A-Za-z0-9_-]+\.css"/);
      count += 1;
    }
  }
  assert.equal(count, 30);
  assert.equal(titles.size, 30);
  assert.equal(descs.size, 30);
});

test('SSG 출처·근거 페이지(evidence/): 두 API 호출 구조·실응답 샘플·관측 시각·분류 기준·30칸 판독표·배포 스냅샷 JSON 링크', () => {
  const file = join(docs, 'evidence', 'index.html');
  assert.ok(existsSync(file));
  const html = readFileSync(file, 'utf8');
  const text = stripHtml(html);
  const title = html.match(/<title>([^<]+)<\/title>/)?.[1];
  const desc = html.match(/<meta name="description" content="([^"]+)"/)?.[1];
  assert.ok(title.includes('데이터 출처·근거') && title.includes('GenRank.com API v2') && title.includes('Open-Meteo'));
  assert.ok(desc.includes('2026-53') && desc.includes('250행') && desc.includes('api.open-meteo.com/v1/forecast') && desc.includes('실내 80'));
  assert.ok(html.includes(`<link rel="canonical" href="${SITE}/evidence/" />`));
  assert.ok(html.includes(`<meta property="og:url" content="${SITE}/evidence/" />`));
  assert.ok(html.includes('property="og:title"') && html.includes('property="og:description"') && html.includes('name="twitter:description"'));
  for (const t of [
    'https://www.genrank.com/api/v2/categories/{categoryKey}/rankings?language=ko&amp;limit=50', 'places-travel-attractions', 'places-shopping', 'places-cultural', 'places-entertainment', 'events-cultural',
    '측정 주 <b>2026-53</b>', '방법론 7.3', '2026-12-27T23:54:42.383Z', 'apiConnected true',
    'https://api.open-meteo.com/v1/forecast', 'current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m', 'precipitation_probability', 'timezone=Asia/Seoul', 'wind_speed_unit=ms',
    'API 키 없음 · CORS 허용', 'CC BY 4.0', '2027-01-02 07:50:28 KST', '2027-01-01T22:50:28.113Z', '2027-01-02T07:45',
    '37.5665', '126.978', '35.1796', '129.0756', '37.7519', '128.8761', '33.4996', '126.5312', '35.8562', '129.2247',
    '-9.1', '-13.4', '실내 80', '야외 107', '혼합 41', '228개', '수동 분류',
    '상대 인기 = <code>score ÷ 카테고리 1위 score</code>', '강수확률 ≥ 50%', '체감 ≤ -5°C', '풍속 ≥ 9m/s',
    'data/weather-snapshot.json', 'data/place-env.json', 'data/genrank-snapshot.json',
    'Open-Meteo 실제 응답 샘플', '2027-01-02T07:45', '지역 × 상황 판독 한눈표',
  ]) {
    assert.ok(html.includes(t), `출처 페이지 누락: ${t}`);
  }
  // 30칸 판독표: 각 칸에 지역·상황 페이지 링크와 결정 장소 GenRank 원문 링크
  assert.equal((html.match(/ssg-table ssg-matrix/g) ?? []).length, 1);
  let cells = 0;
  for (const region of REGIONS) {
    for (const scenario of SCENARIOS) {
      const v = verdictFor(region.id, scenario.id);
      assert.ok(html.includes(`href="../weather/${region.id}/${scenario.id}/"`), `matrix link ${region.id}/${scenario.id}`);
      assert.ok(html.includes(v.decision.entityUrl), `matrix entity ${region.id}/${scenario.id}`);
      assert.ok(text.includes(v.decision.name));
      cells += 1;
    }
  }
  assert.equal(cells, 30);
  assert.equal((html.match(/<td><a href="\.\.\/weather\//g) ?? []).length, 30);
  const gr = [...html.matchAll(/href="(https:\/\/www\.genrank\.com[^"]*)"/g)].map((m) => m[1]);
  assert.ok(gr.length >= 30, `출처 페이지 GenRank 링크 ${gr.length}`);
  assert.equal(gr.filter((h) => h.includes('%')).length, 0, '한글 slug 그대로');
  assert.ok(html.includes('href="../data/weather-snapshot.json"') && html.includes('href="../data/place-env.json"') && html.includes('href="../data/genrank-snapshot.json"'));
});

test('배포 스냅샷 JSON 공개: docs/data 3종이 src/data와 같고, Open-Meteo 원문 응답·관측 시각·GenRank 250행·분류 228개를 담는다', () => {
  for (const [name, src] of [
    ['weather-snapshot.json', weatherSnapshot],
    ['place-env.json', placeEnvData],
    ['genrank-snapshot.json', snapshot],
  ]) {
    const file = join(docs, 'data', name);
    assert.ok(existsSync(file), `docs/data/${name}`);
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), src, `docs/data/${name} = src/data`);
  }
  const w = JSON.parse(readFileSync(join(docs, 'data', 'weather-snapshot.json'), 'utf8'));
  assert.equal(w.meta.endpoint, OPEN_METEO_ENDPOINT);
  assert.equal(w.meta.fetchedAt, '2027-01-01T22:50:28.113Z');
  assert.equal(w.regions.seoul.raw.current.time, '2027-01-02T07:45');
  assert.equal(w.regions.seoul.raw.current.temperature_2m, -9.1);
  assert.ok(Array.isArray(w.regions.seoul.raw.hourly.time));
  const g = JSON.parse(readFileSync(join(docs, 'data', 'genrank-snapshot.json'), 'utf8'));
  assert.equal(g.meta.measuredWeek, '2026-53');
  assert.equal(g.categories.reduce((n, c) => n + c.rankings.length, 0), 250);
  const e = JSON.parse(readFileSync(join(docs, 'data', 'place-env.json'), 'utf8'));
  assert.equal(Object.keys(e.places).length, 228);
  assert.equal(e.meta.counts.env.indoor, 80);
});

/* ── 5. 전 페이지 SEO/OG 전수 ─────────────── */

test('SEO/OG 전수: SSG 92페이지 모두 고유 title·description · og:title/description/url/image · twitter:title/description/image · canonical · robots · 2026-52·grk_ 0', () => {
  const allHtml = walk(docs, (f) => f.endsWith('.html'));
  assert.equal(allHtml.length, 92, `HTML ${allHtml.length}개`);
  const titles = new Map();
  const descs = new Map();
  const ogTitles = new Map();
  const ogDescs = new Map();
  const ogUrls = new Map();
  for (const file of allHtml) {
    const html = readFileSync(file, 'utf8');
    const rel = file.slice(docs.length + 1).replace(/\\/g, '/');
    const title = html.match(/<title>([^<]+)<\/title>/)?.[1];
    const desc = html.match(/<meta name="description" content="([^"]+)"/)?.[1];
    const canonical = html.match(/<link rel="canonical" href="([^"]+)"/)?.[1];
    const ogUrl = html.match(/<meta property="og:url" content="([^"]+)"/)?.[1];
    const ogTitle = html.match(/<meta property="og:title" content="([^"]+)"/)?.[1];
    const ogDesc = html.match(/<meta property="og:description" content="([^"]+)"/)?.[1];
    const ogImage = html.match(/<meta property="og:image" content="([^"]+)"/)?.[1];
    const twTitle = html.match(/<meta name="twitter:title" content="([^"]+)"/)?.[1];
    const twDesc = html.match(/<meta name="twitter:description" content="([^"]+)"/)?.[1];
    const twImage = html.match(/<meta name="twitter:image" content="([^"]+)"/)?.[1];
    assert.ok(title && title.length >= 15, `${rel} title`);
    assert.ok(desc && desc.length >= 40, `${rel} description`);
    assert.ok(ogTitle && ogTitle === title, `${rel} og:title`);
    assert.ok(ogDesc && ogDesc.length >= 40, `${rel} og:description`);
    assert.ok(ogUrl && ogUrl.startsWith(`${SITE}/`), `${rel} og:url`);
    assert.equal(ogUrl, canonical, `${rel} og:url = canonical`);
    assert.equal(ogImage, `${SITE}/og-image.png?v=2026-53`, `${rel} og:image`);
    assert.ok(twTitle && twTitle === title, `${rel} twitter:title`);
    assert.ok(twDesc && twDesc === ogDesc, `${rel} twitter:description`);
    assert.equal(twImage, ogImage, `${rel} twitter:image`);
    assert.ok(html.includes('name="twitter:card" content="summary_large_image"'), `${rel} twitter:card`);
    assert.ok(html.includes('name="robots" content="index, follow"'), `${rel} robots`);
    assert.ok(canonical && canonical.startsWith(`${SITE}/`), `${rel} canonical`);
    assert.ok(!html.includes('2026-52'), `${rel} 2026-52`);
    assert.ok(!/grk_[A-Za-z0-9_-]{12,}/.test(html), `${rel} API 키 형태`);
    assert.ok(!titles.has(title), `title 중복: ${rel} ↔ ${titles.get(title)}`);
    assert.ok(!descs.has(desc), `description 중복: ${rel} ↔ ${descs.get(desc)}`);
    assert.ok(!ogTitles.has(ogTitle), `og:title 중복: ${rel} ↔ ${ogTitles.get(ogTitle)}`);
    assert.ok(!ogDescs.has(ogDesc), `og:description 중복: ${rel} ↔ ${ogDescs.get(ogDesc)}`);
    assert.ok(!ogUrls.has(ogUrl), `og:url 중복: ${rel} ↔ ${ogUrls.get(ogUrl)}`);
    titles.set(title, rel);
    descs.set(desc, rel);
    ogTitles.set(ogTitle, rel);
    ogDescs.set(ogDesc, rel);
    ogUrls.set(ogUrl, rel);
  }
  assert.equal(titles.size, 92);
  assert.equal(descs.size, 92);
  assert.equal(ogTitles.size, 92);
  assert.equal(ogDescs.size, 92);
  assert.equal(ogUrls.size, 92);
  // canonical ↔ 파일 경로 일치
  assert.equal(ogUrls.get(`${SITE}/`), 'index.html');
  assert.equal(ogUrls.get(`${SITE}/evidence/`), 'evidence/index.html');
  assert.equal(ogUrls.get(`${SITE}/weather/seoul/now/`), 'weather/seoul/now/index.html');
  assert.equal(ogUrls.get(`${SITE}/weather/busan/rain-snow/`), 'weather/busan/rain-snow/index.html');
  assert.equal(ogUrls.get(`${SITE}/verdict/travel/`), 'verdict/travel/index.html');
  // sitemap 92 URL = 모든 canonical
  const sitemap = readFileSync(join(docs, 'sitemap.xml'), 'utf8');
  assert.equal((sitemap.match(/<url>/g) ?? []).length, 92);
  for (const loc of ogUrls.keys()) assert.ok(sitemap.includes(`<loc>${loc}</loc>`), `sitemap ${loc}`);
  // 매니페스트
  const manifest = JSON.parse(readFileSync(join(docs, 'ssg-manifest.json'), 'utf8'));
  assert.equal(manifest.week, '2026-53');
  assert.equal(manifest.factPages, 5);
  assert.equal(manifest.weatherPages, 30);
  assert.equal(manifest.evidencePages, 1);
  assert.equal(manifest.comparePages, 30);
  assert.equal(manifest.findingsPages, 1);
  assert.equal(manifest.totalHtml, 92);
  assert.equal(manifest.sitemapUrls, 92);
  assert.equal(manifest.weather.defaultRegion, 'seoul');
  assert.equal(manifest.weather.defaultScenario, 'now');
  assert.equal(manifest.weather.observedAt, '2027-01-02T07:45');
  assert.equal(manifest.weather.decision, '국립중앙박물관');
  assert.equal(manifest.weather.held, 'N서울타워');
  assert.equal(manifest.weather.heldVerdict, '보류(✗)');
  // 소스·스크립트·문서·산출물 전체 API 키 형태 0건
  for (const f of [...walk(docs), ...walk(join(root, 'src')), ...walk(join(root, 'scripts')), ...walk(root, (x) => x.endsWith('.md') && !x.includes('node_modules'))]) {
    if (extname(f) === '.png') continue;
    assert.ok(!/grk_[A-Za-z0-9_-]{12,}/.test(readFileSync(f, 'utf8')), `API 키 형태 in ${f}`);
  }
  assert.ok(!existsSync(join(root, '.env')));
});

/* ── 6. 스크린샷·QA·README·소스 계약 ──────── */

test('스크린샷: 모바일 3장(390×844 @2x → 780×1688) + 데스크톱 1장(1440×900) — docs·public 양쪽, README 최상단 임베드', () => {
  const expected = {
    'mobile-v8-home.png': [780, 1688],
    'mobile-v8-switch.png': [780, 1688],
    'mobile-v8-evidence.png': [780, 1688],
    'desktop-v8-home.png': [1440, 900],
  };
  for (const [name, [w, h]] of Object.entries(expected)) {
    for (const dir of [join(docs, 'screenshots'), join(root, 'public', 'screenshots')]) {
      const file = join(dir, name);
      assert.ok(existsSync(file), `missing ${file}`);
      const buf = readFileSync(file);
      assert.equal(buf.readUInt32BE(16), w, `${name} width`);
      assert.equal(buf.readUInt32BE(20), h, `${name} height`);
    }
  }
  const readme = readFileSync(join(root, 'README.md'), 'utf8');
  const head = readme.split('\n').slice(0, 40).join('\n');
  for (const name of Object.keys(expected)) {
    assert.ok(head.includes(`./docs/screenshots/${name}`), `README 최상단에 ${name} 임베드`);
  }
  assert.ok(head.includes('390×844') && head.includes('1440×900'));
});

test('Playwright QA 실측(v8-qa.json): 가로 넘침 0 · 터치 44px · 콘솔/HTTP 오류 0 · 라이브 호출 성공 · 전환·저장·상태 4종', () => {
  for (const dir of [join(docs, 'screenshots'), join(root, 'public', 'screenshots')]) {
    assert.ok(existsSync(join(dir, 'v8-qa.json')), `v8-qa.json in ${dir}`);
  }
  const qa = JSON.parse(readFileSync(join(docs, 'screenshots', 'v8-qa.json'), 'utf8'));
  assert.deepEqual(qa.consoleErrors, []);
  assert.deepEqual(qa.pageErrors, []);
  assert.deepEqual(qa.httpErrors, []);
  const m = qa.mobile.home;
  assert.equal(m.sw, 390);
  assert.equal(m.cw, 390);
  assert.equal(m.wideCount, 0);
  assert.equal(m.decisionCardInFirstScreen, true);
  assert.equal(m.decisionVisibleInFirstScreen, true);
  assert.ok(m.decision.top < 500 && m.decision.bottom <= 844, `모바일 결정 카드 ${m.decision.top}~${m.decision.bottom}`);
  assert.ok(m.cta.h >= 44 && m.cta.h === 48);
  assert.equal(m.touchMin, 44);
  assert.equal(m.badge, '실시간 호출');
  assert.equal(m.state.weatherStatus.mode, 'live');
  assert.equal(m.state.weatherStatus.live, true);
  assert.equal(m.reading.isLive, true);
  assert.match(m.reading.observedAt, /^2027-01-02T0[78]:00$/);
  assert.ok(m.reading.tempC <= -8 && m.reading.feelsC <= -12);
  assert.equal(m.decisionName, '국립중앙박물관');
  assert.equal(m.heldName, 'N서울타워');
  assert.equal(m.altName, '신세계백화점 강남점');
  assert.ok(m.reading.fetchedAt && /^2027-01-01T23:/.test(m.reading.fetchedAt), '실시간 브라우저 호출 시각(KST 08시대)');
  // 전환
  assert.equal(qa.interactions.seoul_clear.decisionName, 'N서울타워');
  assert.equal(qa.interactions.seoul_clear.heldName, 'N서울타워');
  assert.equal(qa.interactions.seoul_clear.altName, '국립중앙박물관');
  assert.equal(qa.interactions.busan_rain_snow.decisionName, 'SEA LIFE 아쿠아리움');
  assert.equal(qa.interactions.busan_rain_snow.heldName, '진해군항제');
  assert.equal(qa.interactions.busan_rain_snow.altName, '신세계백화점 센텀시티점');
  assert.equal(qa.interactions.busan_rain_snow.badge, '가상 시나리오');
  assert.equal(qa.interactions.busan_rain_snow.sw, 390);
  assert.equal(qa.interactions.busan_rain_snow.cw, 390);
  // 저장 → 새로고침 유지
  assert.equal(qa.interactions.savedAfterClick.saved, 1);
  assert.equal(qa.interactions.savedAfterReload.saved, 1);
  assert.equal(qa.interactions.savedAfterReload.region, 'busan');
  assert.equal(qa.interactions.savedAfterReload.scenario, 'rain-snow');
  assert.equal(qa.interactions.savedAfterReload.visible, true);
  // 상태 4종
  assert.equal(qa.states.slow.slow, true);
  assert.equal(qa.states.error.error, true);
  assert.equal(qa.states.error.banner, true);
  assert.equal(qa.states.error.hasCard, true);
  assert.equal(qa.states.empty.empty, true);
  assert.equal(qa.states.empty.hasCard, false);
  assert.equal(qa.states.ready.hasCard, true);
  assert.equal(qa.states.ready.error, false);
  // 출처 페이지
  const ev = qa.mobile.evidence;
  assert.equal(ev.sw, 390);
  assert.equal(ev.cw, 390);
  assert.equal(ev.h1, '데이터 출처·근거');
  assert.equal(ev.hasEndpoint, true);
  assert.equal(ev.hasGenrank, true);
  assert.equal(ev.matrixCells, 30);
  assert.ok(ev.genrankLinks >= 30);
  assert.equal(ev.pctLinks, 0);
  // 92페이지 전수 가로 넘침 0
  assert.equal(qa.pagesOverflowScan.pages, 92);
  assert.equal(qa.pagesOverflowScan.overflowCount, 0);
  assert.equal(qa.pagesOverflowScan.maxScrollWidth, 390);
  // 데스크톱 1440×900
  const d = qa.desktop.home;
  assert.equal(d.sw, 1440);
  assert.equal(d.cw, 1440);
  assert.equal(d.wideCount, 0);
  assert.equal(d.decisionCardInFirstScreen, true);
  assert.equal(d.decisionVisibleInFirstScreen, true);
  assert.ok(d.decision.top < 650 && d.decision.bottom <= 900, `데스크톱 결정 카드 ${d.decision.top}~${d.decision.bottom}`);
  assert.ok(d.touchMin >= 44);
});

test('README: 한 줄 소개·배포 URL·두 API 경로·5개 카테고리·실행 명령·판독 실측값·분류 기준·폴백 시각·검증 수치·이전 버전 기록', () => {
  const readme = readFileSync(join(root, 'README.md'), 'utf8');
  const head = readme.split('\n').slice(0, 25).join('\n');
  assert.ok(head.includes('지금 갈 수 있는 곳') && head.includes('Open-Meteo') && head.includes('보류(✗)') && head.includes('지금 고!(◎)'));
  assert.ok(head.includes('https://et993382-droid.github.io/galmanhande/'));
  assert.ok(head.includes('GET https://www.genrank.com/api/v2/categories/{categoryKey}/rankings?language=ko&limit=50'));
  for (const key of ['places-travel-attractions', 'places-shopping', 'places-cultural', 'places-entertainment', 'events-cultural']) assert.ok(head.includes(key), `README 상단 ${key}`);
  assert.ok(head.includes('https://api.open-meteo.com/v1/forecast'));
  assert.ok(head.includes('npm install') && head.includes('GENRANK_API_KEY=') && head.includes('npm run fetch:genrank') && head.includes('npm run fetch:weather') && head.includes('npm run build') && head.includes('npm test'));
  assert.ok(head.includes('mobile-v8-home.png') && head.includes('mobile-v8-switch.png') && head.includes('mobile-v8-evidence.png') && head.includes('desktop-v8-home.png'));
  for (const token of [
    '국립중앙박물관', 'N서울타워', 'SEA LIFE 아쿠아리움', '설악 워터피아', '아쿠아플라넷 제주', '국립경주박물관',
    '-9.1°C', '체감 -13.4°C', '204.5363', '116.1471', '100.0%', '52.0%',
    '한파(체감 ≤ −5°C)', '강수확률 ≥ 50%', '풍속 ≥ 9m/s',
    '상대 인기', 'score ÷ 그 카테고리 1위 score',
    '228개', '실내 80', '야외 107', '혼합 41', '수동 분류', '추정', 'place-env.json',
    '2027-01-02 07:45 KST', '2027-01-02 07:50:28 KST', 'docs/data/weather-snapshot.json',
    '실시간 호출', '내장 스냅샷', '가상 시나리오', '다시 시도', '600ms', '8초',
    '390×844', '1440×900', '가로 넘침 0', '44px', '92페이지',
    'v8', 'v7', 'v6', 'v5', '48.8/80',
  ]) {
    assert.ok(readme.includes(token), `README 누락: ${token}`);
  }
  assert.ok(!/grk_[A-Za-z0-9_-]{12,}/.test(readme));
  assert.ok(readme.includes('docs/screenshots/*-v8-*.png') || readme.includes('docs/screenshots/mobile-v8-home.png'));
});

test('소스 계약: v8.js·weatherverdict.js·index.html — Open-Meteo 실호출·8초 타임아웃·600ms 느린 응답·폴백·저장·공유·상태 훅', () => {
  const v8 = readFileSync(join(root, 'src/v8.js'), 'utf8');
  const wv = readFileSync(join(root, 'src/lib/weatherverdict.js'), 'utf8');
  const wx = readFileSync(join(root, 'src/lib/weather.js'), 'utf8');
  const html = readFileSync(join(root, 'index.html'), 'utf8');
  for (const t of [
    'buildForecastUrl', 'parseOpenMeteoResponse', 'readingsForRegion', 'WEATHER_FETCH_TIMEOUT_MS', 'WEATHER_SLOW_DELAY_MS',
    'AbortController', 'navigator.share', 'clipboard', 'localStorage', '브라우저 저장소를 쓸 수 없어', 'demoState',
    'showSlowState', 'showErrorState', 'syncFallbackBanner', 'btn-state-retry', 'btn-fallback-retry', 'btn-empty-retry', 'btn-slow-cancel',
    'Open-Meteo 실시간 호출에 실패해', '내장 스냅샷', 'renderReadoutHtml', 'renderDecisionHtml', 'renderCrossHtml', 'renderBoardHtml',
    'window.__galmanhande', 'selectRegion', 'selectScenario', 'getVerdict', 'getReading', 'refreshWeather',
  ]) {
    assert.ok(v8.includes(t), `v8.js 누락: ${t}`);
  }
  assert.ok(wx.includes('OPEN_METEO_ENDPOINT = \'https://api.open-meteo.com/v1/forecast\''));
  assert.ok(v8.includes('WEATHER_FETCH_TIMEOUT_MS = 8000') || wx.includes('WEATHER_FETCH_TIMEOUT_MS = 8000'));
  assert.ok(v8.includes('SLOW_RESPONSE_DELAY_MS = WEATHER_SLOW_DELAY_MS') || wx.includes('WEATHER_SLOW_DELAY_MS = 600'));
  assert.ok(wx.includes('WEATHER_SLOW_DELAY_MS = 600') && wx.includes('WEATHER_FETCH_TIMEOUT_MS = 8000'));
  for (const t of ['지금 고!(◎)', '보류(✗)', '주의(△)', 'Open-Meteo', 'GenRank.com', '상대 인기', '실내', '야외', '혼합', 'data-gr-link="entity"', '지금 고! 길찾기']) {
    assert.ok(wv.includes(t), `weatherverdict.js 누락: ${t}`);
  }
  for (const id of ['region-tabs', 'scenario-tabs', 'wx-readout', 'wx-decision-wrap', 'wx-cross', 'wx-board', 'wx-rules', 'wx-evidence', 'state-empty', 'state-slow', 'state-error', 'fallback-banner', 'toast']) {
    assert.ok(html.includes(`id="${id}"`), `index.html 누락: ${id}`);
  }
  assert.ok(html.includes('Open-Meteo'));
  assert.ok(html.includes('실시간 다시 시도'));
  assert.ok(!html.includes('2026-52'));
});

test('주간 cron: 템플릿에 fetch:weather·build→test 순서·cron 월요일 09:00 KST, README에 GitHub App 403과 수동 등록 안내(등록됐다고 쓰지 않음)', () => {
  const wf = readFileSync(join(root, 'genrank-sync-workflow.yml'), 'utf8');
  assert.ok(wf.includes("cron: '0 0 * * 1'"));
  assert.ok(wf.includes('npm run fetch:weather'));
  assert.ok(wf.indexOf('npm run build') < wf.indexOf('npm test'), '빌드 후 테스트(문서와 스냅샷 일치)');
  assert.ok(wf.includes('npm run fetch:genrank') && wf.includes('GENRANK_API_KEY'));
  assert.ok(!/GENRANK_API_KEY:\s*grk_/.test(wf));
  const readme = readFileSync(join(root, 'README.md'), 'utf8');
  assert.ok(readme.includes('GitHub App') && readme.includes('workflows') && readme.includes('권한'));
  assert.ok(readme.includes('아직 GitHub Actions `schedule`에 등록되지 않았습니다'));
  assert.ok(readme.includes('Add file → Create new file') && readme.includes('.github/workflows/genrank-sync.yml'));
});
