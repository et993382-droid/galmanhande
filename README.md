# 갈만한데 — 「과대평가 경보 vs 숨은 찐」 팩트 판독기 (v7)

**토요일 아침 9시, 나서기 전 — AI 1위와 숨은 찐, 10초 판독.** GenRank.com 주간 순위의 **`rank`·`score`·`previousRank`** 세 값만으로, 이번 주 상위 10위에서 가장 많이 내려앉은 한 곳(과대평가 경보)과 50곳 전체에서 가장 많이 오른 한 곳(숨은 찐)을 한 장의 판독 카드로 가려냅니다.

- **배포 URL**: <https://et993382-droid.github.io/galmanhande/> (PR 생성까지만 — `main` 머지·배포는 하지 않음)
- **브랜치**: `feat/v7-fact-checker` (base `main` `53c26f120c40377650548d05b6edba414f28ebe4`)
- **쓴 GenRank.com API v2 경로**: `GET https://www.genrank.com/api/v2/categories/{categoryKey}/rankings?language=ko&limit=50`
  - categoryKey 5개: `places-travel-attractions` · `places-shopping` · `places-cultural` · `places-entertainment` · `events-cultural`
- **측정 주**: 2026-53 (2026-12-27 ~, 이전 주 2026-12-20, 방법론 7.3) · 표본 5개 카테고리 × 50곳 = 250행

| 모바일 첫 화면 390×844 | 모바일 1탭 전환·저장 390×844 | 모바일 판독 노트·공식 390×844 | 데스크톱 1280×800 |
| --- | --- | --- | --- |
| ![모바일 v7 홈](./docs/screenshots/mobile-v7-home.png) | ![모바일 v7 전환](./docs/screenshots/mobile-v7-switch.png) | ![모바일 v7 노트](./docs/screenshots/mobile-v7-notes.png) | ![데스크톱 v7 홈](./docs/screenshots/desktop-v7-home.png) |

```bash
npm install
GENRANK_API_KEY=... npm run fetch:genrank   # (선택) GenRank API v2로 스냅샷 갱신 — 키는 .env에만, 저장소·화면에 넣지 않음
npm run build && npm test                   # SSG 61페이지 + feed.xml + 주간 .ics → docs/ · 전수 검증
```

