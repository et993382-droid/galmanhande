// RFC 5545 iCalendar(.ics) 생성 — 결과에서 바로 '토요일 오전 10:00~오후 4:00' 일정으로 저장.
// 장소·코스 메모·GenRank 출처(측정 주)를 DESCRIPTION에 넣는다. 외부 라이브러리 없음.

const KST_OFFSET_MS = 9 * 3600 * 1000;

function pad2(n) {
  return String(n).padStart(2, '0');
}

/** UTC Date → KST 기준 연·월·일·요일·시. */
function kstParts(date) {
  const kst = new Date(date.getTime() + KST_OFFSET_MS);
  return {
    year: kst.getUTCFullYear(),
    month: kst.getUTCMonth() + 1,
    day: kst.getUTCDate(),
    weekday: kst.getUTCDay(),
    hour: kst.getUTCHours(),
    minute: kst.getUTCMinutes(),
  };
}

/**
 * 기준일(기본: 오늘) 다음 토요일 — 오전 10:00~오후 4:00 (Asia/Seoul).
 * 오늘이 토요일이고 아직 오전 10시 전이면 오늘, 아니면 다음 토요일.
 */
export function nextSaturday(date = new Date()) {
  const p = kstParts(date);
  let delta = (6 - p.weekday + 7) % 7;
  if (delta === 0 && p.hour >= 10) delta = 7;
  const base = new Date(Date.UTC(p.year, p.month - 1, p.day, 0, 0, 0));
  base.setUTCDate(base.getUTCDate() + delta);
  const y = base.getUTCFullYear();
  const m = base.getUTCMonth() + 1;
  const d = base.getUTCDate();
  const dateStr = `${y}-${pad2(m)}-${pad2(d)}`;
  // 로컬(KST) 10:00 = UTC 01:00, 16:00 = UTC 07:00
  const startUtc = `${y}${pad2(m)}${pad2(d)}T010000Z`;
  const endUtc = `${y}${pad2(m)}${pad2(d)}T070000Z`;
  return {
    date: dateStr,
    weekday: '토',
    startLocal: `${y}${pad2(m)}${pad2(d)}T100000`,
    endLocal: `${y}${pad2(m)}${pad2(d)}T160000`,
    startUtc,
    endUtc,
    startLabel: `${dateStr} (토) 오전 10:00`,
    endLabel: `${dateStr} (토) 오후 4:00`,
  };
}

export function formatUtcStamp(date = new Date()) {
  const d = new Date(date.getTime());
  return `${d.getUTCFullYear()}${pad2(d.getUTCMonth() + 1)}${pad2(d.getUTCDate())}T${pad2(
    d.getUTCHours(),
  )}${pad2(d.getUTCMinutes())}${pad2(d.getUTCSeconds())}Z`;
}

/** RFC 5545 TEXT 이스케이프: \\ ; , 와 줄바꿈. */
export function escapeIcsText(text) {
  return String(text ?? '')
    .replaceAll('\\', '\\\\')
    .replaceAll(';', '\\;')
    .replaceAll(',', '\\,')
    .replaceAll('\r\n', '\n')
    .replaceAll('\r', '\n')
    .replaceAll('\n', '\\n');
}

/** RFC 5545 줄 접기 — 한 줄을 UTF-8 75옥텟 이하로 접고(이어지는 줄은 공백 1개로 시작) CRLF로 잇는다. */
export function foldIcsLine(line) {
  const text = String(line);
  const encoder = new TextEncoder();
  const out = [];
  let current = '';
  let currentBytes = 0;
  let limit = 75;
  for (const ch of text) {
    const bytes = encoder.encode(ch).length;
    if (currentBytes + bytes > limit && current.length > 0) {
      out.push(current);
      current = ` ${ch}`;
      currentBytes = 1 + bytes;
      limit = 75;
    } else {
      current += ch;
      currentBytes += bytes;
    }
  }
  out.push(current);
  return out.join('\r\n');
}

export function icsFileName(result, date = new Date()) {
  const sat = nextSaturday(date);
  const age = result?.ageBand ? `-${result.ageBand.id}` : '';
  const dep = result?.departure?.id ?? 'course';
  const comp = result?.companion?.id ?? 'course';
  return `galmanhande-${dep}-${comp}${age}-${sat.date}.ics`;
}

