// 기상청 값 해석 규칙 (원칙: 값이 없으면 만들어 내지 않고 null 로 둔다)

const SKY = { '1': '맑음', '3': '구름많음', '4': '흐림' };
const PTY = { '1': '비', '2': '비/눈', '3': '눈', '4': '소나기', '5': '빗방울', '6': '빗방울눈날림', '7': '눈날림' };

export function num(v) {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  // 기상청 결측값(-900 이하, 900 이상)은 값 없음으로 처리
  if (!Number.isFinite(n) || n <= -900 || n >= 900) return null;
  return n;
}

// 날씨 상태: 강수형태(PTY)가 있으면 먼저, 없으면 하늘상태(SKY)
export function weatherText(sky, pty) {
  if (pty && pty !== '0' && PTY[pty]) return PTY[pty];
  if (sky && SKY[sky]) return SKY[sky];
  return null;
}

function intensity(mm) {
  if (mm < 3) return '약함';
  if (mm < 15) return '보통';
  return '강함';
}

/**
 * 강수량(PCP) 문자열 해석
 * "강수없음" / "1mm 미만" / "2.0mm" / "30.0~50.0mm" / "50.0mm 이상"
 */
export function parsePcp(raw) {
  if (raw === undefined || raw === null || raw === '') return null;
  const s = String(raw).trim();
  if (s === '강수없음' || s === '0') return { raw: s, text: '강수없음', mm: 0, range: false, intensity: null };
  if (/미만/.test(s)) return { raw: s, text: s, mm: null, range: false, intensity: '약함' };
  const range = s.match(/^([\d.]+)\s*~\s*([\d.]+)\s*mm$/);
  if (range) {
    const low = Number(range[1]);
    return { raw: s, text: `${trimNum(low)}mm 이상`, mm: low, range: true, intensity: intensity(low) };
  }
  const over = s.match(/^([\d.]+)\s*mm\s*이상$/);
  if (over) {
    const low = Number(over[1]);
    return { raw: s, text: `${trimNum(low)}mm 이상`, mm: low, range: true, intensity: intensity(low) };
  }
  // "2.0mm" 또는 단위 없이 "3.3" 으로 오는 경우
  const exact = s.match(/^([\d.]+)\s*(mm)?$/);
  if (exact) {
    const mm = Number(exact[1]);
    if (mm === 0) return { raw: s, text: '강수없음', mm: 0, range: false, intensity: null };
    return { raw: s, text: `${exact[1]}mm`, mm, range: false, intensity: null };
  }
  return { raw: s, text: s, mm: null, range: false, intensity: null };
}

function trimNum(n) {
  return Number.isInteger(n) ? String(n) : String(n);
}

/**
 * 체감온도 (기상청 방식)
 * - 10~4월(겨울): 기온 10°C 이하 & 풍속 4.8km/h 이상일 때 바람 체감온도
 * - 5~9월(여름): 기온+습도 여름철 체감온도
 * 조건 밖이면 기온 그대로 + 표시
 */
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
