// GenRank API v2 라이브 프록시 — `npm run dev` / `npm run preview` (로컬)에서만 켜지는 Vite 서버 미들웨어.
//
// 왜 프록시인가:
//   GenRank.com API는 CORS 헤더를 주지 않고, 키를 페이지/번들에 넣으면 공개된다.
//   그래서 브라우저 대신 Vite 개발 서버(Node)가 .env의 GENRANK_API_KEY로 대신 호출한다.
//   정적 배포(GitHub Pages)에는 이 서버가 없으므로 앱은 자동으로 저장된 스냅샷(스냅샷 또는
//   `npm run fetch:genrank`로 API에서 받은 스냅샷)으로 폴백한다.
//
// 엔드포인트:
//   GET /__genrank/status                    → { available, reason, categories }  (키·비밀값 없음)
//   GET /__genrank/rankings/<categoryKey>    → GenRank API /api/v2/categories/{key}/rankings?language=ko&limit=50 원문
//                                              (?fresh=1 로 5분 캐시 건너뛰기)
//
// 안전장치:
//   - 카테고리 key는 허용 목록만 통과 (임의 경로 프록시 금지)
//   - 키는 로그·응답 본문·에러 메시지에 넣지 않는다
//   - 성공 응답만 5분 메모리 캐시 (GenRank 서버 캐시와 같은 창) → 한도 절약

import { readFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import {
  GENRANK_CATEGORIES,
  GENRANK_ORIGIN,
  GENRANK_API_PREFIX,
  GENRANK_LANGUAGE,
  GENRANK_RANKING_LIMIT,
} from '../src/lib/genrank.js';

const CACHE_TTL_MS = 5 * 60 * 1000;
const UPSTREAM_TIMEOUT_MS = 15000;

function sendJson(res, status, body, extraHeaders = {}) {
  const text = JSON.stringify(body);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  for (const [k, v] of Object.entries(extraHeaders)) res.setHeader(k, v);
  res.end(text);
}

/**
 * @param {object} options
 * @param {string} [options.key] GENRANK_API_KEY (없으면 available:false)
 * @param {string} [options.base] API 기본 주소 (테스트용 모의 서버)
 * @param {Function} [options.fetchImpl]
 * @param {number} [options.cacheTtlMs]
 */
export function createGenrankProxyHandler({ key, base = GENRANK_ORIGIN, fetchImpl = fetch, cacheTtlMs = CACHE_TTL_MS, now = () => Date.now() } = {}) {
  const apiKey = typeof key === 'string' ? key.trim() : '';
  const apiBase = String(base || GENRANK_ORIGIN).replace(/\/$/, '');
  const allowed = new Set(GENRANK_CATEGORIES.map((c) => c.key));
  const cache = new Map(); // categoryKey -> { expires, body }

  async function handleStatus(res) {
    const { available, reason } = keyStatus(apiKey);
    sendJson(res, 200, {
      available,
      reason,
      apiVersion: 'v2',
      language: GENRANK_LANGUAGE,
      categories: GENRANK_CATEGORIES.map((c) => c.key),
    });
  }

  async function handleRankings(res, categoryKey, fresh) {
    if (!allowed.has(categoryKey)) {
      sendJson(res, 404, { error: '허용되지 않은 카테고리입니다', code: 'UNKNOWN_CATEGORY' });
      return;
    }
    let reason = !apiKey ? 'no-key' : !apiKey.startsWith('grk_') ? 'invalid-key-format' : null;
    if (reason) {
      sendJson(res, 503, { error: 'GENRANK_API_KEY 가 설정되지 않았습니다 (.env)', code: reason === 'no-key' ? 'NO_KEY' : 'INVALID_KEY_FORMAT' });
      return;
    }
    const cached = cache.get(categoryKey);
    if (!fresh && cached && cached.expires > now()) {
      sendJson(res, 200, cached.body, { 'X-GenRank-Proxy-Cache': 'HIT' });
      return;
    }

    const url = new URL(`${apiBase}${GENRANK_API_PREFIX}/categories/${encodeURIComponent(categoryKey)}/rankings`);
    url.searchParams.set('language', GENRANK_LANGUAGE);
    url.searchParams.set('limit', String(GENRANK_RANKING_LIMIT));
    let upstream;
    try {
      upstream = await fetchImpl(url, {
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: 'application/json',
          'User-Agent': 'galmanhande-dev-proxy/0.2 (+https://github.com/et993382-droid/galmanhande)',
        },
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      });
    } catch (err) {
      sendJson(res, 502, { error: `GenRank API에 닿지 못했습니다 (${err?.name ?? 'Error'})`, code: 'UPSTREAM_UNREACHABLE' });
      return;
    }

    const text = await upstream.text().catch(() => '');
    let body = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = null;
    }
    if (!upstream.ok || !body) {
      const headers = {};
      const retryAfter = upstream.headers?.get?.('retry-after');
      if (retryAfter) headers['Retry-After'] = retryAfter;
      sendJson(
        res,
        upstream.status || 502,
        { error: body?.error || `GenRank API 오류 (HTTP ${upstream.status})`, code: body?.code || 'UPSTREAM_ERROR' },
        headers,
      );
      return;
    }
    cache.set(categoryKey, { expires: now() + cacheTtlMs, body });
    sendJson(res, 200, body, { 'X-GenRank-Proxy-Cache': 'MISS' });
  }

  return async function genrankProxyMiddleware(req, res, next) {
    if (!req?.url || (req.method && req.method !== 'GET' && req.method !== 'HEAD')) return next?.();
    const idx = req.url.indexOf('/__genrank/');
    if (idx === -1) return next?.();
    const parsed = new URL(req.url, 'http://localhost');
    const sub = parsed.pathname.slice(idx + '/__genrank/'.length);

    try {
      if (sub === 'status' || sub === 'status/') {
        await handleStatus(res);
        return;
      }
      const m = /^rankings\/([^/]+)\/?$/.exec(sub);
      if (m) {
        const categoryKey = decodeURIComponent(m[1]);
        await handleRankings(res, categoryKey, parsed.searchParams.get('fresh') === '1');
        return;
      }
      sendJson(res, 404, { error: '알 수 없는 경로입니다', code: 'NOT_FOUND' });
    } catch (err) {
      sendJson(res, 500, { error: '프록시 내부 오류', code: 'PROXY_ERROR' });
    }
  };
}

