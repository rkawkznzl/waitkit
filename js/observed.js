// 관측 기온(ASOS) 불러오기 — 화면용
// - 대표 관측소(서울) 값으로 비교 계산을 하고, 주변 관측소(인천·파주·강화)는 같은 시간대 값의 범위만 참고로 보여 준다.
// - 관측값은 나중에 바뀌지 않으므로, 하루 24시간이 모두 있으면 관측소별로 이 기기(localStorage)에 저장하고 다시 부르지 않는다.
import { VENUES, stationInfo } from '../data/venues.js';

const cacheKey = (date, stationId) => `wk:obs:${stationId}:${date}`;

/**
 * 관측소 한 곳의 하루 관측
 * @returns {Promise<{ ok: true, data, fromCache } | { ok: false, error, station }>}
 *   error.code: NOT_YET(아직 오전 10시 전) / NETWORK / 공공데이터포털 오류 코드 등
 */
export async function getObserved(date, { venue = 'kintex', stationId = VENUES[venue].asos.id, store, fetchFn = fetch } = {}) {
  const key = cacheKey(date, stationId);
  const cached = store?.get(key);
  if (cached?.ok && cached.complete) return { ok: true, data: cached, fromCache: true };
  const station = stationInfo(stationId, venue);
  let res;
  try {
    const qs = new URLSearchParams({ date, venue, station: stationId });
    res = await (await fetchFn(`/api/observed?${qs}`)).json();
  } catch {
    return { ok: false, error: { code: 'NETWORK', message: '서버에 연결하지 못해 관측 기록을 불러오지 못했어요.' }, station };
  }
  if (!res.ok) return { ok: false, error: res.error, station: res.station || station };
  if (res.complete) store?.set(key, res);
  return { ok: true, data: res, fromCache: false };
}

/** 대표 관측소 + 주변 관측소를 함께 (각각 따로 저장) */
export async function getObservedAround(date, { venue = 'kintex', store, fetchFn = fetch } = {}) {
  const v = VENUES[venue];
  const [main, ...neighbors] = await Promise.all(
    [v.asos.id, ...v.neighbors].map((stationId) => getObserved(date, { venue, stationId, store, fetchFn })),
  );
  return { main, neighbors };
}

/**
 * 주변 관측소 범위: 각 관측소에서 같은 기준(metric)으로 뽑은 값의 최저~최고
 * @param neighbors getObservedAround 의 neighbors
 * @param metric (data) => 숫자 또는 null  예: 대기 시간대 최저 기온
 * @returns { min, max, stations: [{ name, value }] } 또는 값이 하나도 없으면 null
 */
export function neighborRange(neighbors, metric) {
  const vals = neighbors
    .filter((n) => n.ok)
    .map((n) => ({ name: n.data.station.name, value: metric(n.data) }))
    .filter((x) => x.value !== null && x.value !== undefined && Number.isFinite(x.value));
  if (!vals.length) return null;
  return { min: Math.min(...vals.map((x) => x.value)), max: Math.max(...vals.map((x) => x.value)), stations: vals };
}

// 관측 시간별 값 중 [from, to) 시간대의 기온 최저 (정시 기준). 값이 없으면 null
export function minTaBetween(data, from, to) {
  const v = data.hourly.filter((h) => h.time >= from && h.time < to && h.ta !== null).map((h) => h.ta);
  return v.length ? Math.min(...v) : null;
}
export function dayRange(data) {
  const v = data.hourly.map((h) => h.ta).filter((x) => x !== null);
  return v.length ? { min: Math.min(...v), max: Math.max(...v) } : null;
}
