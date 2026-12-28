#!/usr/bin/env node
// GenRank.com API v2 → src/data/genrank-snapshot.json 갱신 스크립트
//
// 사용법:
//   1) https://www.genrank.com/api-key 에서 무료 키 발급 (grk_...)
//      (공모전 개발 트랙 등록 계정은 한도가 분당 30건 · 하루 1,000건 · 한 달 10,000건으로 올라갑니다)
//   2) 프로젝트 루트에 .env 파일로 GENRANK_API_KEY=grk_... 또는 셸 환경변수로 지정
//   3) npm run fetch:genrank                      (최신 주간 순위)
//      npm run fetch:genrank -- --week=2026-12-20 (특정 주 — 주 시작 일요일)
//      npm run fetch:genrank -- --dry-run         (파일은 쓰지 않고 변경 요약만)
//
// 안전장치:
//   - 키는 화면·저장소·로그에 출력하지 않는다. (.env 는 .gitignore)
//   - 응답을 전부 받고 검증을 통과한 뒤에만 스냅샷을 덮어쓴다. (실패 시 기존 파일 유지, 임시 파일에 쓴 뒤 rename)
//   - 기본 응답 간격 6.5초: 사이트에서 발급한 키 한도(분당 10건) 이하로 호출한다.
//   - 브라우저는 GenRank.com API를 직접 부를 수 없다(CORS 없음). 이 스크립트는 Node(서버 측)에서만 돈다.

import { readFileSync, writeFileSync, existsSync, renameSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  GENRANK_CATEGORIES,
  GENRANK_ORIGIN,
  GENRANK_API_PREFIX,
  GENRANK_LANGUAGE,
  GENRANK_RANKING_LIMIT,
  buildSnapshotFromRankings,
  measureWeekLabel,
  validateSnapshot,
  indexRankings,
  normalizePlaceId,
  catalogRefsByCategory,
  sourceInfo,
} from '../src/lib/genrank.js';

