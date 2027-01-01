# 갈만한데 — 「지금 갈 수 있는 곳」 날씨 × GenRank 실시간 교차 판독기 (v8)

**지금 나서기 전 10초 — GenRank.com 주간 순위(측정 주 2026-53)와 Open-Meteo 실시간 날씨를 교차해, "야외 1위는 날씨 때문에 보류(✗), 오늘 갈 곳은 이 실내 대안 지금 고!(◎)"와 대체 1곳을 바로 고릅니다.**

- **배포 URL**: <https://et993382-droid.github.io/galmanhande/> (PR 생성까지만 — `main` 머지·배포는 하지 않음)
- **브랜치**: `feat/v8-weather-verdict` (base `main` `2aeff75f6ca9121e9084227816d4d89d32142ec9`)
- **Open-Meteo 실시간 기상**: `GET https://api.open-meteo.com/v1/forecast?latitude={lat}&longitude={lng}&current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m,relative_humidity_2m,precipitation,cloud_cover&hourly=temperature_2m,apparent_temperature,precipitation_probability,weather_code,wind_speed_10m&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max,weather_code,sunrise,sunset&timezone=Asia/Seoul&forecast_days=3&wind_speed_unit=ms` — API 키 없음 · CORS 허용 · CC BY 4.0 · 5개 지역 위경도 매핑(서울 37.5665, 126.9780 · 부산 35.1796, 129.0756 · 강릉 37.7519, 128.8761 · 제주 33.4996, 126.5312 · 경주 35.8562, 129.2247)
- **GenRank.com API v2**: `GET https://www.genrank.com/api/v2/categories/{categoryKey}/rankings?language=ko&limit=50` — categoryKey 5개: `places-travel-attractions` · `places-shopping` · `places-cultural` · `places-entertainment` · `events-cultural` (5개 × 50곳 = 250행, 측정 주 2026-53 · 이전 주 2026-12-20 · 방법론 7.3)
- **장소 분류**: 228개 고유 slug를 사람이 수동 분류 — 실내 80 · 야외 107 · 혼합 41 (`src/data/place-env.json`, GenRank.com 공식 값이 아닌 추정)
- **내장 기상 스냅샷**: Open-Meteo 2027-01-02 07:45 KST 관측을 2027-01-02 07:50:28 KST에 실제 호출해 저장 (`src/data/weather-snapshot.json`)

| 모바일 홈 실시간 판독 390×844 | 모바일 지역·상황 전환(부산 · 비·눈) 390×844 | 모바일 데이터 출처·근거 390×844 | 데스크톱 1440×900 |
| --- | --- | --- | --- |
| ![모바일 v8 홈](./docs/screenshots/mobile-v8-home.png) | ![모바일 v8 전환](./docs/screenshots/mobile-v8-switch.png) | ![모바일 v8 출처](./docs/screenshots/mobile-v8-evidence.png) | ![데스크톱 v8 홈](./docs/screenshots/desktop-v8-home.png) |

```bash
npm install
GENRANK_API_KEY=... npm run fetch:genrank   # (선택) GenRank API v2 → 스냅샷 갱신 — 키는 .env에만, 저장소·화면에 넣지 않음
npm run fetch:weather                       # Open-Meteo 실시간 기상 → 내장 스냅샷 갱신 (키 없음)
npm run build && npm test                   # SSG 92페이지 + 피드·.ics → docs/ · 전수 검증
```

