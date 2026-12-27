// 내 위치(GPS) — navigator.geolocation.getCurrentPosition 래퍼.
// 성공하면 { ok:true, lat, lng } / 실패하면 친절한 한 줄 안내가 담긴 { ok:false, reason, message }를 돌려준다.
// 위치 값은 브라우저 밖으로 보내지 않고, 실패해도 기존 출발지를 그대로 둔다.

export const GEOLOCATION_TIMEOUT_MS = 8000;
export const GEOLOCATION_MAX_AGE_MS = 60000;

export const GEOLOCATION_MESSAGES = {
  unsupported: '이 브라우저에서는 내 위치를 쓸 수 없어 기존 출발지를 유지합니다. 검색으로 동네·역을 골라 주세요.',
  denied: '위치 권한이 거부되어 기존 출발지를 유지합니다. 브라우저의 위치 권한을 허용하거나, 검색으로 동네·역을 골라 주세요.',
  timeout: '현재 위치를 확인하는 데 시간이 걸려 기존 출발지를 유지합니다. 다시 시도하거나 검색으로 동네·역을 골라 주세요.',
  unavailable: '현재 위치를 확인할 수 없어 기존 출발지를 유지합니다. 검색으로 동네·역을 골라 주세요.',
  invalid: '위치 값을 읽지 못해 기존 출발지를 유지합니다. 다시 시도해 주세요.',
  unknown: '내 위치를 확인하지 못해 기존 출발지를 유지합니다. 다시 시도하거나 검색으로 골라 주세요.',
};

/**
 * 현재 위치를 한 번 확인한다.
 * @param {object} opts
 * @param {Geolocation} [opts.geolocation] 기본값 navigator.geolocation
 * @returns {Promise<{ok:true, lat:number, lng:number, accuracyM:number|null} | {ok:false, reason:string, message:string}>}
 */
export function getDevicePosition({
  geolocation = typeof navigator !== 'undefined' ? navigator.geolocation : null,
  timeoutMs = GEOLOCATION_TIMEOUT_MS,
  maximumAgeMs = GEOLOCATION_MAX_AGE_MS,
} = {}) {
  return new Promise((resolve) => {
    let settled = false;
    let safety = null;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      if (safety) clearTimeout(safety);
      resolve(value);
    };
    const fail = (reason) => {
      const key = GEOLOCATION_MESSAGES[reason] ? reason : 'unknown';
      finish({ ok: false, reason: key, message: GEOLOCATION_MESSAGES[key] });
    };
    if (!geolocation || typeof geolocation.getCurrentPosition !== 'function') {
      fail('unsupported');
      return;
    }
    // 브라우저가 timeout 콜백을 주지 않는 예외 상황을 막는 안전장치
    safety = setTimeout(() => {
      fail('timeout');
    }, timeoutMs + 1500);

    try {
      geolocation.getCurrentPosition(
        (pos) => {
          const lat = Number(pos?.coords?.latitude);
          const lng = Number(pos?.coords?.longitude);
          if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
            finish({ ok: false, reason: 'invalid', message: GEOLOCATION_MESSAGES.invalid });
            return;
          }
          const accuracy = Number(pos?.coords?.accuracy);
          finish({
            ok: true,
            lat: Math.round(lat * 1e5) / 1e5,
            lng: Math.round(lng * 1e5) / 1e5,
            accuracyM: Number.isFinite(accuracy) ? Math.round(accuracy) : null,
          });
        },
        (err) => {
          const code = err?.code;
          if (code === 1) fail('denied');
          else if (code === 2) fail('unavailable');
          else if (code === 3) fail('timeout');
          else fail('unknown');
        },
        { enableHighAccuracy: false, timeout: timeoutMs, maximumAge: maximumAgeMs },
      );
    } catch {
      fail('unknown');
    }
  });
}
