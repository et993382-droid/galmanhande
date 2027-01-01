// 갈만한데 v8 — Open-Meteo 실시간 기상 + 시간/날씨 시나리오
//
// 원칙
//   · 지금 실시간 / 오늘 밤 / 내일 = Open-Meteo 예보 API(https://api.open-meteo.com/v1/forecast)의
//     실제 응답값만 쓴다. API 키 없음 · CORS 허용 · 브라우저에서 직접 호출.
//   · 한파 / 비·눈 / 맑음 = 실측이 아닌 '가상 시나리오'임을 화면에 항상 그대로 표기한다(값을 실측처럼 쓰지 않음).
//   · 호출 실패·타임아웃이면 빌드 시점에 받아 둔 내장 스냅샷(weather-snapshot.json)으로 계속하고,
//     마지막 관측 시각과 폴백 배지를 숨기지 않는다.
//   · 판정 기준(체감 −5°C 이하 한파, 강수확률 50% 이상 또는 비·눈 코드, 풍속 9m/s 이상 강풍 등)은
//     weatherverdict.js와 화면 '판독 공식'에 숫자 그대로 공개한다.

export const OPEN_METEO_ENDPOINT = 'https://api.open-meteo.com/v1/forecast';
export const WEATHER_TIMEZONE = 'Asia/Seoul';
export const WEATHER_DEFAULT_REGION = 'seoul';
export const WEATHER_DEFAULT_SCENARIO = 'now';
export const WEATHER_FETCH_TIMEOUT_MS = 8000;
export const WEATHER_SLOW_DELAY_MS = 600;

/** 지역 선택기 — 실제 위경도 매핑 (Open-Meteo lat/lon 그대로 호출). */
export const REGIONS = [
  { id: 'seoul', name: '서울', full: '서울·수도권', lat: 37.5665, lng: 126.978, note: '서울특별시 좌표 · 후보는 서울·인천·경기' },
  { id: 'busan', name: '부산', full: '부산·경남권', lat: 35.1796, lng: 129.0756, note: '부산광역시 좌표 · 후보는 부산·김해·진해' },
  { id: 'gangneung', name: '강릉', full: '강원권', lat: 37.7519, lng: 128.8761, note: '강릉시 좌표 · 후보는 강원권(속초·춘천·원주·평창·화천·태백·홍천)' },
  { id: 'jeju', name: '제주', full: '제주', lat: 33.4996, lng: 126.5312, note: '제주시 좌표 · 후보는 제주' },
  { id: 'gyeongju', name: '경주', full: '경주·대구권', lat: 35.8562, lng: 129.2247, note: '경주시 좌표 · 후보는 경주·대구' },
];

/**
 * 시간/날씨 시나리오 토글 6종.
 *   now      — Open-Meteo 현재(current) 관측
 *   tonight  — 오늘 21시 hourly 예보
 *   tomorrow — 내일 12시 hourly 예보
 *   coldwave — 가상 시나리오: 체감 −13°C 한파
 *   rain-snow— 가상 시나리오: 강수확률 80% 비
 *   clear    — 가상 시나리오: 체감 19°C 맑음
 */
export const SCENARIOS = [
  { id: 'now', label: '지금 실시간', kind: 'current', desc: 'Open-Meteo 현재 관측값' },
  { id: 'tonight', label: '오늘 밤', kind: 'hourly', dayOffset: 0, hour: 21, desc: '오늘 21시 예보' },
  { id: 'tomorrow', label: '내일', kind: 'hourly', dayOffset: 1, hour: 12, desc: '내일 12시 예보' },
  {
    id: 'coldwave',
    label: '한파',
    kind: 'preset',
    desc: '가상 시나리오 — 실측 아님',
    preset: { tempC: -8, feelsC: -13, precipProb: 10, windMs: 3.5, code: 1 },
  },
  {
    id: 'rain-snow',
    label: '비·눈',
    kind: 'preset',
    desc: '가상 시나리오 — 실측 아님',
    preset: { tempC: 2, feelsC: -1, precipProb: 80, windMs: 6, code: 61 },
  },
  {
    id: 'clear',
    label: '맑음',
    kind: 'preset',
    desc: '가상 시나리오 — 실측 아님',
    preset: { tempC: 19, feelsC: 19, precipProb: 5, windMs: 2, code: 1 },
  },
];

