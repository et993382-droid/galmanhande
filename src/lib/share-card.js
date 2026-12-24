// 1장 요약 카드 (Canvas → PNG 1080×1350) — 링크 없이도 카톡·릴스에 바로 붙일 수 있는 공유용 이미지.
// 팔레트: 순백 바탕 · 집 근처 현실 코스 토스 블루(#3182F6) · AI가 막 고른 코스 클린 레드(#F04452) · 포인트 버터 옐로우(#FFD447).

import { formatKm, formatMinutes } from './format.js';

const W = 1080;
const H = 1350;
const FONT =
  "'Pretendard Variable', Pretendard, 'Apple Color Emoji', 'Noto Color Emoji', 'Segoe UI Emoji', system-ui, sans-serif";
const BG = '#FFFFFF';
const INK = '#191F28';
const INK_2 = '#4E5968';
const MUTED = '#8B95A1';
const BLUE = '#3182F6';
const BLUE_DEEP = '#1B64DA';
const RED = '#F04452';
const RED_DEEP = '#D82C3A';
const YELLOW = '#FFD447';
const SURFACE = '#F4F6F9';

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

function drawCourseBlock(ctx, { x, y, w, h, course, tag, tint, accent, deep }) {
  roundRect(ctx, x, y, w, h, 28);
  ctx.fillStyle = tint;
  ctx.fill();

  // 라벨 + 이동 시간 배지
  ctx.textBaseline = 'middle';
  ctx.font = `800 24px ${FONT}`;
  const tagW = Math.min(w - 80, ctx.measureText(tag).width + 44);
  roundRect(ctx, x + 40, y + 26, tagW, 46, 23);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.fillStyle = deep;
  ctx.fillText(tag, x + 62, y + 50, tagW - 44);

  // 큰 숫자: 총 거리 · 이동 시간
  ctx.textBaseline = 'alphabetic';
  ctx.font = `800 50px ${FONT}`;
  ctx.fillStyle = INK;
  ctx.fillText(`${course.totalKmLabel} · ${formatMinutes(course.totalMinutes)}`, x + 40, y + 138);

  // 코스 경로
  ctx.font = `700 28px ${FONT}`;
  ctx.fillStyle = INK_2;
  const routeText = course.stops.map((s) => s.name).join('  →  ');
  const lines = wrapLines(ctx, routeText, w - 80, 2);
  lines.forEach((line, i) => ctx.fillText(line, x + 40, y + 186 + i * 38));

  // 갈 만한 점수 + 막대
  const score = course.realismScore;
  ctx.font = `700 24px ${FONT}`;
  ctx.fillStyle = deep;
  ctx.fillText(`갈 만한 점수 ${score}/100`, x + 40, y + h - 58);

  const barX = x + 40;
  const barY = y + h - 42;
  const barW = w - 80;
  roundRect(ctx, barX, barY, barW, 10, 5);
  ctx.fillStyle = 'rgba(25,31,40,0.10)';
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
        document.fonts.load(`800 50px ${FONT}`, '갈만한데?'),
        document.fonts.load(`700 28px ${FONT}`, '측정 주 출처'),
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

  // 배경 — 순백
  ctx.fillStyle = BG;
  ctx.fillRect(0, 0, W, H);

  const pad = 64;

  // 워드마크
  ctx.textBaseline = 'alphabetic';
  ctx.font = `900 56px ${FONT}`;
  ctx.fillStyle = INK;
  const brand = '갈만한데';
  ctx.fillText(brand, pad, 118);
  const brandW = ctx.measureText(brand).width;
  ctx.fillStyle = BLUE;
  ctx.fillText('?', pad + brandW + 4, 118);

  // 측정 주 알약
  const weekText = `측정 주: ${res.week ?? '2026-52'}`;
  ctx.font = `700 26px ${FONT}`;
  const pillW = ctx.measureText(weekText).width + 44;
  roundRect(ctx, W - pad - pillW, 72, pillW, 52, 26);
  ctx.fillStyle = SURFACE;
  ctx.fill();
  ctx.fillStyle = INK_2;
  ctx.textBaseline = 'middle';
  ctx.fillText(weekText, W - pad - pillW + 22, 99);
  ctx.textBaseline = 'alphabetic';

  // 조건
  ctx.font = `700 32px ${FONT}`;
  ctx.fillStyle = INK_2;
  const condLine = `${res.departure.name} 출발 · ${res.companion.name}${
    res.ageBand ? ` · ${res.ageBand.name}` : ''
  }`;
  ctx.fillText(condLine, pad, 190, W - pad * 2);

  const isCompare = res.mode === 'compare' && res.fantasy;
  ctx.font = `800 42px ${FONT}`;
  ctx.fillStyle = INK;
  ctx.fillText(
    isCompare ? 'AI가 막 고른 코스 vs 집 근처 현실 코스' : '오늘의 안전픽 한 코스',
    pad,
    252,
    W - pad * 2,
  );

  let blockTop = 288;
  if (res.ageBand) {
    ctx.font = `700 26px ${FONT}`;
    ctx.fillStyle = BLUE_DEEP;
    ctx.fillText(
      `${res.ageBand.short} 맞춤 · ${res.ageBand.fitLine}`,
      pad,
      304,
      W - pad * 2,
    );
    blockTop = 334;
  }

  const blockX = pad;
  const blockW = W - pad * 2;
  const blockH = 320;

  if (isCompare) {
    drawCourseBlock(ctx, {
      x: blockX,
      y: blockTop,
      w: blockW,
      h: blockH,
      course: res.fantasy,
      tag: `AI가 막 고른 코스 · 이동만 ${formatMinutes(res.fantasy.totalMinutes)} 😱`,
      tint: '#FFECEE',
      accent: RED,
      deep: RED_DEEP,
    });
    drawCourseBlock(ctx, {
      x: blockX,
      y: blockTop + 340,
      w: blockW,
      h: blockH,
      course: res.reality,
      tag: `집 근처 현실 코스 · 총 ${formatMinutes(res.reality.totalMinutes)} ✅`,
      tint: '#E8F3FF',
      accent: BLUE,
      deep: BLUE_DEEP,
    });

    // 비교 배너
    const bx = blockX;
    const by = 1020;
    const bh = 156;
    roundRect(ctx, bx, by, blockW, bh, 26);
    ctx.fillStyle = INK;
    ctx.fill();
    ctx.font = `800 36px ${FONT}`;
    ctx.fillStyle = YELLOW;
    ctx.fillText(
      `집 근처 현실 코스가 ${formatKm(res.compare.kmSaved)} · ${formatMinutes(res.compare.minutesSaved)} 아껴요`,
      bx + 36,
      by + 62,
      blockW - 72,
    );
    ctx.font = `600 24px ${FONT}`;
    ctx.fillStyle = 'rgba(255,255,255,0.72)';
    const ratio =
      res.compare.kmRatio >= 10
        ? `약 ${Math.round(res.compare.kmRatio)}배 차이!`
        : `약 ${res.compare.kmRatio.toFixed(1)}배 차이!`;
    ctx.fillText(
      `총 거리 ${ratio} · 갈 만한 점수 ${res.reality.realismScore} vs ${res.fantasy.realismScore}`,
      bx + 36,
      by + 108,
      blockW - 72,
    );
  } else {
    drawCourseBlock(ctx, {
      x: blockX,
      y: blockTop,
      w: blockW,
      h: blockH + 20,
      course: res.reality,
      tag: `집 근처 현실 코스 · 총 ${formatMinutes(res.reality.totalMinutes)} ✅`,
      tint: '#E8F3FF',
      accent: BLUE,
      deep: BLUE_DEEP,
    });

    const bx = blockX;
    const by = blockTop + 380;
    const bh = 160;
    roundRect(ctx, bx, by, blockW, bh, 26);
    ctx.fillStyle = INK;
    ctx.fill();
    ctx.font = `800 34px ${FONT}`;
    ctx.fillStyle = YELLOW;
    ctx.fillText(
      `출발지에서 가장 먼 곳까지 ${formatKm(res.reality.maxFromDepartureKm)}`,
      bx + 36,
      by + 62,
      blockW - 72,
    );
    ctx.font = `600 24px ${FONT}`;
    ctx.fillStyle = 'rgba(255,255,255,0.78)';
    const tipLines = wrapLines(ctx, res.companion.tip, blockW - 72, 2);
    tipLines.forEach((line, i) => ctx.fillText(line, bx + 36, by + 106 + i * 30));
  }

  // 하단 고정 문구
  ctx.font = `700 26px ${FONT}`;
  ctx.fillStyle = INK_2;
  ctx.fillText(`측정 주: ${res.week ?? '2026-52'} · 출처: GenRank.com`, pad, 1246);
  ctx.font = `500 21px ${FONT}`;
  ctx.fillStyle = MUTED;
  ctx.fillText('데모 버전 · 순위는 공개 스냅샷, 좌표·이동시간은 예시·추정', pad, 1288);
  ctx.fillText('갈만한데? · GenRank 개발·영상 공모전 2027', pad, 1324);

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
