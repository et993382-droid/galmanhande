# 갈만한데 — 출발지 기준 주말 나들이 동선 비교

**금요일 밤 9시, 내일 갈 곳 정하는 부모님을 위한 출발지 기준 주말 코스 비교.** 출발 동네와 동행(연령)을 고르면 GenRank.com 주간 순위(측정 주 **2026-53**)를 가중한 **서울 인기 명소 코스**와 **내 동네 권역 동선 코스**를 지도·경로 타임라인·이동 거리/시간으로 나란히 비교하는 웹앱입니다.

- 배포 주소: <https://et993382-droid.github.io/galmanhande/>
- 공모전: **GenRank.com 개발·영상 공모전 2027** (개발 트랙 + 영상 트랙 동시 출품)
- 영상 트랙 40초 대본: [`VIDEO_SCRIPT.md`](./VIDEO_SCRIPT.md)
- **v2 브랜치**: `feat/genrank-dev-v2-ssg-findings` — 1차 점수(34.0/80) 감점 사유를 정면 반영한 SSG·GenRank 가중 계산·데이터 발견·.ics·오류 폴백·OG 최신화

| 모바일 첫 화면 (390×844) | 데스크톱 첫 화면 (1440×900) |
|---|---|
| ![모바일 첫 화면](./screenshots/mobile-home-390x844.jpg) | ![데스크톱 첫 화면](./screenshots/desktop-home-1440x900.jpg) |

| AI 가중 근거 (모바일) | 실행 버튼·.ics (모바일) | 오프라인 폴백 배너 (모바일) |
|---|---|---|
| ![AI 가중 근거](./screenshots/mobile-ai-reason.jpg) | ![실행 버튼](./screenshots/mobile-result-actions.jpg) | ![오프라인 폴백](./screenshots/mobile-offline-fallback.jpg) |

| 비교 정적 페이지 (모바일 390) | 발견 리포트 (모바일 390) | 장소 페이지 (데스크톱) |
|---|---|---|
| ![비교 페이지](./screenshots/mobile-compare-390x844.jpg) | ![발견 리포트](./screenshots/mobile-findings-390x844.jpg) | ![장소 페이지](./screenshots/desktop-place-nseoultower-1440x900.jpg) |

---

## 1. v2에서 바뀐 것 (GenRank 개발 트랙 1차 34.0/80 → v2)

| 감점 사유 (1차) | v2 대응 | 확인 방법 |
|---|---|---|
| `docs/index.html`이 320자 빈 SPA 셸 → 검색 노출 3/10 · 디자인 근거 4/10 | **SSG 프리렌더** `scripts/prerender.mjs`가 `npm run build` 때 **정적 HTML 56개**(홈 1 · 비교 30 · 장소 24 · 발견 1)와 `sitemap.xml` · `robots.txt`를 생성. `docs/index.html` 본문 텍스트 **약 9,100자**(JS 꺼진 curl에서도 코스 비교·발견·장소명·이동 거리/시간·`측정 주 2026-53`·클릭 가능한 `GenRank.com` 링크 읽힘) | `curl -s https://et993382-droid.github.io/galmanhande/ \| grep "보라매공원"` |
| AI 코스·이동 계산은 저장된 장소 정보, GenRank 응답은 배지에만 → 데이터 새 쓰임 3.7 · 핵심 기능 3.3 | GenRank API v2 `2026-53` 스냅샷의 **순위(rank)·점수(score)·이전 순위(previousRank)** 를 **서울 인기 코스 슬롯 후보 선택**과 **내 동네 동선 조합 점수**의 실제 입력으로 사용. 선택 과정·점수·2위 후보·변동을 코스 아래 `GenRank 가중 계산 근거`에 전부 공개 | `src/lib/course.js` `buildAiCourse` · `selectRouteCombo`, `tests/ssg-v2.test.mjs` |
| "이 서비스가 아니면 알 수 없던 사실" 부재 | **데이터 발견 4건**을 `src/lib/findings.js` `computeFindings()`로 실제 계산 → 첫 화면 신호 스트립 + 패널 하단 + `/findings/` 리포트 (계산식·표본·측정 주·GenRank 링크 명시) | 아래 6장 |
| 사용자·순간·재방문·다음 행동 부재 | 첫 화면 한 줄 가치 제안("금요일 밤 9시…") · `localStorage` 최근 출발지/동행/연령/관심 코스 자동 저장·복원 · **지난번에 본 코스 이어 보기** · **측정 주 2026-53 업데이트** · **캘린더(.ics)** · **출발지→1번 장소 길찾기(네이버/카카오/구글)** · **동행에게 링크 보내기(Web Share API→복사 폴백)** | 아래 3·8장 |
| 오류·빈 결과·주간 갱신·OG 캐시 | 검색 결과 없음/GPS 권한 거부/오프라인/API 실패에 안내 + **`[다시 시도]`** 버튼 + **스냅샷 폴백 배너**("지난 수집본 2026-53 기준") · `.github/workflows/genrank-sync.yml` 주간 자동 갱신(시크릿 없으면 안전 스킵) · OG 이미지 `og-image.png` 1200×630을 **측정 주 2026-53**으로 새로 렌더, 모든 HTML `og:image`에 `?v=2026-53` | 아래 5·7장 |
| 검증 | `npm test` = 자기점검 90조합 + 단위/SSG 테스트 **71건 전부 통과**, Headless Chrome 모바일(390×844)·데스크톱(1440×900) **콘솔 오류 0건**, 가로 넘침 0 | 아래 9장 |