/** WMO weather code → 한국어 상태. */
export const WMO_CODES = {
  0: '맑음',
  1: '대체로 맑음',
  2: '부분적으로 흐림',
  3: '흐림',
  45: '안개',
  48: '짙은 안개',
  51: '약한 이슬비',
  53: '이슬비',
  55: '짙은 이슬비',
  56: '어는 이슬비',
  57: '짙은 어는 이슬비',
  61: '약한 비',
  63: '비',
  65: '강한 비',
  66: '어는 비',
  67: '짙은 어는 비',
  71: '약한 눈',
  73: '눈',
  75: '강한 눈',
  77: '눈 알갱이',
  80: '약한 소나기',
  81: '소나기',
  82: '강한 소나기',
  85: '약한 눈 소나기',
  86: '강한 눈 소나기',
  95: '뇌우',
  96: '뇌우(우박)',
  99: '강한 뇌우(우박)',
};

const PRECIP_CODES = new Set([
  51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 71, 73, 75, 77, 80, 81, 82, 85, 86, 95, 96, 99,
]);

export function conditionForCode(code) {
  const n = Number(code);
  if (!Number.isFinite(n)) return { key: 'unknown', label: '알 수 없음' };
  const label = WMO_CODES[n] ?? `코드 ${n}`;
  const key = PRECIP_CODES.has(n) ? 'precip' : n <= 1 ? 'clear' : n <= 3 ? 'cloud' : n <= 48 ? 'fog' : 'other';
  return { key, label };
}

export function isPrecipCode(code) {
  return PRECIP_CODES.has(Number(code));
}

export function regionById(id) {
  return REGIONS.find((r) => r.id === id) ?? null;
}

export function scenarioById(id) {
  return SCENARIOS.find((s) => s.id === id) ?? null;
}

/** Open-Meteo 요청 주소 — 좌표·변수·시간대·풍속 단위(m/s)를 그대로 적는다. */
export function buildForecastUrl({ lat, lng }) {
  const params = new URLSearchParams({
    latitude: String(lat),
    longitude: String(lng),
    current: 'temperature_2m,apparent_temperature,weather_code,wind_speed_10m,relative_humidity_2m,precipitation,cloud_cover',
    hourly: 'temperature_2m,apparent_temperature,precipitation_probability,weather_code,wind_speed_10m',
    daily: 'temperature_2m_max,temperature_2m_min,precipitation_probability_max,weather_code,sunrise,sunset',
    timezone: WEATHER_TIMEZONE,
    forecast_days: '3',
    wind_speed_unit: 'ms',
  });
  return `${OPEN_METEO_ENDPOINT}?${params.toString()}`;
}

const num = (v, fallback = null) => (Number.isFinite(Number(v)) ? Number(v) : fallback);
const round1 = (v) => (Number.isFinite(v) ? Math.round(v * 10) / 10 : null);
const round0 = (v) => (Number.isFinite(v) ? Math.round(v) : null);

