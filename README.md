# 갈만한데 — 주말 나들이 동선 비교

**출발 동네와 동행을 고르면, 일반 AI가 흔히 추천하는 서울 인기 코스와 출발지 권역 안에서 동선을 정리한 코스를 지도와 경로 타임라인으로 나란히 비교하는 웹앱입니다.** 아이와 함께라면 연령대(유아 0~4세 / 유치·초등저 5~9세 / 초등고+ 10세+)에 맞는 장소만 골라 줍니다.

- 배포 주소: <https://et993382-droid.github.io/galmanhande/>
- 공모전: **GenRank.com 개발·영상 공모전 2027** (개발 트랙 + 영상 트랙 동시 출품)
- 영상 트랙 40초 대본: [`VIDEO_SCRIPT.md`](./VIDEO_SCRIPT.md)

![갈만한데 미리보기](./public/og.png)

---

## 1. 왜 만들었나

주말 나들이를 AI에게 물으면 늘 그럴듯한 서울 인기 장소를 3곳 골라 줍니다. 문제는 **어디서 출발하는지, 그 3곳이 한 권역인지**를 묻지 않는다는 점입니다.

- 예: 상도동에서 출발하는데 `롯데월드 어드벤처(잠실) → 광장시장(종로) → N서울타워(용산)`처럼 서울을 동쪽 → 북쪽 → 남쪽으로 가로지르는 코스. 총 이동 **35km · 1시간 49분**, 환승 2회.
- 같은 조건에서 출발지 권역 안에서 동선을 정리하면 `보라매공원 → 보라매공원 카페거리 → 보라매안전체험관`. 총 이동 **4.6km · 27분**(반경 3km 안, 도보·짧은 이동 중심). 차이 **30km · 1시간 22분**(편도 추정).

**갈만한데**는 같은 서울 인기 장소라도 출발 동네와 동행에 따라 이동이 얼마나 달라지는지, 지도와 지하철·길찾기 앱 같은 경로 타임라인으로 보여 줍니다.

| | 일반 AI 추천 | 동선 정리 |
|---|---|---|
| 고르는 법 | 출발지를 묻지 않았을 때 흔히 나오는 서울 인기 장소 3곳 조합(프로필별 예시) | 출발지 권역(zone) + 반경 3km 안의 실제 장소 중 프로필에 맞는 곳을 오전·점심·오후 순서로 이어, 총 이동 1.5~5.5km · 15~28분 안에 드는 2~3곳 조합을 선택(3곳이 안 되면 2곳 반나절 코스) |
| 상도동 · 아이랑 · 유치·초등저 | 롯데월드 어드벤처 → 광장시장 → N서울타워<br>**35km · 1시간 49분** | 보라매공원 → 보라매공원 카페거리 → 보라매안전체험관<br>**4.6km · 27분** |
| 지도 | 오렌지브라운 점선 `#C2410C` | 파랑 실선 `#2563EB` |

---

## 2. 화면 구성 — 지도/길찾기 앱 스타일

- **이모지 0개**, 랜딩페이지형 히어로·경고 박스·과장 배너 없음. 흰 바탕 · `1px #E5E7EB` 헤어라인 · 8~12px 라운드.
- **데스크톱(≥960px)**: 좌측 고정 패널(392px) + 우측 전체 화면 지도(`100vh - header`).
- **모바일(<960px)**: 슬림 조건 바(54px) → 지도(약 36vh) → 시트형 경로 타임라인.
- **조건 바**: `출발`(상도동·서울역·강남역·홍대입구·판교역·수원역) · `동행`(아이랑·커플·친구) · `연령`(아이랑일 때 유아/유치·초등저/초등고+).
- **세그먼트 탭**: `일반 AI 추천` · `동선 정리` · `둘 다 보기` — 지도 경로와 타임라인을 즉시 전환.
- **경로 타임라인**: `● 출발지 → │ 대중교통 14분 · 차량 9분 · 3.3km → ● 1. 장소명(카테고리 · 지역 · GenRank 순위)`.
  각 구간에 **대중교통/차량 예상 시간 · 도로 거리 · 환승 횟수**(가까우면 `도보 N분 · N.Nkm`), 장소마다 **연령대·동행 한 줄 이유**와 **주의 메모**(주말 주차 대기, 유모차 계단·경사, 점심 웨이팅, 사전 예약 등).
