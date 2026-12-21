#!/usr/bin/env node
// GenRank.com API v2 → src/data/genrank-snapshot.json 갱신 스크립트
//
// 사용법:
//   1) https://www.genrank.com/api-key 에서 무료 키 발급 (grk_...)
//   2) 프로젝트 루트에 .env 파일로 GENRANK_API_KEY=grk_... 또는 셸 환경변수로 지정
//   3) npm run fetch:genrank            (최신 주간 순위)
//      npm run fetch:genrank -- --week=2026-12-20   (특정 주)
//
// 안전장치:
//   - 키는 화면·저장소·로그에 출력하지 않는다. (.env 는 .gitignore)
//   - 응답을 전부 받은 뒤에만 스냅샷을 덮어쓴다. (실패 시 기존 파일 유지)
//   - 기본 응답 간격 6.5초: 공개 API 한도(분당 10건) 이하로 호출한다.

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const snapshotPath = join(root, 'src/data/genrank-snapshot.json');
const envPath = join(root, '.env');

// 관광·나들이 코스에 쓰는 6개 카테고리 (GenRank 카테고리 key)
const CATEGORIES = [
  { key: 'places-travel-attractions', name: '관광 명소', group: '장소 및 위치' },
  { key: 'places-travel-mountains', name: '산 및 등산로', group: '장소 및 위치' },
  { key: 'places-travel-parks', name: '국립공원', group: '장소 및 위치' },
  { key: 'services-restaurant-brands', name: '외식 프랜차이즈', group: '서비스' },
  { key: 'activities-social', name: '사교 활동', group: '활동 및 실천' },
  { key: 'events-cultural', name: '문화 이벤트', group: '이벤트 및 경험' },
];

function loadEnvFile() {
  if (!existsSync(envPath)) return;
  for (const line of readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    const value = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
    if (!(key in process.env)) process.env[key] = value;
  }
}

function parseArgs(argv) {
  const args = { week: null, limit: 5, delayMs: 6500 };
  for (const arg of argv) {
    if (arg.startsWith('--week=')) args.week = arg.slice(7);
    else if (arg.startsWith('--limit=')) args.limit = Number(arg.slice(8));
    else if (arg.startsWith('--delay=')) args.delayMs = Number(arg.slice(8));
  }
  return args;
}

/** Sunday(YYYY-MM-DD)이 속한 GenRank 주차 라벨. 예: 2026-12-20 → "2026-52" */
export function measureWeekLabel(weekStartStr) {
  const start = new Date(`${weekStartStr}T00:00:00Z`);
  const year = start.getUTCFullYear();
  const end = new Date(start.getTime() + 6 * 864e5);
  const jan1Next = new Date(Date.UTC(year + 1, 0, 1));
  if (end >= jan1Next) return `${year + 1}-01`;
  const jan1 = new Date(Date.UTC(year, 0, 1));
  const week1 = new Date(jan1.getTime() - jan1.getUTCDay() * 864e5);
  const week = Math.round((start.getTime() - week1.getTime()) / (7 * 864e5)) + 1;
  return `${year}-${String(week).padStart(2, '0')}`;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function fetchRankings({ base, key, categoryKey, week, limit, fetchImpl }) {
  const url = new URL(`${base}/api/v2/categories/${categoryKey}/rankings`);
  url.searchParams.set('language', 'ko');
  url.searchParams.set('limit', String(limit));
  if (week) url.searchParams.set('week', week);

  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const res = await fetchImpl(url, {
      headers: {
        Authorization: `Bearer ${key}`,
        Accept: 'application/json',
        'User-Agent': 'galmanhande-fetch/0.1 (+https://github.com/et993382-droid/galmanhande)',
      },
    });
    if (res.status === 429 && attempt < 3) {
      const retryAfter = Number(res.headers.get('retry-after')) || 15;
      console.warn(`  · 429 한도 초과 — ${retryAfter}초 뒤 재시도 (${attempt}/3)`);
      await sleep(retryAfter * 1000);
      continue;
    }
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`HTTP ${res.status} (${categoryKey}) ${body.slice(0, 200)}`);
    }
    return res.json();
  }
  throw new Error(`재시도 초과 (${categoryKey})`);
}

