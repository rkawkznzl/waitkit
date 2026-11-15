// 한국 시간(KST, UTC+9) 계산 도우미. 서버(Vercel)는 UTC로 돌기 때문에 직접 9시간을 더해 계산한다.

const KST_OFFSET = 9 * 60 * 60 * 1000;

// 한국 시각의 연·월·일·시·분을 담은 Date (getUTC* 로 읽는다)
export function kstNow() {
  return new Date(Date.now() + KST_OFFSET);
}

export function ymd(d) {
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}${m}${day}`;
}

export function addDays(d, n) {
  return new Date(d.getTime() + n * 86400000);
}

// "2026-11-18" → Date(UTC 자정, KST 날짜로 취급)
export function parseDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s || '')) return null;
  const d = new Date(`${s}T00:00:00Z`);
  return isNaN(d) ? null : d;
}

// 오늘(KST)로부터 며칠 뒤인지
export function daysFromToday(dateStr) {
  const target = parseDate(dateStr);
  const now = kstNow();
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Math.round((target.getTime() - today) / 86400000);
}

/**
 * 발표 시각 후보를 최신순으로 돌려준다.
 * @param {number[]} hours 발표 시(예: [2,5,8,...])
 * @param {number} delayMin 발표 후 조회 가능해지기까지 걸리는 분
 * @param {number} count 후보 개수
 */
export function baseCandidates(hours, delayMin, count = 3) {
  const now = kstNow();
  const out = [];
  let day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const minutesNow = now.getUTCHours() * 60 + now.getUTCMinutes();
  const sorted = [...hours].sort((a, b) => b - a);
  let first = true;
  while (out.length < count) {
    for (const h of sorted) {
      if (first && h * 60 + delayMin > minutesNow) continue;
      out.push({ date: ymd(day), time: `${String(h).padStart(2, '0')}00` });
      if (out.length >= count) break;
    }
    first = false;
    day = addDays(day, -1);
  }
  return out;
}

// 기상청 위경도 → 격자(nx, ny) 변환 (기상청 동네예보 LCC 변환식)
export function latLonToGrid(lat, lon) {
  const RE = 6371.00877, GRID = 5.0, SLAT1 = 30.0, SLAT2 = 60.0;
  const OLON = 126.0, OLAT = 38.0, XO = 43, YO = 136;
  const DEGRAD = Math.PI / 180.0;
  const re = RE / GRID;
  const slat1 = SLAT1 * DEGRAD, slat2 = SLAT2 * DEGRAD;
  const olon = OLON * DEGRAD, olat = OLAT * DEGRAD;
  let sn = Math.tan(Math.PI * 0.25 + slat2 * 0.5) / Math.tan(Math.PI * 0.25 + slat1 * 0.5);
  sn = Math.log(Math.cos(slat1) / Math.cos(slat2)) / Math.log(sn);
  let sf = Math.tan(Math.PI * 0.25 + slat1 * 0.5);
  sf = (Math.pow(sf, sn) * Math.cos(slat1)) / sn;
  let ro = Math.tan(Math.PI * 0.25 + olat * 0.5);
  ro = (re * sf) / Math.pow(ro, sn);
  let ra = Math.tan(Math.PI * 0.25 + lat * DEGRAD * 0.5);
  ra = (re * sf) / Math.pow(ra, sn);
  let theta = lon * DEGRAD - olon;
  if (theta > Math.PI) theta -= 2.0 * Math.PI;
  if (theta < -Math.PI) theta += 2.0 * Math.PI;
  theta *= sn;
  return {
    nx: Math.floor(ra * Math.sin(theta) + XO + 0.5),
    ny: Math.floor(ro - ra * Math.cos(theta) + YO + 0.5),
  };
}
