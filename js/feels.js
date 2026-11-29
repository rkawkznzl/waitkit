// 체감온도 (기상청 방식) — 서버(api/_lib/weather.js)와 화면(관측 기온 요약)이 함께 쓰는 공용 공식
// 예보(풍속 WSD, 습도 REH)와 관측(풍속 ws, 습도 hm) 모두 같은 식으로 계산해야 비교가 맞는다.

/**
 * 체감온도 (기상청 방식)
 * - 10~4월(겨울): 기온 10°C 이하 & 풍속 4.8km/h 이상일 때 바람 체감온도
 * - 5~9월(여름): 기온 25°C 이상일 때 기온+습도 여름철 체감온도
 * 조건 밖이면 기온 그대로 + 표시
 */
// 여름 체감은 더위 판단용 — 25° 이상에서만 적용(설계 가정)
//   서늘한 여름 새벽에 습도 때문에 체감이 기온보다 높게 나와 '추위' 판단을 흐리지 않도록 한다.
const SUMMER_MIN_TEMP = 25;
export function feelsLike(month, tmp, wsdMs, reh) {
  if (tmp === null) return { value: null, method: 'none', note: '기온 값 없음' };
  const summer = month >= 5 && month <= 9;
  if (!summer) {
    if (wsdMs === null) return { value: tmp, method: 'none', note: '풍속 값이 없어 기온 그대로' };
    const v = wsdMs * 3.6; // m/s → km/h
    if (tmp <= 10 && v >= 4.8) {
      const p = Math.pow(v, 0.16);
      const w = 13.12 + 0.6215 * tmp - 11.37 * p + 0.3965 * p * tmp;
      return { value: round1(w), method: 'wind', note: '겨울철 체감온도(기온+풍속)' };
    }
    return { value: tmp, method: 'none', note: '계산 조건 밖(기온 10°C 초과 또는 풍속 4.8km/h 미만)이라 기온 그대로' };
  }
  if (tmp < SUMMER_MIN_TEMP) return { value: tmp, method: 'none', note: `계산 조건 밖(여름 체감은 기온 ${SUMMER_MIN_TEMP}°C 이상에서만)이라 기온 그대로` };
  if (reh === null) return { value: tmp, method: 'none', note: '습도 값이 없어 기온 그대로' };
  // 습구온도(Stull 식)
  const tw = tmp * Math.atan(0.151977 * Math.sqrt(reh + 8.313659))
    + Math.atan(tmp + reh) - Math.atan(reh - 1.67633)
    + 0.00391838 * Math.pow(reh, 1.5) * Math.atan(0.023101 * reh) - 4.686035;
  const f = -0.2442 + 0.55399 * tw + 0.45535 * tmp - 0.0022 * tw * tw + 0.00278 * tw * tmp + 3.0;
  return { value: round1(f), method: 'summer', note: '여름철 체감온도(기온+습도)' };
}

function round1(n) {
  return Math.round(n * 10) / 10;
}
