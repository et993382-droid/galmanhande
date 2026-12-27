// 1장 요약 카드 (Canvas → PNG 1080×1350) — 지도 앱 스타일.
// 흰 바탕 · 1px 헤어라인 · 내 동네 동선 블루(#2563EB) · 서울 인기 코스 오렌지브라운(#C2410C).

import { formatKm, formatMinutes, formatLegSummary } from './format.js';

const W = 1080;
const H = 1350;
const FONT =
  "'Pretendard Variable', Pretendard, 'Apple SD Gothic Neo', 'Malgun Gothic', system-ui, sans-serif";
const BG = '#FFFFFF';
const INK = '#111827';
const INK_2 = '#4B5563';
const MUTED = '#6B7280';
const LINE = '#E5E7EB';
const SURFACE = '#F7F8FA';
const BLUE = '#2563EB';
const BLUE_DEEP = '#1D4ED8';
const AI = '#C2410C';
const AI_DEEP = '#9A3412';
const PAD = 64;
const CW = W - PAD * 2;
const RANK_SHORT = {
  'places-travel-attractions': '관광 명소',
  'places-shopping': '쇼핑',
  'places-cultural': '박물관·문화',
  'places-entertainment': '엔터',
  'events-cultural': '문화 이벤트',
};

function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function fitText(ctx, text, maxWidth) {
  const s = String(text);
  if (ctx.measureText(s).width <= maxWidth) return s;
  let out = s;
  while (out.length > 1 && ctx.measureText(`${out}…`).width > maxWidth) out = out.slice(0, -1);
  return `${out}…`;
}

function rightText(ctx, text, xRight, y) {
  const w = ctx.measureText(text).width;
  ctx.fillText(text, xRight - w, y);
}

function drawKeyLine(ctx, x, y, kind) {
  ctx.save();
  ctx.lineWidth = 5;
  ctx.strokeStyle = kind === 'ai' ? AI : BLUE;
  if (kind === 'ai') ctx.setLineDash([2, 8]);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + 46, y);
  ctx.stroke();
  ctx.restore();
}

