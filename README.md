# 갈만한데 — 출발지 기준 주말 나들이 동선 비교 (v5)

**한 줄**: 출발지(동네·역·내 위치)를 고르면 **내 동네 동선**과 **GenRank.com API v2 주간 순위(측정 주 2026-53)로 가중한 서울 인기 코스**를 비교하고, 각 장소 데이터 옆 **GenRank.com 원문 링크**로 순위를 바로 확인합니다.

- **배포 URL**: <https://et993382-droid.github.io/galmanhande/>
- **사용한 GenRank.com API v2 경로**: `GET https://www.genrank.com/api/v2/categories/{categoryKey}/rankings?language=ko&limit=50`
  - categoryKey 5개: `places-travel-attractions` · `places-shopping` · `places-cultural` · `places-entertainment` · `events-cultural`
- **v5 브랜치**: `feat/genrank-dev-v5-editorial-facts` — ① 「주말 신문 × 지도」 에디토리얼 디자인 시스템 ② 첫 화면 실측 숫자 3칸(fact-strip: Top 10 순위 변동 38/50=76% · 상도동 순위 역전 15/41=37% · 왕복 2시간 0↔10) ③ 출발지 기준 순위 역전율(`/findings/#reversals`) ④ 56페이지 전수 title·description·og:title·og:description·canonical 한 줄 검증
- **3종 상태 UI** (`src/main.js` · `index.html` `#state-note`): ① 빈 결과 `#state-empty`(검색·조건 결과 없음 + 다른 출발지 제안 · `다시 시도`) ② 느린 응답 `#state-slow`(600ms 후 로딩 인디케이터 · 8초 타임아웃이면 저장 스냅샷으로 계속) ③ 요청 실패 `#state-error` + `#fallback-banner`(에러 배너 · `다시 시도` · 지난 수집본 2026-53 스냅샷 폴백)

```bash
npm install
GENRANK_API_KEY=... npm run fetch:genrank   # (선택) GenRank API v2로 스냅샷 갱신
npm run build && npm test                   # SSG 56페이지 + feed.xml + 주간 .ics → docs/ · 검증
```

| 모바일 홈 390×844 | 코스 비교 390×844 | 데이터 발견 390×844 |
| --- | --- | --- |
| ![모바일 홈](./docs/screenshots/mobile-home.png) | ![코스 비교](./docs/screenshots/mobile-compare.png) | ![데이터 발견](./docs/screenshots/mobile-findings.png) |

> **공모전**: GenRank.com 개발·영상 공모전 2027 (개발 트랙 + 영상 트랙, 영상 40초 대본 [`VIDEO_SCRIPT.md`](./VIDEO_SCRIPT.md))

---

## 0. v5에서 바뀐 것 — 4차 심사(52.3/80) 감점 원인 정면 대응

| 심사 포인트 | v5 대응 | 확인 방법 |
|---|---|---|
| **디자인과 만듦새 5.2 → 1.8** — 첫 화면 상투구(`"한눈"이 들어간 문구`)로 `화면 문구 구체적` 0/2 · 흔한 AI 디자인 · 휴대폰 완성도 0.8/5 | ① 상투구(흔한 AI·광고 문구) **저장소 0건**(`grep`, `tests/v5-editorial-facts.test.mjs`) → 첫 화면 h1은 지금 조건의 실수치 `"상도동 → 보라매공원 3곳 27분, 서울 인기 3곳은 1시간 3분"`(조건 바꾸면 갱신) ② 「주말 신문 × 지도」 에디토리얼 레이어: 세리프(Noto Serif KR) 제호·날짜줄·헤드라인·큰 실수치 + Pretendard 조작면, 2px 잉크 규칙선·각진 기사 면·종이톤 `#FCFBF7`, 파랑=내 동네 동선/주 행동·주황=서울 인기 코스·빨강=역전 숫자·초록=GenRank 실측 ③ 터치 타겟 44px·탭 46px·지도 범례/출처 겹침 제거 | 아래 0-2 디자인 시스템 · `src/styles.css` 상단 토큰 주석 · `docs/screenshots/mobile-home.png` |
| **데이터의 새 쓰임 6.0 → 4.3** — 데이터 발견 4건이 `details.fold` 안에 숨어 의외의 사실로 안 보임 | 비교 카드 **바로 아래**에 접지 않은 **실측 숫자 3칸**(`#fact-strip`): `38/50`(Top 10 중 38곳=76% 순위 변동) · `15/41`(상도동 출발 도착 순서 역전 37%) · `0↔10`(왕복 2시간↑ 강남 0 ↔ 수원 10곳) + 한 줄 사례 `8위 여의도 더현대 서울 16분 ↔ 7위 롯데월드몰 54분 · 38분 차이`. 모든 숫자는 `buildEvidence()`·`computeFindings()` 계산값, 출발지를 바꾸면 함께 갱신 | `src/lib/fact-strip.js` · `docs/index.html #fact-strip` · `docs/screenshots/mobile-home.png` |
| **독창성 4.0 → 2.3** — 흔한 가족 나들이 비교기와 구분이 약함 | **출발지 기준 순위 역전율**을 전면에: GenRank 2026-53 관광·문화·쇼핑 Top 10 매칭 서울 명소 10곳의 순위 순서와 ‘출발지에서 대중교통으로 더 빨리 닿는 순서’를 비교. 비교 가능한 41쌍 중 강남역 9/41(22%) ↔ 홍대입구 26/41(63%), 상도동 15/41(37%)이 뒤바뀜. 같은 목록인데 출발지만 바꾸면 도착 순서가 뒤집힌다는 것을 실수치로 보여 줌 | `src/lib/reversal.js` `computeReversalStats()` · `docs/findings/index.html#reversals` · `tests/v5-editorial-facts.test.mjs` |
| **검색 노출 9.0 → 8.0** — "각 페이지별 제목과 설명은 확인되지 않습니다" | SSG 56페이지 **전수 검증 테스트**: 모든 `docs/**/index.html`에 한 줄 `<title>`·`<meta name="description">`·`og:title`·`og:description`·`canonical`·`twitter:title`·`robots` + 고유 title/description 56/56. 홈은 여러 줄로 남던 meta를 `prerender`에서 한 줄로 정리하고 JSON-LD(`WebSite`) 추가. 비교 30페이지 title에 실수치(동네 4.6km·27분 vs 서울 인기 18km·1시간 3분) 포함 | `tests/v5-editorial-facts.test.mjs` · `scripts/prerender.mjs` `injectHome()` · `docs/sitemap.xml` 56 URL |
| **안정성 9.5/10 · GenRank.com 연결 9.7/10 보존** | `data-gr-inline="entity"` 링크 251건 이상 유지 · `grk_` 유출 0건 · 빈 결과/느린 응답/요청 실패 3종 상태 UI 그대로 | 기존 테스트 90개 + v5 테스트 전체 통과 |

### 0-1. 3종 상태 UI — 코드·화면 대응표

