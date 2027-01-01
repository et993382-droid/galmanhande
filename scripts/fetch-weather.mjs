#!/usr/bin/env node
// 갈만한데 v8 — Open-Meteo 실시간 기상 스냅샷 수집
//
// API 키 없이 누구나 호출할 수 있는 Open-Meteo 예보 API에서
// 6개 지역(서울·부산·강릉·제주·경주·전주)의 현재·시간별·일별 값을 받아
// src/data/weather-snapshot.json 에 저장한다.
// 이 스냅샷은 ① SSG 첫 HTML의 정적 판독 ② 브라우저 라이브 호출 실패 시 폴백에 쓰인다.
//
// 사용: npm run fetch:weather   (또는 node scripts/fetch-weather.mjs)

import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  OPEN_METEO_ENDPOINT,
  REGIONS,
  WEATHER_TIMEZONE,
  buildForecastUrl,
  parseOpenMeteoResponse,
} from '../src/lib/weather.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outFile = join(root, 'src/data/weather-snapshot.json');

function trimResponse(raw) {
  return {
    latitude: raw.latitude,
    longitude: raw.longitude,
    timezone: raw.timezone,
    utc_offset_seconds: raw.utc_offset_seconds,
    current_units: raw.current_units,
    current: raw.current,
    hourly_units: raw.hourly_units,
    hourly: raw.hourly,
    daily_units: raw.daily_units,
    daily: raw.daily,
  };
}

async function fetchRegion(region) {
  const url = buildForecastUrl({ lat: region.lat, lng: region.lng });
  let lastErr = null;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': 'galmanhande-weather-snapshot/1.0 (https://et993382-droid.github.io/galmanhande/)' },
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      const parsed = parseOpenMeteoResponse(json);
      if (!parsed || !parsed.current?.time) throw new Error('응답 형식이 예상과 다릅니다');
      return { region, url, raw: json, parsed };
    } catch (err) {
      lastErr = err;
      await new Promise((r) => setTimeout(r, 1200 * attempt));
    }
  }
  throw new Error(`${region.id} Open-Meteo 호출 실패: ${lastErr?.message ?? lastErr}`);
}

async function main() {
  const fetchedAt = new Date();
  const results = [];
  for (const region of REGIONS) {
    process.stdout.write(`[fetch-weather] ${region.name}(${region.lat}, ${region.lng}) 호출… `);
    const r = await fetchRegion(region);
    results.push(r);
    console.log(`현재 ${r.parsed.current.time} · ${r.parsed.current.temperature}°C (체감 ${r.parsed.current.apparent}°C) · 코드 ${r.parsed.current.weatherCode}`);
  }
  const payload = {
    meta: {
      source: 'Open-Meteo',
      sourceUrl: 'https://open-meteo.com/',
      endpoint: OPEN_METEO_ENDPOINT,
      license: 'CC BY 4.0 (Open-Meteo)',
      timezone: WEATHER_TIMEZONE,
      windSpeedUnit: 'm/s',
      fetchedAt: fetchedAt.toISOString(),
      fetchedAtUnix: Math.floor(fetchedAt.getTime() / 1000),
      queryParams:
        'current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m,relative_humidity_2m,precipitation,cloud_cover · hourly=temperature_2m,apparent_temperature,precipitation_probability,weather_code,wind_speed_10m · daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max,weather_code,sunrise,sunset · timezone=Asia/Seoul · forecast_days=3 · wind_speed_unit=ms',
      apiKey: 'none (Open-Meteo 무료 API는 키가 필요 없고 CORS를 허용합니다)',
      note:
        '이 파일은 빌드 시점에 Open-Meteo 예보 API에서 실제로 받은 응답입니다. 화면의 지금 실시간·오늘 밤·내일 판독은 브라우저가 Open-Meteo를 직접 다시 호출해 갱신하고, 호출 실패 시 이 스냅샷으로 계속합니다. 한파·비·눈·맑음은 실측이 아닌 가상 시나리오입니다.',
    },
    regions: Object.fromEntries(
      results.map(({ region, url, raw, parsed }) => [
        region.id,
        {
          id: region.id,
          name: region.name,
          full: region.full,
          lat: region.lat,
          lng: region.lng,
          requestUrl: url,
          responseLatitude: raw.latitude,
          responseLongitude: raw.longitude,
          elevation: raw.elevation,
          current: parsed.current,
          hourly: parsed.hourly,
          daily: parsed.daily,
          raw: {
            ...trimResponse(raw),
          },
        },
      ]),
    ),
  };
  writeFileSync(outFile, `${JSON.stringify(payload, null, 2)}\n`);
  console.log(`[fetch-weather] 저장 완료 — ${outFile} (${REGIONS.length}개 지역 · fetchedAt ${payload.meta.fetchedAt})`);
}

main().catch((err) => {
  console.error('[fetch-weather] 실패:', err.message);
  process.exit(1);
});
