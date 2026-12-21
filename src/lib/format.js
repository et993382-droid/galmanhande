// 화면·공유 카드에서 같이 쓰는 표기 도구.

export function formatKm(km) {
  if (km < 10) return `${km.toFixed(1)}km`;
  return `${Math.round(km).toLocaleString('ko-KR')}km`;
}

export function formatMinutes(minutes) {
  if (minutes < 60) return `${minutes}분`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `${h}시간` : `${h}시간 ${m}분`;
}

export function formatTimeRange(minutes) {
  if (minutes < 60) return `약 ${minutes}분`;
  return `약 ${formatMinutes(minutes)}`;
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