function stopLine(stop) {
  const gr = (stop.genrank ?? [])
    .slice(0, 2)
    .map((g) => `GenRank ${g.categoryName} ${g.rank}위(${g.score ?? '-'}점)`)
    .join(', ');
  return `- ${stop.slot} ${stop.name} (${stop.category}, ${stop.area})${gr ? ` [${gr}]` : ''}`;
}

/**
 * 코스 결과 → .ics 문자열 (CRLF).
 * @param {object} opts
 * @param {object} opts.result buildResult() 결과
 * @param {Date} [opts.date] 기준일(다음 토요일 계산)
 * @param {string} [opts.pageUrl] 공유 URL
 */
export function buildCourseIcs({ result, date = new Date(), pageUrl = '' }) {
  if (!result || result.error) throw new Error('일정으로 만들 코스 결과가 없습니다');
  const sat = nextSaturday(date);
  const week = result.week ?? result.meta?.measuredWeek ?? '-';
  const route = result.route;
  const ai = result.ai;
  const uid = `galmanhande-${result.departure?.id ?? 'course'}-${result.companion?.id ?? 'course'}${
    result.ageBand ? `-${result.ageBand.id}` : ''
  }-${sat.date}@galmanhande.dev`;
  const summary = `[갈만한데] ${result.departure.name} 출발 · ${result.profileLabel} 주말 코스`;
  const first = route?.stops?.[0] ?? ai?.stops?.[0] ?? null;
  const location = first ? `${first.name}, ${first.area}` : result.departure?.name ?? '';
  const descLines = [
    `갈만한데 — 출발지 기준 주말 코스 (측정 주 ${week})`,
    '',
    `출발: ${result.departure.name}${result.departure.detail ? ` (${result.departure.detail})` : ''}`,
    `조건: ${result.profileLabel}`,
    '',
    `[내 동네 동선 코스] ${route?.totalKmLabel ?? '-'} · ${route?.totalTimeLabel ?? '-'}`,
    ...(route?.stops ?? []).map(stopLine),
    '',
  ];
  if (ai) {
    descLines.push(
      `[서울 인기 명소 코스] ${ai.totalKmLabel} · ${ai.totalTimeLabel}`,
      ...ai.stops.map(stopLine),
      '',
    );
  }
  if (result.compare) {
    const same = result.compare.kmDiff === 0 && result.compare.minutesDiff === 0;
    descLines.push(
      same
        ? '이동 차이: 없음 (출발지가 서울 인기 코스 권역)'
        : `이동 차이: ${result.compare.minutesDiff}분 · ${result.compare.kmDiff}km (편도 추정)`,
      '',
    );
  }
  descLines.push(
    `출처: GenRank.com · 측정 주 ${week} (주 시작 ${result.meta?.weekStart ?? '-'})`,
    '좌표·이동 시간은 앱의 추정치입니다.',
  );
  if (pageUrl) descLines.push('', pageUrl);

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//galmanhande//weekend-course//KO',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VTIMEZONE',
    'TZID:Asia/Seoul',
    'BEGIN:STANDARD',
    'DTSTART:19700101T000000',
    'TZOFFSETFROM:+0900',
    'TZOFFSETTO:+0900',
    'TZNAME:KST',
    'END:STANDARD',
    'END:VTIMEZONE',
    'BEGIN:VEVENT',
    `UID:${uid}`,
    `DTSTAMP:${formatUtcStamp(date)}`,
    `DTSTART;TZID=Asia/Seoul:${sat.startLocal}`,
    `DTEND;TZID=Asia/Seoul:${sat.endLocal}`,
    `SUMMARY:${escapeIcsText(summary)}`,
    `LOCATION:${escapeIcsText(location)}`,
    ...(first ? [`GEO:${first.coord.lat};${first.coord.lng}`] : []),
    `DESCRIPTION:${escapeIcsText(descLines.join('\n'))}`,
    'CATEGORIES:갈만한데,주말나들이',
    'STATUS:CONFIRMED',
    'TRANSP:OPAQUE',
    ...(pageUrl ? [`URL:${pageUrl}`] : []),
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    'TRIGGER:-PT30M',
    `DESCRIPTION:${escapeIcsText('30분 뒤 출발 — ' + summary)}`,
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  return `${lines.map(foldIcsLine).join('\r\n')}\r\n`;
}