---

## 2. 왜 만들었나

주말 나들이를 AI에게 물으면 늘 그럴듯한 서울 인기 명소를 3곳 골라 줍니다. 문제는 **어디서 출발하는지**를 묻지 않는다는 점입니다.

- 예: 상도동에서 `경복궁 → 광장시장 → N서울타워`(도심·남산권)를 그대로 따라가면, 출발지에서 경복궁까지 12km · 37분, 코스 전체 이동 **18km · 1시간 3분**, 환승 1회. 반면 같은 조건에서 출발지 권역 안에서 동선을 정리하면 `보라매공원 → 보라매공원 카페거리 → 보라매안전체험관` **4.6km · 27분**. 차이 **13.3km · 36분**(편도 추정, 왕복 1시간 12분).
- 출발지가 인기 코스 권역과 겹치면 차이가 작거나 없습니다. 예: 홍대입구 · 친구는 서울 인기 코스(`경의선 숲길 → 연남동 → 홍대`)와 내 동네 동선이 같아 이동 2.2km · 24분으로 차이 0.

**갈만한데**는 서울 인기 명소 코스가 얼마나 먼지를 과장하는 대신, 같은 출발지 기준으로 내 동네 권역 동선 코스와 이동 거리·시간을 공정하게 나란히 보여 줍니다.

| | 서울 인기 코스(출발지 미고려) | 내 동네 동선 |
|---|---|---|
| 고르는 법 | 프로필·슬롯별 후보(`aiCandidates`) 중 **GenRank 가중 점수**(0.1×적합도 + 1.0×정규화 점수 + 0.05×변동 가중)가 가장 높은 장소 | 출발지 권역 + 반경 3km 안의 프로필 맞는 장소를 오전·점심·오후로 이어, 총 이동 1.5~5.5km · 15~28분 예산 안 조합 중 **총 도로km − 0.55×적합도 − (3곳 0.9) − 1.0×정규화 점수 합 − 0.1×변동 가중 합**이 가장 낮은 조합 |
| 상도동 · 아이랑 · 유치·초등저 | 경복궁 → 광장시장 → N서울타워 (**18km · 1시간 3분**) | 보라매공원 → 보라매공원 카페거리 → 보라매안전체험관 (**4.6km · 27분**) |
| 지도 | 오렌지브라운 점선 `#C2410C` | 파랑 실선 `#2563EB` |

---

## 3. 화면 구성 — 지도/길찾기 앱 스타일 + v2