| 상태 | 화면 요소 | 언제 | 무엇을 보여 주나 |
|---|---|---|---|
| ① 빈 결과 | `.state-panel.state-empty` `#state-empty` · 출발지 시트 `.dep-empty` | 검색 결과 0건 · 조건(`NO_CANDIDATE`)·데이터 없음(`NO_DATA`) · 지원 범위 밖(`OUT_OF_RANGE`) | "맞는 곳을 찾지 못했습니다" / "조건에 맞는 코스가 없습니다" + 다른 출발지 제안 버튼 + **다시 시도** |
| ② 느린 응답 | `.state-panel.state-slow` `#state-slow` · 시트 `.dep-status[data-tone=muted]` | GenRank API·OpenStreetMap 검색이 **600ms** 초과 시 로딩 인디케이터, **8초** 타임아웃(또는 검색 6초) | "불러오는 중…" 스피너 + `저장 스냅샷으로 보기` 버튼 · 타임아웃 시 "응답이 느려 저장 스냅샷으로 계속" |
| ③ 요청 실패 | `.state-panel.state-error` `#state-error` + `#fallback-banner` | API 응답 실패 · 타임아웃 · 오프라인 · 지도 타일 실패 | 에러 배너("요청 실패 — 실시간 API를 불러오지 못해 지난 수집본 2026-53 스냅샷 기준으로 보여 드립니다") + **다시 시도** + 저장 스냅샷 폴백 |

### 0-2. 디자인 시스템 — 「주말 신문 × 지도」

지도앱의 둥근 조작면(흰 바탕 · 1px 헤어라인 · 파란 동선 · 24vh 지도) 위에 주말 신문의 활자 면(세리프 헤드라인 · 2px 잉크 규칙선 · 각진 기사 면 · 큰 실수치)을 얹은 결합형 디자인이다. 토큰은 `src/styles.css` 맨 위 주석과 `:root`에 그대로 적혀 있다.

| 역할 | 토큰 · 규칙 | 쓰이는 곳 |
|---|---|---|
| **서체** | `--serif: Noto Serif KR 600/700/900` (날짜줄·헤드라인·실수치·코스 제목·마스트헤드 제호) / `Pretendard` (지도·선택·버튼·표) | "읽는 면"과 "움직이는 면"을 서체 대비로 가른다 |
| **여백** | 8px 격자 · 기사 면 좌우 거터 16px · 섹션 사이 24px · 헤어라인 1px `#DAD5C7` · 굵은 규칙선 2px `#111827` | 대조표·팩트 스트립은 윗선 2px, 내부 구분은 1px |
| **색 역할** | `--ink #111827` 본문/규칙선 · `--paper #FCFBF7` 기사 면 · `--route #1D4ED8` 내 동네 동선·주 행동 · `--ai #C2410C` 서울 인기 코스(점선) · `--signal #B42318` 역전·손해 숫자 · `--live #067647` GenRank 실측 초록 점 | 색은 장식이 아니라 의미 단위로만 쓴다 |
| **터치 타겟** | `--touch: 44px` — 실행 버튼·접힘 요약·탭 46px·주 행동 버튼 높이 44px | 390px 폭에서 오터치 없이 누를 수 있는 최소 크기 |
| **카드 밀도** | 첫 화면 = 마스트헤드 → 날짜줄·헤드라인 → 조건 바 → 출처 줄 → 지도(24vh) → 탭 → **대조표 1장 → 실측 숫자 3칸** → 주 행동 버튼. 영수증·지표 근거·정기 알림·정적 리포트는 모두 접힘(`details.fold`) | 390×844 한 화면에 비교 결과와 의외의 실수치가 함께 들어온다 |

---

## 0-v4. v4에서 바뀐 것 — 3차 심사(53.9/80) 감점 회복 (요약)

- **GenRank.com 연결**: 모든 장소 데이터 바로 옆에 `<a class="gr-link" data-gr-inline="entity" href="https://www.genrank.com/ko-kr/e/{slug}">↗ GenRank 관광 명소 1위</a>` 인라인 링크. slug가 없는 순위권 밖 장소는 카테고리 순위표(`/ko-kr/w/2026-53/c/{categoryKey}`)로 연결.
- **첫 화면 슬림화**: 헤드라인 → 조건 바 → 출처 줄 → 지도 → 탭 → 대조표 → 실측 숫자 3칸 → 주 행동. 영수증·지표 근거·정기 알림·정적 리포트는 `details.fold`.
- **GenRank 실측 지표 근거**: `/findings/#genrank-evidence` · 홈 `#gr-evidence-home` · 비교 페이지 `#genrank-evidence` — `rank`·`score`·`previousRank`·Top 10.
- **3종 상태 UI**: 위 0-1 표 · `window.__galmanhande.demoState('empty' | 'slow' | 'error' | 'ready')`.

---

## 1. v3에서 바뀐 것 — 2차 심사(58.9/80) 감점 5가지 정면 대응

| 심사 포인트 | v3 대응 | 확인 방법 |
|---|---|---|
| `+2.0` 안정성 — README 상단에 API 경로 미노출 | 이 README **맨 위 21줄**에 한 줄 요약·배포 URL·`GET https://www.genrank.com/api/v2/categories/{categoryKey}/rankings?language=ko&limit=50`·categoryKey 5개·실행 3줄·모바일 스크린샷 갤러리를 배치 | 이 파일 1~21줄, `tests/v3-receipt-rss.test.mjs` 테스트 7 |
| `+5.0` 독창성 — 비교 결과가 흔한 카드 | **주말 시간 도둑 영수증**(왕복 도둑맞은 시간·추가 이동 거리·환승 차이·GenRank 순위 근거를 감열지 스타일 카드 + 1080×1350 PNG 저장/복사)과 **AI 출발지 맹점 지수(0~100)**(6개 출발지 비교표 + 내 출발지 배지, 검색·GPS 출발지도 실시간) | `src/lib/receipt.js` · `src/lib/share-card.js` `buildReceiptCanvas` · 홈/비교 페이지 `#time-theft-receipt` · `/findings/#blindspot` |
| `+1.7` 데이터의 새 쓰임 — 의외의 역설 부재 | `/findings/#paradox`와 첫 화면 신호 스트립에 **실계산 역설 팩트 2건**: ① 상위 10위 서울 명소의 대중교통 왕복 2시간 이상이 출발지에 따라 **0곳 ↔ 10곳** ② 같은 카테고리에서 순위가 낮은 곳이 더 가까운 **47분 역전** | `src/lib/findings.js` `buildParadoxFacts()` · `docs/findings/index.html` · 홈 `.signal-paradox` |
| `+2.5` 사용자와 문제 — 서버 없는 재방문 장치 | **매주 금요일 밤 9시 반복 `.ics`**(`RRULE:FREQ=WEEKLY;BYDAY=FR;BYHOUR=21;BYMINUTE=0`, Asia/Seoul) 다운로드 + **정적 RSS**(`feed.xml`, 빌드 시 자동 생성, 발견 4건+·역설·영수증·맹점·원문 링크) 구독. 화면에는 한 줄 유틸 바 버튼 | `docs/galmanhande-weekly-friday.ics` · `docs/feed.xml` · `.utility-bar` · `<link rel="alternate" type="application/rss+xml">` |
| `+4.2` 디자인과 만듦새 — 모바일 폴리싱·증빙 | 모바일 390×844 여백·글꼴·위계·영수증 대비 정돈(문서 가로 넘침 0, 첫 화면에 비교 요약까지), Headless Chrome **모바일 390×844 스크린샷 3장**을 `docs/screenshots/`에 커밋·README 상단 삽입 | `docs/screenshots/mobile-home.png` · `mobile-receipt.png` · `mobile-findings.png`, 아래 12장 검증 결과 |