/** .ics 문자열 자체 검증 — 테스트·CI용. */
export function validateIcs(text) {
  const issues = [];
  const raw = String(text ?? '');
  if (!raw.includes('\r\n')) issues.push('CRLF 줄바꿈 없음');
  const lines = raw.split('\r\n').filter((l) => l.length > 0);
  for (const line of lines) {
    const bytes = new TextEncoder().encode(line).length;
    if (bytes > 75) issues.push(`75옥텟 초과: ${bytes}B ${line.slice(0, 30)}`);
  }
  const joined = raw.replace(/\r\n[ \t]/g, '');
  const required = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:',
    'BEGIN:VEVENT',
    'UID:',
    'DTSTAMP:',
    'DTSTART;TZID=Asia/Seoul:',
    'DTEND;TZID=Asia/Seoul:',
    'SUMMARY:',
    'LOCATION:',
    'DESCRIPTION:',
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  for (const token of required) {
    if (!joined.includes(token)) issues.push(`필수 항목 없음: ${token}`);
  }
  const start = joined.match(/DTSTART;TZID=Asia\/Seoul:(\d{8}T)(\d{6})/);
  const end = joined.match(/DTEND;TZID=Asia\/Seoul:(\d{8}T)(\d{6})/);
  if (start && end) {
    if (!start[2].startsWith('1000')) issues.push('시작 시각이 오전 10시가 아님');
    if (!end[2].startsWith('1600')) issues.push('종료 시각이 오후 4시가 아님');
    if (start[1] !== end[1]) issues.push('시작·종료 날짜가 다름');
  }
  // 토요일인지 검사
  if (start) {
    const y = Number(start[1].slice(0, 4));
    const m = Number(start[1].slice(4, 6));
    const d = Number(start[1].slice(6, 8));
    const day = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    if (day !== 6) issues.push('토요일이 아님');
  }
  return { ok: issues.length === 0, issues };
}

/* ── 주간 반복 알림 (매주 금요일 밤 9시, Asia/Seoul) ─────────────── */

export const WEEKLY_REMINDER_SUMMARY = '이번 주 GenRank 순위 업데이트 · 주말 동선 비교 확인';
export const WEEKLY_REMINDER_RRULE = 'FREQ=WEEKLY;BYDAY=FR;BYHOUR=21;BYMINUTE=0';
export const WEEKLY_REMINDER_UID = 'galmanhande-weekly-friday-2100@galmanhande.dev';

/**
 * 기준일(기본: 지금) 이후 가장 가까운 금요일 밤 9시(KST).
 * 오늘이 금요일이고 아직 21시 전이면 오늘, 21시 이후면 다음 주 금요일.
 */
export function nextFriday(date = new Date()) {
  const p = kstParts(date);
  let delta = (5 - p.weekday + 7) % 7;
  if (delta === 0 && p.hour >= 21) delta = 7;
  const base = new Date(Date.UTC(p.year, p.month - 1, p.day, 0, 0, 0));
  base.setUTCDate(base.getUTCDate() + delta);
  const y = base.getUTCFullYear();
  const m = base.getUTCMonth() + 1;
  const d = base.getUTCDate();
  const dateStr = `${y}-${pad2(m)}-${pad2(d)}`;
  return {
    date: dateStr,
    weekday: '금',
    startLocal: `${y}${pad2(m)}${pad2(d)}T210000`,
    endLocal: `${y}${pad2(m)}${pad2(d)}T211500`,
    startLabel: `${dateStr} (금) 오후 9:00`,
    endLabel: `${dateStr} (금) 오후 9:15`,
  };
}

/**
 * 주간 반복 리마인더 .ics — 매주 금요일 21:00 KST (서버·계정 없이 캘린더가 스스로 반복).
 * RRULE:FREQ=WEEKLY;BYDAY=FR;BYHOUR=21;BYMINUTE=0
 */