- **이모지 0개**, 흰 바탕 · `1px #E5E7EB` 헤어라인 · 8~12px 라운드.
- **첫 화면(모바일 390×844)**: 앱바(브랜드 · `데이터 발견` · `코스 비교` · `라이브 API`) → **한 줄 가치 제안**(`금요일 밤 9시, 내일 갈 곳 정하는 부모님을 위한 출발지 기준 주말 코스 비교`) → **신호 스트립**(`측정 주 2026-53 업데이트` · 최근 코스 · `지난번에 본 코스 이어 보기` + 데이터 발견 4건 링크) → 조건 바(출발·동행·연령) → 출처 스트립(`출처: GenRank.com · 측정 주 2026-53`) → 지도 → 시트형 결과(실행 버튼 → 비교 요약 → 코스 타임라인). 844px 높이 안에 실행 버튼과 비교 요약까지 들어옵니다(실측 panel top 546px · compare bottom 829px).
- **실행 버튼(결과 상단)**: `캘린더에 추가 (.ics)` · `출발지 → 1번 장소 길찾기`(네이버지도/카카오맵/구글맵 실제 링크) · `동행에게 링크 보내기`(Web Share API, 없으면 링크 복사 + 토스트).
- **GenRank 가중 계산 근거**: 코스마다 `<details>`로 슬롯별 선택 점수·GenRank 순위/점수/지난주 변동·2위 후보·적합도만 볼 때와 달라진 칸, 내 동네 동선의 조합 점수·다음 후보·반영된 GenRank를 표시. 서울 인기 코스 각 장소 아래에도 한 줄 선택 근거(`후보 3곳 중 GenRank 가중 1위 — …`)가 붙습니다.
- **자동 저장·복원**: `localStorage['galmanhande:v2:recent']`에 최근 출발지·동행·연령·관심 코스(mode)·코스 요약·측정 주를 저장. URL에 `from`이 없으면 자동 복원, 공유 링크(`?from=…`)로 열면 URL 조건을 쓰되 저장된 ‘지난번에 본 코스’는 덮어쓰지 않아 이어 보기 버튼으로 돌아갈 수 있습니다. 이전 주 스냅샷으로 저장된 최근 코스는 `측정 주 2026-52 → 2026-53 업데이트`로 표시.
- **출발지 선택 시트**: 동네·역 검색(내장 232곳) + OpenStreetMap Nominatim 폴백 + `내 위치`(GPS). 결과 없음·검색 실패·위치 권한 거부 시 안내 문구와 **`다시 시도`** 버튼(같은 검색/위치 요청을 다시 실행).
- **오류·오프라인 폴백**: 오프라인이면 `오프라인 상태입니다 — 지난 수집본 2026-53 스냅샷 기준으로 보여 드립니다.`, 라이브 API 실패 시 `실시간 API를 불러오지 못해 지난 수집본 2026-53 스냅샷 기준으로 보여 드립니다.` 배너 + `다시 시도`. 계산 오류 화면에도 `다시 시도`.
- **조건 바·탭·지도·공유**: 기존 v1 그대로 — `서울 인기 코스` / `내 동네 동선` / `둘 다 보기`, Leaflet+OpenStreetMap, 1080×1350 요약 카드 PNG, 텍스트/링크 복사.
- **정적 리포트**: 패널 하단 `#ssg-home`에 발견 4건·기본 조건 요약·GenRank 매칭 장소 24곳·비교 페이지 30개 링크·출처 에디션 링크. JS가 꺼져 있어도 같은 내용이 정적으로 보입니다(`<noscript>` 안내 포함).

---

## 4. SSG 정적 페이지 구조

`npm run build` = `vite build` → `node scripts/prerender.mjs`.

```
docs/
├─ index.html                          홈 1개 — 빈 셸 대신 기본 조건(상도동·아이랑·유치·초등저) 코스 비교·실행 링크·발견 4건·장소 24곳·비교 링크 30개가 정적으로 들어 있음 (본문 텍스트 약 9,100자, JS 켜지면 앱이 #result를 다시 그려 하이드레이션)
├─ compare/{region}/{profile}/index.html  30개 (출발지 6 × 프로필 5: family-toddler·family-young·family-older·couple·friends)
│   └─ course.ics                      같은 폴더의 RFC 5545 .ics (토요일 10:00~16:00)
├─ place/{GenRank slug}/index.html    24개 — GenRank 2026-53 순위에 실제 매칭된 장소 (원문 /ko-kr/e/{slug} 링크·순위/점수/지난주 변동·6개 출발지 거리·이 장소가 들어가는 코스)
├─ findings/index.html                데이터 발견 4건 전체 리포트 (계산식·표본·표·GenRank 링크·재현 방법)
├─ calendar/sangdo-family-young.ics   홈 기본 코스용 .ics
├─ sitemap.xml                        56 URL · lastmod 2026-12-27
├─ robots.txt                         Allow: / + Sitemap
├─ og-image.png                       1200×630, 측정 주 2026-53으로 새로 렌더 (public/og-image.png ← scripts/render-og.py)
├─ ssg-manifest.json                  프리렌더 결과 요약 (주·페이지 수·발견 실수치)
└─ assets/index-*.js · index-*.css    Vite 산출물
```

- **모든 프리렌더 페이지**: 고유 `<title>`·`<meta description>`·`<link rel="canonical">`·`og:title`·`og:description`·`og:image`(`…/og-image.png?v=2026-53`)·`twitter:card`·JSON-LD. 각자 상대 경로(`../../../assets/…`)로 같은 CSS를 씁니다.
- **하이드레이션 충돌 없음**: `docs/index.html`은 Vite 셸 그대로 두고 `<!-- SSG_FINDINGS_TEASER -->`·`#result`·`<!-- SSG_HOME -->`만 프리렌더가 채웁니다. JS가 켜지면 `src/main.js`가 `#result`와 지도·조건 바를 다시 그리고 `#ssg-home`·신호 스트립은 그대로 유지합니다. JS가 꺼지면 정적 본문과 정적 `.ics`·길찾기 링크가 그대로 동작합니다.
- **모바일 390px**: 문서 가로 넘침 0(`scrollWidth == innerWidth`). 열이 많은 표는 `.ssg-table-wrap` 가로 스크롤(`.ssg-table--wide min-width 620px`)로 읽습니다.

