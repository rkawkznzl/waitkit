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

// 기상청 시간당 강수 강도: 3mm 미만 약함 / 3~15mm 보통 / 15~30mm 강함 / 30mm 이상 매우 강함
export function intensity(mm) {
  if (mm < 3) return '약함';
  if (mm < 15) return '보통';
  if (mm < 30) return '강함';
  return '매우 강함';
}

// "30.0" → "30", "2.5" → "2.5" (원본 숫자 글자에서 끝의 .0 만 뗀다)
const plain = (s) => s.replace(/\.0+$/, '');

/**
 * 강수량(PCP) — API 원본 글자 기준으로 해석한다. 원본에 없는 숫자를 만들지 않는다.
 *   "강수없음" / "0"     → 강수없음
 *   "1mm 미만"           → "1mm 미만" (약함)
 *   "2.0mm" / "3.3"      → 원본 숫자 그대로 + mm (강도는 그 값으로)
 *   "30.0~50.0mm"        → "30mm 이상" (하한으로 강도)
 *   "50.0mm 이상"        → "50mm 이상" (하한으로 강도)
 * order 는 '가장 많은 시간'을 고를 때만 쓰는 내부 순위이고 화면에 표시하지 않는다.
 */
export function parsePcp(raw) {
  if (raw === undefined || raw === null || raw === '') return null;
  const s = String(raw).trim();
  const dry = { raw: s, text: '강수없음', wet: false, range: false, intensity: null, order: 0 };
  if (s === '강수없음' || /^0+(\.0+)?$/.test(s)) return dry;

  const under = s.match(/^([\d.]+)\s*mm\s*미만$/);
  if (under) return { raw: s, text: s, wet: true, range: false, intensity: intensity(Number(under[1]) - 1e-9), order: Number(under[1]) - 1e-6 };

  const range = s.match(/^([\d.]+)\s*~\s*([\d.]+)\s*mm$/);
  if (range) return { raw: s, text: `${plain(range[1])}mm 이상`, wet: true, range: true, intensity: intensity(Number(range[1])), order: Number(range[1]) };

  const over = s.match(/^([\d.]+)\s*mm\s*이상$/);
  if (over) return { raw: s, text: `${plain(over[1])}mm 이상`, wet: true, range: true, intensity: intensity(Number(over[1])), order: Number(over[1]) };

  // "2.0mm" 또는 단위 없이 "3.3" 으로 오는 경우: 원본 숫자 글자를 그대로 쓴다
  const exact = s.match(/^([\d.]+)\s*(mm)?$/);
  if (exact) return { raw: s, text: `${exact[1]}mm`, wet: true, range: false, intensity: intensity(Number(exact[1])), order: Number(exact[1]) };

  // 알 수 없는 형식: 원본 글자 그대로, 강도는 표시하지 않음
  return { raw: s, text: s, wet: true, range: false, intensity: null, order: 0 };
}

// 강수 종류: PTY 기준. PTY 가 0 인데 강수량이 있으면 '비'
export function precipKind(pty, pcp) {
  if (['3', '7'].includes(pty)) return '눈';
  if (['2', '6'].includes(pty)) return '비/눈';
  if (['1', '4', '5'].includes(pty)) return '비';
  if (pcp?.wet) return '비';
  return null;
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