export function buildWeeklyReminderIcs({ date = new Date(), pageUrl = '', feedUrl = '', week = null } = {}) {
  const fri = nextFriday(date);
  const descLines = [
    `갈만한데 주간 알림 — 매주 금요일 밤 9시 (Asia/Seoul)${week ? ` · 측정 주 ${week}` : ''}`,
    '',
    '이번 주 GenRank 순위가 업데이트되면 서울 인기 코스(AI 추천)와 내 동네 동선을 다시 비교해 보세요.',
    '이 일정은 매주 금요일 밤 9시에 반복됩니다 (RRULE:FREQ=WEEKLY;BYDAY=FR;BYHOUR=21;BYMINUTE=0).',
    '출처: GenRank.com API v2 · 갈만한데',
  ];
  if (pageUrl) descLines.push('', pageUrl);
  if (feedUrl) descLines.push(`RSS: ${feedUrl}`);

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//galmanhande//weekly-reminder//KO',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VTIMEZONE',
    'TZID:Asia/Seoul',
    'BEGIN:STANDARD',
    'DTSTART:19700101T000000',
    'TZOFFSETFROM:+0900',
    'TZOFFSETTO:+0900',
    'TZNAME:KST',
    'END:STANDARD',
    'END:VTIMEZONE',
    'BEGIN:VEVENT',
    `UID:${WEEKLY_REMINDER_UID}`,
    `DTSTAMP:${formatUtcStamp(date)}`,
    `DTSTART;TZID=Asia/Seoul:${fri.startLocal}`,
    `DTEND;TZID=Asia/Seoul:${fri.endLocal}`,
    `RRULE:${WEEKLY_REMINDER_RRULE}`,
    `SUMMARY:${escapeIcsText(WEEKLY_REMINDER_SUMMARY)}`,
    `DESCRIPTION:${escapeIcsText(descLines.join('\n'))}`,
    ...(pageUrl ? [`URL:${pageUrl}`] : []),
    'CATEGORIES:갈만한데,주간알림',
    'STATUS:CONFIRMED',
    'TRANSP:OPAQUE',
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    'TRIGGER:-PT10M',
    `DESCRIPTION:${escapeIcsText('10분 뒤 갈만한데 주간 업데이트 — ' + WEEKLY_REMINDER_SUMMARY)}`,
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  return `${lines.map(foldIcsLine).join('\r\n')}\r\n`;
}

/** 주간 반복 리마인더 .ics 검증 — RRULE·요일·시각(금 21:00 KST)·필수 항목. */
export function validateWeeklyIcs(text) {
  const issues = [];
  const raw = String(text ?? '');
  if (!raw.includes('\r\n')) issues.push('CRLF 줄바꿈 없음');
  for (const line of raw.split('\r\n').filter((l) => l.length > 0)) {
    const bytes = new TextEncoder().encode(line).length;
    if (bytes > 75) issues.push(`75옥텟 초과: ${bytes}B ${line.slice(0, 30)}`);
  }
  const joined = raw.replace(/\r\n[ \t]/g, '');
  const required = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:',
    'BEGIN:VTIMEZONE',
    'TZID:Asia/Seoul',
    'BEGIN:VEVENT',
    'UID:',
    'DTSTAMP:',
    'DTSTART;TZID=Asia/Seoul:',
    'DTEND;TZID=Asia/Seoul:',
    'RRULE:FREQ=WEEKLY;BYDAY=FR;BYHOUR=21;BYMINUTE=0',
    'SUMMARY:',
    'DESCRIPTION:',
    'BEGIN:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  for (const token of required) {
    if (!joined.includes(token)) issues.push(`필수 항목 없음: ${token}`);
  }
  if (!joined.includes('이번 주 GenRank 순위 업데이트')) issues.push('SUMMARY에 주간 업데이트 문구 없음');
  const start = joined.match(/DTSTART;TZID=Asia\/Seoul:(\d{8}T)(\d{6})/);
  const end = joined.match(/DTEND;TZID=Asia\/Seoul:(\d{8}T)(\d{6})/);
  if (start && end) {
    if (start[2] !== '210000') issues.push('시작 시각이 오후 9시가 아님');
    if (end[2] <= start[2]) issues.push('종료 시각이 시작보다 이르거나 같음');
    if (start[1] !== end[1]) issues.push('시작·종료 날짜가 다름');
    const y = Number(start[1].slice(0, 4));
    const m = Number(start[1].slice(4, 6));
    const d = Number(start[1].slice(6, 8));
    const day = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    if (day !== 5) issues.push('금요일이 아님');
  }
  return { ok: issues.length === 0, issues };
}