---

## 5. 데이터 — 무엇이 실제 값이고 무엇이 추정인가

| 구분 | 내용 | 출처 |
|---|---|---|
| **실제 공개 값** | GenRank.com 주간 순위 5개 카테고리 top 50 — 관광 명소·쇼핑 거리 및 쇼핑 명소·박물관 및 문화 명소·엔터테인먼트 시설·문화 이벤트. 저장 스냅샷은 **API v2로 받은 2026-53주**(주 시작 2026-12-27, 수집 2026-12-28 08:54 KST, `apiConnected: true`, `collectionMethod: "api"`, 방법론 7.3). 각 행의 `rank`·`score`·`previousRank`·`slug` | `src/data/genrank-snapshot.json` (`npm run fetch:genrank`) |
| **예시·추정 값** | 장소 좌표(근사치), 직선거리의 도로 거리 환산(×1.32), 대중교통·차량 예상 시간, 환승 횟수, 주의 메모, 동행·연령대별 적합도 | `src/data/catalog.json` · `src/lib/geo.js` |
| **서울 인기 명소 코스** | 프로필·슬롯별 후보(`catalog.aiCandidates`) 중 GenRank 가중 점수가 가장 높은 장소 3곳(오전·점심·오후) | `src/lib/course.js` `buildAiCourse` |
| **내 동네 동선 코스** | 출발지 권역 + 반경 3km 안 프로필 맞는 장소의 2~3곳 조합 중 조합 점수가 가장 낮은 곳 | `src/lib/course.js` `selectRouteCombo` |
| **데이터 발견** | 위 스냅샷 + 6개 대표 출발지 좌표 + 카탈로그 52곳으로 계산한 4건 | `src/lib/findings.js` `computeFindings()` |
| **출발지 검색 인덱스** | 주요 서울·수도권 역·동네·랜드마크 232곳 근사 좌표 (네트워크 불필요) | `src/data/departure-index.json` |
| **검색 폴백·GPS** | Nominatim 공개 검색(1.2초 간격·캐시) / `navigator.geolocation` (브라우저 안에서만, 저장·전송 없음) | `src/lib/nominatim.js` · `geolocation.js` |

- **거리·시간 추정식**: 직선거리 Haversine × 1.32 = 도로km. 도보(직선 0.9km 미만) 14분/km, 대중교통 `5 + 2.7×도로km`분(환승 8km↑ 1회, 18km↑ 2회), 차량 `3 + 1.9×도로km`분.
- **GenRank 정규화 점수**: 카테고리마다 점수 스케일이 달라(예: 2026-53 문화 1위 204.5 vs 쇼핑 1위 98.9) `score ÷ 카테고리 1위 점수`(0~1)로 비교합니다. 장소에 배지가 여러 개면 정규화 점수가 가장 높은 배지를 씁니다. **순위권(top 50) 밖 장소는 `null`이며 0점으로 추정하지 않습니다**(가중치에서 0으로 계산될 뿐, 배지·점수는 만들지 않음).
- **변동 가중**: `clamp((지난주 순위 − 이번 주 순위) ÷ 10, −1, 1)` — 지난주보다 오른 장소에 가점, 내린 장소에 감점. `previousRank`가 없는 신규 진입은 0.

---

## 6. 데이터 발견 4건 (실제 계산값 — `docs/findings/index.html`)

모든 숫자는 `computeFindings()`가 스냅샷·카탈로그에서 계산한 값을 그대로 렌더링합니다(하드코딩 없음). `tests/ssg-v2.test.mjs`가 페이지의 수치·계산식·표본·측정 주를 `computeFindings()` 결과와 대조합니다.

1. **`reach-30min` — GenRank 2026-53 관광·문화·쇼핑 10위 안 서울 명소 10곳 중 대중교통 30분 안에 닿는 비율**  
   실수치: **서울역 9/10(90%) · 상도동 5/10(50%) · 강남역 4/10(40%) · 홍대입구 7/10(70%) · 판교역 0/10(0%) · 수원역 0/10(0%)**  
   표본: 관광·문화·쇼핑 각 top 10(순위 행 30개) 중 카탈로그에 좌표·placeId로 실제 매칭된 서울 장소 10곳(중복 제거) × 6개 출발지. 계산식: `이동시간 = 앱 추정식, ≤30분 장소 수 ÷ 표본 수`.
2. **`course-time-gap` — 서울 인기 코스 vs 내 동네 동선, 6개 출발지 평균 이동 시간**  
   실수치: 아이랑·유치·초등저 기준 **서울 인기 코스 평균 82.7분 · 25.1km vs 내 동네 동선 평균 23.8분 · 3.8km → 평균 58.9분 · 21.3km 차이**. 출발지별 차이: 상도동 36분(13.3km) · 서울역 18분(7.1km) · 강남역 41분(15.7km) · 홍대입구 26분(11km) · 판교역 97분(33.1km) · 수원역 135분(48.2km).  
   표본: 6개 대표 출발지 × family:young 프로필, `buildResult`의 `ai.totalMinutes/Km`·`route.totalMinutes/Km` 6곳 산술평균(소수 1자리).