/** Open-Meteo 응답을 검증·정규화한다. 형식이 어긋나면 null. */
export function parseOpenMeteoResponse(json) {
  if (!json || typeof json !== 'object') return null;
  const c = json.current;
  if (!c || !Number.isFinite(Number(c.temperature_2m))) return null;
  const ht = Array.isArray(json.hourly?.time) ? json.hourly.time : [];
  const hourly = {
    time: ht,
    temperature: (json.hourly?.temperature_2m ?? []).map((v) => num(v)),
    apparent: (json.hourly?.apparent_temperature ?? []).map((v) => num(v)),
    precipProb: (json.hourly?.precipitation_probability ?? []).map((v) => num(v)),
    weatherCode: (json.hourly?.weather_code ?? []).map((v) => num(v)),
    windSpeed: (json.hourly?.wind_speed_10m ?? []).map((v) => num(v)),
  };
  const d = json.daily ?? {};
  const daily = {
    time: Array.isArray(d.time) ? d.time : [],
    tempMax: (d.temperature_2m_max ?? []).map((v) => num(v)),
    tempMin: (d.temperature_2m_min ?? []).map((v) => num(v)),
    precipProbMax: (d.precipitation_probability_max ?? []).map((v) => num(v)),
    weatherCode: (d.weather_code ?? []).map((v) => num(v)),
  };
  const currentTime = typeof c.time === 'string' ? c.time : null;
  // 현재 시각의 시간별 강수확률: current.time('YYYY-MM-DDTHH:MM')의 정시와 같은 hourly 행을 찾는다.
  let currentPrecipProb = null;
  if (currentTime) {
    const hourKey = `${currentTime.slice(0, 13)}:00`;
    const idx = hourly.time.indexOf(hourKey);
    if (idx >= 0) currentPrecipProb = hourly.precipProb[idx];
    if (currentPrecipProb === null) {
      const idx2 = hourly.time.findIndex((t) => t >= hourKey);
      if (idx2 >= 0) currentPrecipProb = hourly.precipProb[idx2];
    }
  }
  return {
    latitude: num(json.latitude),
    longitude: num(json.longitude),
    timezone: json.timezone ?? WEATHER_TIMEZONE,
    utcOffsetSeconds: num(json.utc_offset_seconds),
    current: {
      time: currentTime,
      temperature: num(c.temperature_2m),
      apparent: num(c.apparent_temperature, num(c.temperature_2m)),
      weatherCode: num(c.weather_code, 0),
      windSpeed: num(c.wind_speed_10m, 0),
      humidity: num(c.relative_humidity_2m),
      precipitation: num(c.precipitation),
      cloudCover: num(c.cloud_cover),
      precipProb: currentPrecipProb,
    },
    hourly,
    daily,
  };
}

function parseLocalTime(timeStr) {
  // 'YYYY-MM-DDTHH:MM' (지역 시간, 오프셋 없음) → 비교 가능한 숫자 키
  if (typeof timeStr !== 'string') return null;
  const m = timeStr.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  if (!m) return null;
  return { date: `${m[1]}-${m[2]}-${m[3]}`, hour: Number(m[4]), minute: Number(m[5]) };
}

function makeReading({ tempC, feelsC, precipProb, windMs, code, mode, isPreset, observedAt, timeLabel, scenarioId, desc }) {
  const cond = conditionForCode(code);
  return {
    scenarioId,
    mode, // 'live' | 'snapshot' | 'preset'
    isPreset: !!isPreset,
    isLive: mode === 'live',
    observedAt: observedAt ?? null,
    timeLabel,
    desc: desc ?? '',
    tempC: round1(tempC),
    feelsC: round1(feelsC),
    precipProb: round0(precipProb ?? 0),
    windMs: round1(windMs ?? 0),
    code: num(code, 0),
    condition: cond.label,
    conditionKey: cond.key,
  };
}

/**
 * 정규화된 Open-Meteo 응답 + 시나리오 → 판정에 쓰는 기상 관측값 하나.
 * @param {object} parsed parseOpenMeteoResponse 결과
 * @param {string} scenarioId
 * @param {{ mode?: 'live'|'snapshot', fallback?: boolean }} opts
 */
