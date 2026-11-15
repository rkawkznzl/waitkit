// GET /api/check — 진단용: 각 공공 API가 이 서버의 인증키로 호출되는지 확인한다.
// 키 값은 응답에 포함하지 않고, 성공/실패와 실패 이유만 돌려준다.
import { callPortal, itemsOf, sendJson, errorPayload } from './_lib/portal.js';
import { baseCandidates, kstNow, ymd } from './_lib/time.js';
import { GRID, MID_LAND_REG } from './forecast.js';

const KINTEX = { lat: 37.6688, lon: 126.7454 };
const K = 'https://apis.data.go.kr/1360000/';
const A = 'https://apis.data.go.kr/B552584/';

async function probe(fn) {
  try { return { ok: true, ...(await fn()) }; }
  catch (e) { return { ok: false, error: errorPayload(e) }; }
}

function distanceKm(a, b) {
  const R = 6371, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export default async function handler(req, res) {
  const short = baseCandidates([2, 5, 8, 11, 14, 17, 20, 23], 10, 1)[0];
  const mid = baseCandidates([6, 18], 30, 1)[0];
  const tmFc = mid.date + mid.time;
  const today = ymd(kstNow()).replace(/(\d{4})(\d{2})(\d{2})/, '$1-$2-$3');

  const out = {};
  out.short = await probe(async () => {
    const b = await callPortal(K + 'VilageFcstInfoService_2.0/getVilageFcst', { pageNo: 1, numOfRows: 10, dataType: 'JSON', base_date: short.date, base_time: short.time, nx: GRID.nx, ny: GRID.ny });
    return { base: short, totalCount: b.totalCount };
  });
  out.midLand = await probe(async () => {
    const b = await callPortal(K + 'MidFcstInfoService/getMidLandFcst', { pageNo: 1, numOfRows: 10, dataType: 'JSON', regId: MID_LAND_REG, tmFc });
    return { tmFc, regId: itemsOf(b)[0]?.regId };
  });
  // 고양 기온 구역 코드 후보(기상청 중기 기온 예보구역 코드표 기준)
  out.midTa = {};
  for (const [code, name] of [['11B20302', '고양'], ['11B20301', '의정부'], ['11B20305', '파주']]) {
    out.midTa[code] = await probe(async () => {
      const b = await callPortal(K + 'MidFcstInfoService/getMidTa', { pageNo: 1, numOfRows: 10, dataType: 'JSON', regId: code, tmFc });
      const it = itemsOf(b)[0] || {};
      return { name, regId: it.regId, fields: it };
    });
  }
  out.airForecast = await probe(async () => {
    const yesterday = ymd(new Date(kstNow().getTime() - 86400000)).replace(/(\d{4})(\d{2})(\d{2})/, '$1-$2-$3');
    const r = {};
    for (const d of [today, yesterday]) {
      const b = await callPortal(A + 'ArpltnInforInqireSvc/getMinuDustFrcstDspth', { returnType: 'json', numOfRows: 100, pageNo: 1, searchDate: d, InformCode: 'PM10' });
      r[d] = itemsOf(b).map((i) => ({ dataTime: i.dataTime, informData: i.informData, gyeonggiNorth: (i.informGrade || '').split(',').find((g) => g.includes('경기북부')) }));
    }
    return r;
  });
  out.realtime = {};
  for (const name of ['주엽동', '백마로(마두역)']) {
    out.realtime[name] = await probe(async () => {
      const b = await callPortal(A + 'ArpltnInforInqireSvc/getMsrstnAcctoRltmMesureDnsty', { returnType: 'json', numOfRows: 1, pageNo: 1, stationName: name, dataTerm: 'DAILY', ver: '1.3' });
      return { item: itemsOf(b)[0] };
    });
  }
  // 측정소 위치(위경도)로 KINTEX와의 거리 계산 — 측정소정보 서비스(MsrstnInfoInqireSvc)
  out.stationsByLocation = await probe(async () => {
    const b = await callPortal(A + 'MsrstnInfoInqireSvc/getMsrstnList', { returnType: 'json', numOfRows: 100, pageNo: 1, addr: '고양' });
    const list = itemsOf(b).map((s) => ({
      stationName: s.stationName, addr: s.addr,
      km: s.dmX && s.dmY ? Math.round(distanceKm(KINTEX, { lat: Number(s.dmX), lon: Number(s.dmY) }) * 100) / 100 : null,
    })).sort((x, y) => (x.km ?? 999) - (y.km ?? 999));
    return { stations: list };
  });
  // 측정소 이름 목록(경기) — 대기오염정보 서비스(ArpltnInforInqireSvc)
  out.stationsGyeonggi = await probe(async () => {
    const b = await callPortal(A + 'ArpltnInforInqireSvc/getCtprvnRltmMesureDnsty', { returnType: 'json', numOfRows: 300, pageNo: 1, sidoName: '경기', ver: '1.3' });
    return { names: itemsOf(b).map((s) => s.stationName) };
  });

  sendJson(res, 200, out);
}
