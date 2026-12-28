// 1장 요약 카드 (Canvas → PNG 1080×1350) — 지도 앱 스타일.
// 흰 바탕 · 1px 헤어라인 · 내 동네 동선 블루(#2563EB) · 서울 인기 코스 오렌지브라운(#C2410C).

import { formatKm, formatMinutes, formatLegSummary } from './format.js';
import { computeReceipt } from './receipt.js';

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
  rightText(ctx, `측정 주: ${res.week ?? '-'}`, W - PAD, 98);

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
  ctx.fillText(`측정 주: ${res.week ?? '-'} · 출처: GenRank.com`, PAD, 1256);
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

/* ── 주말 시간 도둑 영수증 카드 (감열지 스타일 PNG 1080×1350) ────────── */

const RECEIPT_W = 1080;
const RECEIPT_H = 1350;
const PAPER = '#FFFDF8';
const DESK = '#EFECE3';
const RECEIPT_INK = '#1F2933';
const RECEIPT_MUTED = '#5B5347';
const RECEIPT_FAINT = '#8A8272';
const RECEIPT_RULE = '#CFC7B6';
const MONO = "'IBM Plex Mono', 'D2Coding', 'Courier New', ui-monospace, monospace";

function drawZigzag(ctx, x0, x1, y, height, dir, color) {
  const teeth = 28;
  const tw = (x1 - x0) / teeth;
  ctx.beginPath();
  ctx.moveTo(x0, y);
  for (let i = 0; i < teeth; i += 1) {
    ctx.lineTo(x0 + tw * (i + 0.5), y + dir * height);
    ctx.lineTo(x0 + tw * (i + 1), y);
  }
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
}

function drawDashedRule(ctx, x0, x1, y, { dash = [10, 8], color = RECEIPT_RULE, width = 2 } = {}) {
  ctx.save();
  ctx.setLineDash(dash);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(x0, y);
  ctx.lineTo(x1, y);
  ctx.stroke();
  ctx.restore();
}

function drawReceiptRow(ctx, label, value, { x0, x1, y, labelSize = 23, valueSize = 24, valueColor = RECEIPT_INK, labelWeight = 600, valueWeight = 800 } = {}) {
  ctx.font = `${valueWeight} ${valueSize}px ${MONO}`;
  const vw = ctx.measureText(value).width;
  const vx = x1 - vw;
  ctx.fillStyle = valueColor;
  ctx.textAlign = 'left';
  ctx.fillText(value, vx, y);
  ctx.font = `${labelWeight} ${labelSize}px ${FONT}`;
  ctx.fillStyle = RECEIPT_MUTED;
  ctx.fillText(fitText(ctx, label, x1 - x0 - vw - 36), x0, y);
  const lw = ctx.measureText(fitText(ctx, label, x1 - x0 - vw - 36)).width;
  // 점선 리더
  ctx.save();
  ctx.setLineDash([2, 7]);
  ctx.strokeStyle = RECEIPT_RULE;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x0 + lw + 12, y - 5);
  ctx.lineTo(vx - 12, y - 5);
  ctx.stroke();
  ctx.restore();
}

function wrapText(ctx, text, maxWidth, maxLines = 2) {
  const words = String(text).split(' ');
  const lines = [];
  let cur = '';
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (ctx.measureText(next).width <= maxWidth) {
      cur = next;
    } else {
      if (cur) lines.push(cur);
      cur = w;
      if (lines.length === maxLines - 1) break;
    }
  }
  if (cur && lines.length < maxLines) lines.push(cur);
  if (lines.length === maxLines) {
    const rest = lines[maxLines - 1];
    lines[maxLines - 1] = fitText(ctx, rest, maxWidth);
  }
  return lines;
}