> v2(1차 34.0/80 → 58.9/80)의 SSG 56페이지·GenRank 가중 선택·데이터 발견 4건·`.ics`·오류 폴백·OG 2026-53은 그대로 유지합니다(6장 이하).

---

## 2. 주말 시간 도둑 영수증 · AI 출발지 맹점 지수 (v3 독창성)

### 2-1. 주말 시간 도둑 영수증

같은 출발지에서 **서울 인기 코스(AI 추천)** 와 **내 동네 동선** 을 비교한 값을 감열지 영수증 한 장으로 리프레이밍했습니다. 모든 숫자는 `computeReceipt(result)` 가 `buildResult()` 결과(추정 이동 모델)와 GenRank 2026-53 스냅샷에서 계산하며, 화면·PNG·복사 텍스트 모두 같은 값입니다.

| 항목 | 계산식 | 상도동 · 아이랑 · 유치·초등저 (2026-53) |
|---|---|---|
| 서울 인기 코스 (AI 추천) | GenRank 가중 슬롯 선택 3곳 · 대중교통 기준 | 경복궁 → 광장시장 → N서울타워 · **18km · 1시간 3분** · 환승 1회 |
| 내 동네 동선 | 반경 3km · 조합 점수 최소 3곳 | 보라매공원 → 보라매공원 카페거리 → 보라매안전체험관 · **4.6km · 27분** · 환승 없음 |
| **왕복 도둑맞은 시간** | (AI 시간 − 동네 시간) × 2 | **1시간 12분** (편도 36분 × 2 = 72분) |
| **추가 이동 거리** | AI 도로km − 동네 도로km (왕복 = ×2) | **왕복 26.6km** (편도 13.3km) |
| **환승 차이** | AI 환승 − 동네 환승 (편도) | **+1회** |
| **GenRank 순위 근거** | 각 장소의 최고 배지 순위·점수·지난주 변동 | 경복궁 박물관·문화 5위 72.2578점 (지난주 6위 ▲1) · 광장시장 쇼핑 3위 92.6963점 (▲1) · N서울타워 관광 명소 1위 116.1471점 (지난주 1위 변동 없음) |
| **AI 출발지 맹점 지수** | 아래 2-2 산식 | **41.4 / 100 · 보통** |

- **모바일 카드**: 결과 상단(비교 요약 아래) `#time-theft-receipt` — 감열지 톤(`#FFFDF7`)·모노스페이스 숫자(`.receipt-num`)·절취선(`.receipt-tear`, 좌우 노치)·왕복 도둑맞은 시간 하이라이트·맹점 지수 미터 바·GenRank 순위 근거.
- **PNG 저장**: `영수증 PNG 저장` 버튼 → `buildReceiptCanvas()` 가 **1080×1350 감열지 스타일 PNG**(지그재그 종이 가장자리·점선 리더·산식 각주)로 저장(`galmanhande-receipt-{출발지}-{동행}{-연령}.png`, 실측 211,732B). 복사용 텍스트는 `receiptText()`.
- **기존 요약 카드 PNG**(`#btn-save-card`, 1080×1350 타임라인 카드)도 그대로 남아 있어 **영수증 PNG / 요약 카드 PNG** 를 선택할 수 있습니다.
- 출발지가 서울 인기 코스 권역 안이면(예: 홍대입구 · 친구 — 두 코스 같음) 도둑맞은 시간 0·환승 차이 없음으로 솔직하게 표시합니다.
- 정적 페이지: 홈 `docs/index.html`·비교 페이지 30개 `#receipt` 섹션에 같은 영수증이 정적으로 들어갑니다.

### 2-2. AI 출발지 맹점 지수 (0~100)

출발지가 서울 인기 코스(AI 추천)를 그대로 따를 때 얼마나 손해를 보는지 **왕복 이동 시간 · 왕복 추가 거리 · 환승 차이 · 30분 내 접근 비율** 로 0~100점을 계산합니다. 가중치와 기준값은 `src/lib/receipt.js` 상수로 고정하고 화면에 산식을 그대로 표시합니다.

```
AI 출발지 맹점 지수 = 100 × clamp(
    0.40 × min(1, 왕복 추가시간 ÷ 180분)
  + 0.25 × min(1, 왕복 추가거리 ÷ 80km)
  + 0.15 × min(1, 환승 차이 ÷ 4회)
  + 0.20 × (1 − 서울 인기 코스 장소 중 대중교통 30분 내 도달 비율), 0, 1)
```

- **등급**: 70+ 매우 높음 · 45+ 높음 · 20+ 보통 · 20 미만 낮음.
- **출발지 6곳 비교(2026-53 · 아이랑 · 유치·초등저)** — `blindSpotRowsForSelection()` · `/findings/#blindspot` · 홈 정적 리포트 · 앱 `<details id="blindspot-table">`:

| 출발지 | 맹점 지수 | 등급 | 왕복 도둑맞은 시간 | 추가 거리(왕복) | 30분 내 도달 |
|---|---|---|---|---|---|
| 수원역 | **92.5** | 매우 높음 | 4시간 30분 | 96.4km | 0/3곳 |
| 판교역 | **88.2** | 매우 높음 | 3시간 14분 | 66.2km | 0/3곳 |
| 강남역 | **51.8** | 높음 | 1시간 22분 | 31.4km | 0/3곳 |
| 상도동 | **41.4** | 보통 | 1시간 12분 | 26.6km | 1/3곳 |
| 홍대입구 | **18.4** | 낮음 | 52분 | 22km | 3/3곳 |
| 서울역 | **12.4** | 낮음 | 36분 | 14.2km | 3/3곳 |

- `/findings/#blindspot` 에는 **출발지 6곳 × 프로필 5종(유아·유치·초등저·초등고+·커플·친구) = 30칸** 지수표가 있습니다(`computeBlindSpotMatrix()`).
- **내 출발지 배지**: 영수증의 `AI 출발지 맹점 지수 41.4 / 100 · 보통` 행과 미터 바, 6곳 표의 내 출발지 행 강조(`.bs-row--current`, "내 출발지").
- **직접 검색·GPS 출발지도 실시간**: `blindSpotForResult(result)` 가 `buildResult()` 결과의 실제 출발 좌표로 매번 계산합니다. 예: 검색·GPS로 `잠실역`(37.5111, 127.0598) 선택 → **45 / 100 · 높음**, 왕복 62분 · 24km · 환승 +1회, 표 아래 "내 출발지(검색·GPS) 잠실역 — 45 / 100 · 높음 · 실시간 계산" 안내.
- **테스트**: `tests/v3-receipt-rss.test.mjs` — 지수 0~100 범위(6출발지×5프로필), 시간·거리·환승 ↑ → 지수 ↑ / 30분 내 도달 ↑ → 지수 ↓ 단조성, 동일 코스 0점, 극단값 100 클램프, 직접 출발지 실시간 계산.