async function main() {
  loadEnvFile();
  const args = parseArgs(process.argv.slice(2));
  const key = process.env.GENRANK_API_KEY?.trim();
  const base = (process.env.GENRANK_API_BASE?.trim() || 'https://www.genrank.com').replace(/\/$/, '');

  if (!key) {
    console.error('✗ GENRANK_API_KEY 가 없습니다.');
    console.error('  1) https://www.genrank.com/api-key 에서 무료 키를 발급받으세요 (grk_...).');
    console.error('  2) 프로젝트 루트 .env 파일에 GENRANK_API_KEY=grk_... 를 넣거나 셸 환경변수로 지정하세요.');
    console.error('  지금 저장된 스냅샷(src/data/genrank-snapshot.json)은 그대로 유지됩니다.');
    process.exit(1);
  }
  if (!key.startsWith('grk_')) {
    console.error('✗ GENRANK_API_KEY 형식이 올바르지 않습니다. (grk_ 로 시작해야 합니다)');
    process.exit(1);
  }

  const existing = existsSync(snapshotPath)
    ? JSON.parse(readFileSync(snapshotPath, 'utf8'))
    : { meta: {}, categories: [] };

  const results = [];
  let weekStart = null;
  let previousWeek = null;
  let methodologyVersion = null;

  console.log(`GenRank API 로 ${CATEGORIES.length}개 카테고리 순위를 받아옵니다 (${base})…`);
  for (let i = 0; i < CATEGORIES.length; i += 1) {
    const cat = CATEGORIES[i];
    const data = await fetchRankings({
      base,
      key,
      categoryKey: cat.key,
      week: args.week,
      limit: args.limit,
      fetchImpl: fetch,
    });
    const rankings = (data.rankings ?? [])
      .map((r) => ({
        rank: r.rank,
        name: r.name,
        id: r.id,
        slug: r.slug,
        score: r.score,
        previousRank: r.previous_rank ?? null,
      }))
      .sort((a, b) => a.rank - b.rank);
    if (rankings.length === 0) throw new Error(`(${cat.key}) 순위가 비어 있습니다`);
    results.push({
      key: cat.key,
      name: data.category?.name_ko || cat.name,
      group: cat.group,
      rankings,
    });
    weekStart = weekStart ?? data.week_start ?? null;
    previousWeek = previousWeek ?? data.previous_week ?? null;
    methodologyVersion = methodologyVersion ?? data.methodology_version ?? null;
    console.log(`  · ${cat.name}: ${rankings.map((r) => `${r.rank}위 ${r.name}`).join(', ')}`);
    if (i < CATEGORIES.length - 1 && args.delayMs > 0) await sleep(args.delayMs);
  }

  const measuredWeek = weekStart ? measureWeekLabel(weekStart) : existing.meta?.measuredWeek ?? null;
  const snapshot = {
    meta: {
      source: 'GenRank.com',
      sourceUrl: 'https://www.genrank.com/ko-kr/contest',
      measuredWeek,
      weekStart,
      previousWeek,
      collectionMethod: 'api',
      apiConnected: true,
      methodologyVersion,
      collectedAt: new Date().toISOString().slice(0, 10),
      dataNote:
        'GenRank.com 공개 API v2(/categories/{key}/rankings?language=ko)로 받은 주간 순위입니다. 순위·점수·이전 순위는 API 응답 값입니다.',
      estimateNote:
        '장소 좌표(근사치), 프랜차이즈·활동의 인근 지점 위치, 이동시간, 동선 현실성 점수, 동행별 가중치는 앱의 예시·추정 데이터입니다. AI별 응답 분할은 이 스냅샷에 포함되지 않습니다.',
    },
    categories: results,
  };

  writeFileSync(snapshotPath, `${JSON.stringify(snapshot, null, 2)}\n`);
  console.log(`\n✓ src/data/genrank-snapshot.json 갱신 완료 — 측정 주 ${measuredWeek} (주 시작 ${weekStart ?? '-'})`);
}

main().catch((err) => {
  console.error(`\n✗ 순위를 받아오지 못했습니다: ${err.message}`);
  console.error('  스냅샷은 변경하지 않았습니다.');
  process.exit(1);
});