> GenRank.com 개발·영상 공모전 2027 출품작 (참가 번호 0105). v7(`48.8/80`, 381위/470편) 감점을 정면으로 다시 짚어 만든 v8이며, 이전 버전 기록은 아래 [버전 기록](#버전-기록)에 있습니다.

---

## 1. 이번 판독 실측 — GenRank 2026-53 × Open-Meteo 2027-01-02 07:45 KST 스냅샷

| 지역 | Open-Meteo 관측 (기온 · 체감 · 강수확률 · 풍속 · 날씨) | 교차 판정 | 오늘의 결정 1곳 | 야외 1위 | 대체 1곳 |
| --- | --- | --- | --- | --- | --- |
| 서울 | -9.1°C · 체감 -13.4°C · 0% · 1.0m/s · 맑음 | 한파(체감 ≤ −5°C) → **야외 보류(✗)** | **국립중앙박물관** (박물관·문화 1위 · 실내 · 204.5363점 · 상대 인기 100.0%) | **N서울타워 보류(✗)** (관광 1위 · 야외 · 116.1471점) | 신세계백화점 강남점 (쇼핑 1위 · 실내 · 98.8506점) |
| 부산 | -2.7°C · 체감 -6.8°C · 0% · 2.2m/s · 대체로 맑음 | 한파 → **야외 보류(✗)** | **SEA LIFE 아쿠아리움** (엔터 13위 · 실내 · 56.6665점 · 상대 인기 52.0%) | **진해군항제 보류(✗)** (문화 이벤트 2위 · 야외 · 92.2803점) | 신세계백화점 센텀시티점 (쇼핑 23위 · 실내 · 34.3443점) |
| 강릉 | -9.2°C · 체감 -13.6°C · 0% · 1.1m/s · 맑음 | 한파 → **야외 보류(✗)** | **설악 워터피아** (엔터 19위 · 실내 · 33.9875점 · 상대 인기 31.2%) | **화천 산천어축제 보류(✗)** (문화 이벤트 1위 · 야외 · 111.6783점) | 뮤지엄 산 (박물관·문화 49위 · 실내 · 11.9403점) |
| 제주 | 5.0°C · 체감 -2.9°C · 65% · 11.0m/s · 흐림 | 비·눈(강수확률 ≥ 50%) + 강풍(≥ 9m/s) → **야외 보류(✗)** | **아쿠아플라넷 제주** (엔터 7위 · 실내 · 65.4023점 · 상대 인기 60.0%) | **제주 보류(✗)** (관광 19위 · 야외 · 39.2959점) | 국립제주박물관 (박물관·문화 33위 · 실내 · 17.9571점) |
| 경주 | -7.1°C · 체감 -11.2°C · 5% · 1.9m/s · 대체로 맑음 | 한파 → **야외 보류(✗)** | **국립경주박물관** (박물관·문화 4위 · 실내 · 87.2705점 · 상대 인기 42.7%) | **대릉원 보류(✗)** (관광 14위 · 야외 · 45.3068점) | 대구 아쿠아리움 (엔터 35위 · 실내 · 20.6007점) |
| 서울 · **맑음** 시나리오 | 19.0°C · 체감 19.0°C · 5% · 2.0m/s · 대체로 맑음 | 보류·주의 신호 없음 → **야외 지금 고!(◎)** | **N서울타워** (관광 1위 · 야외 · 116.1471점 · 상대 인기 100.0%) | **N서울타워 지금 고!(◎)** | 국립중앙박물관 (박물관·문화 1위 · 실내 · 204.5363점) |

- 브라우저에서 실제로 다시 호출한 값은 화면 배지 `실시간 호출`과 관측 시각(`current.time`, 예: 2027-01-02 08:00 KST) · 호출 시각(KST)으로 그대로 표시됩니다. 위 표는 빌드 내장 스냅샷(07:45 KST) 기준이고, Playwright 검증에서는 08:00 KST 라이브 응답(서울 -9.2°C · 체감 -13.5°C)으로 같은 판정이 나왔습니다(`docs/screenshots/v8-qa.json`).
- `한파` · `비·눈` · `맑음` 세 버튼은 **실측이 아닌 가상 시나리오**(체감 −13°C / 강수확률 80% · 약한 비 / 체감 19°C · 맑음)이며, 화면에 항상 `가상 시나리오` 배지와 "실측 아님" 문구를 붙입니다.

## 2. 판독 규칙 — 모든 단계가 스냅샷·날씨 응답·분류표에서 다시 계산됩니다

```
① 상대 인기 = score ÷ 그 카테고리 1위 score (0~1)
   — 카테고리마다 점수 스케일이 달라(문화 1위 204.5363 vs 쇼핑 1위 98.8506) 이 값으로 후보를 비교한다.
   — 여러 카테고리에 오른 장소는 상대 인기가 가장 높은 한 줄을 쓴다(동률이면 높은 순위 → 높은 score).
② 날씨 분류 (Open-Meteo 기온·체감·강수확률·풍속·날씨코드)
   · 보류(✗) 신호: 비·눈(강수확률 ≥ 50% 또는 비·눈 코드 51~67·71~77·80~86·95~99) · 한파(체감 ≤ −5°C) · 폭염(체감 ≥ 33°C) · 강풍(풍속 ≥ 9m/s)
   · 주의(△) 신호: 추위(체감 ≤ 2°C) · 더위(체감 ≥ 28°C) · 바람(풍속 ≥ 6m/s) · 강수 가능성(≥ 30%)
③ 장소 속성 × 날씨
   · 실내 = 언제나 지금 고!(◎, 날씨 무관)
   · 야외 = 보류 신호가 있으면 보류(✗), 주의 신호만 있으면 주의(△), 아니면 지금 고!(◎)
   · 혼합 = 날씨가 좋으면 ◎, 아니면 주의(△ — 일부만 실내)
④ 오늘의 결정 1곳 = 날씨가 좋으면(◎) 상대 인기 1위 야외 명소, 아니면 상대 인기 1위 실내 명소
⑤ 대체 1곳 = 날씨가 좋으면 실내 1위, 아니면 다음 실내(없으면 혼합) 후보
⑥ 야외 1위 = 상대 인기 1위 야외 명소 — 날씨가 나쁘면 그 카드에 보류(✗) 또는 주의(△) 도장
```

- 쓰는 GenRank 필드는 `rank` · `score` · `previousRank` · `name` · `slug`와 카테고리 메타(`measuredWeek` · `weekStart` · `previousWeek` · `methodologyVersion` · `collectedAt`)뿐입니다. 이동 시간·가격·적합도 같은 추정값은 판독에 쓰지 않습니다.
- 판독 계산: `src/lib/weatherverdict.js` `buildWeatherVerdict` · `buildCandidatePool`. 날씨 파싱·임계값: `src/lib/weather.js` `parseOpenMeteoResponse` · `readingFromParsed` · `classifyWeather` · `verdictForEnv`. 스냅샷이 바뀌면 같은 식으로 다시 계산합니다(`tests/v8-weather-verdict.test.mjs` 판독 ⑤).
- **GenRank.com 순위는 AI 6곳의 답변에 이름이 나온 횟수로 매긴 언급 순위입니다. 품질·판매·가격 순위가 아닙니다.** 실내/야외/혼합·권역은 사람이 수동 분류한 추정입니다.

## 3. 데이터 출처와 호출 구조 (화면 `데이터 출처·근거`·`/evidence/`·`docs/data/`에 전부 공개)

| 출처 | 엔드포인트 | 쓰는 값 | 시각·표본 |
| --- | --- | --- | --- |
| GenRank.com API v2 | `GET https://www.genrank.com/api/v2/categories/{categoryKey}/rankings?language=ko&limit=50` | `rank` · `score` · `previousRank` · `name` · `slug` | 측정 주 2026-53 (주 시작 2026-12-27, 이전 주 2026-12-20, 방법론 7.3) · 수집 2026-12-27T23:54:42.383Z · `apiConnected: true` · 5개 카테고리 × 50곳 = 250행 |
| Open-Meteo 예보 API | `GET https://api.open-meteo.com/v1/forecast` (파라미터 전문은 화면 `데이터 출처·근거`) | `current.temperature_2m` · `apparent_temperature` · `weather_code` · `wind_speed_10m` · `hourly.precipitation_probability` · `time` | 빌드 스냅샷 2027-01-02 07:45 KST 관측 · 수집 2027-01-02 07:50:28 KST · 5개 지역 · API 키 없음 · CORS 허용 · CC BY 4.0 |
| 장소 분류표 | `src/data/place-env.json` → `docs/data/place-env.json` | `env`(실내/야외/혼합) · `region`(5개 권역/other) | 228개 고유 slug 수동 분류 · 실내 80 · 야외 107 · 혼합 41 · 사람이 직접 읽고 붙인 추정 |

- 실제 응답 샘플(서울 · 2027-01-02T07:45): `{"latitude":37.55,"longitude":127.0,"current":{"time":"2027-01-02T07:45","temperature_2m":-9.1,"apparent_temperature":-13.4,"weather_code":0,"wind_speed_10m":1.03,"relative_humidity_2m":45,"precipitation":0.0}}` — 원문은 `docs/data/weather-snapshot.json`, `docs/data/genrank-snapshot.json`, `docs/data/place-env.json`에 그대로 들어 있습니다.
- `/evidence/` 페이지에는 ① 두 API의 호출 주소·파라미터·라이선스 ② 지역별 관측 시각·기온·체감·강수확률·풍속·날씨코드 표 ③ Open-Meteo 실제 응답 샘플(JSON) ④ 장소 분류 기준·건수·권역 매핑 ⑤ 임계값·판독 규칙 ⑥ 5개 지역 × 6개 상황 = 30칸 정적 판독 한눈표(각 칸에 결정 장소와 `GenRank.com {장소} 원문` 링크)가 정적으로 들어 있습니다.
- 모든 v8 페이지(`docs/index.html` · `weather/*/*` · `evidence/`)의 GenRank.com 장소 원문 링크는 **한글 slug를 그대로 쓴 공식 주소** `https://www.genrank.com/ko-kr/e/{slug}`(예: `/ko-kr/e/국립중앙박물관` · `/ko-kr/e/n서울타워`)이고 percent-encoding(`%`) 0건, `grk_` 0건입니다. 홈 16개 · 날씨 페이지 8~15개 · 출처 페이지 36개.

## 4. 장소 실내/야외/혼합 · 권역 수동 분류 기준 (정직하게 적습니다)

- GenRank.com API는 장소의 실내/야외 여부나 위치 권역을 주지 않습니다. 그래서 228개 고유 장소(slug)를 사람이 하나씩 읽고 `src/data/place-env.json`에 수동 분류했습니다(**추정이며 공식 값이 아님**).
- **실내**(80곳): 주요 동선이 건물 안 — 박물관·미술관·백화점·몰·아쿠아리움·공연장·전망대 실내층
- **야외**(107곳): 주요 동선이 건물 밖 — 공원·거리·시장 골목·해변·산·궁궐 마당·야외 축제
- **혼합**(41곳): 실내와 실외가 섞임 — 테마파크·야외형 아울렛·지붕 시장·식물원
- **권역 매핑**(후보는 해당 권역만): 서울=서울·수도권(인천·경기) 115곳 · 부산=부산·경남권(진해 포함) 20곳 · 강릉=강원권(춘천·원주·속초 포함) 12곳 · 제주 4곳 · 경주=경주·대구권 14곳 · other(해외·기타) 63곳은 후보에서 제외. 날씨는 각 권역의 대표 도시 좌표로 호출합니다.
- 분류가 바뀌면 판정도 바뀝니다(예: N서울타워를 실내로 바꾸면 맑음 판정의 결정이 서울숲으로 바뀜 — 테스트로 확인).

## 5. 라이브 호출 · 폴백 · 상태 처리 — 빈 화면 0건

| 상태 | 화면 요소 | 언제 | 표시 |
| --- | --- | --- | --- |
| ① 실시간 호출 성공 | 배지 `실시간 호출` (`data-mode="live"`) | 브라우저가 Open-Meteo를 직접 호출(8초 타임아웃)해 응답을 받았을 때 | 관측 `current.time` KST · 호출 시각 KST, `current`·`hourly` 응답값으로 즉시 다시 판정 |
| ② 호출 실패 → 내장 스냅샷 폴백 | 배지 `내장 스냅샷` (`data-mode="snapshot"`) + `#fallback-banner` + `#state-error` | 네트워크 오류 · HTTP ≥ 400 · 형식 오류 · 8초 타임아웃 | "Open-Meteo 실시간 호출에 실패해 내장 스냅샷으로 계속 보여 드립니다 — 관측 2027-01-02 07:45 KST · 스냅샷 수집 2027-01-02 07:50:28 KST" + **실시간 다시 시도** |
| ③ 느린 응답 | `#state-slow` | 라이브 호출이 **600ms** 넘게 걸리면 로딩 표시, **8초**에 끊고 스냅샷 유지 | "Open-Meteo에서 실시간 날씨를 불러오는 중입니다…" + `내장 스냅샷으로 보기` |
| ④ 빈 결과 | `#state-empty` | 스냅샷·분류표가 비었거나 후보 0곳(`EMPTY_SNAPSHOT` · `NO_CANDIDATES` · `NO_WEATHER`) | "판독할 후보를 읽지 못했습니다" + **다시 시도** |
| ⑤ 가상 시나리오 | 배지 `가상 시나리오` (`data-mode="preset"`) | 한파·비·눈·맑음 버튼 | "실측 아님 — 화면에서 고른 가상 시나리오 값이며 Open-Meteo 호출값이 아닙니다." |
| 저장·공유 실패 | `#toast` | localStorage 차단 · 클립보드 실패 · 공유 취소 | "브라우저 저장소를 쓸 수 없어 이번 화면에서만 기억합니다." 등 |

- 폴백·스냅샷 모두 실제 응답 기반이라 실패 상태에서도 결정 카드·야외 1위 카드·판독표가 그대로 보입니다(에러·빈 화면 0건).
- 확인용 훅(화면 비노출): `window.__galmanhande.getVerdict()` · `getReading()` · `getState()` · `selectRegion(id)` · `selectScenario(id)` · `toggleSaved()` · `getVerdictText()` · `shareVerdict()` · `refreshWeather()` · `demoState('empty'|'slow'|'error'|'ready')`.
- 지역·상황 선택은 URL `?region=busan&scenario=rain-snow`와 localStorage(`galmanhande:v8:region-scenario`)에 남아 새로고침 후에도 이어집니다. 저장한 결정은 `galmanhande:v8:saved-decisions`(최대 20건)에 남고 `다시 보기`·`삭제`가 됩니다.

## 6. v7(48.8/80 · 381위/470편) 감점 대응

| v7 감점 | v8 대응 | 확인 |
| --- | --- | --- |
| **독창성 0.3** — "순위 변동을 뽑아 카드로 보여 주는 방식은 흔함" | 순위 변동 카드에서 벗어나 **실시간 날씨 × GenRank 인기·변동의 교차 판정**으로 피벗. 같은 인기 1위라도 날씨가 바뀌면 보류(✗)와 실내 대안 지금 고!(◎)가 뒤집히고, 오늘의 결정 1곳·대체 1곳이 입력마다 즉시 달라진다 | 위 1·2번 표 · `docs/index.html` · Playwright 전환 검증(`v8-qa.json`) |
| **데이터의 새 쓰임 3.0** — "GenRank 순위 숫자만 정렬·고르는 화면, 다른 데이터 결합 없음" | Open-Meteo 실시간 기상(기온·체감·강수확률·풍속·날씨코드)을 브라우저에서 직접 호출해 카테고리 1위 점수로 정규화한 GenRank 인기·변동과 **규칙 기반으로 교차 판정**. 기상이 없으면 판정이 성립하지 않는 구조(폴백은 내장 실측 스냅샷) | `src/lib/weather.js` · `src/lib/weatherverdict.js` · `tests/v8-weather-verdict.test.mjs` |
| **데이터 근거 부족** — "배포 스냅샷이 API 응답에서 만들어졌다는 근거 부족" | `docs/data/weather-snapshot.json`(Open-Meteo 원문 응답 · 수집 시각) · `docs/data/genrank-snapshot.json` · `docs/data/place-env.json`을 배포본에 공개하고 `/evidence/`에 호출 구조·실응답 샘플·관측 시각을 적는다 | `docs/evidence/index.html` · `docs/data/*` |
| **사용자와 문제 5.3** — "바로 쓰고 재방문 이유 0.8/5" | 첫 화면에 `지역`·`상황` 칩 → 기상 관측 줄 → 오늘의 결정 1곳. 새로고침·재방문 때마다 Open-Meteo를 다시 호출해 관측 시각과 판정이 갱신되고, 주간 `.ics`·RSS·30장 정적 판독 페이지로 다시 찾을 이유를 만든다 | 위 5번 · `docs/weather/*/*` 30장 |
| **디자인과 만듦새 5.8 (휴대폰 완성도 0.8)** | v7에서 AI 탈피 3/3 만점을 받은 크림 `#F4EFE4` · 딥네이비 `#131A2A` · 스탬프 에디토리얼 톤 계승 + 날씨 관측 줄·지역/상황 칩·교차 판정 티켓·후보 판독표. **390×844 모바일 3장 + 1440×900 데스크톱 1장**을 README 최상단에 임베드 | README 상단 표 · `docs/screenshots/*-v8-*.png` · 8번 검증 |
| **핵심 기능 7.5** — "다음 행동을 분명히 정해 주지 않음 2.5/5" | 오늘의 결정 1곳 카드에서 **`지금 고! 길찾기 →`(네이버지도 검색)** 한 개를 큰 진한 버튼으로 강조하고, `결정 저장`·`결정 공유`는 그 아래 보조 버튼으로 내림. 판독 공식·이유 문장으로 "왜 이곳인지"를 바로 확인 | `renderDecisionHtml` · `v8-qa.json` mobile.home.cta |
| **GenRank 연결 7.9** — "원문 링크 확인 안 됨 / 주간 cron 미등록" | 결정·야외 1위·대체·판독표 **모든 결과 카드 옆에** 한글 slug 그대로의 `↗ GenRank.com {장소} 원문` + 카테고리·에디션 링크. 주간 cron 실제 상태는 9번에 그대로 적음 | 3번 · 아래 9번 |
| **검색 노출 9.0** — "페이지별 title/description/og 확인 근거 부족" | SSG **92페이지** 전수 고유 `<title>`·`meta description`·`og:title`·`og:description`·`og:url`·`og:image` + `twitter:title`·`twitter:description`·`twitter:image`·`canonical`·`robots`·JSON-LD. 자동 테스트로 92페이지 전수 검증 | 7번 · `tests/v8-weather-verdict.test.mjs` |
| **안정성 10.0** | v7 만점 유지: API 키 0건, `grk_` 0건, 상태 5종·폴백·다시 시도·빈 화면 0건, 정적 페이지 92장 콘솔·HTTP 오류 0 | 5번 · 8번 |

## 7. 검색 노출(SEO/OG) 전수 검증 — 92페이지

- 구성: 홈 1 + **날씨 × GenRank 정적 판독 30**(`weather/{서울·부산·강릉·제주·경주}/{지금 실시간·오늘 밤·내일·한파·비·눈·맑음}/`) + **데이터 출처·근거 1**(`evidence/`) + v7 카테고리 판독 5(`verdict/{slug}/`) + 비교 30 + 장소 24 + 발견 1 = **92페이지**.
- 92페이지 전부: 고유 `<title>`(15자 이상) · 고유 `<meta name="description">`(40자 이상) · `og:title` · `og:description` · `og:url` · `og:image`(`og-image.png?v=2026-53`) · `twitter:card` · `twitter:title` · `twitter:description` · `twitter:image` · `canonical` · `robots(index, follow)` · JSON-LD. `docs/sitemap.xml` 92 URL.
- 홈은 JS 없이도 오늘의 결정 1곳(국립중앙박물관) · 야외 1위 보류(✗) N서울타워 · 대체 1곳 · 후보 판독표 상위 10곳 · 판독 공식 · 데이터 출처·근거가 첫 HTML에 다 들어 있습니다(curl로 읽힘).

## 8. 모바일 완성도 · 터치 영역 검증 (Playwright 실측, `docs/screenshots/v8-qa.json`)

- **모바일 390×844 DPR 2** (헤드리스 Chromium, 2027-01-02):
  - 문서 가로 넘침 **0** (`scrollWidth 390 = clientWidth 390`) · 넘친 요소 0 · **92페이지 전수 스캔 가로 넘침 0**(390px, `v8-qa.json` `pagesOverflowScan.overflowCount = 0`).
  - 첫 화면(844px) 안에: 제호 0~76 → 한 줄 타깃 90~145 → 출처 줄 211~247 → 지역·상황 칩 247~378 → 기상 관측 줄 380~467 → **오늘의 결정 1곳 카드 474~800**(도장 504~533 · 이름 570~599 · 길찾기 CTA 675~723 · 저장·공유 버튼까지) — 결정 카드 전체가 스크롤 없이 첫 화면에 들어옵니다.
  - 터치 영역 최소 **44px** (지역·상황 칩 14개 + CTA 48px + 보조 버튼 44px, 전수 `touchMin = 44`).
  - 라이브 호출 성공: 배지 `실시간 호출` · 관측 2027-01-02 08:00 KST · 서울 -9.2°C · 체감 -13.5°C → 한파 → 야외 1위 N서울타워 보류(✗) → 국립중앙박물관 지금 고!(◎).
  - 전환 검증: `맑음` 클릭 → N서울타워 지금 고!(◎) · 대체 국립중앙박물관 / `부산` + `비·눈` 클릭 → SEA LIFE 아쿠아리움 지금 고!(◎) · 진해군항제 보류(✗) · 배지 `가상 시나리오` · URL `?scenario=rain-snow&region=busan`.
  - 저장 → 새로고침 후 유지(저장 1건 · 부산·비·눈 선택 유지 · `저장한 결정` 표시) → 삭제. 상태 4종(`slow`·`error`·`empty`·`ready`) 모두 의도대로 표시되고 `error`·`empty`에서도 카드/폴백이 남아 빈 화면 0.
  - 콘솔 에러 0 · 페이지 에러 0 · HTTP ≥ 400 **0**.
- **데스크톱 1440×900**: 문서 가로 넘침 0(1440=1440) · 넘친 요소 0 · 오늘의 결정 1곳 카드 579~888(첫 화면 안) · CTA 816~866.
- **데이터 출처·근거 페이지**(`/evidence/`, 390×844): 가로 넘침 0 · `api.open-meteo.com/v1/forecast` · `genrank.com/api/v2` · 관측 2027-01-02 07:45 · 지역×상황 30칸 · GenRank 링크 36개(percent-encoding 0).

## 9. 주간 자동 갱신 — 실제 상태를 숨기지 않습니다

- `genrank-sync-workflow.yml` (저장소 루트 템플릿) — 매주 **월요일 09:00 KST** `cron: '0 0 * * 1'` + `workflow_dispatch`. `GENRANK_API_KEY` 시크릿이 있으면 `npm run fetch:genrank` → `npm run fetch:weather`(Open-Meteo, 키 없음) → `npm run build` → `npm test` → `docs/`·스냅샷 변경분 커밋·푸시, 시크릿이 없으면 GenRank 순위 갱신·순위 커밋 없이 건너뜁니다. `pages-workflow.yml`은 `main` 푸시마다 빌드·Pages 배포.
- **왜 루트에 있나**: 이 환경의 GitHub 연결은 GitHub App이고 `workflows` 쓰기 권한이 없어 `.github/workflows/` 파일 생성·수정 푸시가 거부됩니다. v8에서도 2027-01-02 `.github/workflows/genrank-sync.yml`을 force-add해 푸시했으나 GitHub가 그대로 거부했습니다 — `refusing to allow a GitHub App to create or update workflow .github/workflows/genrank-sync.yml without workflows permission`. 그래서 그 커밋을 되돌렸고, 저장소에는 루트 템플릿 `genrank-sync-workflow.yml`만 있습니다. `.github/workflows/genrank-sync.yml`은 아직 없고 `schedule`은 등록되지 않았습니다.
- **켜는 방법(사람 1분)**: GitHub 웹에서 `Add file → Create new file` → 파일 이름 `.github/workflows/genrank-sync.yml` → 루트 `genrank-sync-workflow.yml` 내용을 그대로 붙여넣고 Commit. (선택: `.github/workflows/pages.yml` ← `pages-workflow.yml`.) **아직 GitHub Actions `schedule`에 등록되지 않았습니다** — 등록됐다고 적지 않습니다.

## 10. 검증

- `npm test` — 자기점검(`scripts/selftest.mjs`, 90조합) + 단위·SSG 테스트 **112건 전부 통과** (새 v8 테스트 21건 + 기존 91건; v7 이후 홈·페이지 수 기대값은 v8 기준으로 갱신).
- 새 v8 테스트(`tests/v8-weather-verdict.test.mjs`, 21건): 기상 파싱·임계값·판정 규칙·5개 지역 × 6개 상황 교차 판정 실측값·스냅샷 변동 재계산·공유·저장·HTML 조각·SSG 홈·30개 날씨 페이지·출처 페이지·92페이지 SEO/OG 전수·스크린샷·QA JSON·README 계약.
- Playwright 실측: 8번 표 그대로(`docs/screenshots/v8-qa.json`).
- 실제 호출 확인: `node scripts/fetch-weather.mjs`로 5개 지역 Open-Meteo 실호출 성공(서울 -9.1°C · 체감 -13.4°C · 2027-01-02T07:45). 브라우저에서도 라이브 호출 성공(`v8-qa.json` → `mode: live`, 관측 2027-01-02T08:00).
- 정적 HTML 검사: `docs/index.html` `grk_` 0건 · 2026-52 0건 · GenRank 링크 percent-encoding 0건 · 92페이지 고유 title/description/OG/twitter/canonical · sitemap 92 URL.

## 11. 구조

```
index.html                          v8 홈 셸 ({{V8_*}}·{{SSG_V8_*}} 자리표시자 → prerender가 채움)
src/v8.js                           v8 클라이언트: 지역·상황 칩, Open-Meteo 라이브 호출·폴백, 판정 렌더, 저장·공유, 상태 UI
src/v8.css                          v8 스타일 (v7 크림·딥네이비 스탬프 토큰 계승 + wx-* 컴포넌트)
src/lib/weather.js                  지역·시나리오·Open-Meteo 요청 주소·응답 파싱·날씨 분류·임계값 (빌드·브라우저 공용)
src/lib/weatherverdict.js           교차 판정 계산·공유·저장·HTML 조각 (빌드·브라우저 공용)
src/lib/place-env.js                실내/야외/혼합·권역 분류 도우미
src/data/place-env.json            228개 장소 수동 분류표 (env·region)
src/data/weather-snapshot.json     Open-Meteo 5개 지역 실제 응답 + 수집 시각 (빌드 스냅샷)
src/data/genrank-snapshot.json      GenRank API v2 2026-53 스냅샷 (rank·score·previousRank·slug)
scripts/fetch-weather.mjs           Open-Meteo → weather-snapshot.json (npm run fetch:weather)
scripts/prerender.mjs               vite build 산출물에 92페이지 주입 (홈·날씨 30·출처 1·v7 판독 5·비교 30·장소 24·발견 1)
docs/weather/{region}/{scenario}/   날씨 × GenRank 정적 판독 30장
docs/evidence/index.html            데이터 출처·근거 상세
docs/data/*.json                    배포 스냅샷 원문 (genrank-snapshot · weather-snapshot · place-env)
docs/screenshots/*-v8-*.png         README 최상단 스크린샷 4장 + v8-qa.json
tests/v8-weather-verdict.test.mjs   v8 회귀 테스트
```

## 버전 기록

- **v8**: 「지금 갈 수 있는 곳」 날씨 × GenRank 실시간 교차 판독기 — Open-Meteo 실시간 기상 + 5개 지역·6개 상황 + 실내/야외/혼합 수동 분류 + 오늘의 결정 1곳(길찾기 1개 강조)·대체 1곳·야외 1위 보류(✗) + 정적 판독 30장·출처 페이지·92페이지 SEO + 모바일 3장·데스크톱 1장 스크린샷.
- **v7** (48.8/80 · 381위/470편): 「과대평가 경보 vs 숨은 찐」 팩트 판독기 — 스탬프 에디토리얼 톤으로 AI 탈피 3/3 · 문구 2/2 확보. 독창성 0.3 · 데이터 새 쓰임 3.0 · 휴대폰 완성도 0.8이 감점. **v8에서 홈 판정을 날씨 교차 판독으로 교체**, v7 판독은 서브 페이지(`verdict/`)로 유지.
- **v6** (50.2/80): 「지금 가면 손해?」 역전 판정기 — 인기 1위 vs 동네 10분컷 대안. 이동 시간 추정 판정은 v7에서 `compare/` 서브 리포트로 내렸다.
- **v5** (56.2/80): 「주말 신문 × 지도」 에디토리얼 · 출발지 순위 역전율 · 실측 숫자 3칸.
- **v4** (52.3/80): 장소 옆 인라인 GenRank 원문 링크 · 첫 화면 슬림화 · 3종 상태 UI.
- **v3** (53.9/80): 주말 시간 도둑 영수증 · AI 출발지 맹점 지수 · 주간 반복 .ics · RSS.
- **v2** (58.9/80): GenRank API v2 실데이터 · SSG 정적 HTML · 데이터 발견 4건.
- **v1**: MVP (상도동 코스 비교).

---

> 공모전: GenRank.com 개발·영상 공모전 2027 (참가 번호 0105, 개발 트랙 제출 커밋은 v8 PR 머지 후 별도 판단).
> 시연 영상 대본 [`VIDEO_SCRIPT.md`](./VIDEO_SCRIPT.md) · v7 판독 [`docs/verdict/travel/index.html`](./docs/verdict/travel/index.html) · 지난 호 데이터 발견 [`docs/findings/index.html`](./docs/findings/index.html) · 데이터 출처·근거 [`docs/evidence/index.html`](./docs/evidence/index.html)