---

## 3. 이번 주의 역설 헤드라인 팩트 (v3 데이터의 새 쓰임)

`src/lib/findings.js` `buildParadoxFacts()` 가 GenRank 2026-53 스냅샷 + 카탈로그 52곳 + 이동 추정식으로 직접 계산합니다. `computeFindings()` 결과의 `paradox` 배열에 담기며, 첫 화면 신호 스트립 `.signal-paradox`("역설 강남역 0곳 ↔ 수원역 10곳") · 홈 정적 리포트 `#ssg-paradox` · `/findings/#paradox` · `feed.xml` 에 반영됩니다.

1. **같은 GenRank 상위 10위 명소, 출발지에 따라 대중교통 왕복 2시간 이상이 0곳에서 10곳** (`#roundtrip-2h`)  
   실수치: **강남역·상도동·서울역 0곳 · 홍대입구 1곳 · 판교역 9곳 · 수원역 10곳** (상위 10위 매칭 서울 명소 10곳 기준, 편도 대중교통 × 2 ≥ 120분).
2. **순위가 높다고 가깝지 않다 — 같은 카테고리에서 순위 낮은 명소가 더 가까운 역전** (`#rank-time-inversion`)  
   실수치: **홍대입구 쇼핑 7위 롯데월드몰 64분 vs 8위 여의도 더현대 서울 17분 → 47분 역전**. 같은 표본에서 관광 1위 **N서울타워** 도 서울역 11분 ↔ 수원역 118분으로 **107분 차이**.

- **`N서울타워` 정확한 GenRank 정보** (스냅샷 `src/data/genrank-snapshot.json` 확인): 카테고리 `places-travel-attractions`(관광 명소) **1위** · 점수 **116.1471** · 지난주 1위(변동 없음) · **slug `n서울타워`** (id `aba69857-9d44-4e00-bfaf-ca7798e63a50`) · 원문 URL <https://www.genrank.com/ko-kr/e/n%EC%84%9C%EC%9A%B8%ED%83%80%EC%9B%8C> (디코딩 `https://www.genrank.com/ko-kr/e/n서울타워`).

---

## 4. 다시 찾게 만드는 정적 장치 — 주간 반복 .ics · RSS (v3 사용자와 문제)

서버·계정·푸시 없이 캘린더와 RSS 리더가 스스로 다시 찾아옵니다. 둘 다 `npm run build` 때 `scripts/prerender.mjs` 가 자동 생성합니다.

- **주간 반복 `.ics`** — `docs/galmanhande-weekly-friday.ics` (`buildWeeklyReminderIcs()`)
  - `RRULE:FREQ=WEEKLY;BYDAY=FR;BYHOUR=21;BYMINUTE=0` · `DTSTART;TZID=Asia/Seoul:20270101T210000`(다음 금요일 밤 9시, 15분 일정) · `VTIMEZONE Asia/Seoul` · `VALARM -PT10M`
  - `SUMMARY`: **이번 주 GenRank 순위 업데이트 · 주말 동선 비교 확인**
  - 75옥텟 줄 접기(CRLF) · `validateWeeklyIcs()` 검증(금요일·21:00·RRULE·필수 항목).
- **정적 RSS 2.0** — `docs/feed.xml` (`src/lib/feed.js` `buildFeedXml()`)
  - `<channel>`: 측정 주 **2026-53**, 사이트·`atom:link rel="self"`, `language ko`, `lastBuildDate`(수집 시각).
  - `<item>` **10건**: 데이터 발견 4건(`/findings/#reach-30min` 등) + 역설 2건(`/findings/#paradox`) + AI 출발지 맹점 지수(`/findings/#blindspot`) + 주말 시간 도둑 영수증(`/compare/sangdo/family-young/`) + 주간 알림 안내(`/galmanhande-weekly-friday.ics`) — 각 설명에 계산식·표본과 GenRank.com 원문 에디션 링크(`https://www.genrank.com/ko-kr/w/2026-53/c/...`), `<source url>`.
  - 모든 HTML 56페이지 `<head>`에 `<link rel="alternate" type="application/rss+xml" ... href="...feed.xml">` 등록.
- **화면 버튼**: 홈 패널 하단 `.utility-bar` 한 줄 — `매주 금요일 밤 알림 받기 (.ics)` · `RSS 구독 (feed.xml)`(모바일 390px에서 366px 폭, 줄바꿈 없이 한 줄). 독립 정적 페이지 푸터에도 같은 두 버튼.

---

## 5. 왜 만들었나

주말 나들이를 AI에게 물으면 늘 그럴듯한 서울 인기 명소를 3곳 골라 줍니다. 문제는 **어디서 출발하는지**를 묻지 않는다는 점입니다.

- 예: 상도동에서 `경복궁 → 광장시장 → N서울타워`(도심·남산권)를 그대로 따라가면, 출발지에서 경복궁까지 12km · 37분, 코스 전체 이동 **18km · 1시간 3분**, 환승 1회. 반면 같은 조건에서 출발지 권역 안에서 동선을 정리하면 `보라매공원 → 보라매공원 카페거리 → 보라매안전체험관` **4.6km · 27분**. 차이 **13.3km · 36분**(편도 추정, 왕복 1시간 12분 = **주말 시간 도둑 영수증**).
- 출발지가 인기 코스 권역과 겹치면 차이가 작거나 없습니다. 예: 홍대입구 · 친구는 서울 인기 코스(`경의선 숲길 → 연남동 → 홍대`)와 내 동네 동선이 같아 이동 2.2km · 24분으로 차이 0.

**갈만한데**는 서울 인기 명소 코스가 얼마나 먼지를 과장하는 대신, 같은 출발지 기준으로 내 동네 권역 동선 코스와 이동 거리·시간을 공정하게 나란히 보여 줍니다.

| | 서울 인기 코스(출발지 미고려) | 내 동네 동선 |
|---|---|---|
| 고르는 법 | 프로필·슬롯별 후보(`aiCandidates`) 중 **GenRank 가중 점수**(0.1×적합도 + 1.0×정규화 점수 + 0.05×변동 가중)가 가장 높은 장소 | 출발지 권역 + 반경 3km 안의 프로필 맞는 장소를 오전·점심·오후로 이어, 총 이동 1.5~5.5km · 15~28분 예산 안 조합 중 **총 도로km − 0.55×적합도 − (3곳 0.9) − 1.0×정규화 점수 합 − 0.1×변동 가중 합**이 가장 낮은 조합 |
| 상도동 · 아이랑 · 유치·초등저 | 경복궁 → 광장시장 → N서울타워 (**18km · 1시간 3분**) | 보라매공원 → 보라매공원 카페거리 → 보라매안전체험관 (**4.6km · 27분**) |
| 지도 | 오렌지브라운 점선 `#C2410C` | 파랑 실선 `#2563EB` |

---

## 6. 화면 구성 — 「주말 신문 × 지도」 + v5