- **동선 정리 코스 길이**: 3곳(오전·점심·오후)이 예산 안에 들면 3곳 알찬 코스, 안 들면 가까운 2곳 반나절 코스(`오전→점심` 또는 `점심→오후` 등)로 표시됩니다.
- **출처 배지**: 오른쪽 위에 `라이브 API`(GenRank.com API로 받은 순위) 또는 `스냅샷`(공개 페이지에서 옮긴 순위)을 항상 표시합니다. 누르면 `데이터 안내`가 펼쳐져 출처·수집 시각·측정 주를 보여 줍니다.
- **지도**: Leaflet + OpenStreetMap(키 없음). 출발지(딥차콘) · 동선 정리(파랑 실선·번호 핀) · 일반 AI 추천(오렌지브라운 점선·번호 핀). 핀 팝업에서 네이버지도·카카오맵·구글맵 열기. 상단 요약 카드와 하단 범례로 현재 보기 상태 표시.
- **공유**: 조건 URL(`?from=sangdo&with=family&mode=both&age=young`), 1080×1350 요약 카드 PNG, 텍스트 복사. OG 이미지·파비콘도 같은 스타일.

---

## 3. 데이터 — 무엇이 실제 값이고 무엇이 추정인가

| 구분 | 내용 | 출처 |
|---|---|---|
| **실제 공개 값** | GenRank.com 주간 순위 5개 카테고리 top 50 — `관광 명소`, `쇼핑 거리 및 쇼핑 명소`, `박물관 및 문화 명소`, `엔터테인먼트 시설`, `문화 이벤트`. 저장된 스냅샷은 2026-52주(에디션 2026-12-20), 각 행의 `slug`는 GenRank.com 장소 페이지(`/ko-kr/e/<slug>`)의 안정적인 장소 ID | `src/data/genrank-snapshot.json` (공개 페이지 스냅샷 또는 `npm run fetch:genrank` API 갱신) |
| **예시·추정 값** | 장소 좌표(근사치), 직선거리의 도로 거리 환산(×1.32), 대중교통·차량 예상 시간, 환승 횟수, 주의 메모, 동행·연령대별 적합도 | `src/data/catalog.json` · `src/lib/geo.js` |
| **일반 AI 추천 코스** | 출발지를 묻지 않았을 때 흔히 나오는 서울 인기 장소 3곳 조합(프로필별 예시) | `catalog.json > aiCourses` |
| **GenRank API** | `npm run fetch:genrank`(스냅샷 갱신) 또는 `npm run dev`/`preview`의 로컬 프록시(`/__genrank/*`)로 API v2 `/categories/{key}/rankings?language=ko` 사용 — [5장](#5-genrank-api-연동--라이브-api--스냅샷) | `scripts/fetch-genrank.mjs` · `scripts/genrank-live-proxy.mjs` · `src/lib/genrank.js` |

- 장소 카드·지도 핀·요약 카드의 **`GenRank ○○ N위` 배지**는 순위 번호가 아니라 **장소 ID(`placeId` = GenRank 장소 slug)**로 현재 순위표를 찾아 붙입니다. 순위가 뒤바뀌거나 새 장소가 들어와도 배지가 따라가고, 순위권(top 50) 밖으로 빠진 장소는 배지가 사라집니다(테스트로 검증).
- 화면 오른쪽 위에는 **`라이브 API`**(API 응답으로 만든 순위) 또는 **`스냅샷`**(공개 페이지에서 옮긴 순위)이 항상 표시되고, 패널 하단에는 **`측정 주: 2026-52 · 출처: GenRank.com`** 이 표시됩니다.
- **아이 연령대 규칙**: 장소마다 허용 프로필(`profiles.toddler/young/older/...`)과 한 줄 이유(`note`)를 두고, `아이랑`은 연령대에 맞는 장소만 후보로 남깁니다. 유아 코스에는 수유실·유모차 메모가 있는 실내/평지 공원 위주 장소가, 초등고+에는 시장·전시·체험형 장소가 들어갑니다.
- **동선 정리 선택 규칙**: `출발지 zone` + 반경 3km(직선) 안의 후보 중 프로필에 맞는 오전·점심·오후 장소를 이어, `총 도로 이동거리 1.5~5.5km · 총 이동시간 15~28분`(카탈로그 `routeBudget`) 안에 드는 2~3곳 조합만 후보로 남기고, `총 도로 이동거리 − 0.55 × 프로필 적합도(fit) 합 − (3곳이면 0.9)`가 가장 낮은 조합을 고릅니다.
- **상도동 생활권 장소**: 보라매공원·보라매공원 카페거리(보라매로5길)·보라매안전체험관·서울형 키즈카페 시립 보라매공원점·노들섬·사육신역사공원·노량진 수산시장과 이촌한강공원(상도동 권역 포함)을 후보로 둡니다. 강남역은 몽마르뜨공원·서래마을·서리풀공원, 홍대입구는 경의선 숲길·연남동·홍대(유아는 망원한강공원), 판교역은 판교박물관·현대백화점 판교점·백현동 카페거리·한국잡월드, 수원역은 수원화성·행리단길·화성행궁·수원 통닭거리, 서울역은 서울로7017·남대문시장·명동·N서울타워 조합으로 묶입니다.
- **출발지 좌표**: 상도동은 상도역 공개 좌표(37.5028, 126.9480)에 맞췄습니다.
- **이동시간 추정**: 직선거리 × 1.32 = 도로 거리. 도보(직선 0.9km 미만)는 14분/km, 대중교통은 `5 + 2.7 × 도로km`분(환승: 8km 이상 1회, 18km 이상 2회), 차량은 `3 + 1.9 × 도로km`분. 실제 도로·교통 상황은 반영하지 않습니다.

---

## 4. 실행

```bash
npm install
npm run dev        # 로컬 개발 서버 (Vite, .env에 GENRANK_API_KEY가 있으면 라이브 API)
npm run build      # 프로덕션 빌드 → docs/ 폴더에 생성 (키 미사용)
npm run preview    # 빌드 결과 미리보기 (http://localhost:4173, 라이브 프록시 포함)
npm test           # 자기점검 90조합 + 단위 테스트 36건(node --test)
npm run test:unit  # 단위 테스트만: 순위 스왑·신규 1위·순위권 이탈·API 폴백·중복/누락 ID 방어
```

요구 환경: Node.js 20.19+ / 22.12+ (Vite 7). Pretendard 폰트(CDN)와 OpenStreetMap 타일만 외부에서 불러옵니다.

### 폴더 구조

```
index.html                     앱 셸 (지도 + 타임라인 시트, 메타·OG 태그)
src/main.js                    조건 바·탭·타임라인 렌더·URL 동기화·공유·출처 배지/라이브 갱신
src/lib/course.js              일반 AI 추천 / 동선 정리 코스 생성, 프로필·GenRank 배지
src/lib/genrank.js             GenRank API v2 스냅샷 변환·장소 ID(placeId) 기반 배지 연결·출처/폴백
src/lib/geo.js                 Haversine·도로 거리 환산·대중교통/차량 추정
src/lib/format.js              거리·시간·구간 표기
src/lib/map.js                 Leaflet 지도 컨트롤러 (경로·핀·팝업)
src/lib/share-card.js          Canvas 요약 카드 (1080×1350 PNG)
src/data/genrank-snapshot.json GenRank 주간 순위 5개 카테고리 top 50 (2026-52 스냅샷 + 장소 slug)
src/data/catalog.json          출발지·프로필·AI 추천 코스·장소(좌표·프로필·주의 메모·zone·genrank placeId)
scripts/fetch-genrank.mjs      GenRank API v2 → 스냅샷 갱신 스크립트 (--dry-run, --week=)
scripts/genrank-live-proxy.mjs Vite dev/preview 전용 /__genrank/* 라이브 프록시 (키는 서버 측)
tests/genrank-sync.test.mjs    순위 변경·폴백·ID 방어 단위 테스트 (node:test)
tests/genrank-proxy.test.mjs   프록시·fetch 스크립트 통합 테스트 (모의 GenRank 서버)
scripts/selftest.mjs           자기점검 테스트 (90조합)
genrank-sync-workflow.yml      주간 자동 갱신용 GitHub Actions 워크플로 (.github/workflows/로 복사)
public/                        favicon.svg · og.png
docs/                          빌드 산출물 (GitHub Pages 배포 대상)
```

---

## 5. GenRank API 연동 — `라이브 API` · `스냅샷`

GenRank.com API v2(<https://www.genrank.com/api/v2/docs.md>)를 실제로 사용합니다. **별도 서버 없이 정적 구조를 유지**하려고 API 호출은 Node(서버 측)에서만 합니다. GenRank.com API는 CORS 헤더를 주지 않아 브라우저가 직접 부를 수 없고, 키를 페이지·번들에 넣으면 공개되기 때문입니다.

| 모드 | 언제 | 어떻게 | 오른쪽 위 배지 |
|---|---|---|---|
| **라이브 API (로컬)** | `npm run dev` / `npm run preview` + `.env`의 `GENRANK_API_KEY` | Vite 서버의 `/__genrank/*` 프록시가 5개 카테고리(`GET /api/v2/categories/{key}/rankings?language=ko&limit=50`)를 대신 호출 → 앱이 받은 순위로 배지를 다시 연결 (프록시 5분 캐시, `GenRank API로 지금 다시 불러오기`는 캐시 건너뛰기) | `라이브 API` |
| **라이브 API (스냅샷 갱신)** | `npm run fetch:genrank` → `npm test && npm run build` | 같은 API를 호출해 `src/data/genrank-snapshot.json`을 API 응답으로 교체(`meta.apiConnected: true`, `collectionMethod: "api"`). 빌드된 `docs/`에 실려 정적 배포에서도 API로 받은 순위를 보여 줌 | `라이브 API` |
| **스냅샷 (폴백)** | 키 없음 · API 실패 · 정적 배포에 API로 갱신한 스냅샷이 없을 때 | 저장된 `genrank-snapshot.json`(2026-52, 공개 페이지에서 옮김, `apiConnected: false`)을 그대로 사용. API가 실패해도 앱은 그대로 동작 | `스냅샷` |

- 정적 배포(`docs/`)에서는 프록시 힌트가 없어 `/__genrank` 요청 자체를 하지 않습니다(콘솔 404 없음). `npm run dev`/`preview`에서만 프록시가 켜지고, 키가 없으면 역시 요청 없이 스냅샷으로 동작합니다.
- 라이브 호출이 일부 카테고리에서 실패하면 주(週)가 섞이지 않도록 **전체를 스냅샷으로 폴백**하고, `데이터 안내`에 실패 이유를 표시합니다.
- 배지를 누르면 `데이터 안내`가 펼쳐져 출처·수집 시각(KST)·측정 주를 볼 수 있습니다.

### 장소 ↔ 순위는 순위 번호가 아니라 장소 ID로 연결

- 카탈로그 장소의 `genrank` 참조는 `{ "categoryKey": "places-shopping", "placeId": "명동" }`. `placeId`는 GenRank.com 장소 페이지(`/ko-kr/e/<slug>`)의 안정적인 **엔티티 slug**로, API v2 `rankings[].slug`와 같은 값입니다(없으면 `id`로도 대조).
- `src/lib/genrank.js`의 `genrankBadges()`가 그 카테고리 순위표에서 slug가 같은 행을 찾아 **현재 `rank`**로 배지를 만듭니다. 장소 카드·지도 핀 팝업·요약 카드 PNG가 모두 이 배지를 씁니다.
- 순위가 뒤바뀌어도 배지가 따라가고, 새 장소가 1위로 들어와도 다른 장소 배지가 밀리지 않으며, 순위권(top 50) 밖으로 빠진 장소는 **배지가 사라집니다**.
- 같은 카테고리에 같은 장소 ID가 두 번 나오면 가장 좋은 순위 하나만 쓰고, ID 없는 순위 행이나 `placeId` 없는 옛 `{rank}` 참조는 추측해서 붙이지 않습니다.

### 1분 순서 — 영상 찍기 전 확인

1. <https://www.genrank.com/api-key> 에서 Google 로그인 → 문자 인증 → `grk_...` 키 복사 (한 번만 보여 줍니다)
2. 저장소 루트에 `.env` 파일: `GENRANK_API_KEY=grk_...` (`.env`는 `.gitignore` — 커밋 금지)
3. `npm ci`
4. `npm run fetch:genrank -- --dry-run` — 실제 API로 5개 카테고리를 받아 **순위 변동·장소 배지 변동 요약만** 출력 (파일 안 씀)
5. `npm run fetch:genrank` — 스냅샷 갱신 → `npm test && npm run build` → 배지가 `라이브 API`, 측정 주가 이번 주로 바뀜 → 커밋·푸시
6. (시연) `.env`가 있는 채로 `npm run dev` → 브라우저를 열면 앱이 지금 API 순위로 배지를 다시 연결하고 배지가 `라이브 API`가 됨. `데이터 안내 → GenRank API로 지금 다시 불러오기`로 라이브 갱신 시연 가능

### 주간 자동 갱신 (선택)

1. GitHub 저장소 → Settings → Secrets and variables → Actions → `GENRANK_API_KEY` 추가
2. `genrank-sync-workflow.yml`을 `.github/workflows/genrank-sync.yml`로 복사해 커밋 (이 저장소의 GitHub App 권한에 workflows 쓰기가 없어 템플릿을 루트에 둡니다)
3. 매주 월요일 09:00 KST에 API로 스냅샷과 `docs/`를 갱신해 커밋 (수동 실행: Actions → Run workflow)

### 주의

- **키를 코드·커밋·화면·번들에 넣지 않습니다.** `VITE_GENRANK_API_KEY`처럼 `VITE_` 접두사를 쓰면 번들에 박혀 공개됩니다. `npm run build`는 키를 쓰지 않습니다.
- **한도**: 사이트에서 발급한 키 10건/분 · 100건/일 · 1,000건/월. 공모전 개발 트랙 등록 계정은 결과 발표일(2027-01-19)까지 30건/분 · 1,000건/일 · 10,000건/월(일요일 KST은 분·일 한도 기본값).
  - `fetch:genrank` 1회 = 5건(기본 6.5초 간격). 앱 로드 1회(라이브) = 5건(프록시 5분 캐시, 상태 확인은 API를 부르지 않음). 정적 배포 방문자는 API를 부르지 않아 한도를 쓰지 않습니다.
- `npm run dev -- --host`처럼 LAN에 열면 프록시도 함께 열립니다. 공용 네트워크·공개 터널에 노출하지 마세요.
- 출처 표기: 화면 하단 `측정 주: … · 출처: GenRank.com` (공모전 예선 기준).

---

## 6. 배포 (GitHub Pages)

빌드 산출물이 `docs/`에 생성됩니다(상대 경로 `base: './'`).

- **브랜치 배포**: Settings → Pages → Source: `Deploy from a branch` → `main` / `/docs`.
- **Actions**: `pages-workflow.yml`을 `.github/workflows/pages.yml`로 옮기고 Pages Source를 `GitHub Actions`로 변경.

---

## 7. AI 코딩 도구 사용 범위

- **AI 도구**: 에이전트형 AI 코딩 어시스턴트(LLM 기반)를 사용했습니다.
- **AI가 한 일**: 코드 초안, 코스 로직·지도·요약 카드·테스트 스크립트, README·영상 대본 초안, 빌드·테스트 실행, 헤드리스 브라우저 검증·스크린샷.
- **사람이 한 일**: 서비스 아이디어·기획·이름('갈만한데'), 피드백(쉬운 문구·아이 연령대 3단계 → 지도 앱 스타일·현실적인 동선 비교 → 동선이 너무 길다는 지적에 따라 반경 3km·2~3곳 동네 코스로 축소), 공모전 출품 범위와 일정, 최종 검수·제출.
- **AI가 만들지 않은 것**: 실제 사용자 반응·조회수, 없는 방문 후기·수치.

---

## 8. 한계와 다음 단계

- **한계**: 좌표는 근사치, 이동시간은 직선거리 기반 추정(실제 노선·주말 정체·대기 미반영), 경로선은 직선 연결. 동선 정리 코스는 일부러 반경 3km·총 1.5~5.5km·15~28분으로 짧게 잡기 때문에, 반경 밖 인기 장소(상도동 기준 여의도·영등포 등)는 동선 정리 후보에서 빠집니다. GenRank API는 CORS 헤더가 없어 정적 배포 화면에서 바로 호출하지는 않고, API로 갱신한 스냅샷(`라이브 API`) 또는 로컬 dev/preview 프록시로만 사용합니다.
- **다음 단계**: ① 매주 `genrank-sync` Actions 자동 갱신 ② 카카오·네이버 길찾기 API로 실제 이동시간·환승 최소 동선 ③ 장소별 영업시간·휴무·행사 일정 반영 ④ AI별 응답 분할 표시.

---

## 9. 라이선스

MIT License — [`LICENSE`](./LICENSE).

순위 데이터 출처: **GenRank.com** (GenRank.com API v2 · 측정 주 2026-52 스냅샷). 지도 데이터 © OpenStreetMap contributors. 글꼴 Pretendard (SIL Open Font License).