/** 키 상태만 판단한다 (키 값은 절대 돌려주지 않는다). */
export function keyStatus(key) {
  const apiKey = typeof key === 'string' ? key.trim() : '';
  if (!apiKey) return { available: false, reason: 'no-key' };
  if (!apiKey.startsWith('grk_')) return { available: false, reason: 'invalid-key-format' };
  return { available: true, reason: null };
}

/** Vite 플러그인: dev 서버와 preview 서버에 라이브 프록시를 붙인다. (build에는 아무 영향 없음) */
export function genrankLivePlugin(env = {}, { serve = true } = {}) {
  const key = env.GENRANK_API_KEY ?? process.env.GENRANK_API_KEY ?? '';
  const base = env.GENRANK_API_BASE ?? process.env.GENRANK_API_BASE ?? GENRANK_ORIGIN;
  const makeHandler = () => createGenrankProxyHandler({ key, base });
  const status = keyStatus(key);
  const hintScript = `<script>window.__GENRANK_LIVE_PROXY__=${JSON.stringify({
    available: status.available,
    reason: status.reason,
    apiVersion: 'v2',
  })};</script>`;
  return {
    name: 'genrank-live-proxy',
    configureServer(server) {
      server.middlewares.use(makeHandler());
    },
    configurePreviewServer(server) {
      // preview는 docs/index.html을 그대로 내보내므로, 응답 HTML의 </head> 앞에 프록시 힌트를 심는다.
      server.middlewares.use((req, res, next) => {
        const url = (req.url || '/').split('?')[0];
        if (req.method === 'GET' && (url === '/' || url === '/index.html' || url.endsWith('/index.html'))) {
          try {
            const outDir = server.config.build?.outDir || 'docs';
            const file = isAbsolute(outDir) ? outDir : join(server.config.root, outDir);
            const html = readFileSync(join(file, 'index.html'), 'utf8');
            if (html.includes('</head>')) {
              res.statusCode = 200;
              res.setHeader('Content-Type', 'text/html; charset=utf-8');
              res.setHeader('Cache-Control', 'no-store');
              res.end(html.replace('</head>', `${hintScript}</head>`));
              return;
            }
          } catch {
            /* 파일을 못 읽으면 기본 정적 제공으로 넘긴다 */
          }
        }
        next();
      });
      server.middlewares.use(makeHandler());
    },
    // dev/preview로 서빙할 때만 HTML에 프록시 힌트를 심는다.
    // 정적 빌드(docs/)에는 심지 않으므로, GitHub Pages에서는 /__genrank 요청 자체를 하지 않는다(콘솔 404 없음).
    transformIndexHtml: {
      order: 'pre',
      handler(html) {
        if (!serve) return html;
        const hint = JSON.stringify({ available: status.available, reason: status.reason, apiVersion: 'v2' });
        return {
          html,
          tags: [
            {
              tag: 'script',
              children: `window.__GENRANK_LIVE_PROXY__=${hint};`,
              injectTo: 'head-prepend',
            },
          ],
        };
      },
    },
  };
}