- **이모지 0개**, 기사 면 종이톤 `#FCFBF7` · `1px #DAD5C7` 헤어라인 · 2px 잉크 규칙선 · 각진 카드(2px 라운드) + 둥근 지도앱 컨트롤(탭은 46px). 활자는 **Noto Serif KR 900**(제호·날짜줄·헤드라인·실수치·코스 제목) + **Pretendard**(지도·선택·버튼·표).
- **첫 화면(모바일 390×844)**: 마스트헤드(세리프 제호 `갈만한데.` + `제53호` + 2px 규칙선) → 날짜줄·헤드라인(지금 조건의 실수치 `상도동 → 보라매공원 3곳 27분, 서울 인기 3곳은 1시간 3분`) → 조건 바(출발·동행·연령) → 출처 줄(초록 실측 점) → 지도(24vh) → 번호 탭(`01` `02` `03`) → **대조표 카드** → **실측 숫자 3칸(fact-strip)** → 실행 버튼. 실측: 마스트헤드 0–52 · 헤드라인 52–107 · 조건 107–169 · 출처 169–191 · 지도 191–394 · 탭 381–427 · 대조표 435–707 · 실측 숫자 715–839(≤844, 첫 화면에 꽉 들어옴) · 실행 버튼 849–989.
- **실측 숫자 3칸(`#fact-strip`)**: 비교 카드 바로 아래, 접지 않고 펼쳐 두는 이번 주 팩트 — `38/50`(Top 10 중 38곳=76% 순위 변동) · `15/41`(상도동 출발 도착 순서 역전 37%) · `0↔10`(왕복 2시간↑ 강남 0 ↔ 수원 10곳) + 한 줄 사례 `상도동 최대 역전 7위 롯데월드몰 54분 ↔ 8위 여의도 더현대 서울 16분 · 38분 차이`. 출발지를 바꾸면 숫자·사례·헤드라인이 함께 갱신된다(홍대입구 → `26/41`=63%, 47분 차이).
- **실행 버튼(결과 하단)**: `캘린더에 추가 (.ics)`(파란 주 행동 풀폭) · `출발지 → 1번 장소 길찾기`(네이버지도/카카오맵/구글맵 칩) · `동행에게 링크 보내기`(Web Share API→복사 폴백).
- **영수증 카드 + 맹점 지수**: 비교 아래 `주말 시간 도둑 영수증` 접힘(`#fold-receipt`) + `<details id="blindspot-table">` 6곳 비교표. 영수증 안 `영수증 PNG 저장` · `영수증 복사`.
- **GenRank 가중 계산 근거**: 코스마다 `<details>`로 슬롯별 선택 점수·순위/점수/지난주 변동·2위 후보·적합도만 볼 때와 달라진 칸, 조합 점수·다음 후보를 표시. 서울 인기 코스 각 장소 아래 한 줄 선택 근거.
- **자동 저장·복원**: `localStorage['galmanhande:v2:recent']` — 최근 출발지·동행·연령·관심 코스·코스 요약·측정 주 저장/복원, `측정 주 2026-52 → 2026-53 업데이트` 표시, 공유 링크로 열어도 지난번 코스 이어 보기 유지.
- **출발지 선택 시트**: 동네·역 검색(내장 232곳) + Nominatim 폴백 + `내 위치`(GPS) + 결과 없음/권한 거부/오프라인 `다시 시도`.
- **오류·오프라인 폴백**: 오프라인/라이브 API 실패 배너 + `다시 시도`, 계산 오류 화면 `다시 시도`.
- **정적 리포트**: 패널 하단 `#ssg-home` — 역설 2건 · **출발지별 순위 역전율 6곳** · 발견 4건 · 맹점 지수 6곳 표 · 기본 조건 요약 · GenRank 매칭 장소 24곳 · 비교 페이지 30개 링크 · 출처 에디션 링크. JS 꺼져도 그대로 보입니다.

---

## 7. SSG 정적 페이지 구조

`npm run build` = `vite build` → `node scripts/prerender.mjs` (vite `emptyOutDir` 대비 `public/screenshots/` 의 PNG 3장이 `docs/screenshots/` 로 함께 복사됩니다).

```
docs/
├─ index.html                          홈 1개 — 기본 조건(상도동·아이랑·유치·초등저) 비교·실행 링크·영수증·맹점 지수 표·역설 2건·발견 4건·장소 24곳·비교 링크 30개 (본문 텍스트 약 9,900자)
├─ compare/{region}/{profile}/index.html  30개 (출발지 6 × 프로필 5) + 같은 폴더 course.ics (토요일 10:00~16:00) + #receipt 영수증 섹션
├─ place/{GenRank slug}/index.html    24개 — GenRank 2026-53 순위 매칭 장소 (원문 /ko-kr/e/{slug}·순위/점수/변동·6개 출발지 거리·들어가는 코스)
├─ findings/index.html                데이터 발견 4건 + #paradox 역설 2건 + #blindspot AI 출발지 맹점 지수(6곳×5프로필) + 영수증 요약 표
├─ calendar/sangdo-family-young.ics   홈 기본 코스용 .ics
├─ galmanhande-weekly-friday.ics      매주 금요일 21:00 KST 반복 알림 .ics (RRULE)
├─ feed.xml                           정적 RSS 2.0 (발견 4 + 역설 2 + 맹점 + 영수증 + 주간 알림 = 10 item)
├─ screenshots/mobile-home.png · mobile-receipt.png · mobile-findings.png  (390×844 @2x = 780×1688)
├─ sitemap.xml                        56 URL · lastmod 2026-12-27
├─ robots.txt                         Allow: / + Sitemap
├─ og-image.png                       1200×630, 측정 주 2026-53 (?v=2026-53)
├─ ssg-manifest.json                  주·페이지 수·발견/역설/맹점/영수증 실수치·rss·weeklyIcs
└─ assets/index-*.js · index-*.css    Vite 산출물
```

- **모든 프리렌더 페이지**: 한 줄 고유 `<title>` · `<meta description>` · `<meta name="robots" content="index, follow">` · `<link rel="canonical">` · `og:*`(`og:locale ko_KR`, `?v=2026-53`) · `twitter:card/title/description` · JSON-LD · **RSS `<link rel="alternate">`** · 푸터 `.utility-bar`(주간 .ics·RSS). 56/56페이지를 `tests/v5-editorial-facts.test.mjs`가 전수 검사한다(홈도 meta를 한 줄로 정리).
- **하이드레이션 충돌 없음**: `docs/index.html`은 Vite 셸 그대로 두고 `<!-- SSG_FINDINGS_TEASER -->`·`#result`·`<!-- SSG_HOME -->`만 프리렌더가 채웁니다. JS가 켜지면 `src/main.js`가 `#result`·지도·조건 바를 다시 그리고 `#ssg-home`·신호 스트립은 유지합니다.
- **모바일 390px**: 문서 가로 넘침 0(`scrollWidth == innerWidth == 390`). 넓은 표는 700px 이하에서 행별 카드(`data-label`)로 쌓입니다.

---

## 8. 데이터 — 무엇이 실제 값이고 무엇이 추정인가

