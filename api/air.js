// GET /api/air?date=YYYY-MM-DD
// - 예보: 에어코리아 대기질 예보통보 → 행사 날짜의 '경기북부' 하루 예보 등급 (PM10, PM2.5)
// - 현재: KINTEX와 가까운 측정소의 최근 1시간 측정값
import { callPortal, itemsOf, sendJson, errorPayload, queryOf, ApiError } from './_lib/portal.js';
import { kstNow, ymd, parseDate } from './_lib/time.js';

// KINTEX(고양시 일산서구 대화동)와 가장 가까운 측정소.
// 경기 측정소 목록(getCtprvnRltmMesureDnsty) 중 고양시 측정소는 행신동·식사동·백마로(마두역)·신원동·주엽동이고,
// 대화동과 바로 붙은 주엽동(도시대기 측정망)을 쓴다.
export const STATION = '주엽동';
const REGION = '경기북부';

const BASE = 'https://apis.data.go.kr/B552584/ArpltnInforInqireSvc/';
const GRADE = { '1': '좋음', '2': '보통', '3': '나쁨', '4': '매우나쁨' };

const dash = (d) => ymd(d).replace(/(\d{4})(\d{2})(\d{2})/, '$1-$2-$3');

export default async function handler(req, res) {
  const date = queryOf(req).get('date');
  if (!parseDate(date)) return sendJson(res, 400, { ok: false, error: { code: 'BAD_DATE', message: 'date=YYYY-MM-DD 형식으로 날짜를 보내 주세요.' } });

  const [forecast, current] = await Promise.all([
    getForecast(date).catch((e) => ({ ok: false, error: errorPayload(e) })),
    getCurrent().catch((e) => ({ ok: false, error: errorPayload(e) })),
  ]);
  sendJson(res, 200, { ok: forecast.ok || current.ok, date, forecast, current });
}

async function getForecast(date) {
  const now = kstNow();
  const searchDates = [dash(now), dash(new Date(now.getTime() - 86400000))]; // 오늘 발표가 아직 없으면 어제 발표
  const out = { ok: true, region: REGION, source: '에어코리아 대기질 예보통보' };

  for (const code of ['PM10', 'PM25']) {
    let found = null;
    for (const searchDate of searchDates) {
      const body = await callPortal(BASE + 'getMinuDustFrcstDspth', {
        returnType: 'json', numOfRows: 100, pageNo: 1, searchDate, InformCode: code,
      });
      const matches = itemsOf(body)
        .filter((i) => i.informCode === code && i.informData === date)
        .sort((a, b) => String(b.dataTime).localeCompare(String(a.dataTime)));
      if (matches.length) { found = matches[0]; break; }
    }
    const key = code === 'PM10' ? 'pm10' : 'pm25';
    if (!found) {
      out[key] = { grade: null, reason: `${date} 예보가 아직 발표되지 않았어요(보통 이틀 전 17시 발표부터 포함돼요).` };
      continue;
    }
    const part = String(found.informGrade || '').split(',').map((s) => s.trim()).find((s) => s.startsWith(REGION));
    const grade = part ? part.split(':')[1]?.trim() || null : null;
    out[key] = grade
      ? { grade, issuedAt: found.dataTime }
      : { grade: null, issuedAt: found.dataTime, reason: `예보에 '${REGION}' 등급이 없어요.` };
  }
  return out;
}

async function getCurrent() {
  const body = await callPortal(BASE + 'getMsrstnAcctoRltmMesureDnsty', {
    returnType: 'json', numOfRows: 1, pageNo: 1, stationName: STATION, dataTerm: 'DAILY', ver: '1.3',
  });
  const it = itemsOf(body)[0];
  if (!it) throw new ApiError('03', `${STATION} 측정소의 측정값이 없어요.`);
  const val = (v) => (v === undefined || v === null || v === '-' || v === '' ? null : Number(v));
  return {
    ok: true,
    station: STATION,
    stationType: it.mangName ?? null,
    dataTime: it.dataTime ?? null,
    source: '에어코리아 측정소별 실시간 측정정보',
    pm10: { value: val(it.pm10Value), grade: GRADE[it.pm10Grade1h] ?? null, flag: it.pm10Flag ?? null },
    pm25: { value: val(it.pm25Value), grade: GRADE[it.pm25Grade1h] ?? null, flag: it.pm25Flag ?? null },
  };
}
