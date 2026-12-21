// 1장 요약 카드 (Canvas → PNG 1080×1350) — 링크 없이도 카톡·릴스에 바로 붙일 수 있는 공유용 이미지.

import { formatKm, formatMinutes } from './format.js';

const W = 1080;
const H = 1350;
const FONT = "'Pretendard', 'Pretendard Variable', system-ui, sans-serif";
const INK = '#241F1A';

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

function wrapLines(ctx, text, maxWidth, maxLines) {
  const words = String(text).split(' ');
  const lines = [];
  let current = '';
  for (const word of words) {
    const next = current ? `${current} ${word}` : word;
    if (ctx.measureText(next).width <= maxWidth || !current) {
      current = next;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  if (lines.length > maxLines) {
    const trimmed = lines.slice(0, maxLines);
    trimmed[maxLines - 1] = `${trimmed[maxLines - 1]}…`;
    return trimmed;
  }
  return lines;
}

function drawCourseBlock(ctx, { x, y, w, h, course, tag, tint, accent }) {
  roundRect(ctx, x, y, w, h, 32);
  ctx.fillStyle = tint;
  ctx.fill();

  ctx.textBaseline = 'middle';
  ctx.font = `800 25px ${FONT}`;
  const tagW = ctx.measureText(tag).width + 44;
  roundRect(ctx, x + 40, y + 28, tagW, 46, 23);
  ctx.fillStyle = '#FFFDF9';
  ctx.fill();
  ctx.fillStyle = accent;
  ctx.fillText(tag, x + 62, y + 52);

  ctx.textBaseline = 'alphabetic';
  ctx.font = `800 52px ${FONT}`;
  ctx.fillStyle = INK;
  ctx.fillText(`${course.totalKmLabel} · ${formatMinutes(course.totalMinutes)}`, x + 40, y + 138);

  ctx.font = `700 30px ${FONT}`;
  ctx.fillStyle = '#5B5348';
  const routeText = course.stops.map((s) => s.name).join('  →  ');
  const lines = wrapLines(ctx, routeText, w - 80, 2);
  lines.forEach((line, i) => ctx.fillText(line, x + 40, y + 190 + i * 40));

  // 현실성 점수 + 막대
  const score = course.realismScore;
  ctx.font = `700 25px ${FONT}`;
  ctx.fillStyle = accent;
  ctx.fillText(`동선 현실성 ${score}/100`, x + 40, y + h - 58);

  const barX = x + 40;
  const barY = y + h - 42;
  const barW = w - 80;
  roundRect(ctx, barX, barY, barW, 10, 5);
  ctx.fillStyle = 'rgba(36,31,26,0.12)';
  ctx.fill();
  if (score > 0) {
    roundRect(ctx, barX, barY, Math.max(12, (barW * score) / 100), 10, 5);
    ctx.fillStyle = accent;
    ctx.fill();
  }
}

export async function buildShareCardCanvas(res) {
  try {
    if (document.fonts?.load) {
      await Promise.all([
        document.fonts.load(`800 52px ${FONT}`, '갈만한데?'),
        document.fonts.load(`700 30px ${FONT}`, '측정 주 출처'),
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

  // 배경
  ctx.fillStyle = '#FAF7F2';
  ctx.fillRect(0, 0, W, H);

  const pad = 64;

  // 워드마크
  ctx.textBaseline = 'alphabetic';
  ctx.font = `900 56px ${FONT}`;
  ctx.fillStyle = INK;
  const brand = '갈만한데';
  ctx.fillText(brand, pad, 118);
  const brandW = ctx.measureText(brand).width;
  ctx.fillStyle = '#D9613C';
  ctx.fillText('?', pad + brandW + 4, 118);

  // 측정 주 알약
  const weekText = `측정 주: ${res.week ?? '2026-52'}`;
  ctx.font = `700 26px ${FONT}`;
  const pillW = ctx.measureText(weekText).width + 44;
  roundRect(ctx, W - pad - pillW, 72, pillW, 52, 26);
  ctx.fillStyle = '#F0E8DB';
  ctx.fill();
  ctx.fillStyle = '#5B5348';
  ctx.textBaseline = 'middle';
  ctx.fillText(weekText, W - pad - pillW + 22, 99);
  ctx.textBaseline = 'alphabetic';

  // 조건
  ctx.font = `700 34px ${FONT}`;
  ctx.fillStyle = '#5B5348';
  ctx.fillText(`${res.departure.name} 출발 · ${res.companion.name}`, pad, 190);

  const isCompare = res.mode === 'compare' && res.fantasy;
  ctx.font = `800 46px ${FONT}`;
  ctx.fillStyle = INK;
  ctx.fillText(isCompare ? 'AI 환상 코스 vs 현실 동선 코스' : '오늘의 만장일치 안전픽', pad, 258);

  const blockX = pad;
  const blockW = W - pad * 2;
  const blockH = 336;

  if (isCompare) {
    drawCourseBlock(ctx, {
      x: blockX,
      y: 300,
      w: blockW,
      h: blockH,
      course: res.fantasy,
      tag: 'AI 환상 코스 · 순위만 보고 이어 붙임',
      tint: '#FBEAE2',
      accent: '#B7472A',
    });
    drawCourseBlock(ctx, {
      x: blockX,
      y: 660,
      w: blockW,
      h: blockH,
      course: res.reality,
      tag: '현실 동선 코스 · 출발지 기준',
      tint: '#E6F0EA',
      accent: '#234F3B',
    });

    // 비교 배너
    const bx = blockX;
    const by = 1020;
    const bh = 148;
    roundRect(ctx, bx, by, blockW, bh, 28);
    ctx.fillStyle = INK;
    ctx.fill();
    ctx.font = `800 38px ${FONT}`;
    ctx.fillStyle = '#F6C453';
    ctx.fillText(
      `현실 코스가 ${formatKm(res.compare.kmSaved)} · ${formatMinutes(res.compare.minutesSaved)} 아껴요`,
      bx + 36,
      by + 62,
    );
    ctx.font = `600 25px ${FONT}`;
    ctx.fillStyle = '#FAF7F2';
    const ratio = res.compare.kmRatio >= 10 ? `약 ${Math.round(res.compare.kmRatio)}배` : `${res.compare.kmRatio.toFixed(1)}배`;
    ctx.fillText(
      `이동 거리 ${ratio} 차이 · 현실성 ${res.reality.realismScore} vs ${res.fantasy.realismScore}`,
      bx + 36,
      by + 108,
    );
  } else {
    drawCourseBlock(ctx, {
      x: blockX,
      y: 300,
      w: blockW,
      h: blockH + 30,
      course: res.reality,
      tag: '만장일치 안전픽 · 상위권 + 출발지 근처',
      tint: '#E6F0EA',
      accent: '#234F3B',
    });

    const bx = blockX;
    const by = 700;
    const bh = 148;
    roundRect(ctx, bx, by, blockW, bh, 28);
    ctx.fillStyle = INK;
    ctx.fill();
    ctx.font = `800 34px ${FONT}`;
    ctx.fillStyle = '#F6C453';
    ctx.fillText(
      `출발지에서 가장 먼 곳까지 ${formatKm(res.reality.maxFromDepartureKm)}`,
      bx + 36,
      by + 62,
    );
    ctx.font = `600 25px ${FONT}`;
    ctx.fillStyle = '#FAF7F2';
    const tipLines = wrapLines(ctx, res.companion.tip, blockW - 72, 2);
    tipLines.forEach((line, i) => ctx.fillText(line, bx + 36, by + 104 + i * 30));
  }

  // 하단 고정 문구
  ctx.font = `700 28px ${FONT}`;
  ctx.fillStyle = '#5B5348';
  ctx.fillText(`측정 주: ${res.week ?? '2026-52'} · 출처: GenRank.com`, pad, 1238);
  ctx.font = `500 22px ${FONT}`;
  ctx.fillStyle = '#8B8175';
  ctx.fillText('AI 미연동 데모 · 순위는 공개 스냅샷, 좌표·이동시간은 예시·추정', pad, 1284);
  ctx.fillText('갈만한데? · GenRank 개발·영상 공모전 2027', pad, 1320);

  return canvas;
}

export function shareCardFilename(res) {
  const stamp = `${res.departure.id}-${res.companion.id}-${res.mode}`;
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