export { measureWeekLabel };

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const snapshotPath = join(root, 'src/data/genrank-snapshot.json');
const catalogPath = join(root, 'src/data/catalog.json');
const envPath = join(root, '.env');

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
  const args = { week: null, limit: GENRANK_RANKING_LIMIT, delayMs: 6500, dryRun: false };
  for (const arg of argv) {
    if (arg.startsWith('--week=')) args.week = arg.slice(7);
    else if (arg.startsWith('--limit=')) args.limit = Math.min(GENRANK_RANKING_LIMIT, Number(arg.slice(8)) || GENRANK_RANKING_LIMIT);
    else if (arg.startsWith('--delay=')) args.delayMs = Math.max(0, Number(arg.slice(8)) || 0);
    else if (arg === '--dry-run') args.dryRun = true;
  }
  return args;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function fetchRankings({ base, key, categoryKey, week, limit, fetchImpl }) {
  const url = new URL(`${base}${GENRANK_API_PREFIX}/categories/${encodeURIComponent(categoryKey)}/rankings`);
  url.searchParams.set('language', GENRANK_LANGUAGE);
  url.searchParams.set('limit', String(limit));
  if (week) url.searchParams.set('week', week);

  for (let attempt = 1; attempt <= 3; attempt += 1) {
    let res;
    try {
      res = await fetchImpl(url, {
        headers: {
          Authorization: `Bearer ${key}`,
          Accept: 'application/json',
          'User-Agent': 'galmanhande-fetch/0.2 (+https://github.com/et993382-droid/galmanhande)',
        },
        signal: AbortSignal.timeout(20000),
      });
    } catch (err) {
      if (attempt < 3) {
        console.warn(`  · 네트워크 오류 (${err?.name ?? 'Error'}) — 3초 뒤 재시도 (${attempt}/3)`);
        await sleep(3000);
        continue;
      }
      throw new Error(`네트워크 오류 (${categoryKey}): ${err?.message ?? err}`);
    }

    if ((res.status === 429 || res.status === 503) && attempt < 3) {
      const body = await res.json().catch(() => null);
      const retryAfter = Number(res.headers.get('retry-after')) || Number(body?.retry_after_seconds) || 15;
      if (retryAfter > 120) {
        // 하루/한 달 한도 소진 등 — 기다리는 대신 이유를 알리고 중단한다.
        throw new Error(
          `HTTP ${res.status} ${body?.code ?? ''} — ${retryAfter}초 뒤에나 다시 요청할 수 있습니다. ${body?.error ?? ''}`.trim(),
        );
      }
      console.warn(`  · ${res.status} ${body?.code ?? ''} — ${retryAfter}초 뒤 재시도 (${attempt}/3)`);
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

/** 두 스냅샷을 placeId 기준으로 비교해 순위 변동·신규·이탈을 요약한다. */
export function diffSnapshots(prev, next) {
  const summary = { moved: [], entered: [], dropped: [], categoryChanges: [] };
  if (!prev?.categories?.length) return summary;
  for (const nextCat of next.categories ?? []) {
    const prevCat = prev.categories.find((c) => c.key === nextCat.key);
    if (!prevCat) continue;
    const prevRows = new Map();
    for (const r of prevCat.rankings ?? []) {
      const id = normalizePlaceId(r.slug) || normalizePlaceId(r.id);
      if (id) prevRows.set(id, r);
    }
    const nextIds = new Set();
    for (const r of nextCat.rankings ?? []) {
      const id = normalizePlaceId(r.slug) || normalizePlaceId(r.id);
      if (!id) continue;
      nextIds.add(id);
      const before = prevRows.get(id);
      if (!before) {
        summary.entered.push({ categoryKey: nextCat.key, name: r.name, rank: r.rank });
      } else if (before.rank !== r.rank) {
        summary.moved.push({ categoryKey: nextCat.key, name: r.name, from: before.rank, to: r.rank });
      }
    }
    for (const [id, r] of prevRows) {
      if (!nextIds.has(id)) summary.dropped.push({ categoryKey: nextCat.key, name: r.name, from: r.rank });
    }
    summary.categoryChanges.push({ categoryKey: nextCat.key, name: nextCat.name, count: nextCat.rankings.length });
  }
  return summary;
}

/** 카탈로그 장소별 배지 변화 (이전 스냅샷 → 새 스냅샷). */
export function diffCatalogBadges(prev, next, catalog) {
  const before = indexRankings(prev).index;
  const after = indexRankings(next).index;
  const changes = [];
  for (const [placeKey, place] of Object.entries(catalog?.places ?? {})) {
    for (const ref of place?.genrank ?? []) {
      const placeId = normalizePlaceId(ref?.placeId);
      if (!ref?.categoryKey || !placeId) continue;
      const b = before.get(ref.categoryKey)?.get(placeId) ?? null;
      const a = after.get(ref.categoryKey)?.get(placeId) ?? null;
      if (!a && !b) continue; // 이전과 이번 모두 top 50 밖 — 배지 변동 없음
      if (!a) {
        changes.push({ placeKey, place: place.name, categoryKey: ref.categoryKey, before: b?.rank ?? null, after: null, kind: 'dropped' });
      } else if (!b) {
        changes.push({ placeKey, place: place.name, categoryKey: ref.categoryKey, before: null, after: a.rank, kind: 'entered' });
      } else if (a.rank !== b.rank) {
        changes.push({ placeKey, place: place.name, categoryKey: ref.categoryKey, before: b.rank, after: a.rank, kind: 'moved' });
      }
    }
  }
  return changes;
}

function printSummary(prev, next, catalog, args) {
  const src = sourceInfo(next);
  console.log(`\n출처: ${src.label} · 측정 주 ${next.meta.measuredWeek ?? '-'} (주 시작 ${next.meta.weekStart ?? '-'}) · 방법론 ${next.meta.methodologyVersion ?? '-'}`);
  for (const c of next.categories) {
    const top = c.rankings.slice(0, 3).map((r) => `${r.rank}위 ${r.name}`).join(', ');
    console.log(`  · ${c.name}: ${c.rankings.length}개 (${top})`);
  }
  const dup = next.meta?.quality?.duplicatePlaceIds ?? [];
  const miss = next.meta?.quality?.missingPlaceIds ?? [];
  if (dup.length) console.warn(`  ! 중복 장소 ID ${dup.length}건 — 가장 좋은 순위만 유지: ${dup.slice(0, 3).map((d) => `${d.categoryKey}/${d.placeId}`).join(', ')}`);
  if (miss.length) console.warn(`  ! 장소 ID 없는 행 ${miss.length}건 — 연결 불가로 제외: ${miss.slice(0, 3).map((m) => `${m.categoryKey}/${m.name}`).join(', ')}`);

  const diff = diffSnapshots(prev, next);
  const movedCount = diff.moved.length;
  const maxMove = diff.moved.reduce((m, x) => Math.max(m, Math.abs(x.to - x.from)), 0);
  console.log(`\n순위 변동: 이동 ${movedCount}건(최대 ${maxMove}계단) · 신규 진입 ${diff.entered.length} · 순위권 이탈 ${diff.dropped.length}`);
  for (const m of diff.moved.filter((x) => x.from <= 10 || x.to <= 10).slice(0, 12)) {
    console.log(`  · [${m.categoryKey}] ${m.name}: ${m.from}위 → ${m.to}위`);
  }
  for (const e of diff.entered.slice(0, 8)) console.log(`  + [${e.categoryKey}] 신규 ${e.rank}위 ${e.name}`);
  for (const d of diff.dropped.slice(0, 8)) console.log(`  - [${d.categoryKey}] 이탈 ${d.name} (이전 ${d.from}위)`);

  if (catalog) {
    const badgeChanges = diffCatalogBadges(prev, next, catalog);
    if (badgeChanges.length === 0) {
      console.log('\n장소 배지 변동: 없음');
    } else {
      console.log(`\n장소 배지 변동 ${badgeChanges.length}건 (장소 ID로 다시 연결한 결과):`);
      for (const ch of badgeChanges.slice(0, 20)) {
        const label = ch.kind === 'dropped' ? '순위권 밖 → 배지 없음' : `${ch.before}위 → ${ch.after}위`;
        console.log(`  · ${ch.place} [${ch.categoryKey}]: ${label}`);
      }
    }
  }
  if (args?.dryRun) console.log('\n[dry-run] 스냅샷 파일은 쓰지 않았습니다.');
}

async function main() {
  loadEnvFile();
  const args = parseArgs(process.argv.slice(2));
  const key = process.env.GENRANK_API_KEY?.trim();
  const base = (process.env.GENRANK_API_BASE?.trim() || GENRANK_ORIGIN).replace(/\/$/, '');

  if (!key) {
    console.error('[X] GENRANK_API_KEY 가 없습니다.');
    console.error('  1) https://www.genrank.com/api-key 에서 무료 키를 발급받으세요 (grk_...).');
    console.error('  2) 프로젝트 루트 .env 파일에 GENRANK_API_KEY=grk_... 를 넣거나 셸 환경변수로 지정하세요.');
    console.error('  지금 저장된 스냅샷(src/data/genrank-snapshot.json)은 그대로 유지됩니다.');
    process.exit(1);
  }
  if (!key.startsWith('grk_')) {
    console.error('[X] GENRANK_API_KEY 형식이 올바르지 않습니다. (grk_ 로 시작해야 합니다)');
    process.exit(1);
  }

  const existing = existsSync(snapshotPath)
    ? JSON.parse(readFileSync(snapshotPath, 'utf8'))
    : { meta: {}, categories: [] };
  const catalog = existsSync(catalogPath) ? JSON.parse(readFileSync(catalogPath, 'utf8')) : null;

  console.log(`GenRank API v2 로 ${GENRANK_CATEGORIES.length}개 카테고리 순위를 받아옵니다 (${base})…`);
  const responses = [];
  for (let i = 0; i < GENRANK_CATEGORIES.length; i += 1) {
    const cat = GENRANK_CATEGORIES[i];
    const data = await fetchRankings({
      base,
      key,
      categoryKey: cat.key,
      week: args.week,
      limit: args.limit,
      fetchImpl: fetch,
    });
    responses.push({ key: cat.key, name: cat.name, group: cat.group, data });
    const top = (data.rankings ?? []).slice(0, 3).map((r) => `${r.rank}위 ${r.name}`).join(', ');
    console.log(`  · ${cat.name}: ${(data.rankings ?? []).length}개 (${top})`);
    if (i < GENRANK_CATEGORIES.length - 1 && args.delayMs > 0) await sleep(args.delayMs);
  }

  const snapshot = buildSnapshotFromRankings(responses, {
    collectedAtTime: new Date().toISOString(),
    estimateNote: existing.meta?.estimateNote,
  });

  const check = validateSnapshot(snapshot);
  if (!check.ok) {
    console.error('\n[X] 받아온 순위 데이터가 검사를 통과하지 못했습니다. 스냅샷은 변경하지 않았습니다.');
    for (const issue of check.issues.slice(0, 10)) console.error(`  - ${issue.code}: ${issue.detail}`);
    process.exit(1);
  }
  // 카탈로그의 참조 ID가 새 순위표의 장소 ID 형식과 어긋나지 않는지 확인(경고만)
  if (catalog) {
    const refs = catalogRefsByCategory(catalog);
    const idx = indexRankings(snapshot).index;
    let missing = 0;
    for (const [categoryKey, places] of refs) {
      for (const placeId of places.keys()) {
        if (!idx.get(categoryKey)?.has(placeId)) missing += 1;
      }
    }
    if (missing > 0) {
      console.warn(`\n참고: 이번 주 순위권(top ${args.limit}) 밖으로 빠진 카탈로그 장소 참조 ${missing}건 — 해당 장소는 배지가 표시되지 않습니다.`);
    }
  }

  printSummary(existing, snapshot, catalog, args);
  if (args.dryRun) return;

  const tmpPath = `${snapshotPath}.tmp`;
  writeFileSync(tmpPath, `${JSON.stringify(snapshot, null, 2)}\n`);
  renameSync(tmpPath, snapshotPath);
  console.log(`\n[OK] src/data/genrank-snapshot.json 갱신 완료 — 측정 주 ${snapshot.meta.measuredWeek} (주 시작 ${snapshot.meta.weekStart ?? '-'})`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((err) => {
    console.error(`\n[X] 순위를 받아오지 못했습니다: ${err.message}`);
    console.error('  스냅샷은 변경하지 않았습니다.');
    process.exit(1);
  });
}