> GenRank.com 개발·영상 공모전 2027 출품작 (참가 번호 0105). 이전 버전 기록은 아래 [버전 기록](#버전-기록)에 요약했습니다.

---

## 1. 이번 주 판독 결과 — 2026-53 실측 (숫자는 전부 `src/data/genrank-snapshot.json`에서 계산)

| 카테고리 | 과대평가 경보 — 1~10위 중 전주 대비 하락폭 1위 | 숨은 찐 — 50곳 전체 상승폭 1위 | 상승폭 차 |
| --- | --- | --- | --- |
| 관광 명소 | **낙산공원 10위 ▼2** (53.6915점 · 지난주 8위 · 9위 타지마할과 0.3782점 차) | **안목해변 47위 ▲31** (17.9525점 · 지난주 78위 · 46위 고수동굴과 0.3358점 차) | 33계단 |
| 쇼핑 | **명동 2위 ▼1** (95.5231점 · 지난주 1위 · 새 1위 신세계백화점 강남점과 3.3275점 차) | **갤러리아백화점 명품관 (압구정) 20위 ▲26** (37.4847점 · 지난주 46위 · 19위 현대프리미엄아울렛 스페이스원과 1.0795점 차) | 27계단 |
| 박물관·문화 | **리움미술관 9위 ▼2** (52.5095점 · 지난주 7위 · 8위 대영박물관과 0.5343점 차) | **국립현대미술관 43위 ▲46** (12.8039점 · 지난주 89위 · 42위 수원화성과 0.7558점 차) | 48계단 |
| 엔터테인먼트 | **서울대공원 동물원 8위 ▼4** (64.3410점 · 지난주 4위 · 7위 아쿠아플라넷 제주와 1.0613점 차) | **페라리 월드 아부다비 41위 ▲20** (16.6916점 · 지난주 61위 · 40위 부산 클럽디오아시스와 0.7227점 차) | 24계단 |
| 문화 이벤트 | **해운대 빛축제 10위 ▼2** (54.3395점 · 지난주 8위 · 9위 부산불꽃축제와 2.1531점 차) | **여의도 33위 ▲83** (24.0921점 · 지난주 116위 · 32위 서울라이트 광화문과 0.7605점 차) | 85계단 |

### 이 서비스가 아니면 알 수 없던 사실 (카드 아래 ‘이번 주 판독 노트’)

- **이번 주 가장 얇은 점수 차**: 문화 이벤트 **15위 삿포로 눈축제 37.1635점 ↔ 16위 서울시립미술관 본관 37.1607점 = 0.0028점 차(0.01%)** — 지난주 32위였던 서울시립미술관 본관이 16계단 올라 15위와 0.0028점 차까지 붙었다. 관광은 23위 국립현대미술관 서울 ↔ 24위 불국사 **0.0148점 차(0.04%)**, 박물관·문화는 45위 북서울미술관 ↔ 46위 국립민속박물관 어린이박물관 0.0215점 차, 쇼핑은 39위 대구 서문시장 ↔ 40위 신세계백화점 본점 0.0371점 차, 엔터테인먼트는 43위 테르메덴 ↔ 44위 Red Rocks Amphitheatre 0.0393점 차.
- **1·2위 점수 차는 2·3위 차의 몇 배인가**: 문화 이벤트 **28.47배** (1위 화천 산천어축제 111.6783 − 2위 진해군항제 92.2803 = 19.3980점 vs 2·3위 차 0.6814점) · 관광 명소 21.12배 (N서울타워 116.1471 − 서울숲 78.4099 = 37.7372 vs 1.7865) · 박물관·문화 14.55배 (국립중앙박물관 204.5363 − 루브르 102.2470 = 102.2893 vs 7.0290) · 쇼핑 1.18배 · 엔터테인먼트 0.94배.
- **50곳 중 이번 주 순위 변동**: 관광 명소 오른 곳 26 · 내린 곳 18 · 그대로 6 (상위 10위 중 8곳 변동) · 문화 이벤트 24 · 21 · 5 (7곳 변동) 등 카테고리마다 카드에 함께 표시.

## 2. 판독 규칙 — 추정값 0, 모든 숫자가 API 필드에서만

```
① 과대평가 경보 = 1~10위 중 (previousRank − rank)가 가장 작은 곳. 값이 음수(하락)일 때만 도장을 찍는다. 동률이면 더 높은 순위.
② 숨은 찐       = 50곳 전체에서 (previousRank − rank)가 가장 큰 곳. 값이 양수(상승)일 때만 도장을 찍는다. 동률이면 더 높은 최종 순위.
③ 가장 얇은 점수 차 = 이웃한 두 순위의 score 차가 가장 작은 쌍.
④ 1·2위 격차 배수   = (1위 score − 2위 score) ÷ (2위 score − 3위 score).
```

- 쓰는 필드는 GenRank.com API v2 응답의 `rank` · `score` · `previousRank` · `name` · `slug`와 카테고리 메타(`measuredWeek` · `weekStart` · `previousWeek` · `methodologyVersion` · `collectedAt`)뿐입니다. **좌표·도로 거리·이동 시간·가격·적합도 같은 추정값은 판독에 쓰지 않습니다** (v6의 “왕복 38분 손해” 같은 이동 시간 추정 판정은 첫 화면에서 내렸습니다).
- 스냅샷이 바뀌면 같은 식으로 다시 계산합니다 (`src/lib/factcheck.js` `buildFactCheck` · `analyzeCategory`). 하락·상승이 하나도 없는 주에는 도장을 찍지 않고 `no-fall` · `no-rise`로 솔직하게 표시합니다 (`tests/v7-factchecker.test.mjs` 판독 ③).
- `score`는 GenRank.com이 정의한 “순위 뒤의 가중합 점수(unbounded weighted sum)”이며, 화면에는 API 응답 값을 소수 넷째 자리까지 그대로 적습니다(예: 116.1471 · 41.0000).
- **GenRank.com 순위는 AI 6곳의 답변에 이름이 나온 횟수로 매긴 언급 순위입니다. 품질·판매·가격 순위가 아닙니다.** ‘과대평가’는 품질 평가가 아니라 그 주 순위 하락 신호를 가리키는 스탬프 이름이며, 이 문장을 카드 하단에 항상 함께 보여 줍니다.

## 3. v7에서 바뀐 것 — v6(50.2/80) 감점 5곳 정면 대응

| v6 감점 | v7 대응 | 확인 |
| --- | --- | --- |
| **독창성 0.5** — “판정 뒤 화면 상당 부분이 인기 코스 순위표·순위 변동·점수 자료” | 홈 첫 화면에서 지도·코스 비교표·순위표·순위 변동표·영수증·수치 격자를 **완전히 제거**하고, 「과대평가 경보 vs 숨은 찐」 판독 카드 한 장(도장 2개·순위·점수·차이·원문·길찾기/저장/공유)만 둔다. 이전 호 리포트는 서브 경로(`findings/` · `compare/` · `place/`)와 상단 링크로만 이어진다 | `docs/index.html` · `src/v7.js` · `src/v7.css` |
| **데이터의 새 쓰임 4.7** — “38분 손해는 이동시간 추정식이지 GenRank 데이터에서 찾은 새 사실이 아님” | 이동 시간 추정 판정을 내리고, API 필드 `rank`·`score`·`previousRank`만으로 **과대평가 경보·숨은 찐·얇은 점수 차·1·2위 격차 배수·변동 집계**를 계산해 근거(측정 주·공식·원문 링크)와 함께 보여 준다 | 위 1·2번 표 · `tests/v7-factchecker.test.mjs` |
| **사용자와 문제 3.7** — “누가 언제 여는지 모호, 첫 화면 설명·수치 과다, 재방문 이유 약함” | 첫 화면 한 줄 타깃 `토요일 아침 9시, 나서기 전 — AI 1위와 숨은 찐, 10초 판독`. 설명 문단을 한 줄로 줄이고 카테고리 5곳을 **1탭 칩**으로 전환. **판정 저장**(localStorage `galmanhande:v7:saved-facts`)으로 다시 보고, 매주 금요일 알림(.ics)·RSS·측정 주 갱신으로 재방문 | 첫 화면 390×844: 판정 카드 y=302~948, 결론 665~704, 실행 버튼 712~756 (스크린샷 1) |
| **디자인과 만듦새 3.8** — “격자 카드·수치 상자 대시보드, 모바일 근거 부족” | 팩트체크 스탬프 에디토리얼: 크림 `#F4EFE4` 종이 + 딥네이비 `#131A2A` 잉크 + 레드 `#B3261E`(과대평가 경보)·에메랄드 `#0D6A4E`(숨은 찐), Noto Serif KR 900 제호·장소 이름·점수·판정 문장, 실제 도장처럼 살짝 기울인 이중 테두리 배지, 절취선(perforation)으로 나눈 티켓 한 장, 넉넉한 여백. 390×844 모바일 실화면 3장 + 1280×800 데스크톱 1장 캡처를 README 최상단에 임베드 | README 상단 표 · `docs/screenshots/*-v7-*.png` · Playwright 실측(가로 넘침 0, 도장·이름·버튼 잘림 0, 콘솔 에러 0, 404 0) |
| **GenRank.com 연결 8.5** — “장소 옆 원문 링크가 있으나 정식으로 인정된 링크 수 0” · “실제 주간 예약 실행 설정 없음” | 아래 4·5번 참고 — 링크 경로·인코딩·정적 렌더를 고치고, 워크플로의 실제 상태를 README에 그대로 적었다 | 아래 4·5번 |

### 검색 노출·안정성·핵심 기능 유지

- **검색 노출**: SSG **61페이지** (홈 1 + 카테고리 판독 5 + 비교 30 + 장소 24 + 발견 1) 전부 고유 `<title>`·`meta description`·`og:*`·`twitter:*`·`canonical`·`robots` + JSON-LD. 홈은 JS 없이도 5장 판독 카드와 실수치가 첫 HTML에 들어 있다. `docs/sitemap.xml` 61 URL.
- **핵심 기능**: 1탭 카테고리 칩 → 한 장 판정(도장 2개·순위·점수·차이) → 바로 할 일 3종(**숨은 찐 길찾기**(네이버지도 검색) · **판정 저장** · **판정 공유**). 저장은 새로고침 후에도 남고 `다시 보기`·`삭제`가 된다. 카테고리는 URL `?cat=travel|shopping|cultural|entertainment|events`로도 바로 열린다.
- **안정성**: API 키는 서버(`fetch:genrank`·Vite 프록시)에만 있고 정적 산출물·소스·README에 키 형태 문자열 0건. 아래 3종 상태 UI와 폴백.

## 4. GenRank.com ‘정식 링크’ 수정 — 무엇이 문제였고 어떻게 바꿨나

v6 심사 코멘트: *“장소 옆 원문 링크가 있으나 정식으로 인정된 링크 수가 0으로 집계되어 No로 봄.”*

- v6 홈의 장소 링크는 전부 percent-encoding한 `https://www.genrank.com/ko-kr/e/%EB%82%99%EC%82%B0...` 형태였고, 카테고리 링크는 측정 주 에디션(`/ko-kr/w/2026-53/c/...`)뿐이었다. GenRank.com 페이지가 실제로 쓰는 **카테고리 대표 주소 `/ko-kr/c/{categoryKey}`** 는 없었고, 장소 링크도 API `slug`(한글)와 글자 그대로 맞지 않았다.
- v7은 판독 카드의 모든 데이터 옆에 **한글 slug를 그대로 쓴 공식 주소**를 정적 `a href`로 찍는다: 장소 `https://www.genrank.com/ko-kr/e/{slug}` (예: `/ko-kr/e/낙산공원` · `/ko-kr/e/안목해변`) · 카테고리 `https://www.genrank.com/ko-kr/c/{categoryKey}` · 측정 주 에디션 `https://www.genrank.com/ko-kr/w/{measuredWeek}/c/{categoryKey}`. 공백·예약 문자만 escape하고 한글은 그대로 둔다(`iriPathSegment`, 브라우저가 요청 시 인코딩).
- 홈 정적 HTML(`docs/index.html`)에 GenRank.com 링크 **47개**(전부 percent-encoding 없음, `data-gr-link="entity"` 20 · `category` 10 · `edition` 15), 구조화 데이터 JSON-LD `isBasedOn`·`citation`에도 같은 주소 배열. 카테고리 판독 페이지 5장과 장소·비교·발견 페이지에도 데이터 옆 원문 링크가 있다.
- 확인: `grep -o 'href="https://www.genrank.com[^"]*"' docs/index.html | wc -l` → 47 · `grep -c 'genrank.com/ko-kr/e/%' docs/index.html` → 0 · 실제 페이지 `https://www.genrank.com/ko-kr/e/n서울타워` HTTP 200(브라우저 확인, 2027-01-01) · `/ko-kr/w/2026-53/c/places-travel-attractions` “관광 명소 2026-53 에디션” 페이지 확인.
- 출처 표기: 첫 화면 스트립에 `출처: GenRank.com`(측정 주 에디션 링크) + 카드 헤더 `출처: GenRank.com` + 바닥 글, 모든 페이지 푸터에 `출처: GenRank.com` + 측정 주.

## 5. 주간 자동 갱신 — 실제 상태를 숨기지 않습니다

- `genrank-sync-workflow.yml` (저장소 루트) — 매주 **월요일 09:00 KST** `cron: '0 0 * * 1'` + `workflow_dispatch`. `GENRANK_API_KEY` 시크릿이 있으면 `npm run fetch:genrank`(GenRank API v2 → `src/data/genrank-snapshot.json`, `measuredWeek` 갱신) → `npm test` → `npm run build` → `docs/` 변경분 자동 커밋·푸시, 없으면 API 호출·커밋 없이 건너뜁니다. `pages-workflow.yml`은 `main` 푸시마다 `npm test` → `npm run build` → GitHub Pages 배포.
- **왜 루트에 있나**: 이 환경의 GitHub 연결은 GitHub App이고 `workflows` 쓰기 권한이 없어 `.github/workflows/` 파일 생성·수정 푸시가 거부됩니다(실측: `refusing to allow a GitHub App to create or update workflow .github/workflows/genrank-sync.yml without workflows permission`). 그래서 저장소에 워크플로 내용을 루트 파일로 커밋했고, GitHub Actions `schedule`은 아직 활성화되지 않았습니다(현재 Actions 워크플로 목록: `pages-build-deployment` 하나).
- **켜는 방법(사람 1분)**: GitHub 웹에서 `Add file → Create new file` → 파일 이름 `.github/workflows/genrank-sync.yml` → 루트 `genrank-sync-workflow.yml` 내용을 그대로 붙여넣고 Commit. (선택: `.github/workflows/pages.yml` ← `pages-workflow.yml`). 그 뒤부터 매주 월요일 09:00 KST에 자동으로 순위가 갱신됩니다.
- 그때까지는 `npm run fetch:genrank`(로컬 `.env`의 `GENRANK_API_KEY`) → `npm run build`로 같은 갱신을 사람이 실행하며, `src/lib/factcheck.js`가 스냅샷에서 판독을 매번 다시 계산하므로 하드코딩된 숫자는 없습니다.

## 6. 상태 처리 — 빈 결과 · 느린 응답 · 요청 실패

| 상태 | 화면 요소 | 언제 | 표시 |
| --- | --- | --- | --- |
| ① 빈 결과 | `#state-empty` | 스냅샷이 비었거나 순위 행이 2개 미만(`EMPTY_SNAPSHOT` · `NO_VALID_ROWS`) | “판독할 순위를 읽지 못했습니다” + **다시 시도** |
| ② 느린 응답 | `#state-slow` | 라이브 API가 **600ms** 넘게 걸리면 로딩 표시, **8초** 타임아웃이면 저장 스냅샷으로 계속 + `저장 스냅샷으로 보기` | “GenRank API 주간 순위를 불러오는 중입니다…” |
| ③ 요청 실패 | `#state-error` + `#fallback-banner` | 라이브 API 실패·타임아웃·오프라인 | “요청을 마치지 못했습니다” · 지난 수집본 2026-53 스냅샷 폴백 + **다시 시도** |
| 저장·공유 실패 | `#toast` | localStorage 차단 · 클립보드 실패 · 공유 취소 | “브라우저 저장소를 쓸 수 없어 이번 화면에서만 기억합니다.” / 복사 실패 안내 |

- 정적 배포에서는 `window.__GENRANK_LIVE_PROXY__`(Vite dev/preview 프록시)가 없으므로 네트워크 요청을 만들지 않고 스냅샷을 바로 씁니다. 로컬 `npm run dev`에서는 프록시로 라이브 API를 시도합니다.
- 확인용 훅(화면 비노출): `window.__galmanhande.getFact()` · `getFacts()` · `selectCategory(key)` · `getActiveCategory()` · `getSavedFacts()` · `toggleSavedFact(cat)` · `clearSavedFacts()` · `getFactText()` · `shareFact()` · `demoState('empty' | 'slow' | 'error' | 'ready')`.

## 7. 검증

- `npm test` — 자기점검(`scripts/selftest.mjs`) + 단위·SSG 테스트 전부 통과. 새 v7 테스트 15건 + 기존 API 프록시·동기화·출발지·SSG 서브 리포트 테스트.
- Playwright 실측 (헤드리스 Chromium, 2027-01-01):
  - 모바일 390×844 DPR 2: 문서 가로 넘침 0(390=390) · 5개 카테고리 모두 판독 카드 안 잘림 0 · 결론·실행 버튼이 첫 화면 안(관광 기준 결론 665~704px, 버튼 712~756px, 길찾기/저장/공유 한 줄).
  - 1탭 전환(관광→쇼핑) 즉시 카드 교체 · URL `?cat=shopping` · 저장 → 새로고침 후 유지·`저장됨` · `다시 보기` 복원 · `삭제` · `?cat=events` 직접 열기 · 상태 4종(`demoState`) · 콘솔 에러 0 · HTTP ≥400 0.
  - 데스크톱 1280×800: 문서 가로 넘침 0 · 도장·이름·순위·버튼·결론 잘림 0 (5개 카테고리 전수).
- 정적 HTML 검사: `docs/index.html`에 `grk_` 0건 · 2026-52 0건 · 61페이지 전부 고유 title·description·OG·canonical · sitemap 61 URL.

## 8. 구조

```
index.html                      v7 홈 셸 ({{V7_*}}·{{SSG_V7_*}} 자리표시자 → prerender가 채움)
src/v7.js                       v7 클라이언트: 1탭 전환·저장·공유·상태·라이브 프록시
src/v7.css                      v7 팩트체크 스탬프 에디토리얼 디자인 시스템 (토큰·티켓·도장)
src/lib/factcheck.js            판독 계산·공유 문구·저장·HTML 조각 (빌드와 브라우저 공용)
src/data/genrank-snapshot.json  GenRank API v2 2026-53 스냅샷 (rank·score·previousRank·slug)
scripts/prerender.mjs           vite build 산출물에 61페이지 주입 (홈·verdict 5·compare 30·place 24·findings 1)
scripts/fetch-genrank.mjs       GenRank API v2 → 스냅샷 갱신 (서버 측 키)
genrank-sync-workflow.yml       주간 cron 워크플로 템플릿 (→ .github/workflows/genrank-sync.yml)
tests/v7-factchecker.test.mjs   v7 회귀 테스트
docs/screenshots/*-v7-*.png     README 최상단 스크린샷 4장
```

## 버전 기록

- **v6** (50.2/80): 「지금 가면 손해?」 역전 판정기 — 인기 1위 vs 동네 10분컷 대안의 왕복 이동 시간 추정. 핵심 기능 10.0 · 검색 9.5 · 안정성 9.5 만점이었으나 독창성 0.5 · 디자인 3.8 · 데이터 새 쓰임 4.7. **v7에서 첫 화면 판정을 API 실측 반전 팩트로 교체**, 이동 시간 추정 판정은 서브 리포트(`compare/`)로 내렸다.
- **v5** (56.2/80): 「주말 신문 × 지도」 에디토리얼 · 출발지 순위 역전율 · 실측 숫자 3칸.
- **v4** (52.3/80): 장소 옆 인라인 GenRank 원문 링크 · 첫 화면 슬림화 · 3종 상태 UI.
- **v3** (53.9/80): 주말 시간 도둑 영수증 · AI 출발지 맹점 지수 · 주간 반복 .ics · RSS.
- **v2** (58.9/80): GenRank API v2 실데이터 · SSG 56페이지 · 데이터 발견 4건.
- **v1**: MVP (상도동 코스 비교).

---

> 공모전: GenRank.com 개발·영상 공모전 2027 (참가 번호 0105, 개발 트랙 제출 커밋은 v7 PR 머지 후 별도 판단).
> 시연 영상 대본 [`VIDEO_SCRIPT.md`](./VIDEO_SCRIPT.md) · 지난 호 데이터 발견 [`docs/findings/index.html`](./docs/findings/index.html) · 지난 호 코스 비교 [`docs/compare/sangdo/family-young/index.html`](./docs/compare/sangdo/family-young/index.html)