| 구분 | 내용 | 출처 |
|---|---|---|
| **실제 공개 값** | GenRank.com 주간 순위 5개 카테고리 top 50 — 관광 명소·쇼핑 거리 및 쇼핑 명소·박물관 및 문화 명소·엔터테인먼트 시설·문화 이벤트. 저장 스냅샷은 **API v2로 받은 2026-53주**(주 시작 2026-12-27, 수집 2026-12-28 08:54 KST, `apiConnected: true`, `collectionMethod: "api"`, 방법론 7.3). 각 행의 `rank`·`score`·`previousRank`·`slug` | `src/data/genrank-snapshot.json` (`npm run fetch:genrank`) |
| **예시·추정 값** | 장소 좌표(근사치), 직선거리의 도로 거리 환산(×1.32), 대중교통·차량 예상 시간, 환승 횟수, 주의 메모, 동행·연령대별 적합도 | `src/data/catalog.json` · `src/lib/geo.js` |
| **서울 인기 명소 코스** | 프로필·슬롯별 후보(`catalog.aiCandidates`) 중 GenRank 가중 점수가 가장 높은 장소 3곳 | `src/lib/course.js` `buildAiCourse` |
| **내 동네 동선 코스** | 출발지 권역 + 반경 3km 안 프로필 맞는 장소의 2~3곳 조합 중 조합 점수가 가장 낮은 곳 | `src/lib/course.js` `selectRouteCombo` |
| **주말 시간 도둑 영수증** | 위 두 코스의 왕복 시간·거리·환승 차이 + 서울 인기 코스 장소 GenRank 순위 근거 | `src/lib/receipt.js` `computeReceipt` |
| **AI 출발지 맹점 지수** | 왕복 시간·거리·환승·30분 내 도달 비율 가중 0~100 (위 2-2 산식) | `src/lib/receipt.js` `computeBlindSpot` |
| **데이터 발견 4건 + 역설 2건** | 스냅샷 + 6개 대표 출발지 좌표 + 카탈로그 52곳으로 계산 | `src/lib/findings.js` `computeFindings()` |
| **출발지 검색 인덱스** | 주요 서울·수도권 역·동네·랜드마크 232곳 근사 좌표 (네트워크 불필요) | `src/data/departure-index.json` |
| **검색 폴백·GPS** | Nominatim 공개 검색(1.2초 간격·캐시) / `navigator.geolocation` (브라우저 안에서만, 저장·전송 없음) | `src/lib/nominatim.js` · `geolocation.js` |

- **거리·시간 추정식**: 직선거리 Haversine × 1.32 = 도로km. 도보(직선 0.9km 미만) 14분/km, 대중교통 `5 + 2.7×도로km`분(환승 8km↑ 1회, 18km↑ 2회), 차량 `3 + 1.9×도로km`분.
- **GenRank 정규화 점수**: 카테고리 1위 점수로 나눈 0~1. 순위권(top 50) 밖 장소는 `null`이며 0점으로 추정하지 않습니다.
- **변동 가중**: `clamp((지난주 순위 − 이번 주 순위) ÷ 10, −1, 1)` — 신규 진입은 0.

---

## 9. 데이터 발견 4건 + 역설 2건 (실제 계산값 — `docs/findings/index.html`)

모든 숫자는 `computeFindings()`가 스냅샷·카탈로그에서 계산한 값을 그대로 렌더링합니다(하드코딩 없음). `tests/ssg-v2.test.mjs`·`tests/v3-receipt-rss.test.mjs`가 페이지의 수치·계산식·표본·측정 주·역설을 `computeFindings()` 결과와 대조합니다.

1. **`reach-30min`** — 2026-53 관광·문화·쇼핑 10위 안 서울 명소 10곳 중 대중교통 30분 안에 닿는 비율: **서울역 9/10(90%) · 상도동 5/10(50%) · 강남역 4/10(40%) · 홍대입구 7/10(70%) · 판교역 0/10(0%) · 수원역 0/10(0%)**.
2. **`course-time-gap`** — 서울 인기 코스 vs 내 동네 동선(6개 출발지 · 아이랑·유치·초등저 평균): **서울 인기 82.7분 · 25.1km vs 내 동네 23.8분 · 3.8km → 평균 58.9분 · 21.3km 차이**. 출발지별: 상도동 36분(13.3km) · 서울역 18분(7.1km) · 강남역 41분(15.7km) · 홍대입구 26분(11km) · 판교역 97분(33.1km) · 수원역 135분(48.2km).
3. **`radius-3km`** — 상위 20위 서울 명소 매칭 11곳 중 어느 대표 출발지의 반경 3km 안에라도 드는 곳: **5곳(45%)** — 서울역 4곳 · 강남역 1곳, **상도동·홍대입구·판교역·수원역은 0곳**.
4. **`genrank-weight-flips`** — 프로필 5종 × 3슬롯 **15칸 중 3칸** 선택 변경 + 상위 10위권 매칭 10곳 중 **8곳 순위 변동** (롯데월드몰 9→7 ▲2 · 남대문시장 12→10 ▲2 등).
5. **`paradox` #roundtrip-2h** — 3장 ① 참고: 왕복 2시간 이상 **강남역·상도동·서울역 0곳 · 홍대입구 1곳 · 판교역 9곳 · 수원역 10곳**.
6. **`paradox` #rank-time-inversion** — 3장 ② 참고: **홍대입구 쇼핑 7위 롯데월드몰 64분 vs 8위 여의도 더현대 서울 17분 → 47분 역전**, N서울타워 서울역 11분 ↔ 수원역 118분(107분 차이).
7. **`reversals` (v5 신규, `docs/findings/index.html#reversals`)** — GenRank 관광·문화·쇼핑 Top 10 매칭 서울 명소 10곳의 순위 순서와 출발지별 대중교통 도착 순서를 비교. 순위가 다른 41쌍 중 역전쌍: **강남역 9/41(22%) · 상도동 15/41(37%) · 판교역 14/41(34%) · 수원역 14/41(34%) · 서울역 18/41(44%) · 홍대입구 26/41(63%)**. 최대 역전: 홍대입구 7위 롯데월드몰 64분 ↔ 8위 여의도 더현대 서울 17분(47분). 계산은 `src/lib/reversal.js` `computeReversalStats()`이며 첫 화면 `#fact-strip` 2번째 칸·한 줄 사례가 이 값을 그대로 쓴다.

---

## 10. GenRank API v2 연동 — 데이터가 코스 계산의 입력이 되는 곳