export function readingFromParsed(parsed, scenarioId, { mode = 'live' } = {}) {
  const scenario = scenarioById(scenarioId) ?? scenarioById('now');
  if (scenario.kind === 'preset') {
    const p = scenario.preset;
    return makeReading({
      tempC: p.tempC,
      feelsC: p.feelsC,
      precipProb: p.precipProb,
      windMs: p.windMs,
      code: p.code,
      mode: 'preset',
      isPreset: true,
      observedAt: null,
      timeLabel: `${scenario.label} (가상 시나리오)`,
      scenarioId: scenario.id,
      desc: scenario.desc,
    });
  }
  if (!parsed?.current) {
    // 시간별 데이터가 없으면 현재 관측으로 대신하고 그 사실을 남긴다.
    const p = scenarioById('coldwave').preset;
    return makeReading({
      ...p,
      mode: 'preset',
      isPreset: true,
      observedAt: null,
      timeLabel: `${scenario.label} (관측 없음 — 대체값)`,
      scenarioId: scenario.id,
      desc: 'Open-Meteo 응답에 시간별 값이 없어 현재 관측을 쓸 수 없습니다',
    });
  }
  const cur = parsed.current;
  if (scenario.kind === 'current') {
    return makeReading({
      tempC: cur.temperature,
      feelsC: cur.apparent,
      precipProb: cur.precipProb ?? 0,
      windMs: cur.windSpeed,
      code: cur.weatherCode,
      mode,
      isPreset: false,
      observedAt: cur.time,
      timeLabel: '지금',
      scenarioId: scenario.id,
      desc: scenario.desc,
    });
  }
  // hourly: 오늘/내일 특정 시각
  const hourly = parsed.hourly ?? { time: [] };
  const first = parseLocalTime(hourly.time[0]);
  let targetKey = null;
  if (first) {
    const [y, m, d] = first.date.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d + (scenario.dayOffset ?? 0)));
    const date = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
    targetKey = `${date}T${String(scenario.hour).padStart(2, '0')}:00`;
  }
  let idx = targetKey ? hourly.time.indexOf(targetKey) : -1;
  if (idx < 0 && hourly.time.length > 0) {
    const curP = parseLocalTime(cur.time);
    if (curP && targetKey) {
      const target = `${targetKey}`;
      // 가장 가까운 시각으로 대체
      idx = hourly.time.findIndex((t) => t >= target);
      if (idx < 0) idx = hourly.time.length - 1;
    } else {
      idx = 0;
    }
  }
  const pick = (arr, fallback) => (idx >= 0 && Number.isFinite(arr?.[idx]) ? arr[idx] : fallback);
  const at = idx >= 0 ? hourly.time[idx] : cur.time;
  return makeReading({
    tempC: pick(hourly.temperature, cur.temperature),
    feelsC: pick(hourly.apparent, cur.apparent),
    precipProb: pick(hourly.precipProb, cur.precipProb ?? 0),
    windMs: pick(hourly.windSpeed, cur.windSpeed),
    code: pick(hourly.weatherCode, cur.weatherCode),
    mode,
    isPreset: false,
    observedAt: at,
    timeLabel: `${scenario.label}${at ? ` (${at.replace('T', ' ').slice(5, 16)})` : ''}`,
    scenarioId: scenario.id,
    desc: scenario.desc,
  });
}

/** 하나의 지역 응답(내장 스냅샷 또는 라이브 응답)에서 모든 시나리오의 관측값을 만든다. */
export function readingsForRegion(parsed, { mode = 'live' } = {}) {
  const out = {};
  for (const s of SCENARIOS) out[s.id] = readingFromParsed(parsed, s.id, { mode });
  return out;
}

/**
 * 기상 관측값 → 야외 적합도 분류.
 *   severe(✗ 보류) : 비·눈(강수확률 ≥ 50% 또는 비·눈 코드) · 한파(체감 ≤ −5°C) · 폭염(체감 ≥ 33°C) · 강풍(풍속 ≥ 9m/s)
 *   caution(△ 주의): 추위(체감 ≤ 2°C) · 더위(체감 ≥ 28°C) · 바람(풍속 ≥ 6m/s)
 *   good(◎ 지금 고!) : 위 어느 것도 아님 (체감 2~28°C, 강수 가능성 낮음, 풍속 < 6m/s)
 */
export const WEATHER_THRESHOLDS = {
  precipProb: 50,
  feelsCold: -5,
  feelsChilly: 2,
  feelsHot: 33,
  feelsWarm: 28,
  windStrong: 9,
  windBreezy: 6,
};