function drawTimeline(ctx, { x, y, w, course, res, tone, compact }) {
  const color = tone === 'ai' ? AI : BLUE;
  const deep = tone === 'ai' ? AI_DEEP : BLUE_DEEP;
  const railX = x + 14;

  // 제목 줄
  drawKeyLine(ctx, x, y + 14, tone);
  ctx.textBaseline = 'alphabetic';
  ctx.font = `800 32px ${FONT}`;
  ctx.fillStyle = INK;
  ctx.fillText(course.title, x + 60, y + 24);
  ctx.font = `800 30px ${FONT}`;
  ctx.fillStyle = deep;
  rightText(ctx, `${course.totalKmLabel} · ${course.totalTimeLabel}`, x + w, y + 24);
  y += compact ? 46 : 54;

  if (!compact) {
    ctx.font = `600 21px ${FONT}`;
    ctx.fillStyle = MUTED;
    ctx.fillText(fitText(ctx, course.subtitle, w), x, y);
    y += 34;
  }

  // 출발지
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 4;
  if (tone === 'ai') ctx.setLineDash([2, 8]);
  ctx.beginPath();
  ctx.moveTo(railX, y + 16);
  ctx.lineTo(railX, y + (compact ? 52 : 58) + course.stops.length * (compact ? 82 : 118));
  ctx.stroke();
  ctx.restore();

  ctx.beginPath();
  ctx.arc(railX, y + 10, 8, 0, Math.PI * 2);
  ctx.fillStyle = INK;
  ctx.fill();
  ctx.font = `700 24px ${FONT}`;
  ctx.fillStyle = INK;
  ctx.fillText(`${res.departure.name} 출발`, x + 40, y + 18);
  y += compact ? 42 : 46;

  course.stops.forEach((stop, index) => {
    // 구간
    ctx.font = `600 ${compact ? 20 : 22}px ${FONT}`;
    ctx.fillStyle = MUTED;
    ctx.fillText(fitText(ctx, formatLegSummary(stop.leg), w - 44), x + 40, y + 18);
    y += compact ? 30 : 34;

    // 번호 점
    ctx.beginPath();
    ctx.arc(railX, y + 16, 14, 0, Math.PI * 2);
    if (tone === 'ai') {
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = AI;
      ctx.stroke();
      ctx.fillStyle = AI;
    } else {
      ctx.fillStyle = BLUE;
      ctx.fill();
      ctx.fillStyle = '#FFFFFF';
    }
    ctx.font = `800 17px ${FONT}`;
    ctx.textBaseline = 'middle';
    const num = String(index + 1);
    const nw = ctx.measureText(num).width;
    ctx.fillText(num, railX - nw / 2, y + 17);
    ctx.textBaseline = 'alphabetic';

    // 장소
    ctx.font = `800 ${compact ? 27 : 30}px ${FONT}`;
    ctx.fillStyle = INK;
    ctx.fillText(fitText(ctx, stop.name, w - 44), x + 40, y + 24);

    // 메타
    const badge = stop.genrank?.[0]
      ? ` · GenRank ${RANK_SHORT[stop.genrank[0].categoryKey] ?? stop.genrank[0].categoryName} ${stop.genrank[0].rank}위`
      : '';
    ctx.font = `600 ${compact ? 19 : 21}px ${FONT}`;
    ctx.fillStyle = INK_2;
    ctx.fillText(fitText(ctx, `${stop.category} · ${stop.area}${badge}`, w - 44), x + 40, y + (compact ? 50 : 56));

    y += compact ? 60 : 66;
    if (!compact && stop.note) {
      ctx.font = `500 20px ${FONT}`;
      ctx.fillStyle = MUTED;
      ctx.fillText(fitText(ctx, stop.note, w - 44), x + 40, y);
      y += 28;
    }
    if (!compact && stop.caution) {
      ctx.font = `500 19px ${FONT}`;
      ctx.fillStyle = AI_DEEP;
      ctx.fillText(fitText(ctx, `주의 · ${stop.caution}`, w - 44), x + 40, y);
      y += 28;
    }
    y += compact ? 4 : 8;
  });

  return y;
}

