// 화면·공유 카드에서 같이 쓰는 표기 도구.

export function formatKm(km) {
  if (!Number.isFinite(km)) return '-';
  if (km < 10) return `${km.toFixed(1)}km`;
  return `${Math.round(km).toLocaleString('ko-KR')}km`;
}

export function formatMinutes(minutes) {
  if (!Number.isFinite(minutes)) return '-';
  if (minutes < 60) return `${minutes}분`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `${h}시간` : `${h}시간 ${m}분`;
}

/** "환승 없음 / 환승 1회 / 환승 2회" */
export function formatTransfers(count) {
  if (!count) return '환승 없음';
  return `환승 ${count}회`;
}

/** 구간 한 줄: "대중교통 42분 · 차량 31분 · 14.4km · 환승 1회" */
export function formatLegSummary(leg) {
  if (!leg) return '';
  if (leg.mode === '도보') {
    return `도보 ${formatMinutes(leg.minutes)} · ${formatKm(leg.km)}`;
  }
  const parts = [`대중교통 ${formatMinutes(leg.transitMinutes)}`, `차량 ${formatMinutes(leg.carMinutes)}`];
  parts.push(formatKm(leg.km));
  if (leg.transfers > 0) parts.push(formatTransfers(leg.transfers));
  return parts.join(' · ');
}

/** 지도 앱 바로 열기 검색 링크 (장소 이름으로 검색). */
export function mapLinks(searchName, lat, lng) {
  const q = encodeURIComponent(searchName);
  return {
    naver: `https://map.naver.com/p/search/${q}`,
    kakao: `https://map.kakao.com/link/search/${q}`,
    google: `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`,
  };
}

export function escapeHtml(text) {
  return String(text)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}