GenRank.com API v2(<https://www.genrank.com/api/v2/docs.md>)를 서버 측에서만 호출합니다(CORS 없음·키를 번들에 넣지 않음).

- **사용 경로**: `GET https://www.genrank.com/api/v2/categories/{categoryKey}/rankings?language=ko&limit=50` — `scripts/fetch-genrank.mjs`(빌드 전 스냅샷 갱신) · `scripts/genrank-live-proxy.mjs`(로컬 dev/preview 프록시 `/__genrank/*`) · 스냅샷 응답 형식은 `src/lib/genrank.js` `buildSnapshotFromRankings()`.
- **카테고리 5개**: `places-travel-attractions`(관광 명소) · `places-shopping`(쇼핑 거리 및 쇼핑 명소) · `places-cultural`(박물관 및 문화 명소) · `places-entertainment`(엔터테인먼트 시설) · `events-cultural`(문화 이벤트).

| 모드 | 언제 | 어떻게 | 배지 |
|---|---|---|---|
| **라이브 API (배포본)** | `docs/` 빌드 (API로 받은 2026-53 스냅샷 포함) | `npm run fetch:genrank`로 받아 `src/data/genrank-snapshot.json` 저장(`apiConnected: true`) | `라이브 API` |
| **라이브 API (로컬)** | `npm run dev`/`preview` + `.env`의 `GENRANK_API_KEY` | Vite 서버 `/__genrank/*` 프록시(5분 캐시, `fresh=1` 건너뜀). 실패 시 스냅샷 폴백 + 배너 | `라이브 API` |
| **스냅샷 (폴백)** | API 미설정·실패·오프라인 | 저장 스냅샷 그대로 | `스냅샷` / 폴백 배너 |

```
정규화 점수 norm = 최고 배지의 score ÷ 그 카테고리 1위 score          (0~1)
변동 가중 momentum = clamp((previousRank − rank) ÷ 10, −1, 1)       (지난주 없으면 0)

서울 인기 코스 슬롯 선택:  score = 0.1×프로필 적합도 + 1.0×norm + 0.05×momentum
내 동네 동선 조합 선택:   score = 총 도로km − 0.55×적합도 합 − (3곳이면 0.9) − 1.0×norm 합 − 0.1×momentum 합
```

- **원문 링크**: 카테고리 에디션 `https://www.genrank.com/ko-kr/w/{measuredWeek}/c/{categoryKey}` (주차 라벨), 장소(브랜드) `https://www.genrank.com/ko-kr/e/{slug}`. 타임라인 배지·지도 팝업·정적 페이지 모두 `target="_blank" rel="noopener noreferrer"`.
- **장소 ↔ 순위 연결**: 순위 번호가 아니라 장소 ID(`placeId` = GenRank slug)로 찾아 순위가 바뀌어도 배지가 따라가고, top 50 밖이면 배지가 사라집니다.
- **주간 자동 갱신**: `.github/workflows/genrank-sync.yml` — 매주 월요일 09:00 KST(`cron '0 0 * * 1'`)에 `GENRANK_API_KEY` 시크릿이 있으면 `npm run fetch:genrank` → `npm test` → `npm run build` → 변경분 커밋. 시크릿이 없으면 API 호출 없이 안전하게 건너뜁니다. 루트 `genrank-sync-workflow.yml`도 같은 내용.
- **키 안전**: 실제 키 형태 문자열은 `docs/` 산출물 0건, 저장소에 `.env` 없음, 번들·워크플로에 실제 키 없음(`tests/ssg-v2.test.mjs`·`tests/v3-receipt-rss.test.mjs` 검사). `npm run build`는 키를 쓰지 않습니다.

---

## 11. 다음 행동 — .ics · 길찾기 · 공유 · 영수증

- **캘린더(.ics)** — `src/lib/ics.js` (외부 라이브러리 없음)
  - 코스 일정: 다음 토요일 오전 10:00~오후 4:00(KST), `VTIMEZONE Asia/Seoul`, `VALARM -PT30M`, 75옥텟 줄 접기, `validateIcs()` 검증. 앱 `#btn-add-ics` → `galmanhande-{출발지}-{동행}-{연령}-{날짜}.ics`, 정적 `compare/{region}/{profile}/course.ics` + 홈 `calendar/sangdo-family-young.ics`.
  - 주간 반복 리마인더: 4장 참고 — `docs/galmanhande-weekly-friday.ics`, `buildWeeklyReminderIcs()` · `validateWeeklyIcs()` · `nextFriday()`.
- **출발지 → 1번 장소 길찾기**: 결과 상단 네이버지도 · 카카오맵 · 구글맵 링크.
- **동행에게 링크 보내기**: `navigator.share` → 폴백 링크 복사 + 토스트. 공유 텍스트에 왕복 도둑맞은 시간·맹점 지수 포함.
- **영수증 PNG·복사**: `#btn-receipt-png` (`downloadReceiptCard`) · `#btn-receipt-copy` (`receiptText`). 요약 카드 PNG는 `#btn-save-card`.

---

## 12. 실행·재현·검증

```bash
npm ci
npm run dev          # 로컬 개발 서버 (Vite, .env 키가 있으면 라이브 API 프록시)
npm run build        # vite build → node scripts/prerender.mjs → docs/ (SSG 56 HTML·sitemap·robots·.ics·feed.xml·주간 .ics·screenshots)
npm run preview      # 빌드 결과 미리보기 (http://localhost:4173)
npm test             # 자기점검 90조합 + node --test 98건 (기존 90 + v5 8)
npm run fetch:genrank -- --dry-run   # GenRank API v2로 받아 변경 요약만 출력 (.env 필요)
npm run fetch:genrank                # 스냅샷 갱신 → npm test && npm run build
python3 scripts/render-og.py         # public/og-image.png (1200×630) 재렌더 (Playwright 필요)
```

**검증 결과 (v5 빌드, 2026-12-30)**
- `npm test`: 자기점검 **90조합 실패 0건** + `node --test` **98/98 통과** (기존 90 + `tests/v5-editorial-facts.test.mjs` 8건: 상투어 0건·역전율 실수치·fact-strip 위치/값·디자인 토큰·56페이지 SEO 전수·v4 보존/스크린샷).
- `npm run build`: `docs/ssg-manifest.json` — `week 2026-53 · comparePages 30 · placePages 24 · findingsPages 1 · totalHtml 56 · sitemapUrls 56`.
- Headless Chrome(Playwright Chromium) 모바일 **390×844** · 데스크톱 **1440×900** — **56페이지 전수**: 가로 넘침 **0**(`scrollWidth == 390`), 페이지 오류 0, 전부 `title`·100자 이상 `description`·`canonical` 존재. 홈 게임 콘솔 오류 0.
- 모바일 첫 화면 실측(390×844): 마스트헤드 0–52 · 헤드라인 52–107 · 조건 107–169 · 출처 169–191 · 지도 191–394 · 탭 381–427 · 대조표 435–707 · **실측 숫자 3칸(fact-strip) 715–839 — 한 화면(844) 안에 꽉 들어옴** · 실행 버튼 849–989.
- 동적 갱신: 홍대입구 → 헤드라인 `홍대입구 → 경의선 숲길 3곳 24분, 서울 인기 3곳은 50분` · `26/41`(63%) · `홍대입구 최대 역전 7위 롯데월드몰 64분 ↔ 8위 여의도 더현대 서울 17분 47분 차이`. 잠실역(커스텀) → `13/41`, `5위 경복궁 51분 ↔ 7위 롯데월드몰 6분 45분 차이`. 3종 상태 UI `empty · slow · error · ready` 모두 전환 확인.
- 스크린샷: `docs/screenshots/mobile-home.png`(v5)·`mobile-compare.png`·`mobile-findings.png`·`mobile-receipt.png` (780×1688 = 390×844 @2x), 검수 캡처 `/workspace/work/galmanhande-v5-shots/` (`mobile-home-v5.png` · `mobile-findings-v5.png` · `mobile-compare-v5.png` · `mobile-findings-reversals-v5.png` · `desktop-home-v5.png` · `report.json` · `interact.json` · `allpages.json`).
- v3 검증(영수증·맹점 지수·.ics·RSS·접근성)은 그대로 유지: `npm test`에 포함된 v3 테스트 9건 통과.

### 폴더 구조

```
index.html                       앱 셸 (hero·신호 스트립·폴백 배너·noscript·#result·#ssg-home, RSS alternate, 유틸 바)
src/main.js                      조건 바·탭·타임라인·근거·영수증·맹점 표·.ics/길찾기/공유·localStorage·오류/폴백·발견 티저
src/lib/course.js                서울 인기 코스(GenRank 가중 슬롯 선택)·내 동네 동선(GenRank 가중 조합)
src/lib/receipt.js               v3: 주말 시간 도둑 영수증·AI 출발지 맹점 지수·6곳 표·영수증 HTML/텍스트
src/lib/fact-strip.js           v5: 첫 화면 실측 숫자 3칸(38/50 · 15/41 · 0↔10 + 최대 역전 사례) HTML
src/lib/reversal.js             v5: 출발지 기준 순위 역전율(computeReversalStats·computeDepartureReversals)
src/lib/findings.js              데이터 발견 4건 + 역설 팩트 2건 + v5 역전율(computeFindings)·티저 HTML
src/lib/feed.js                  v3: 정적 RSS 2.0(feed.xml) 생성
src/lib/ics.js                   RFC 5545 .ics + 주간 반복 리마인더(nextFriday·buildWeeklyReminderIcs·validateWeeklyIcs)
src/lib/genrank.js               API v2 스냅샷 변환·배지 연결·정규화 점수/변동·출처/폴백
src/lib/geo.js / format.js / departure.js / departure-search.js / nominatim.js / geolocation.js / map.js
src/lib/share-card.js            요약 카드 PNG + v3 영수증 PNG 캔버스(buildReceiptCanvas)
src/data/genrank-snapshot.json   GenRank 2026-53 API v2 스냅샷 (5 카테고리 × top 50)
src/data/catalog.json            출발지 6 · 프로필 5 · aiCourses · aiCandidates · 장소 52
src/data/departure-index.json    내장 출발지 검색 인덱스 232곳
src/styles.css                   v5 「주말 신문 × 지도」 에디토리얼 토큰·레이어 + 앱 + SSG + v3·v4 규칙
scripts/fetch-genrank.mjs        GenRank API v2 → 스냅샷 갱신 (--dry-run, --week=)
scripts/genrank-live-proxy.mjs   Vite dev/preview 전용 /__genrank/* 라이브 프록시 (키 서버 측)
scripts/prerender.mjs            SSG: 홈 주입 · compare 30 · place 24 · findings · sitemap · robots · .ics · feed.xml · 주간 .ics
scripts/render-og.py             OG 이미지(1200×630) 렌더
scripts/selftest.mjs             자기점검 90조합
tests/genrank-sync.test.mjs      순위 변경·폴백·ID 방어·가중 선택
tests/genrank-proxy.test.mjs     프록시·fetch 스크립트 통합 (모의 GenRank 서버)
tests/departure-custom.test.mjs  출발지 검색·커스텀 출발지·URL·Nominatim·GPS
tests/ssg-v2.test.mjs            v2: SSG·발견·.ics·GenRank 가중·og·키 0건·워크플로 계약
tests/v3-receipt-rss.test.mjs    v3: 영수증·맹점 지수·역설·주간 .ics·RSS XML·README 상단·스크린샷·N서울타워 slug
tests/v4-inline-slim-state.test.mjs  v4: 인라인 링크·첫 화면 슬림화·지표 근거·3종 상태 UI·스크린샷·키 0건
tests/v5-editorial-facts.test.mjs   v5: 상투어 0건·역전율·fact-strip·디자인 토큰·56페이지 SEO 전수·v4 보존
public/screenshots/              v3 모바일 스크린샷 원본 (vite build가 docs/screenshots로 복사)
public/                          favicon.svg · og-image.png · .nojekyll
screenshots/                     v2 README용 렌더링 스크린샷 (모바일 390·데스크톱 1440 JPG)
docs/                            빌드 산출물 (SSG 56 HTML + sitemap + robots + .ics 32 + feed.xml + screenshots + assets)
```

---

## 13. 배포 (GitHub Pages)

- **브랜치 배포**: Settings → Pages → Source: `Deploy from a branch` → `main` / `/docs`.
- **Actions**: `.github/workflows/pages.yml` (`npm test` → `npm run build` → `pages` 아티팩트 `docs/`). Pages Source를 `GitHub Actions`로 변경하면 됩니다.
- `main` 머지 전에는 PR 미리보기로 검증합니다(**PR 생성까지만, `main` 머지 금지** — v5 브랜치 `feat/genrank-dev-v5-editorial-facts`).

---

## 14. AI 코딩 도구 사용 범위

- **AI 도구**: 에이전트형 AI 코딩 어시스턴트(LLM 기반).
- **AI가 한 일**: 코드·SSG 프리렌더·테스트·문서 초안, 빌드·테스트 실행, 헤드리스 브라우저 검증·스크린샷, 데이터 발견·역설·맹점 지수 계산.
- **사람이 한 일**: 서비스 아이디어·기획·이름(‘갈만한데’), 피드백(쉬운 문구·연령대 → 지도 앱 스타일·현실적 동선 → 반경 3km·2~3곳), 공모전 출품 범위·일정, 최종 검수·제출.
- **AI가 만들지 않은 것**: 실제 사용자 반응·조회수, 없는 방문 후기·수치. 모든 숫자는 스냅샷·좌표·이동 추정식에서 계산한 값만 씁니다.

---

## 15. 한계와 다음 단계

- **한계**: 좌표는 근사치, 이동시간은 직선거리 기반 추정(실제 노선·주말 정체·대기 미반영), 경로선은 직선 연결. 맹점 지수의 기준값(180분·80km·4회)과 가중치는 서비스가 정한 상대 지표이므로 절대적 손해액이 아닌 출발지 간 비교용입니다. 내 동네 동선은 반경 3km·총 1.5~5.5km·15~28분으로 짧게 잡아 반경 밖 인기 장소는 후보에서 빠집니다. GenRank API는 CORS가 없어 정적 배포에서 직접 부르지 않고, API로 갱신한 스냅샷 또는 로컬 dev/preview 프록시만 씁니다.
- **다음 단계**: ① `aiCandidates`를 GenRank 상위권 신규 장소로 자동 확장 ② 카카오·네이버 길찾기 API로 실제 이동시간·환승 최소 동선 ③ 장소별 영업시간·휴무·행사 일정 반영 ④ 검색한 동네 자체의 장소 데이터 확장 ⑤ 주간 스냅샷이 바뀌면 `feed.xml`·영수증 예시도 자동 갱신(이미 빌드 시 재계산).

---

## 16. 라이선스

MIT License — [`LICENSE`](./LICENSE).

순위 데이터 출처: **GenRank.com** (GenRank.com API v2 · 측정 주 2026-53 스냅샷 · <https://www.genrank.com/ko-kr/w/2026-53/c/places-travel-attractions>). 지도 데이터 © OpenStreetMap contributors. 글꼴 Pretendard (SIL Open Font License).
