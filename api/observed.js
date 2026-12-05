// GET /api/observed?date=YYYY-MM-DD[&venue=kintex][&station=108]
// 기상청 지상(종관, ASOS) 시간자료 → 그날 0~23시 정시 관측 기온·풍속·습도
// - 관측소: data/venues.js 에 정한 대표 관측소(기본) 또는 station 으로 고른 주변 관측소
// - 제공 범위: 전날까지, 전날 자료는 오늘 오전 10시(한국 시간) 이후. 그 전이면 값을 만들지 않고 NOT_YET.
// - 강수량은 겨울철 3시간 간격이라 쓰지 않는다.
import { callPortal, itemsOf, sendJson, errorPayload, queryOf, ApiError } from './_lib/portal.js';
import { kstNow, parseDate, addDays } from './_lib/time.js';
import { num } from './_lib/weather.js';
import { VENUES, stationInfo } from '../data/venues.js';

export const ASOS_URL = 'https://apis.data.go.kr/1360000/AsosHourlyInfoService/getWthrDataList';
const AVAILABLE_HOUR = 10; // 전날 자료가 채워지는 시각(한국 시간)

// date 의 관측 자료를 받을 수 있게 되는 시각(KST) = 다음 날 오전 10시
export function availableAt(date) {
  const d = addDays(parseDate(date), 1);
  return new Date(d.getTime() + AVAILABLE_HOUR * 3600 * 1000); // UTC 자정 + 10시간 = KST 기준 값으로 취급
}
// "내일(12/1) 오전 10시"처럼: 오늘·내일이면 앞에 붙여 읽기 쉽게
const fmtAvail = (d) => {
  const md = `${d.getUTCMonth() + 1}/${d.getUTCDate()}`;
  const now = kstNow();
  const days = Math.round((Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())) / 86400000);
  const rel = days === 0 ? `오늘(${md})` : days === 1 ? `내일(${md})` : md;
  return `${rel} 오전 ${AVAILABLE_HOUR}시`;
};

export default async function handler(req, res) {
  const q = queryOf(req);
  const date = q.get('date');
  const venueKey = q.get('venue') || 'kintex';
  const venue = VENUES[venueKey];
  if (!parseDate(date)) return sendJson(res, 400, { ok: false, error: { code: 'BAD_DATE', message: 'date=YYYY-MM-DD 형식으로 날짜를 보내 주세요.' } });
  if (!venue) return sendJson(res, 400, { ok: false, error: { code: 'BAD_VENUE', message: '모르는 행사장이에요.' } });

  // 대표 관측소 또는 그 행사장의 주변 관측소만 허용
  const stationId = q.get('station') || venue.asos.id;
  if (stationId !== venue.asos.id && !venue.neighbors.includes(stationId)) {
    return sendJson(res, 400, { ok: false, error: { code: 'BAD_STATION', message: '이 행사장의 관측소가 아니에요.' } });
  }
  const station = stationInfo(stationId, venueKey);
  const avail = availableAt(date);
  if (kstNow() < avail) {
    return sendJson(res, 200, {
      ok: false, date, station,
      error: { code: 'NOT_YET', message: `실제 기온은 ${fmtAvail(avail)} 이후에 볼 수 있어요.`, availableAt: fmtAvail(avail) },
    });
  }

  try {
    const d = date.replace(/-/g, '');
    const body = await callPortal(ASOS_URL, {
      pageNo: 1, numOfRows: 24, dataType: 'JSON', dataCd: 'ASOS', dateCd: 'HR',
      startDt: d, startHh: '00', endDt: d, endHh: '23', stnIds: stationId,
    });
    const hourly = itemsOf(body)
      .filter((i) => String(i.tm || '').startsWith(date))
      .map((i) => ({ time: String(i.tm).slice(11, 16), ta: num(i.ta), ws: num(i.ws), hm: num(i.hm) }))
      .sort((a, b) => a.time.localeCompare(b.time));
    if (!hourly.length) throw new ApiError('03', `${date} 관측 자료가 없어요.`);
    return sendJson(res, 200, {
      ok: true,
      date,
      source: '기상청 지상(ASOS) 시간자료',
      basis: '정시 관측',
      station,
      complete: hourly.length === 24, // 24시간 모두 있으면 화면에서 저장해 두고 다시 부르지 않는다
      hourly,
    });
  } catch (e) {
    return sendJson(res, 200, { ok: false, date, station, error: errorPayload(e) });
  }
}