3. **`radius-3km` — GenRank 상위 20위 서울 명소 중 내 동네 반경 3km 안에 드는 곳**  
   실수치: 매칭 11곳 중 어느 대표 출발지의 반경 3km 안에라도 드는 곳은 **5곳(45%)** — 서울역 4곳(남대문시장 0.9km·N서울타워 1.6km·명동 1.6km·경복궁 2.9km), 강남역 1곳(신세계백화점 강남점 2.8km). **상도동·홍대입구·판교역·수원역은 0곳**. 상도동에서 가장 가까운 상위 20위 명소는 여의도 더현대 서울 3.1km(대중교통 16분)로 반경 밖.  
   표본: 관광·문화·쇼핑 각 top 20(순위 행 60개) 중 매칭된 서울 장소 11곳(중복 제거) × 6개 출발지. 계산식: `Haversine ≤ 3km(카탈로그 routeMaxKm)` 합집합.
4. **`genrank-weight-flips` — GenRank 가중치가 바꾼 서울 인기 코스 칸과 이번 주 순위 변동**  
   실수치: 프로필 5종 × 3슬롯 = **15칸 중 3칸** 선택 변경 — ① 아이랑·유치·초등저 오후: 적합도만 볼 때 국립중앙박물관 어린이박물관(0.455점) → **N서울타워(1.200점)** ② 아이랑·초등고+ 점심: 노량진 수산시장(0.300점) → **여의도 더현대 서울(0.719점)** ③ 커플 오전: 덕수궁 돌담길(0.300점) → **청계천(0.333점)**.  
   이번 주 상위 10위권 매칭 10곳 중 **8곳 순위 변동**: 롯데월드몰 9→7(▲2) · 남대문시장 12→10(▲2) · 신세계백화점 강남점 2→1(▲1) · 서울숲 3→2(▲1) · 광장시장 4→3(▲1) · 경복궁 6→5(▲1) · 명동 1→2(▼1) · 여의도 더현대 서울 7→8(▼1).  
   계산식: `0.1×적합도 + 1.0×(점수 ÷ 카테고리 1위 점수) + 0.05×변동 가중`, 적합도 최고 후보와 다르면 ‘바뀐 칸’.

---

## 7. GenRank API v2 연동 — 데이터가 코스 계산의 입력이 되는 곳