export function classifyWeather(reading) {
  const r = reading ?? {};
  const t = WEATHER_THRESHOLDS;
  const severe = [];
  const caution = [];
  const feels = Number(r.feelsC);
  const precip = Number(r.precipProb);
  const wind = Number(r.windMs);
  const precipCode = isPrecipCode(r.code);
  if (precip >= t.precipProb || precipCode) {
    severe.push({
      key: 'precip',
      label: '비·눈',
      detail: `비·눈 (${precipCode ? conditionForCode(r.code).label : ''}${precipCode && Number.isFinite(precip) ? ' · ' : ''}${Number.isFinite(precip) ? `강수확률 ${precip}%` : ''})`,
    });
  } else if (precip >= 30) {
    caution.push({ key: 'precip-chance', label: '강수 가능성', detail: `강수 가능성 (${precip}%)` });
  }
  if (Number.isFinite(feels)) {
    if (feels <= t.feelsCold) severe.push({ key: 'cold', label: '한파', detail: `한파 (체감 ${feels.toFixed(1)}°C)` });
    else if (feels <= t.feelsChilly) caution.push({ key: 'chilly', label: '추위', detail: `추위 (체감 ${feels.toFixed(1)}°C)` });
    if (feels >= t.feelsHot) severe.push({ key: 'hot', label: '폭염', detail: `폭염 (체감 ${feels.toFixed(1)}°C)` });
    else if (feels >= t.feelsWarm) caution.push({ key: 'warm', label: '더위', detail: `더위 (체감 ${feels.toFixed(1)}°C)` });
  }
  if (Number.isFinite(wind)) {
    if (wind >= t.windStrong) severe.push({ key: 'wind', label: '강풍', detail: `강풍 (풍속 ${wind.toFixed(1)}m/s)` });
    else if (wind >= t.windBreezy) caution.push({ key: 'breezy', label: '바람', detail: `바람 (풍속 ${wind.toFixed(1)}m/s)` });
  }
  const level = severe.length ? 'hold' : caution.length ? 'caution' : 'good';
  const reasons = [...severe, ...caution].map((f) => f.detail);
  const calm = `체감 ${Number.isFinite(feels) ? feels.toFixed(1) : '-'}°C · 강수확률 ${Number.isFinite(precip) ? precip : '-'}% · 풍속 ${
    Number.isFinite(wind) ? wind.toFixed(1) : '-'
  }m/s — 보류·주의 신호 없음`;
  return {
    level, // 'good' | 'caution' | 'hold'
    severe,
    caution,
    reasons,
    summary: reasons.length ? reasons.join(' · ') : calm,
    headline: reasons.length ? reasons[0] : `${conditionForCode(r.code).label} · 체감 ${Number.isFinite(feels) ? feels.toFixed(1) : '-'}°C`,
  };
}

export const VERDICT = {
  GO: { kind: 'go', code: '◎', text: '지금 고!(◎)', short: '지금 고!' },
  CAUTION: { kind: 'caution', code: '△', text: '주의(△)', short: '주의' },
  HOLD: { kind: 'hold', code: '✗', text: '보류(✗)', short: '보류' },
};

/** 장소 속성(실내/야외/혼합) × 날씨 분류 → 판정. */
export function verdictForEnv(env, weatherClass) {
  const wc = weatherClass ?? { level: 'good', reasons: [] };
  if (env === 'indoor') {
    return { ...VERDICT.GO, reason: '실내 · 날씨 무관', envAffected: false };
  }
  if (env === 'outdoor') {
    if (wc.level === 'hold') {
      return { ...VERDICT.HOLD, reason: `야외 · ${wc.reasons.join(' · ')}`, envAffected: true };
    }
    if (wc.level === 'caution') {
      return { ...VERDICT.CAUTION, reason: `야외 · ${wc.reasons.join(' · ')}`, envAffected: true };
    }
    return { ...VERDICT.GO, reason: '야외 · 지금 나들이 좋은 날씨', envAffected: true };
  }
  // mixed — 실내·실외가 섞여 있어 날씨가 나쁘면 절반만 가능
  if (wc.level === 'good') {
    return { ...VERDICT.GO, reason: '실내·실외 혼합 · 날씨 좋음', envAffected: true };
  }
  return { ...VERDICT.CAUTION, reason: `실내·실외 혼합 · ${wc.reasons.join(' · ')}`, envAffected: true };
}

/** 'YYYY-MM-DDTHH:MM' → '2027-01-02 07:45' (지역 시간 그대로). */
export function formatLocalStamp(timeStr) {
  if (typeof timeStr !== 'string') return '-';
  return timeStr.replace('T', ' ').slice(0, 16);
}

/** ISO 시각 → KST 'YYYY-MM-DD HH:MM:SS' 표시. */
export function formatKstStamp(iso) {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  const parts = new Intl.DateTimeFormat('ko-KR', {
    timeZone: WEATHER_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(d);
  const get = (type) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}:${get('second')}`;
}

export default {
  OPEN_METEO_ENDPOINT,
  REGIONS,
  SCENARIOS,
  buildForecastUrl,
  parseOpenMeteoResponse,
  readingFromParsed,
  readingsForRegion,
  classifyWeather,
  verdictForEnv,
};