export async function buildShareCardCanvas(res) {
  try {
    if (document.fonts?.load) {
      await Promise.all([
        document.fonts.load(`800 50px ${FONT}`, '갈만한데'),
        document.fonts.load(`800 32px ${FONT}`, '내 동네 권역 동선 코스'),
        document.fonts.load(`800 32px ${FONT}`, '서울 인기 명소 코스'),
        document.fonts.load(`600 21px ${FONT}`, '측정 주 출처'),
      ]);
    }
    await document.fonts?.ready;
  } catch {
    /* 폰트를 못 불러오면 시스템 글꼴로 그린다 */
  }

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = BG;
  ctx.fillRect(0, 0, W, H);
  ctx.textBaseline = 'alphabetic';

  // 상단: 브랜드 + 데모 + 측정 주
  ctx.font = `900 48px ${FONT}`;
  ctx.fillStyle = INK;
  ctx.fillText('갈만한데', PAD, 106);
  const brandW = ctx.measureText('갈만한데').width;

  ctx.font = `700 21px ${FONT}`;
  const demo = '데모';
  const demoW = ctx.measureText(demo).width + 26;
  roundRect(ctx, PAD + brandW + 16, 72, demoW, 36, 6);
  ctx.fillStyle = SURFACE;
  ctx.fill();
  ctx.strokeStyle = LINE;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.fillStyle = MUTED;
  ctx.fillText(demo, PAD + brandW + 16 + 13, 97);

  ctx.font = `600 22px ${FONT}`;
  ctx.fillStyle = MUTED;
  rightText(ctx, `측정 주: ${res.week ?? '2026-52'}`, W - PAD, 98);

  ctx.strokeStyle = LINE;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(PAD, 132);
  ctx.lineTo(W - PAD, 132);
  ctx.stroke();

  // 조건
  ctx.font = `700 28px ${FONT}`;
  ctx.fillStyle = INK_2;
  ctx.fillText(fitText(ctx, `${res.departure.name} 출발 · ${res.profileLabel}`, CW), PAD, 186);

  const hasAi = res.mode !== 'route' && Boolean(res.ai);
  const hasRoute = res.mode !== 'ai';
  const both = hasAi && hasRoute;

  let y = 214;

  if (both) {
    const boxH = 176;
    roundRect(ctx, PAD, y, CW, boxH, 14);
    ctx.fillStyle = SURFACE;
    ctx.fill();
    ctx.strokeStyle = LINE;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.font = `700 25px ${FONT}`;
    drawKeyLine(ctx, PAD + 26, y + 46, 'route');
    ctx.fillStyle = INK_2;
    ctx.fillText('내 동네 동선', PAD + 86, y + 54);
    ctx.font = `800 36px ${FONT}`;
    ctx.fillStyle = INK;
    rightText(ctx, `${res.route.totalKmLabel} · ${res.route.totalTimeLabel}`, W - PAD - 26, y + 56);

    drawKeyLine(ctx, PAD + 26, y + 102, 'ai');
    ctx.font = `700 25px ${FONT}`;
    ctx.fillStyle = INK_2;
    ctx.fillText('서울 인기 코스', PAD + 86, y + 110);
    ctx.font = `800 36px ${FONT}`;
    ctx.fillStyle = INK;
    rightText(ctx, `${res.ai.totalKmLabel} · ${res.ai.totalTimeLabel}`, W - PAD - 26, y + 112);

    ctx.font = `600 22px ${FONT}`;
    ctx.fillStyle = MUTED;
    const same = res.compare.kmDiff === 0 && res.compare.minutesDiff === 0;
    ctx.fillText(
      same
        ? '이동 차이 없음 (지금 출발지가 서울 인기 코스 권역)'
        : `이동 ${formatMinutes(res.compare.minutesDiff)} · ${formatKm(res.compare.kmDiff)} 차이 (편도 추정)`,
      PAD + 26,
      y + 154,
    );
    y += boxH + 34;
  } else {
    y += 12;
  }

  if (hasRoute) {
    y = drawTimeline(ctx, { x: PAD, y, w: CW, course: res.route, res, tone: 'route', compact: both });
    y += both ? 34 : 46;
  }
  if (hasAi) {
    y = drawTimeline(ctx, { x: PAD, y, w: CW, course: res.ai, res, tone: 'ai', compact: both });
  }

  // 하단
  ctx.strokeStyle = LINE;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(PAD, 1212);
  ctx.lineTo(W - PAD, 1212);
  ctx.stroke();
  ctx.font = `700 23px ${FONT}`;
  ctx.fillStyle = INK_2;
  ctx.fillText(`측정 주: ${res.week ?? '2026-52'} · 출처: GenRank.com`, PAD, 1256);
  ctx.font = `500 19px ${FONT}`;
  ctx.fillStyle = MUTED;
  ctx.fillText('좌표·이동시간은 추정치 · 갈만한데 · GenRank 개발·영상 공모전 2027', PAD, 1292);
  ctx.fillText('갈만한데', W - PAD - ctx.measureText('갈만한데').width, 1330);

  return canvas;
}

export function shareCardFilename(res) {
  const age = res.ageBand ? `-${res.ageBand.id}` : '';
  const stamp = `${res.departure.id}-${res.companion.id}${age}-${res.mode}`;
  return `galmanhande-${stamp}.png`;
}

export async function shareCardDataUrl(res) {
  const canvas = await buildShareCardCanvas(res);
  return canvas.toDataURL('image/png');
}

export async function downloadShareCard(res) {
  const canvas = await buildShareCardCanvas(res);
  const blob = await new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG 생성 실패'))), 'image/png');
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = shareCardFilename(res);
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
  return { filename: a.download, bytes: blob.size };
}