GenRank.com API v2(<https://www.genrank.com/api/v2/docs.md>)를 서버 측에서만 호출합니다(CORS 없음·키를 번들에 넣지 않음).

| 모드 | 언제 | 어떻게 | 배지 |
|---|---|---|---|
| **라이브 API (배포본)** | `docs/` 빌드 (API로 받은 2026-53 스냅샷 포함) | `npm run fetch:genrank`로 받아 `src/data/genrank-snapshot.json`에 저장(`apiConnected: true`) | `라이브 API` |
| **라이브 API (로컬)** | `npm run dev`/`preview` + `.env`의 `GENRANK_API_KEY` | Vite 서버 `/__genrank/*` 프록시(5분 캐시, `fresh=1`은 건너뜀). 실패 시 전체 스냅샷 폴백 + 배너 | `라이브 API` |
| **스냅샷 (폴백)** | API 미설정·실패·오프라인 | 저장 스냅샷 그대로 | `스냅샷` / 폴백 배너 |

### 가중 계산식 (v2의 핵심)

```
정규화 점수 norm = 최고 배지의 score ÷ 그 카테고리 1위 score          (0~1)
변동 가중 momentum = clamp((previousRank − rank) ÷ 10, −1, 1)       (지난주 없으면 0)

서울 인기 코스 슬롯 선택:  score = 0.1×프로필 적합도 + 1.0×norm + 0.05×momentum
  → 카탈로그 aiCandidates[profile][slot] 후보 중 score 최대. 동점이면 후보 목록 순서.
내 동네 동선 조합 선택:   score = 총 도로km − 0.55×적합도 합 − (3곳이면 0.9) − 1.0×norm 합 − 0.1×momentum 합
  → 예산(1.5~5.5km · 15~28분) 안 조합 중 score 최소.
```

- **AI 후보 슬롯 예시 (상도동 · 아이랑 · 유치·초등저, 2026-53)** — 오전: 경복궁 0.767점(관광 8위·54.8114점, 정규화 0.47, ▼1 하락, 적합도 3) vs 청계천 0.333점 vs 남산골 0.200점 → 경복궁. 점심: 광장시장 1.143점(쇼핑 3위·92.6963점, ▲1) vs 명동 1.061점(쇼핑 2위·95.5231점, ▼1) vs 남대문시장 0.698점 → 광장시장. 오후: N서울타워 1.200점(관광 1위·116.1471점) vs 국립중앙박물관 1.200점(문화 1위·204.5363점) → 후보 순서로 N서울타워(적합도만 볼 때 어린이박물관에서 변경).
- **내 동네 동선 예시 (서울역 · 아이랑 · 유치·초등저)**: `서울로7017 → 남대문시장 → N서울타워` 2.9km·24분, 조합 score = 2.9 − 0.55×4 − 0.9 − GenRank 가중(남대문시장 쇼핑 10위 0.588 + N서울타워 관광 1위 1.0 + 변동) = -0.20점대. 후보 조합 점수·GenRank 반영 내역은 각 결과의 `GenRank 가중 계산 근거`와 비교 페이지에 그대로 표시됩니다.
- **스냅샷이 바뀌면 선택도 바뀝니다** — `tests/ssg-v2.test.mjs`: 명동 점수를 1위로 올리면 young 점심이 광장시장→명동으로 바뀌고, 광장시장이 순위권에서 빠지면 명동으로 바뀌며, N서울타워 `previousRank`를 바꾸면 서울역 동선 score가 달라지는 것을 검증합니다.
- **원문 링크**: 카테고리 에디션 `https://www.genrank.com/ko-kr/w/{measuredWeek}/c/{categoryKey}` (주차 라벨; weekStart 날짜는 404), 장소(브랜드) `https://www.genrank.com/ko-kr/e/{slug}`. 타임라인 배지·지도 팝업·정적 페이지 모두 `target="_blank" rel="noopener noreferrer"`.
- **장소 ↔ 순위 연결**: 순위 번호가 아니라 장소 ID(`placeId` = GenRank slug)로 찾아 순위가 바뀌어도 배지가 따라가고, top 50 밖으로 나가면 배지가 사라집니다.
- **주간 자동 갱신**: `.github/workflows/genrank-sync.yml` — 매주 월요일 09:00 KST(`cron '0 0 * * 1'`)에 `GENRANK_API_KEY` 시크릿이 있으면 `npm run fetch:genrank` → `npm test` → `npm run build`(SSG·발견·.ics 재생성) → 변경분 커밋. 시크릿이 없으면 API 호출·커밋 없이 **안전하게 건너뛰고** 테스트·빌드만 확인합니다. 루트 `genrank-sync-workflow.yml`도 같은 내용으로 둡니다.
- **키 안전**: `grk_` 문자열은 `docs/` 산출물에 0건, 저장소에 `.env` 없음, 번들·워크플로에 실제 키 없음(`tests/ssg-v2.test.mjs` 검사). `npm run build`는 키를 쓰지 않습니다.

---

## 8. 다음 행동 — .ics · 길찾기 · 공유

- **캘린더(.ics)** — `src/lib/ics.js` (외부 라이브러리 없음)
  - RFC 5545: `BEGIN:VCALENDAR`/`VERSION:2.0`/`PRODID`/`VTIMEZONE Asia/Seoul`/`VEVENT`(`UID`·`DTSTAMP`·`DTSTART;TZID=Asia/Seoul`·`DTEND`·`SUMMARY`·`LOCATION`·`GEO`·`DESCRIPTION`·`URL`·`VALARM -PT30M`).
  - 일정: **다음 토요일 오전 10:00~오후 4:00**(KST) — 예: 2026-12-28(월) 빌드 → **2027-01-02(토)**. 오늘 토요일이고 10시 전이면 오늘, 10시 이후면 다음 주 토요일.
  - `DESCRIPTION`: 내 동네 동선·서울 인기 코스 경유지, 슬롯, 장소별 GenRank 순위/점수, 이동 차이, `출처: GenRank.com · 측정 주 2026-53`, 페이지 URL.
  - **75옥텟 줄 접기**(한글 글자 단위, CRLF+공백), TEXT 이스케이프(`\\ ; , \n`). `validateIcs()`로 구조·시각·토요일 검증.
  - 앱: `#btn-add-ics` → Blob 다운로드(`galmanhande-{출발지}-{동행}-{연령}-{날짜}.ics`). 정적 페이지: `compare/{region}/{profile}/course.ics` + 홈 `calendar/sangdo-family-young.ics`.
- **출발지 → 1번 장소 길찾기**: 결과 상단에 네이버지도(`map.naver.com/p/directions/…/-/transit`), 카카오맵(`map.kakao.com/link/from/…/to/…`), 구글맵(`google.com/maps/dir/?api=1&origin=…&destination=…&travelmode=transit`) 링크.
- **동행에게 링크 보내기**: `navigator.share`가 있으면 공유 시트, 없으면(또는 실패) 조건 URL 클립보드 복사 + 토스트. 공유 URL은 `?from=…&with=…&mode=…&age=…`(직접 고른 출발지는 `&lat=&lng=&label=`).

---

## 9. 실행·재현·검증

```bash
npm ci
npm run dev          # 로컬 개발 서버 (Vite, .env 키가 있으면 라이브 API 프록시)
npm run build        # vite build → node scripts/prerender.mjs → docs/ (SSG 56 HTML·sitemap·robots·.ics)
npm run preview      # 빌드 결과 미리보기 (http://localhost:4173)
npm test             # 자기점검 90조합 + node --test 71건 (순위/폴백/커스텀 출발지/SSG v2)
npm run fetch:genrank -- --dry-run   # GenRank API v2로 받아 변경 요약만 출력 (.env 필요)
npm run fetch:genrank                # 스냅샷 갱신 → npm test && npm run build
python3 scripts/render-og.py         # public/og-image.png (1200×630) 재렌더 (Playwright 필요)
```

**검증 결과 (v2 빌드, 2026-12-28)**
- `npm test`: 자기점검 **90조합 실패 0건** + `node --test` **71/71 통과** (기존 63 + 신규 `tests/ssg-v2.test.mjs` 8건: SSG 산출물·홈 글자수≥2,500·compare 30 고유 메타·place 원문 링크·findings 수치 일치·sitemap/robots·모든 HTML og:image `?v=2026-53`·`grk_` 0건·.ics RFC 5545·GenRank 가중 선택과 스냅샷 변화 반응·소스 계약).
- Headless Chrome(Playwright Chromium) 모바일 **390×844** · 데스크톱 **1440×900**:
  - 콘솔 오류 **0건** (홈·정적 비교/발견/장소·데스크톱 모두), 문서 가로 넘침 0.
  - 모바일 첫 화면: hero 65px · 신호 59px · 조건 54px · 출처 25px · 지도 304px(→ y560) · 패널 시작 546px · 실행 버튼 601~696px · 비교 요약 708~829px.
  - 동작 확인: `.ics` 다운로드(`galmanhande-sangdo-family-young-2027-01-02.ics`, 2,206B, VCALENDAR·토 10:00/16:00·보라매공원·GenRank 2026-53 포함) · 공유 폴백 토스트 · `localStorage` 최근 조건 자동 복원 및 `측정 주 2026-52 → 2026-53 업데이트` 표시 · 공유 링크로 열었을 때 `지난번에 본 코스: 강남역 · 커플` 이어 보기 복귀 · GPS 권한 거부 → `다시 시도` → 호출 2회 만에 성공(`내 위치 (상도동 근처)`) · 검색 결과 없음 → `다시 시도` 재요청(2회) · 오프라인 배너·재시도 오프라인 안내·온라인 복귀 시 숨김 · API 500 목 폴백 배너(`실시간 API를 불러오지 못해 지난 수집본 2026-53 스냅샷 기준으로 보여 드립니다.`)와 결과 유지.
- 스크린샷 산출물: `/workspace/work/galmanhande-v2-shots/` (19장 + `report.json`·`final_report.json`), 저장소 대표본 `screenshots/`(12장 JPG).
- `docs/ssg-manifest.json`: `week 2026-53 · comparePages 30 · placePages 24 · findingsPages 1 · totalHtml 56 · sitemapUrls 56`.

### 폴더 구조

```
index.html                       앱 셸 (hero·신호 스트립·폴백 배너·noscript 폴백·#result·#ssg-home 자리표시자, 메타/OG)
src/main.js                      조건 바·탭·타임라인·근거·.ics/길찾기/공유·localStorage·오류/폴백·발견 티저·라이브 갱신
src/lib/course.js                서울 인기 코스(GenRank 가중 슬롯 선택)·내 동네 동선(GenRank 가중 조합)·배지·근거 메타
src/lib/genrank.js               API v2 스냅샷 변환·배지 연결·정규화 점수/변동(genrankSignal)·출처/폴백
src/lib/findings.js              데이터 발견 4건 계산(computeFindings)·티저 HTML
src/lib/ics.js                   RFC 5545 .ics 생성·줄 접기·validateIcs·nextSaturday
src/lib/geo.js / format.js / departure.js / departure-search.js / nominatim.js / geolocation.js / map.js / share-card.js
src/data/genrank-snapshot.json   GenRank 2026-53 API v2 스냅샷 (5 카테고리 × top 50, rank·score·previousRank·slug)
src/data/catalog.json            출발지 6 · 프로필 5 · aiCourses · aiCandidates · 장소 52 (좌표·프로필·주의 메모·zone·genrank 참조)
src/data/departure-index.json    내장 출발지 검색 인덱스 232곳
src/styles.css                   앱 + SSG 스타일
scripts/fetch-genrank.mjs        GenRank API v2 → 스냅샷 갱신 (--dry-run, --week=)
scripts/genrank-live-proxy.mjs   Vite dev/preview 전용 /__genrank/* 라이브 프록시 (키 서버 측)
scripts/prerender.mjs            SSG: docs/index.html 주입 · compare 30 · place 24 · findings · sitemap · robots · .ics
scripts/render-og.py             OG 이미지(1200×630) 렌더
scripts/selftest.mjs             자기점검 90조합
tests/genrank-sync.test.mjs      순위 변경·폴백·ID 방어 (기존 + v2 가중 선택 반영)
tests/genrank-proxy.test.mjs     프록시·fetch 스크립트 통합 (모의 GenRank 서버)
tests/departure-custom.test.mjs  출발지 검색·커스텀 출발지·URL·Nominatim·GPS
tests/ssg-v2.test.mjs            v2: SSG·발견·.ics·GenRank 가중·og·grk_·워크플로 계약
.github/workflows/genrank-sync.yml  주간 자동 갱신 (월 09:00 KST, 시크릿 없으면 안전 스킵)
.github/workflows/pages.yml      GitHub Pages 배포
public/                          favicon.svg · og-image.png · .nojekyll
screenshots/                     README용 실제 렌더링 스크린샷 (모바일 390·데스크톱 1440)
docs/                            빌드 산출물 (SSG 56 HTML + sitemap + robots + .ics + assets)
```

---

## 10. 배포 (GitHub Pages)

- **브랜치 배포**: Settings → Pages → Source: `Deploy from a branch` → `main` / `/docs`.
- **Actions**: `.github/workflows/pages.yml` (`npm test` → `npm run build` → `pages` 아티팩트 `docs/`). Pages Source를 `GitHub Actions`로 변경하면 됩니다.
- `main` 머지 전에는 PR 미리보기로 검증합니다(**PR 생성까지만, `main` 머지 금지** — v2 브랜치 `feat/genrank-dev-v2-ssg-findings`).

---

## 11. AI 코딩 도구 사용 범위

- **AI 도구**: 에이전트형 AI 코딩 어시스턴트(LLM 기반).
- **AI가 한 일**: 코드·SSG 프리렌더·테스트·문서 초안, 빌드·테스트 실행, 헤드리스 브라우저 검증·스크린샷, 데이터 발견 계산.
- **사람이 한 일**: 서비스 아이디어·기획·이름(‘갈만한데’), 피드백(쉬운 문구·연령대 → 지도 앱 스타일·현실적 동선 → 반경 3km·2~3곳), 공모전 출품 범위·일정, 최종 검수·제출.
- **AI가 만들지 않은 것**: 실제 사용자 반응·조회수, 없는 방문 후기·수치. 데이터 발견의 모든 숫자는 스냅샷·좌표에서 계산한 값만 씁니다.

---

## 12. 한계와 다음 단계

- **한계**: 좌표는 근사치, 이동시간은 직선거리 기반 추정(실제 노선·주말 정체·대기 미반영), 경로선은 직선 연결. 내 동네 동선은 반경 3km·총 1.5~5.5km·15~28분으로 짧게 잡아 반경 밖 인기 장소(상도동 기준 여의도·영등포 등)는 후보에서 빠집니다. 서울 인기 코스 후보(`aiCandidates`)는 프로필·권역별로 큐레이션한 짧은 슬롯 목록에서 GenRank 가중으로 고르므로, 카탈로그에 없는 GenRank 신규 명소가 1위로 들어와도 자동으로 후보에 끼지는 않습니다(후보 추가는 카탈로그 편집). GenRank API는 CORS가 없어 정적 배포에서 직접 부르지 않고, API로 갱신한 스냅샷 또는 로컬 dev/preview 프록시만 씁니다.
- **다음 단계**: ① `aiCandidates`를 GenRank 상위권 신규 장소로 자동 확장 ② 카카오·네이버 길찾기 API로 실제 이동시간·환승 최소 동선 ③ 장소별 영업시간·휴무·행사 일정 반영 ④ AI별 응답 분할 표시 ⑤ 검색한 동네 자체의 장소 데이터 확장(잠실·노원 등 6개 권역 외).

---

## 13. 라이선스

MIT License — [`LICENSE`](./LICENSE).

순위 데이터 출처: **GenRank.com** (GenRank.com API v2 · 측정 주 2026-53 스냅샷 · <https://www.genrank.com/ko-kr/w/2026-53/c/places-travel-attractions>). 지도 데이터 © OpenStreetMap contributors. 글꼴 Pretendard (SIL Open Font License).
