// GET /api/forecast?date=YYYY-MM-DD
// - 오늘~3일 뒤: 기상청 단기예보(시간별)
// - 4~10일 뒤: 기상청 중기예보(하루 단위 최저·최고 기온, 강수확률)
import { callPortal, itemsOf, sendJson, errorPayload, queryOf, ApiError } from './_lib/portal.js';
import { baseCandidates, daysFromToday, parseDate, ymd, kstNow } from './_lib/time.js';
import { num, weatherText, parsePcp, precipKind, feelsLike } from './_lib/weather.js';

// KINTEX(위도 37.6688, 경도 126.7454) → 기상청 격자. api/_lib/time.js 의 latLonToGrid 로 계산해 확인한 값.
export const GRID = { nx: 56, ny: 129 };
// 중기예보 구역
export const MID_LAND_REG = '11B00000'; // 서울·인천·경기 (육상)
export const MID_TA_REG = '11B20302';   // 고양 (기온)

const SHORT_URL = 'https://apis.data.go.kr/1360000/VilageFcstInfoService_2.0/getVilageFcst';
const MID_TA_URL = 'https://apis.data.go.kr/1360000/MidFcstInfoService/getMidTa';
const MID_LAND_URL = 'https://apis.data.go.kr/1360000/MidFcstInfoService/getMidLandFcst';

const issued = (d, t) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)} ${t.slice(0, 2)}:${t.slice(2, 4)}`;

export default async function handler(req, res) {
  const date = queryOf(req).get('date');
  if (!parseDate(date)) return sendJson(res, 400, { ok: false, error: { code: 'BAD_DATE', message: 'date=YYYY-MM-DD 형식으로 날짜를 보내 주세요.' } });

  const days = daysFromToday(date);
  try {
    if (days < 0) throw new ApiError('PAST', '이미 지난 날짜라 예보가 없어요.');
    if (days <= 3) return sendJson(res, 200, await shortForecast(date));
    if (days <= 10) return sendJson(res, 200, await midForecast(date, days));
    throw new ApiError('TOO_FAR', '10일보다 먼 날짜는 기상청 예보가 없어요.');
  } catch (e) {
    return sendJson(res, 200, { ok: false, date, error: errorPayload(e) });
  }
}

async function shortForecast(date) {
  const target = date.replace(/-/g, '');
  const month = Number(date.slice(5, 7));
  let lastErr = null;

  // 가장 최근 발표부터, 비어 있으면 직전 발표로 다시 시도
  for (const base of baseCandidates([2, 5, 8, 11, 14, 17, 20, 23], 10, 3)) {
    let items;
    try {
      const body = await callPortal(SHORT_URL, {
        pageNo: 1, numOfRows: 1000, dataType: 'JSON',
        base_date: base.date, base_time: base.time, nx: GRID.nx, ny: GRID.ny,
      });
      items = itemsOf(body);
    } catch (e) {
      if (e.code === '03') { lastErr = e; continue; } // 아직 발표 전 → 직전 발표
      throw e;
    }
    if (!items.length) { lastErr = new ApiError('03', '발표 자료가 비어 있어요.'); continue; }

    const byTime = {};
    let tmx = null, tmn = null;
    for (const it of items) {
      if (it.fcstDate !== target) continue;
      if (it.category === 'TMX') { tmx = num(it.fcstValue); continue; }
      if (it.category === 'TMN') { tmn = num(it.fcstValue); continue; }
      (byTime[it.fcstTime] ||= {})[it.category] = it.fcstValue;
    }
    const times = Object.keys(byTime).sort();
    if (!times.length) {
      throw new ApiError('OUT_OF_RANGE', `${issued(base.date, base.time)} 발표 단기예보에 ${date} 시간별 값이 아직 없어요.`);
    }

    const hourly = times.map((t) => {
      const c = byTime[t];
      const tmp = num(c.TMP), wsd = num(c.WSD), reh = num(c.REH);
      const pcp = parsePcp(c.PCP);
      return {
        time: `${t.slice(0, 2)}:${t.slice(2, 4)}`,
        tmp,
        sky: c.SKY ?? null,
        pty: c.PTY ?? null,
        weather: weatherText(c.SKY, c.PTY),
        pop: num(c.POP),
        pcp,
        precip: precipKind(c.PTY, pcp), // '비' | '눈' | '비/눈' | null (PTY≠0 이거나 강수량이 있을 때)
        reh,
        wsd,
        feels: feelsLike(month, tmp, wsd, reh),
      };
    });

    return {
      ok: true,
      type: 'short',
      date,
      source: '기상청 단기예보',
      grid: GRID,
      baseDate: base.date,
      baseTime: base.time,
      issuedAt: issued(base.date, base.time),
      fetchedAt: fetchedAt(),
      daily: { tmx, tmn },
      hourly,
    };
  }
  throw lastErr || new ApiError('03', '받을 수 있는 단기예보 발표가 없어요.');
}

async function midForecast(date, daysAhead) {
  let lastErr = null;
  for (const base of baseCandidates([6, 18], 30, 3)) {
    const tmFc = base.date + base.time;
    try {
      const [ta, land] = await Promise.all([
        callPortal(MID_TA_URL, { pageNo: 1, numOfRows: 10, dataType: 'JSON', regId: MID_TA_REG, tmFc }),
        callPortal(MID_LAND_URL, { pageNo: 1, numOfRows: 10, dataType: 'JSON', regId: MID_LAND_REG, tmFc }),
      ]);
      const t = itemsOf(ta)[0];
      const l = itemsOf(land)[0];
      if (!t || !l) { lastErr = new ApiError('03', '중기예보 자료가 비어 있어요.'); continue; }

      // 발표일로부터 며칠 뒤인지(발표일 기준 n일 뒤 값 = taMin{n} 등)
      const baseDay = parseDate(`${base.date.slice(0, 4)}-${base.date.slice(4, 6)}-${base.date.slice(6, 8)}`);
      const n = Math.round((parseDate(date) - baseDay) / 86400000);
      const hasAmPm = n <= 7;
      const day = {
        taMin: num(t[`taMin${n}`]),
        taMax: num(t[`taMax${n}`]),
        rnStAm: hasAmPm ? num(l[`rnSt${n}Am`]) : null,
        rnStPm: hasAmPm ? num(l[`rnSt${n}Pm`]) : null,
        rnSt: hasAmPm ? null : num(l[`rnSt${n}`]),
        wfAm: hasAmPm ? l[`wf${n}Am`] ?? null : null,
        wfPm: hasAmPm ? l[`wf${n}Pm`] ?? null : null,
        wf: hasAmPm ? null : l[`wf${n}`] ?? null,
      };
      if (day.taMin === null && day.taMax === null && day.rnStAm === null && day.rnSt === null) {
        throw new ApiError('OUT_OF_RANGE', `${issued(base.date, base.time)} 발표 중기예보에 ${date} 값이 없어요.`);
      }
      return {
        ok: true,
        type: 'mid',
        date,
        daysAhead,
        source: '기상청 중기예보',
        region: { land: MID_LAND_REG, ta: MID_TA_REG },
        baseDate: base.date,
        baseTime: base.time,
        issuedAt: issued(base.date, base.time),
        fetchedAt: fetchedAt(),
        day,
      };
    } catch (e) {
      if (e.code === '03') { lastErr = e; continue; }
      throw e;
    }
  }
  throw lastErr || new ApiError('03', '받을 수 있는 중기예보 발표가 없어요.');
}

function fetchedAt() {
  const d = kstNow();
  return `${ymd(d).replace(/(\d{4})(\d{2})(\d{2})/, '$1-$2-$3')} ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
}