/** 주말 시간 도둑 영수증 PNG 캔버스 (1080×1350, 감열지 스타일). */
export async function buildReceiptCanvas(res) {
  const receipt = computeReceipt(res);
  if (!receipt) throw new Error('영수증으로 만들 결과가 없습니다');
  try {
    if (document.fonts?.load) {
      await Promise.all([
        document.fonts.load(`900 52px ${FONT}`, '주말 시간 도둑 영수증'),
        document.fonts.load(`800 24px ${MONO}`, '0123456789'),
        document.fonts.load(`600 23px ${FONT}`, '서울 인기 코스'),
      ]);
    }
    await document.fonts?.ready;
  } catch {
    /* 폰트를 못 불러오면 시스템 글꼴로 그린다 */
  }

  const canvas = document.createElement('canvas');
  canvas.width = RECEIPT_W;
  canvas.height = RECEIPT_H;
  const ctx = canvas.getContext('2d');
  ctx.textBaseline = 'alphabetic';

  // 책상 위 감열지
  ctx.fillStyle = DESK;
  ctx.fillRect(0, 0, RECEIPT_W, RECEIPT_H);
  const px0 = 84;
  const px1 = RECEIPT_W - 84;
  const pyTop = 64;
  const pyBottom = RECEIPT_H - 64;
  const zig = 14;
  ctx.fillStyle = PAPER;
  ctx.fillRect(px0, pyTop, px1 - px0, pyBottom - pyTop);
  drawZigzag(ctx, px0, px1, pyTop, zig, -1, PAPER);
  drawZigzag(ctx, px0, px1, pyBottom, zig, 1, PAPER);

  const x0 = px0 + 64;
  const x1 = px1 - 64;
  const cw = x1 - x0;

  // 상단 영수증 헤더
  ctx.textAlign = 'left';
  ctx.font = `700 20px ${MONO}`;
  ctx.fillStyle = RECEIPT_FAINT;
  ctx.fillText('GALMANHANDE · WEEKEND RECEIPT', x0, 124);
  ctx.font = `900 52px ${FONT}`;
  ctx.fillStyle = RECEIPT_INK;
  ctx.fillText('주말 시간 도둑 영수증', x0, 194);
  ctx.font = `600 22px ${FONT}`;
  ctx.fillStyle = RECEIPT_MUTED;
  ctx.fillText(
    fitText(ctx, `측정 주 ${receipt.week ?? '-'} · ${receipt.departureName} 출발 · ${receipt.profileLabel}`, cw),
    x0,
    236,
  );
  drawDashedRule(ctx, x0, x1, 266);

  // 서울 인기 코스
  ctx.font = `800 26px ${FONT}`;
  ctx.fillStyle = AI_DEEP;
  ctx.fillText(receipt.ai.label, x0, 318);
  ctx.font = `800 25px ${MONO}`;
  ctx.fillStyle = AI_DEEP;
  const aiVal = `${receipt.ai.totalKmLabel} · ${receipt.ai.totalTimeLabel}`;
  rightText(ctx, aiVal, x1, 318);
  ctx.font = `700 21px ${FONT}`;
  ctx.fillStyle = RECEIPT_INK;
  ctx.fillText(fitText(ctx, receipt.ai.stopsText, cw), x0, 356);
  ctx.font = `500 18px ${FONT}`;
  ctx.fillStyle = RECEIPT_FAINT;
  ctx.fillText(`대중교통 기준 · ${receipt.ai.transfersLabel}`, x0, 386);

  // 내 동네 동선
  ctx.font = `800 26px ${FONT}`;
  ctx.fillStyle = BLUE_DEEP;
  ctx.fillText(receipt.route.label, x0, 440);
  ctx.font = `800 25px ${MONO}`;
  ctx.fillStyle = BLUE_DEEP;
  rightText(ctx, `${receipt.route.totalKmLabel} · ${receipt.route.totalTimeLabel}`, x1, 440);
  ctx.font = `700 21px ${FONT}`;
  ctx.fillStyle = RECEIPT_INK;
  ctx.fillText(fitText(ctx, receipt.route.stopsText, cw), x0, 478);
  ctx.font = `500 18px ${FONT}`;
  ctx.fillStyle = RECEIPT_FAINT;
  ctx.fillText(`대중교통 기준 · ${receipt.route.transfersLabel}`, x0, 508);

  // 절취선 (이중)
  drawDashedRule(ctx, x0, x1, 534, { width: 3 });
  drawDashedRule(ctx, x0, x1, 542, { width: 3 });
  ctx.fillStyle = DESK;
  for (const nx of [px0, px1]) {
    ctx.beginPath();
    ctx.arc(nx, 538, 11, 0, Math.PI * 2);
    ctx.fill();
  }

  // 왕복 도둑맞은 시간 (하이라이트)
  ctx.font = `800 24px ${FONT}`;
  ctx.fillStyle = RECEIPT_MUTED;
  ctx.fillText('왕복 도둑맞은 시간', x0, 602);
  ctx.font = `900 58px ${FONT}`;
  ctx.fillStyle = receipt.same ? BLUE_DEEP : AI;
  rightText(ctx, receipt.stolen.roundTripMinutesLabel, x1, 610);
  ctx.font = `600 19px ${MONO}`;
  ctx.fillStyle = RECEIPT_FAINT;
  rightText(ctx, `편도 ${receipt.stolen.oneWayMinutes}분 × 2 = ${receipt.stolen.roundTripMinutes}분 (추정)`, x1, 640);

  // 영수증 항목 줄
  drawReceiptRow(ctx, '추가 이동 거리 (왕복)', `${receipt.stolen.roundTripKmLabel} (편도 ${receipt.stolen.oneWayKm}km)`, {
    x0,
    x1,
    y: 690,
    valueColor: RECEIPT_INK,
  });
  drawReceiptRow(ctx, '환승 차이 (편도)', receipt.stolen.transferGapLabel, { x0, x1, y: 728 });
  const bs = receipt.blindSpot;
  drawReceiptRow(
    ctx,
    'AI 출발지 맹점 지수',
    bs ? `${bs.index} / 100 · ${bs.level}` : '-',
    { x0, x1, y: 766, valueColor: bs && bs.tone !== 'low' ? AI_DEEP : BLUE_DEEP },
  );
  if (bs) {
    const barY = 786;
    const barH = 12;
    roundRect(ctx, x0, barY, cw, barH, 6);
    ctx.fillStyle = '#ECE6D9';
    ctx.fill();
    const fillW = Math.max(barH, (cw * Math.max(0, Math.min(100, bs.index))) / 100);
    roundRect(ctx, x0, barY, fillW, barH, 6);
    ctx.fillStyle = bs.tone === 'low' ? BLUE : AI;
    ctx.fill();
  }

  drawDashedRule(ctx, x0, x1, 824);

  // GenRank 순위 근거
  ctx.font = `800 20px ${FONT}`;
  ctx.fillStyle = RECEIPT_MUTED;
  ctx.fillText(`GenRank 순위 근거 · 측정 주 ${receipt.week ?? '-'}`, x0, 862);
  let by = 898;
  for (const g of receipt.genrankBasis.slice(0, 3)) {
    ctx.font = `800 20px ${FONT}`;
    ctx.fillStyle = RECEIPT_INK;
    const name = g.name;
    ctx.fillText(name, x0, by);
    const nw = ctx.measureText(name).width;
    ctx.font = `600 19px ${FONT}`;
    ctx.fillStyle = RECEIPT_MUTED;
    const detail =
      g.rank === null
        ? 'GenRank 순위권 밖 (0점 가정)'
        : `${g.categoryShort} ${g.rank}위 · ${g.score}점 · ${
            Number.isFinite(g.previousRank)
              ? g.previousRank > g.rank
                ? `지난주 ${g.previousRank}위 (▲${g.previousRank - g.rank})`
                : g.previousRank < g.rank
                  ? `지난주 ${g.previousRank}위 (▼${g.rank - g.previousRank})`
                  : `지난주 ${g.previousRank}위 (변동 없음)`
              : '지난주 순위 없음'
          }`;
    ctx.fillText(fitText(ctx, detail, cw - nw - 14), x0 + nw + 14, by);
    by += 32;
  }

  drawDashedRule(ctx, x0, x1, 1000);

  // 한 줄 결론
  ctx.font = `700 22px ${FONT}`;
  ctx.fillStyle = RECEIPT_INK;
  const lines = wrapText(ctx, receipt.verdict, cw, 2);
  let vy = 1040;
  for (const line of lines) {
    ctx.fillText(line, x0, vy);
    vy += 32;
  }

  // 각주
  ctx.font = `500 17px ${FONT}`;
  ctx.fillStyle = RECEIPT_FAINT;
  ctx.fillText('이동 시간·거리는 직선거리 기반 추정치 · 출처 GenRank.com API v2', x0, 1120);
  ctx.fillText('맹점 지수 산식: 0.40×왕복시간 + 0.25×왕복거리 + 0.15×환승 + 0.20×30분 밖 (0~100)', x0, 1148);
  ctx.font = `700 18px ${FONT}`;
  ctx.fillStyle = RECEIPT_MUTED;
  ctx.fillText('갈만한데 · et993382-droid.github.io/galmanhande', x0, 1198);
  ctx.font = `700 18px ${MONO}`;
  ctx.fillStyle = RECEIPT_INK;
  rightText(ctx, `측정 주 ${receipt.week ?? '-'}`, x1, 1198);
  drawDashedRule(ctx, x0, x1, 1228);
  ctx.font = `600 17px ${FONT}`;
  ctx.fillStyle = RECEIPT_FAINT;
  ctx.textAlign = 'center';
  ctx.fillText('감열지 영수증 스타일 · 갈만한데 · GenRank 개발·영상 공모전 2027', (x0 + x1) / 2, 1262);
  ctx.textAlign = 'left';

  return canvas;
}

export function receiptCardFilename(res) {
  const age = res.ageBand ? `-${res.ageBand.id}` : '';
  return `galmanhande-receipt-${res.departure.id}-${res.companion.id}${age}.png`;
}

export async function receiptCardDataUrl(res) {
  const canvas = await buildReceiptCanvas(res);
  return canvas.toDataURL('image/png');
}

export async function downloadReceiptCard(res) {
  const canvas = await buildReceiptCanvas(res);
  const blob = await new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG 생성 실패'))), 'image/png');
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = receiptCardFilename(res);
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
  return { filename: a.download, bytes: blob.size };
}
