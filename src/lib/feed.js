// 정적 RSS 2.0 피드(docs/feed.xml) 생성 — 서버 없이 재방문하는 정적 구독 장치.
// `npm run build`(scripts/prerender.mjs) 때 measuredWeek 스냅샷과 computeFindings() 결과로 자동 생성한다.
// 주요 발견 4건 + 역설 팩트 2건 + AI 출발지 맹점 지수 + 주말 시간 도둑 영수증 + 주간 .ics 안내를 담는다.

import { editionUrl } from './genrank.js';
import { AI_BLINDSPOT_FORMULA } from './receipt.js';

export function escapeXml(text) {
  return String(text ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function rfc822(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return new Date(0).toUTCString();
  return d.toUTCString();
}

/**
 * @param {object} opts
 * @param {string} opts.week            measuredWeek (예: 2026-53)
 * @param {string} opts.siteOrigin      배포 URL (끝 슬래시 없음)
 * @param {object} opts.findingsData    computeFindings() 결과 (findings 4건 + paradox)
 * @param {object|null} opts.blindSpotTable  blindSpotRowsForSelection() 결과 (기본 프로필 6개 출발지)
 * @param {object|null} opts.receipt    기본 조건(상도동·아이랑·유치·초등저) computeReceipt() 결과
 * @param {string} opts.compareHref     기본 비교 페이지 경로 (예: compare/sangdo/family-young/)
 * @param {string} opts.collectedAtTime ISO 수집 시각
 * @param {string} opts.weeklyIcsName   주간 .ics 파일명 (galmanhande-weekly-friday.ics)
 */
export function buildFeedXml({
  week,
  siteOrigin,
  findingsData,
  blindSpotTable = null,
  receipt = null,
  compareHref = 'compare/sangdo/family-young/',
  collectedAtTime = null,
  weeklyIcsName = 'galmanhande-weekly-friday.ics',
} = {}) {
  const site = siteOrigin.replace(/\/$/, '');
  const pubDate = rfc822(collectedAtTime ?? '2026-12-27T23:54:42Z');
  const edition = editionUrl(week, 'places-travel-attractions');
  const items = [];

  const addItem = ({ title, link, category, description, sourceUrl = edition, sourceName = `GenRank.com ${week} 관광 명소 에디션` }) => {
    items.push({
      title,
      link,
      guid: link,
      category,
      description,
      sourceUrl,
      sourceName,
      pubDate,
    });
  };

  for (const f of findingsData?.findings ?? []) {
    addItem({
      title: `[데이터 발견] ${f.title}`,
      link: `${site}/findings/#${f.id}`,
      category: '데이터 발견',
      description: `${f.stat} — ${f.headline}. ${f.summary}\n\n계산식: ${f.formula}\n표본: ${f.sample}\n원문: ${edition}`,
    });
  }

  for (const p of findingsData?.paradox ?? []) {
    addItem({
      title: `[역설] ${p.title}`,
      link: `${site}/findings/#paradox`,
      category: '역설 팩트',
      description: `${p.stat} — ${p.headline}. ${p.summary}\n\n계산식: ${p.formula}\n원문: ${edition}`,
    });
  }

  if (blindSpotTable?.rows?.length) {
    const ranking = blindSpotTable.rows
      .map((r) => `${r.departureName} ${r.index}(${r.level})`)
      .join(' · ');
    addItem({
      title: `[AI 출발지 맹점 지수] 출발지 6곳 비교 — ${blindSpotTable.profileLabel}`,
      link: `${site}/findings/#blindspot`,
      category: 'AI 출발지 맹점 지수',
      description: `${ranking}.\n${AI_BLINDSPOT_FORMULA}\n가장 높은 곳 ${blindSpotTable.worst.departureName} ${blindSpotTable.worst.index} · 가장 낮은 곳 ${blindSpotTable.best.departureName} ${blindSpotTable.best.index}`,
    });
  }

  if (receipt) {
    addItem({
      title: `[주말 시간 도둑 영수증] ${receipt.departureName} 출발 ${receipt.profileLabel} — 왕복 ${receipt.stolen.roundTripMinutesLabel} · ${receipt.stolen.roundTripKmLabel}`,
      link: `${site}/${compareHref}`,
      category: '주말 시간 도둑 영수증',
      description: `${receipt.verdict}\n서울 인기 코스(AI 추천): ${receipt.ai.stopsText} (${receipt.ai.totalKmLabel} · ${receipt.ai.totalTimeLabel} · ${receipt.ai.transfersLabel})\n내 동네 동선: ${receipt.route.stopsText} (${receipt.route.totalKmLabel} · ${receipt.route.totalTimeLabel} · ${receipt.route.transfersLabel})\n추가 이동 거리(왕복) ${receipt.stolen.roundTripKmLabel} · 환승 차이 ${receipt.stolen.transferGapLabel}${
        receipt.blindSpot ? ` · AI 출발지 맹점 지수 ${receipt.blindSpot.index}/100 (${receipt.blindSpot.level})` : ''
      }\nGenRank 순위 근거: ${receipt.genrankBasis
        .map((g) => (g.rank === null ? `${g.name} 순위권 밖` : `${g.name} ${g.categoryShort} ${g.rank}위 ${g.score}점`))
        .join(', ')}`,
    });
  }

  addItem({
    title: '매주 금요일 밤 9시 주간 알림 (.ics) — 이번 주 GenRank 순위 업데이트 · 주말 동선 비교 확인',
    link: `${site}/${weeklyIcsName}`,
    category: '정기 알림',
    description: `캘린더에 추가하면 매주 금요일 21:00(Asia/Seoul)에 반복됩니다. RRULE:FREQ=WEEKLY;BYDAY=FR;BYHOUR=21;BYMINUTE=0\n서버·계정 없이 캘린더 앱이 스스로 반복하는 정적 .ics 파일입니다. 측정 주 ${week}.`,
  });

  const body = items
    .map(
      (it) => `    <item>
      <title>${escapeXml(it.title)}</title>
      <link>${escapeXml(it.link)}</link>
      <guid isPermaLink="true">${escapeXml(it.guid)}</guid>
      <category>${escapeXml(it.category)}</category>
      <pubDate>${escapeXml(it.pubDate)}</pubDate>
      ${it.sourceUrl ? `<source url="${escapeXml(it.sourceUrl)}">${escapeXml(it.sourceName)}</source>\n      ` : ''}<description>${escapeXml(it.description)}</description>
    </item>`,
    )
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>갈만한데 — 주말 시간 도둑 리포트 (측정 주 ${escapeXml(week)})</title>
    <link>${escapeXml(`${site}/`)}</link>
    <atom:link href="${escapeXml(`${site}/feed.xml`)}" rel="self" type="application/rss+xml" />
    <description>금요일 밤 9시, 내일 갈 곳 정하는 부모님을 위한 출발지 기준 주말 코스 비교. GenRank.com API v2 측정 주 ${escapeXml(
      week,
    )} 주간 순위와 실제 이동 추정식으로 계산한 데이터 발견·역설 팩트·주말 시간 도둑 영수증·AI 출발지 맹점 지수를 매주 업데이트합니다.</description>
    <language>ko</language>
    <lastBuildDate>${escapeXml(pubDate)}</lastBuildDate>
    <pubDate>${escapeXml(pubDate)}</pubDate>
    <generator>galmanhande SSG</generator>
    <docs>https://www.rssboard.org/rss-specification</docs>
${body}
  </channel>
</rss>
`;
}
