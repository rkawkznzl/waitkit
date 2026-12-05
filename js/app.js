// 웨잇킷 화면 코드 — 브라우저는 /api/... 만 부르고, 인증키는 전혀 다루지 않는다.
import { EVENTS } from '../data/events.js';
import { QUESTIONS, MISSED_TO_CHECKLIST, INFO_FROM_REVIEW, OBSERVED_WINDOW, OPTION_LABELS } from '../data/review.js';
import { feelsLike } from './feels.js';
import { getObservedAround, neighborRange, minTaBetween, dayRange } from './observed.js';
import {
  GROUP_TITLES, WEATHER_HOURS_WITHOUT_OPEN, WEATHER_RULES, WAIT_RULES, KIND_LABELS, KIND_ITEMS, COMMON_ITEMS,
  ITEM_NOTES, LEAVE_RULES, ITEM_LEVELS, COMMON_WHY, itemLabel,
} from '../data/checklist.js';

const HOURS_TO_SHOW = 6; // 표: 도착 시각부터 이 시간 수와 겹치는 예보 칸을 보여 준다
const START_PAGE = 3;

// ---------- 저장(localStorage) ----------
// 저장이 막힌 환경(사생활 보호 모드 등)에서도 화면은 동작하도록 try/catch
const store = {
  get(key) { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } },
  set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* 저장 불가 */ } },
};

const state = {
  eventId: store.get('wk:eventId'),
  arrival: store.get('wk:arrival'), // "10:00"
  date: store.get('wk:date'),       // 여러 날 행사에서 고른 날짜 "YYYY-MM-DD"
  forecast: null, // { data, stale, error }
  air: null,
  loading: false,
  notice: null,   // 메인에 한 번 보여 줄 안내(예: 끝난 행사 선택 해제)
  // 5번 후기
  reviewEventId: null, // 후기를 쓸 행사
  draft: null,         // { eventId, answers, editing }
  openReview: null,    // 내 기록에서 펼친 후기 id
  confirmDelete: null, // 삭제 확인 중인 후기 id
  reviewMsg: null,     // 저장 안내
  // 3번 '지난 기록 보기'
  pastOpen: false,     // 기본은 접힘
  pastMore: false,     // 이전 기록 더 보기
};

// ---------- 날짜 도우미(한국 시간) ----------
function todayKst() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date()); // "2026-11-16"
}
function dayDiff(from, to) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);
}
function dDay(date) {
  const n = dayDiff(todayKst(), date);
  if (n === 0) return 'D-DAY';
  return n > 0 ? `D-${n}` : `D+${-n}`;
}
const WEEK = ['일', '월', '화', '수', '목', '금', '토'];
function fmtDate(date) {
  const d = new Date(`${date}T00:00:00Z`);
  return `${d.getUTCFullYear()}.${String(d.getUTCMonth() + 1).padStart(2, '0')}.${String(d.getUTCDate()).padStart(2, '0')} (${WEEK[d.getUTCDay()]})`;
}
function eventDateRange(ev) {
  return ev.startDate === ev.endDate ? fmtDate(ev.startDate) : `${fmtDate(ev.startDate)} ~ ${fmtDate(ev.endDate)}`;
}
function addDay(date, n = 1) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
}
// 행사 기간의 날짜들 (지난 날짜는 예보가 없으므로 오늘부터)
function eventDays(ev) {
  const out = [];
  const from = ev.startDate > todayKst() ? ev.startDate : todayKst();
  for (let d = from; d <= ev.endDate; d = addDay(d)) out.push(d);
  return out;
}
// 기본 날짜: 행사 기간 중이면 오늘, 아니면 첫날
function defaultDate(ev) {
  const t = todayKst();
  return t >= ev.startDate && t <= ev.endDate ? t : ev.startDate;
}
// 날씨를 볼 날짜: 고른 날짜가 그 행사 기간 안(오늘 이후)이면 그 날짜, 아니면 기본 날짜
function weatherDate(ev) {
  return state.date && eventDays(ev).includes(state.date) ? state.date : defaultDate(ev);
}
const isPast = (ev) => ev.endDate < todayKst();
const isOngoing = (ev) => ev.startDate <= todayKst() && todayKst() <= ev.endDate;

// 개장 시각: 사용자가 고친 값(행사별 저장)이 있으면 그 값, 없으면 행사 정보의 개장 시각, 그것도 없으면 null.
// 사용자가 칸을 비우면 ''로 저장해서 행사 정보 값으로 되돌아가지 않게 한다.
const openKey = (ev) => `wk:open:${ev.id}`;
function openInput(ev) {
  const saved = store.get(openKey(ev));
  if (saved !== null && saved !== undefined) return saved || null;
  return ev.openTime ?? null;
}
// 대기 시간(분) = 도착 ~ 개장. 개장 시각을 입력하지 않았거나 도착 시각이 없으면 null
function waitMinutes(ev) {
  const open = openInput(ev);
  if (!open || !state.arrival) return null;
  const m = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  return Math.max(0, m(open) - m(state.arrival));
}
function fmtWait(min) {
  const h = Math.floor(min / 60), m = min % 60;
  if (!h) return `${m}분`;
  return m ? `${h}시간 ${m}분` : `${h}시간`;
}

function clearSelection() {
  state.eventId = state.arrival = state.date = null;
  store.set('wk:eventId', null);
  store.set('wk:arrival', null);
  store.set('wk:date', null);
}
// 저장된 행사가 목록에 없거나 종료일이 지났으면 선택을 푼다
function dropExpiredSelection() {
  if (!state.eventId) return;
  const ev = EVENTS.find((e) => e.id === state.eventId);
  if (!ev) return clearSelection();
  if (isPast(ev)) {
    state.notice = `'${ev.name}' 행사가 끝나서 선택을 풀었어요. 행사 메뉴의 '지난 행사'에서 후기를 남길 수 있어요.`;
    clearSelection();
  }
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// 값이 없을 때: 표 칸 안은 '–', 문장 안은 '정보 없음'
const isNil = (v) => v === null || v === undefined;
const cell = (v, unit = '') => (isNil(v) ? '–' : `${v}${unit}`);
const orInfo = (v, unit = '') => (isNil(v) ? '정보 없음' : `${v}${unit}`);
// 기온 범위: "최저 1° ~ 최고 10°"
function tempRange(min, max) {
  if (isNil(min) && isNil(max)) return '최저·최고 기온 정보 없음';
  return `최저 ${orInfo(min, '°')} ~ 최고 ${orInfo(max, '°')}`;
}

function currentEvent() {
  return EVENTS.find((e) => e.id === state.eventId) || null;
}

// ---------- 데이터 불러오기 ----------
// 성공하면 저장해 두고, 실패하면 마지막으로 성공한 값을 쓴다. 저장된 값도 없으면 오류만.
async function fetchApi(path, cacheKey, isOk) {
  let error;
  try {
    const res = await fetch(path);
    const data = await res.json();
    if (isOk(data)) {
      store.set(cacheKey, data);
      return { data, stale: false };
    }
    error = data.error || { message: '응답에 값이 없어요.' };
  } catch {
    error = { code: 'NETWORK', message: '서버에 연결하지 못했어요. 인터넷 연결이나 서버 실행 상태를 확인해 주세요.' };
  }
  const cached = store.get(cacheKey);
  return cached ? { data: cached, stale: true, error } : { data: null, stale: false, error };
}

async function loadWeather() {
  const ev = currentEvent();
  if (!ev) { state.forecast = state.air = null; return render(); }
  const date = weatherDate(ev);
  state.loading = true;
  render();
  const [forecast, air] = await Promise.all([
    fetchApi(`/api/forecast?date=${date}`, `wk:cache:forecast:${date}`, (d) => d.ok),
    fetchApi(`/api/air?date=${date}`, `wk:cache:air:${date}`, (d) => d.ok),
  ]);
  // 미세먼지는 예보/현재가 따로 실패할 수 있어 부분별로 마지막 성공 값을 합친다
  // 시간별 값은 항상 시간순으로(저장된 예전 응답 대비)
  if (forecast.data?.hourly) forecast.data.hourly.sort((a, b) => a.time.localeCompare(b.time));
  state.forecast = forecast;
  state.air = mergeAir(air, date);
  state.loading = false;
  render();
}

function mergeAir(result, date) {
  const key = `wk:cache:airpart:${date}`;
  const saved = store.get(key) || {};
  const out = { forecast: null, current: null };
  for (const part of ['forecast', 'current']) {
    const fresh = result.data && !result.stale ? result.data[part] : null;
    if (fresh?.ok) { saved[part] = fresh; out[part] = { data: fresh, stale: false }; continue; }
    const error = fresh?.error || result.error;
    out[part] = saved[part] ? { data: saved[part], stale: true, error } : { data: null, error };
  }
  store.set(key, saved);
  return out;
}

// ---------- 공통 조각 ----------
// 사용자에게 보이는 오류는 세 가지뿐: ① 못 불러옴(+다시 시도) ② 아직 안 나옴 ③ 예전 값
// 원래 오류 문장(공공데이터포털 오류 등)은 개발용으로 console.warn 에만 남긴다.
const TOO_FAR_TEXT = '날씨는 D-10부터 나와요.';
const FAIL_TEXT = {
  weather: '날씨를 불러오지 못했어요.',
  air: '미세먼지를 불러오지 못했어요.',
  obs: '실제 기온을 불러오지 못했어요.',
};
// 날씨(예보) 오류 → { kind: 'toofar' | 'notyet' | 'fail', text }
function weatherProblem(error) {
  if (error) console.warn('[웨잇킷] 날씨 오류', error.code || '', error.message || '');
  if (error?.code === 'TOO_FAR') return { kind: 'toofar', text: TOO_FAR_TEXT };
  if (error?.code === 'OUT_OF_RANGE') return { kind: 'notyet', text: '이 날의 시간대별 예보가 아직 나오기 전이에요. 곧 나와요.' };
  if (error?.code === '03') return { kind: 'notyet', text: '아직 예보가 나오기 전이에요.' };
  return { kind: 'fail', text: FAIL_TEXT.weather };
}
const retryButton = (attr) => `<button type="button" class="btn btn-inline" ${attr}>다시 시도</button>`;
// 박스 하나로 보여 주는 문제 안내. target: 'weather' | 'air'
function failBox(title, error, target = 'weather') {
  let p;
  if (target === 'weather') p = weatherProblem(error);
  else {
    if (error) console.warn('[웨잇킷] 미세먼지 오류', error.code || '', error.message || '');
    p = { kind: 'fail', text: FAIL_TEXT.air };
  }
  return `<div class="box"><div class="label">${esc(title)}</div><div>${esc(p.text)}</div>${p.kind === 'fail' ? retryButton('data-retry="weather"') : ''}</div>`;
}
// 화면에는 출처(기관 이름)를 쓰지 않고 '언제 값인지'만 작게: "11/30 02시 기준"
// 출처·기준 설명은 docs/출처-기록.md 에 정리
function fmtHour(s) { // "2026-11-30 02:00" 또는 "2026-11-29 17시 발표" → "11/30 02시"
  const m = String(s || '').match(/^\d{4}-(\d{2})-(\d{2}) (\d{2})/);
  return m ? `${Number(m[1])}/${Number(m[2])} ${m[3]}시` : '';
}
const fmtUpdated = (s) => (fmtHour(s) ? `${fmtHour(s)} 기준` : '');
function updatedLine(issued) {
  const t = fmtUpdated(issued);
  return t ? `<div class="muted">${esc(t)}</div>` : '';
}
// 체감이 기온과 같을 때 짧은 이유
function shortFeelsNote(h) {
  const note = h.feels?.note || '';
  if (/여름/.test(note)) return '* 25°보다 낮아 기온과 같아요';
  if (/값이 없어/.test(note)) return '* 바람·습도 값이 없어 기온과 같아요';
  if (h.tmp !== null && h.tmp > 10) return '* 10°보다 높아 기온과 같아요';
  return '* 바람이 약해 기온과 같아요';
}
// ③ 예전 값: 새로 못 받고 저장해 둔 값을 보여 줄 때
function staleText(issued, error) {
  if (error) console.warn('[웨잇킷] 최신 값 못 받음', error.code || '', error.message || '');
  return fmtHour(issued) ? `최신 정보를 못 받아 ${fmtHour(issued)} 기준으로 보여 드려요.` : '최신 정보를 못 받아 예전에 받은 값으로 보여 드려요.';
}
function staleNote(result, issued) {
  if (!result?.stale) return '';
  return `<div class="muted">${esc(staleText(issued, result.error))}</div>`;
}
function pickEventBox() {
  return `<div class="box">행사를 아직 고르지 않았어요.</div>
    <button type="button" class="btn" data-go="4">행사 고르기</button>`;
}
const testTag = (ev) => (ev.test ? ' <span class="muted">테스트</span>' : '');
function dLabel(ev) {
  if (isOngoing(ev)) return '진행 중';
  if (isPast(ev)) return '종료';
  return dDay(ev.startDate);
}
function eventBox(ev) {
  return `<div class="box ev-card">
    ${posterThumb(ev)}
    <div class="ev-body">
      <div class="row"><span class="strong">${esc(ev.name)}${testTag(ev)}</span><span>${esc(dLabel(ev))}</span></div>
      <div>${esc(eventDateRange(ev))}</div>
      <div class="muted">${esc(ev.venue || '장소 미정')} · 개장 ${esc(ev.openTime || '미정')}</div>
      ${officialInfoLines(ev).map((l) => `<div class="muted">${esc(l)}</div>`).join('')}
    </div>
  </div>
  <button type="button" class="btn" data-go="4">행사 바꾸기</button>`;
}

// ---------- 행사 포스터 (킨텍스 이미지 주소를 그대로 보여 줌, 파일은 받지 않음) ----------
// 찾은 주소는 30일, 찾지 못함은 1일 동안 이 기기에 저장해 두고 서버에 다시 묻지 않는다.
// 서버에는 한 번에 하나씩 차례로 묻는다(킨텍스에 요청이 몰리지 않게).
const POSTER_KEEP_FOUND = 30 * 86400000;
const POSTER_KEEP_NONE = 86400000;
const posterKey = (id) => `wk:poster:${id}`;
const posters = {};            // id → { status: 'loading' | 'found' | 'none', url }
const posterBroken = new Set(); // 이미지 불러오기에 실패한 id(이번 실행 동안 회색 칸)
const posterQueue = [];
let posterBusy = false;

function posterState(ev) {
  if (ev.test) return { status: 'none' }; // 테스트 행사는 포스터 없음
  if (posters[ev.id]) return posters[ev.id];
  const saved = store.get(posterKey(ev.id));
  if (saved && typeof saved.at === 'number') {
    const keep = saved.found ? POSTER_KEEP_FOUND : POSTER_KEEP_NONE;
    if (Date.now() - saved.at < keep) {
      posters[ev.id] = saved.found ? { status: 'found', url: saved.imageUrl } : { status: 'none' };
      return posters[ev.id];
    }
  }
  posters[ev.id] = { status: 'loading' };
  posterQueue.push(ev.id);
  queueMicrotask(runPosterQueue);
  return posters[ev.id];
}
async function runPosterQueue() {
  if (posterBusy) return;
  posterBusy = true;
  while (posterQueue.length) {
    const id = posterQueue.shift();
    try {
      const data = await (await fetch(`/api/poster?id=${encodeURIComponent(id)}`)).json();
      if (data.found && data.imageUrl) {
        posters[id] = { status: 'found', url: data.imageUrl };
        store.set(posterKey(id), { found: true, imageUrl: data.imageUrl, at: Date.now() });
      } else {
        posters[id] = { status: 'none' };
        if (!data.retryable) store.set(posterKey(id), { found: false, at: Date.now() }); // 일시적 실패는 저장하지 않음
        if (data.reason) console.info('[웨잇킷] 포스터 못 찾음', id, data.reason);
      }
    } catch {
      posters[id] = { status: 'none' }; // 앱 서버 연결 실패: 이번 실행 동안만 회색 칸
    }
    render();
  }
  posterBusy = false;
}
// 64×90 썸네일. 불러오는 중·찾지 못함·이미지 실패·테스트 행사는 같은 크기의 회색 칸에 행사 이름 첫 글자
function posterThumb(ev) {
  const p = posterState(ev);
  if (p.status === 'found' && !posterBroken.has(ev.id)) {
    return `<img class="poster" src="${esc(p.url)}" alt="${esc(ev.name)} 포스터" width="64" height="90" loading="lazy" referrerpolicy="no-referrer" data-poster-id="${esc(ev.id)}">`;
  }
  return posterFallback(ev);
}
function posterFallback(ev) {
  const first = [...String(ev.name || '').trim()][0] || '';
  return `<div class="poster poster-empty" role="img" aria-label="${esc(ev.name)} 포스터 없음">${esc(first)}</div>`;
}
// 행사 카드에는 공식 행사 정보만(행사 데이터에 값이 있을 때만). 후기에서 온 정보는 '지난 기록 보기' 카드로.
function officialInfoLines(ev) {
  return INFO_FROM_REVIEW.filter((info) => ev[info.eventField]).map((info) => `${info.label}: ${ev[info.eventField]}`);
}
// 여러 날 행사: 날짜 선택 칸
function dateBox(ev) {
  const days = eventDays(ev);
  if (days.length < 2) return '';
  const cur = weatherDate(ev);
  return `<label class="box" style="display:block">
      <div class="label">날씨를 볼 날짜</div>
      <select id="event-date" style="margin-top:4px">
        ${days.map((d) => `<option value="${d}"${d === cur ? ' selected' : ''}>${esc(fmtDate(d))}</option>`).join('')}
      </select>
    </label>`;
}
// ---------- 예보 칸의 간격 (docs/예보-간격.md) ----------
// 기상청 단기예보는 오늘~D-2는 1시간, D-3은 3시간 간격으로 온다.
// 칸 하나 = "그 시각부터 다음 칸 시각까지". 그날 마지막 칸은 앞 칸과 같은 간격, 칸이 하나뿐이면 1시간.
const toMin = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const fmtMin = (m) => (m >= 1440 ? '자정' : `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`);
const cellCache = new WeakMap();
function cellsOf(hourly) {
  if (cellCache.has(hourly)) return cellCache.get(hourly);
  const starts = hourly.map((h) => toMin(h.time));
  const cells = hourly.map((h, i) => {
    const step = i < hourly.length - 1 ? starts[i + 1] - starts[i] : i > 0 ? starts[i] - starts[i - 1] : 60;
    return { ...h, start: starts[i], end: starts[i] + step };
  });
  cellCache.set(hourly, cells);
  return cells;
}
// 이유 속 시각: 1시간 칸은 "08:00", 더 긴 칸은 범위 "06:00~09:00"
const cellTime = (h) => (h.end - h.start > 60 ? `${fmtMin(h.start)}~${fmtMin(h.end)}` : h.time);
// 표 제목의 간격: "1시간 간격" / "3시간 간격" (섞이면 "1~3시간 간격")
function stepText(rows) {
  const steps = [...new Set(rows.map((h) => (h.end - h.start) / 60))].sort((a, b) => a - b);
  return `${steps.length > 1 ? `${steps[0]}~${steps.at(-1)}` : steps[0]}시간 간격`;
}
// [from, to) 분과 겹치는 칸
const overlapping = (cells, from, to) => cells.filter((h) => h.start < to && h.end > from);
// 표: 도착 시각부터 HOURS_TO_SHOW 시간과 겹치는 칸
function hoursFrom(hourly, arrival) {
  const from = toMin(arrival);
  return overlapping(cellsOf(hourly), from, from + HOURS_TO_SHOW * 60);
}
// 도착 시각: 날짜와 상관없이 00~23시, 1시간 단위
function arrivalBox() {
  const times = ALL_HOURS;
  const opts = times.map((t) => `<option value="${esc(t)}"${t === state.arrival ? ' selected' : ''}>${esc(t)}</option>`).join('');
  return `<label class="box" style="display:block">
      <div class="label">도착 시각</div>
      <select id="arrival" style="margin-top:4px">
        <option value=""${state.arrival ? '' : ' selected'}>시각 고르기</option>${opts}
      </select>
    </label>`;
}
const ALL_HOURS = Array.from({ length: 24 }, (_, i) => `${String(i).padStart(2, '0')}:00`);
// 개장 시각 입력(비워 두는 게 기본) + 대기 시간
function openBox(ev) {
  const open = openInput(ev) || '';
  const wait = waitMinutes(ev);
  let line;
  if (!open) line = `<div class="muted" style="margin-top:4px">개장 시각을 넣으면 대기 시간을 알려 드려요.</div>`;
  else if (!state.arrival) line = `<div class="muted" style="margin-top:4px">도착 시각을 고르면 대기 시간을 알려 드려요.</div>`;
  else line = `<div class="strong" style="margin-top:4px">대기 ${esc(fmtWait(wait))}</div><div class="muted">${esc(state.arrival)} 도착 → ${esc(open)} 개장</div>`;
  return `<label class="box" style="display:block">
      <div class="label">개장 시각 (모르면 비워 두세요)</div>
      <input type="time" id="open-time" value="${esc(open)}" style="margin-top:4px">
      ${line}
      ${pastOpenHint(ev) ? `<div class="muted">${esc(pastOpenHint(ev))}</div>` : ''}
    </label>`;
}
// 지난 회차 후기에 개장 시각이 있으면 힌트만(값은 자동으로 채우지 않음)
function pastOpenHint(ev) {
  const r = previousReviews(ev).find((x) => /^\d{2}:\d{2}$/.test(x.answers?.openTime || ''));
  return r ? `지난 회차 개장 ${r.answers.openTime} (내 기록)` : '';
}
// 예보가 도착+6시간을 다 덮지 못할 때: 실제로 덮는 시간으로 판단(1시간 칸이면 칸 수와 같다)
function shortageNote(rows) {
  if (!rows.length) return '';
  const from = toMin(state.arrival);
  const covered = Math.round((Math.min(rows.at(-1).end, from + HOURS_TO_SHOW * 60) - from) / 60);
  return covered < HOURS_TO_SHOW ? `<div class="muted">예보가 ${esc(rows.at(-1).time)}까지만 나와 ${covered}시간만 보여요.</div>` : '';
}
// 표 칸의 강수량: 강도 괄호 없이, 비가 없으면 '–'
function pcpCell(p) {
  if (!p) return '–';
  const wet = p.wet ?? (p.mm > 0);
  return wet ? p.text : '–';
}
// 강수량: 서버가 원본 글자 기준으로 만든 표시 글자 + 기상청 강도
function pcpText(p) {
  if (!p) return '없음';
  return p.intensity ? `${p.text} (${p.intensity})` : p.text;
}
// 강수 종류: PTY≠0 이거나 강수량이 있으면 '비'/'눈'/'비/눈'
function precipOf(h) {
  if (h.precip !== undefined) return h.precip;
  return h.pty && h.pty !== '0' ? h.weather : null; // 예전에 저장된 응답 대비
}
// 이어지는 같은 종류의 칸을 묶는다 → { label: '비 있음', detail: '13:00~17:00', minutes }
// cells: cellsOf 로 만든 칸(시작·끝 분). clip 이 있으면 그 범위 [from, to) 안으로 잘라서 보여 주고 센다.
function precipSummary(cells, clip = null) {
  const wet = cells.filter((h) => precipOf(h));
  if (!wet.length) return null;
  let groups = [];
  for (const h of wet) {
    const last = groups.at(-1);
    const kind = precipOf(h);
    if (last && h.start === last.end && kind === last.kind) last.end = h.end; else groups.push({ start: h.start, end: h.end, kind });
  }
  if (clip) groups = groups.map((g) => ({ ...g, start: Math.max(g.start, clip.from), end: Math.min(g.end, clip.to) })).filter((g) => g.end > g.start);
  if (!groups.length) return null;
  // 시간대의 끝은 마지막 칸이 끝나는 시각(마지막 칸 + 그 칸의 간격): 08·09·10시 칸 → 08:00~11:00. 하루 끝은 '자정'
  const span = (g) => `${fmtMin(g.start)}~${fmtMin(g.end)}`;
  const minutes = groups.reduce((s, g) => s + g.end - g.start, 0);
  const kinds = [...new Set(groups.map((g) => g.kind))];
  if (kinds.length === 1 && kinds[0] !== '비/눈') return { label: `${kinds[0]} 있음`, detail: groups.map(span).join(', '), minutes };
  // 비와 눈이 섞이면 제목은 '비·눈 있음', 시간별 종류는 괄호 안에
  return { label: '비·눈 있음', detail: groups.map((g) => `${span(g)} ${g.kind}`).join(', '), minutes };
}
// 가장 많은 시간의 강수량(원본 글자 그대로). 비교에는 서버가 준 내부 순위(order)만 쓴다
function maxPcp(hourly) {
  const wet = hourly.map((h) => h.pcp).filter((p) => p && (p.wet ?? p.mm > 0));
  if (!wet.length) return null;
  return wet.reduce((a, b) => ((b.order ?? b.mm ?? 0) > (a.order ?? a.mm ?? 0) ? b : a));
}

// ---------- 대기 시간대 날씨 요약 (메인 '비 있음'·우산/우비 한 줄·체크리스트가 함께 쓴다) ----------
// 대기 시간대 = 도착 ~ 개장(개장 시각이 있을 때), 없으면 도착부터 WEATHER_HOURS_WITHOUT_OPEN 시간
// rows = 대기 시간대와 겹치는 칸 전부(3시간 칸이면 도착 전에 시작한 칸도 포함)
// clip = 비 시간대·비 시간을 셀 범위(분). 정각 단위로 넓혀서, 1시간 칸인 날은 예전 결과와 똑같다
//   (개장 10:30 → 10시 칸까지 = 11:00).
function waitRows(ev, hourly) {
  const cells = cellsOf(hourly);
  const open = openInput(ev);
  const wait = waitMinutes(ev);
  const from = toMin(state.arrival);
  const pick = (to, label) => ({ rows: overlapping(cells, from, to), clip: { from, to }, label });
  if (open && wait > 0) return pick(Math.ceil(toMin(open) / 60) * 60, `${state.arrival}~${open} 대기`);
  if (open && wait === 0) return pick(from + 60, `${state.arrival} 도착 (개장 후)`);
  return pick(from + WEATHER_HOURS_WITHOUT_OPEN * 60, `${state.arrival}부터 ${WEATHER_HOURS_WITHOUT_OPEN}시간 (개장 시각 미정)`);
}
const GRADE_ORDER = ['좋음', '보통', '나쁨', '매우나쁨'];
function dustSummary() {
  const f = state.air?.forecast?.data;
  if (!f) return null;
  const list = [['PM10', f.pm10?.grade], ['PM2.5', f.pm25?.grade]].filter(([, g]) => g);
  if (!list.length) return null;
  const [type, grade] = list.reduce((a, b) => (GRADE_ORDER.indexOf(b[1]) > GRADE_ORDER.indexOf(a[1]) ? b : a));
  return { type, grade };
}
const precipKindText = (label) => label.replace(/ 있음$/, '');

/** → { ok: true, w, label, source } 또는 { ok: false, reason } */
function waitWeather(ev) {
  const r = state.forecast;
  if (state.loading && !r) return { ok: false, code: 'LOADING', reason: '날씨를 불러오는 중…' };
  if (!r?.data) {
    const p = weatherProblem(r?.error);
    return { ok: false, code: p.kind === 'fail' ? 'FAIL' : p.kind.toUpperCase(), reason: p.text };
  }
  const d = r.data;
  const source = `${d.source} ${d.issuedAt} 발표${r.stale ? '(마지막으로 받은 값)' : ''}`;
  const dust = dustSummary();

  if (d.type === 'mid') {
    const x = d.day;
    const pops = [['오전', x.rnStAm], ['오후', x.rnStPm], ['하루', x.rnSt]].filter(([, v]) => v !== null);
    const top = pops.length ? pops.reduce((a, b) => (b[1] > a[1] ? b : a)) : null;
    const wfs = [['오전', x.wfAm], ['오후', x.wfPm], ['하루', x.wf]].filter(([, v]) => v);
    const rainy = wfs.filter(([, v]) => /비|소나기/.test(v));
    const snowy = wfs.filter(([, v]) => /눈/.test(v));
    const wet = [...new Set([...rainy, ...snowy].map(([t]) => t))];
    const kind = rainy.length && snowy.length ? '비·눈' : snowy.length ? '눈' : '비';
    return {
      ok: true,
      label: '하루 전체 (D-3부터 대기 시간대로 알려 드려요)',
      source,
      w: {
        minFeels: x.taMin !== null ? { value: x.taMin, time: '하루 최저', kind: '기온' } : null,
        maxFeels: x.taMax !== null ? { value: x.taMax, time: '하루 최고', kind: '기온' } : null,
        range: x.taMax !== null && x.taMin !== null ? { max: x.taMax, min: x.taMin } : null,
        maxPop: top ? { value: top[1], time: top[0] } : null,
        precip: wet.length ? { kind, detail: wet.join('·'), hours: null } : null,
        snow: snowy.length > 0,
        maxPcp: null,
        dust,
      },
    };
  }

  if (!state.arrival) return { ok: false, code: 'NO_ARRIVAL', reason: '홈에서 도착 시각을 고르면 대기 중 날씨로 골라 드려요.' };
  const { rows, label, clip } = waitRows(ev, d.hourly);
  if (!rows.length) {
    // 오늘, 이미 지나간 시간대(남은 예보 칸보다 앞)를 골랐을 때
    const first = cellsOf(d.hourly)[0];
    if (d.date === todayKst() && first && clip.to <= first.start) return { ok: false, code: 'PAST', reason: '이미 지난 시간대라 예보가 없어요.' };
    return { ok: false, code: 'NO_ROWS', reason: `${label} 예보는 아직 나오기 전이에요.` };
  }

  const feels = rows.filter((h) => h.feels?.value !== null && h.feels?.value !== undefined)
    .map((h) => ({ value: h.feels.value, time: cellTime(h), kind: h.feels.method === 'none' ? '기온' : '체감' }));
  const pops = rows.filter((h) => h.pop !== null);
  const topPop = pops.length ? pops.reduce((a, b) => (b.pop > a.pop ? b : a)) : null;
  // 비 시간대·비 시간은 대기 시간대 안으로 잘라서(과하게 챙기지 않게)
  const ps = precipSummary(rows, clip);
  const top = maxPcp(rows);
  const topRow = top && rows.find((h) => h.pcp === top);
  // 일교차: 기상청 최고·최저(TMX·TMN). 없으면 그날 시간별 기온에서
  const temps = d.hourly.map((h) => h.tmp).filter((v) => v !== null);
  const range = d.daily.tmx !== null && d.daily.tmn !== null
    ? { max: d.daily.tmx, min: d.daily.tmn }
    : temps.length ? { max: Math.max(...temps), min: Math.min(...temps) } : null;

  return {
    ok: true,
    label,
    source,
    w: {
      minFeels: feels.length ? feels.reduce((a, b) => (b.value < a.value ? b : a)) : null,
      maxFeels: feels.length ? feels.reduce((a, b) => (b.value > a.value ? b : a)) : null,
      range,
      maxPop: topPop ? { value: topPop.pop, time: cellTime(topPop) } : null,
      // 대기 시간대 모든 칸에 같은 종류가 오면 '대기 내내'. 비 시간 = 대기 시간대와 실제로 겹치는 시간
      precip: ps ? (() => {
        const hours = Math.round(ps.minutes / 60);
        const kind = precipKindText(ps.label);
        const all = rows.every((h) => precipOf(h)) && kind !== '비·눈';
        return { kind, detail: all ? '대기 내내' : ps.detail, hours, all };
      })() : null,
      snow: rows.some((h) => ['눈', '비/눈'].includes(precipOf(h))),
      maxPcp: top ? { text: top.text, intensity: top.intensity, mm: top.order ?? top.mm ?? 0, time: topRow ? cellTime(topRow) : undefined } : null,
      dust,
    },
  };
}

// 홈: 대기 중 비 소식 — 첫 줄 결론(굵게), 둘째 줄 이유
function rainBox(ev) {
  const ww = waitWeather(ev);
  if (!ww.ok) {
    const reason = ww.code === 'NO_ARRIVAL' ? '도착 시각을 고르면 대기 중 비 소식을 알려 드려요.' : ww.reason;
    return `<div class="box"><div class="label">대기 중 비 소식</div><div class="muted">${esc(reason)}</div></div>`;
  }
  const w = ww.w;
  const coat = WEATHER_RULES.find((r) => r.items.includes('우비'));
  const umb = WEATHER_RULES.find((r) => r.items.includes('우산'));
  const pop = w.maxPop ? `강수확률 최대 ${w.maxPop.value}%` : null;
  let verdict, why;
  if (coat?.when(w)) {
    verdict = '우비를 챙기세요';
    why = coat.why(w); // 체크리스트 우비 이유와 같은 문장
  } else if (umb?.when(w)) {
    verdict = '우산을 챙기세요';
    why = [w.precip && `${w.precip.detail} ${w.precip.kind}`, pop].filter(Boolean).join(' · ');
  } else {
    verdict = '우산은 두고 가도 돼요';
    why = ['대기 중 비·눈 없음', pop].filter(Boolean).join(' · ');
  }
  return `<div class="box">
      <div class="label">대기 중 비 소식 · ${esc(ww.label)}</div>
      <div class="strong">${esc(verdict)}</div>
      ${why ? `<div>${esc(why)}</div>` : ''}
    </div>`;
}

// ---------- 체크리스트 ----------
const checkKey = (ev) => `wk:check:${ev.id}`;
function checkData(ev) {
  const d = store.get(checkKey(ev)) || {};
  return { checked: d.checked || {}, custom: Array.isArray(d.custom) ? d.custom : [] };
}
function saveCheckData(ev, data) {
  store.set(checkKey(ev), data);
}
function reviews() {
  const list = store.get('wk:reviews');
  return Array.isArray(list) ? list : [];
}

function buildChecklist(ev) {
  const seen = new Map();
  const groups = [];
  const group = (key) => { const g = { key, title: GROUP_TITLES[key], items: [], reason: null, note: null }; groups.push(g); return g; };
  // 같은 물건의 단계(ITEM_LEVELS)는 하나의 열쇠로 묶는다 → 항목이 두 개 생기지 않음
  const levelOf = (text) => {
    for (const lv of ITEM_LEVELS) { const rank = lv.indexOf(text); if (rank >= 0) return { key: lv[0], rank }; }
    return { key: text, rank: 0 };
  };
  const entry = (text) => seen.get(levelOf(text).key);
  const add = (g, text, why = '') => {
    const { key, rank } = levelOf(text);
    if (seen.has(key)) { // 이미 있으면 이유만 덧붙이고, 더 큰 단계면 이름을 바꾼다
      const e = seen.get(key);
      if (rank > e.rank) { e.text = text; e.rank = rank; }
      if (why && !e.why.includes(why)) e.why = e.why ? `${e.why} · ${why}` : why;
      return;
    }
    const e = { text, why, rank };
    seen.set(key, e);
    g.items.push(e);
  };

  // 1) 날씨 때문에
  const gw = group('weather');
  const ww = waitWeather(ev);
  if (!ww.ok) {
    gw.reason = ww.reason;
    gw.retry = ww.code === 'FAIL'; // ① 못 불러옴이면 다시 시도 버튼
  } else {
    for (const rule of WEATHER_RULES) if (rule.when(ww.w)) for (const item of rule.items) add(gw, item, rule.why(ww.w));
    const d = state.forecast?.data;
    gw.note = state.forecast?.stale
      ? `${ww.label} · ${staleText(d?.issuedAt, state.forecast.error)}`
      : `${ww.label}${fmtUpdated(d?.issuedAt) ? ` · ${fmtUpdated(d?.issuedAt)}` : ''}`;
    if (!gw.items.length) gw.reason = '날씨 때문에 더 챙길 건 없어요.';
  }

  // 2) 대기 시간 때문에
  const gt = group('wait');
  const wait = waitMinutes(ev);
  if (!openInput(ev)) gt.reason = '개장 시각을 넣으면 골라 드려요.';
  // 도착 시각 전이면 날씨 묶음의 안내(홈에서 도착 시각을…) 하나만 보여 주고 여기서는 숨긴다
  else if (!state.arrival) gt.reason = ww.code === 'NO_ARRIVAL' ? null : '도착 시각을 고르면 골라 드려요.';
  else {
    for (const rule of WAIT_RULES) if (wait >= rule.minHours * 60) for (const item of rule.items) add(gt, item, `대기 ${fmtWait(wait)}`);
    if (!gt.items.length) gt.reason = `대기 ${fmtWait(wait)} · 더 챙길 건 없어요.`;
  }

  // 3) 행사 때문에
  const ge = group('event');
  for (const item of KIND_ITEMS[ev.kind] || []) add(ge, item, KIND_LABELS[ev.kind] || ev.kind);
  for (const item of COMMON_ITEMS) add(ge, item, COMMON_WHY[item] || '모든 행사 공통');

  // 4) 지난 기록에서: 같은 series 행사 후기의 '없어서 아쉬웠던 것'
  const gh = group('history');
  const past = reviews().filter((r) => r.series === ev.series);
  for (const r of past) {
    for (const label of r.answers?.missed || []) {
      // 연결표로 체크리스트 항목 이름으로 바꾼다(없으면 보기 글자 그대로)
      for (const item of missedToItems(label, ev.kind)) {
        add(gh, item, `${r.eventName}에서 아쉬웠던 물건`);
        entry(item).fromHistory = true;
      }
    }
  }
  // '괜히 챙겨서 짐이 된 것'에 해당하는 항목엔 작은 표시(지우지는 않음)
  const burden = new Set(past.flatMap((r) => r.answers?.burden || []).map((t) => levelOf(t).key));
  if (!gh.items.length) gh.reason = past.length ? '지난 회차에 아쉬웠던 물건이 없어요.' : '이 행사의 지난 회차 기록이 없어요.';

  // 직접 추가
  const gc = group('custom');
  for (const item of checkData(ev).custom) add(gc, item, '');

  for (const [key, e] of seen) if (burden.has(key)) e.burden = true;

  // 설문에서 많이 아쉬워한 물건은 이유 뒤에 한 줄 덧붙임
  for (const e of seen.values()) {
    const note = ITEM_NOTES[e.text];
    if (note && !e.why.includes(note)) e.why = e.why ? `${e.why} · ${note}` : note;
  }

  // 이번엔 두고 가도 돼요: 날씨를 불러왔을 때만. 체크리스트에 겹치는 항목이 있으면 빼고, 지난 기록이면 그 이유를 붙인다
  if (ww.ok) {
    const gl = group('leave');
    for (const rule of LEAVE_RULES) {
      if (!rule.when(ww.w)) continue;
      const overlap = rule.covers.filter((c) => entry(c));
      if (overlap.length) {
        for (const c of overlap) {
          const e = entry(c);
          if (e.fromHistory && !e.why.includes(rule.historyWhy)) e.why = `${e.why} · ${rule.historyWhy}`;
        }
        continue;
      }
      gl.items.push({ text: rule.item, why: rule.why(ww.w) });
    }
    if (!gl.items.length) groups.pop(); // 두고 갈 게 없으면 묶음을 숨김
  }

  return groups;
}

// ---------- 3번: 메인 ----------
// 메인 = 행사·날씨 부분 + 맨 아래 '지난 기록 보기'(같은 series 후기가 있을 때만)
function page3() {
  const ev = currentEvent();
  const body = page3Body();
  return ev ? body + pastRecordCard(ev) : body;
}
// 시점 안내(S-01~05): 지금 날씨를 보고 있는 날짜 기준 D-n. 행사 기간 중이면 '오늘이에요'
function timingText(ev) {
  if (isOngoing(ev)) return '오늘이에요. 출발 전에 비 소식만 한 번 더 확인하세요.';
  const n = dayDiff(todayKst(), weatherDate(ev));
  if (n <= 0) return '오늘이에요. 출발 전에 비 소식만 한 번 더 확인하세요.';
  if (n === 1) return '내일이에요. 최신 예보로 체크리스트를 마지막으로 확인하세요.';
  if (n <= 3) return state.arrival ? '대기 시간대 날씨로 준비물을 골랐어요.' : '이제 대기 시간대 날씨를 볼 수 있어요. 도착 시각을 골라 주세요.';
  if (n <= 10) return '지금은 하루 날씨만 볼 수 있어요. D-3부터 대기 시간대 날씨로 알려 드려요.';
  return '날씨는 D-10부터 나와요. 그 전엔 지난 회차 기록으로 준비해 보세요.';
}
const timingBox = (ev) => `<div class="box timing">${esc(timingText(ev))}</div>`;

// 홈 순서: 행사 카드 → 시점 안내 → 날짜 → 언제 도착하나요? → 결론(대기 중 비 소식) → 대기 시간대 표 → 하루 날씨(작게) → 지난 회차
function page3Body() {
  const ev = currentEvent();
  let html = ''; // 홈은 화면 제목 없이 행사 카드가 맨 위
  if (state.notice) html += `<div class="box muted">${esc(state.notice)}</div>`;
  if (!ev) return html + pickEventBox();
  const r = state.forecast;
  const d = r?.data;
  html += eventBox(ev) + timingBox(ev) + dateBox(ev)
    + '<div class="section-title">언제 도착하나요?</div>' + arrivalBox() + openBox(ev);
  if (state.loading && !r) return html + '<div class="box">날씨를 불러오는 중…</div>';
  if (!d) return html + failBox('날씨', r?.error);

  if (d.type === 'mid') {
    const x = d.day;
    const pop = x.rnSt !== null ? `${x.rnSt}%` : `오전 ${orInfo(x.rnStAm, '%')} · 오후 ${orInfo(x.rnStPm, '%')}`;
    const wf = x.wf ?? (x.wfAm || x.wfPm ? `오전 ${x.wfAm ?? '정보 없음'} · 오후 ${x.wfPm ?? '정보 없음'}` : '정보 없음');
    return html + rainBox(ev) + `<div class="box small">
        <div class="label">${esc(fmtDate(d.date))} 하루 날씨</div>
        <div class="strong">${esc(tempRange(x.taMin, x.taMax))}</div>
        <div>강수확률 ${esc(pop)}</div>
        <div>하늘 ${esc(wf)}</div>
        ${updatedLine(d.issuedAt)}
        ${staleNote(r, d.issuedAt)}
      </div>`;
  }

  html += rainBox(ev);
  // 오늘 이미 지난 시간대를 골랐으면 표도 숨긴다(결론 카드에 '이미 지난 시간대' 안내)
  const tableRows = state.arrival && waitWeather(ev).code !== 'PAST' ? hoursFrom(d.hourly, state.arrival) : [];
  if (tableRows.length) {
    const rows = tableRows;
    html += `<div class="box">
        <div class="label">대기 시간대 날씨 · ${esc(stepText(rows))}</div>
        <div class="table cols-5">
          <div class="tr th"><span>시각</span><span>기온</span><span>하늘</span><span>강수확률</span><span>강수량</span></div>
          ${rows.map((h) => `<div class="tr"><span>${esc(h.time)}</span><span>${esc(cell(h.tmp, '°'))}</span><span>${esc(h.weather || '–')}</span><span>${esc(cell(h.pop, '%'))}</span><span>${esc(pcpCell(h.pcp))}</span></div>`).join('')}
        </div>
        ${shortageNote(rows)}
      </div>`;
  }

  // 하루 날씨(단기예보)
  const refTime = state.arrival || ev.openTime || '12:00';
  // 기준 시각이 들어 있는 칸(3시간 칸이면 06:00~09:00), 없으면 그 뒤 첫 칸, 그것도 없으면 첫 칸
  const cells = cellsOf(d.hourly);
  const rt = toMin(refTime);
  const ref = cells.find((h) => h.start <= rt && rt < h.end) || cells.find((h) => h.start >= rt) || cells[0];
  const pops = d.hourly.map((h) => h.pop).filter((v) => v !== null);
  const topPcp = maxPcp(d.hourly);
  const rain = precipSummary(cells); // 하루 날씨의 비 줄은 칸 범위 그대로
  // 결론 카드와 같은 시간대만 담은 비 줄이면 숨김
  const wr = state.arrival ? waitRows(ev, d.hourly) : null;
  const win = wr ? precipSummary(wr.rows, wr.clip) : null;
  const sameRain = rain && win && rain.label === win.label && rain.detail === win.detail;
  // 최저·최고 중 하나라도 없으면(저녁 등) 그날 남은 시간별 예보로, 그것도 없으면 숨김
  const temps = d.hourly.map((h) => h.tmp).filter((v) => v !== null);
  const range = !isNil(d.daily.tmn) && !isNil(d.daily.tmx)
    ? tempRange(d.daily.tmn, d.daily.tmx)
    : temps.length ? `남은 시간 ${Math.min(...temps)}° ~ ${Math.max(...temps)}°` : null;
  html += `<div class="box small">
      <div class="label">${esc(fmtDate(d.date))} 하루 날씨</div>
      <div class="strong">${esc(orInfo(ref?.tmp, '°'))} · ${esc(ref?.weather || '정보 없음')}</div>
      <div class="muted">${esc(ref ? cellTime(ref) : '')} 날씨</div>
      ${range ? `<div>${esc(range)}</div>` : ''}
      ${sameRain ? '' : `<div>${rain ? `${esc(precipKindText(rain.label))}: ${esc(rain.detail)}` : '비·눈 없음'}</div>`}
      <div>${pops.length ? `강수확률 최대 ${Math.max(...pops)}%` : '강수확률 정보 없음'}</div>
      ${topPcp ? `<div>강수량 최대 시간당 ${esc(pcpText(topPcp))}</div>` : ''}
      ${updatedLine(d.issuedAt)}
      ${staleNote(r, d.issuedAt)}
    </div>`;
  return html;
}

// ---------- 2번: 기타 날씨 ----------
function page2() {
  const ev = currentEvent();
  let html = '<h1 class="page-title">날씨 상세</h1>';
  if (!ev) return html + pickEventBox();
  html += `<div class="box"><div class="strong">${esc(ev.name)}${testTag(ev)}</div><div class="muted">${esc(fmtDate(weatherDate(ev)))}${state.arrival ? ` · ${esc(state.arrival)} 도착` : ''}</div></div>`;
  if (state.loading && !state.forecast) return html + '<div class="box">날씨를 불러오는 중…</div>';

  const r = state.forecast;
  if (!r?.data) html += failBox('습도 · 바람 · 체감', r?.error);
  else if (r.data.type === 'mid') html += '<div class="box">습도·바람·체감은 D-3부터 시간별로 볼 수 있어요.</div>';
  else if (!state.arrival) html += '<div class="box">홈에서 도착 시각을 고르면 대기 시간대로 보여 드려요.</div>';
  else {
    const d = r.data;
    const past = waitWeather(currentEvent());
    const rows = past.code === 'PAST' ? [] : hoursFrom(d.hourly, state.arrival);
    // 고른 시각에 예보 칸이 없으면(오늘 이미 지난 시간대 등) 표 대신 이유 한 줄
    const ww = rows.length ? null : past;
    const sameAsTemp = rows.find((h) => h.feels.method === 'none'); // 체감 계산 조건 밖 → 기온과 같음
    if (ww) html += `<div class="box">${esc(ww.ok ? '대기 시간대 예보가 없어요.' : ww.reason)}</div>`;
    else html += `<div class="box">
        <div class="label">대기 시간대 · ${esc(stepText(rows))}</div>
        <div class="table cols-4">
          <div class="tr th"><span>시각</span><span>습도</span><span>바람</span><span>체감</span></div>
          ${rows.map((h) => `<div class="tr"><span>${esc(h.time)}</span><span>${esc(cell(h.reh, '%'))}</span><span>${esc(cell(h.wsd, 'm/s'))}</span><span>${esc(cell(h.feels.value, '°'))}${h.feels.method === 'none' && !isNil(h.feels.value) ? '*' : ''}</span></div>`).join('')}
        </div>
        ${shortageNote(rows)}
        ${sameAsTemp ? `<div class="muted">${esc(shortFeelsNote(sameAsTemp))}</div>` : ''}
        ${updatedLine(d.issuedAt)}
        ${staleNote(r, d.issuedAt)}
      </div>`;
  }

  // 미세먼지
  const air = state.air;
  if (state.loading && !air) return html + '<div class="box">미세먼지를 불러오는 중…</div>';
  const f = air?.forecast;
  if (!f?.data) html += failBox(`미세먼지 예보 · ${fmtDate(weatherDate(ev))}`, f?.error, 'air');
  else {
    const x = f.data;
    const g = (p) => (p.grade ? esc(p.grade) : '미정');
    const issued = x.pm10.issuedAt || x.pm25.issuedAt;
    const reason = [x.pm10, x.pm25].find((p) => !p.grade)?.reason;
    html += `<div class="box">
        <div class="label">미세먼지 예보 · ${esc(fmtDate(weatherDate(ev)))}</div>
        <div>미세먼지 <b>${g(x.pm10)}</b> · 초미세먼지 <b>${g(x.pm25)}</b></div>
        ${reason ? `<div class="muted">${esc(reason)}</div>` : ''}
        ${f.stale ? `<div class="muted">${esc(staleText(issued, f.error))}</div>` : updatedLine(issued)}
      </div>`;
  }
  const c = air?.current;
  if (!c?.data) html += failBox('지금 미세먼지', c?.error, 'air');
  else {
    const x = c.data;
    const v = (p, unit) => (p.value === null ? '–' : `${p.value}${unit}${p.grade ? ` (${p.grade})` : ''}`);
    const measured = String(x.dataTime || '').match(/^\d{4}-(\d{2})-(\d{2}) (\d{2}:\d{2})/);
    html += `<div class="box">
        <div class="label">지금 미세먼지</div>
        <div>미세먼지 <b>${esc(v(x.pm10, '㎍/㎥'))}</b></div>
        <div>초미세먼지 <b>${esc(v(x.pm25, '㎍/㎥'))}</b></div>
        ${c.stale
          ? `<div class="muted">${esc(staleText(x.dataTime, c.error))}</div>`
          : `<div class="muted">${measured ? `${Number(measured[1])}/${Number(measured[2])} ${measured[3]} 기준 · ` : ''}행사 날이 아닌 지금 값이에요</div>`}
      </div>`;
  }
  return html;
}

// ---------- 4번: 행사 선택 ----------
function page4() {
  let html = '<h1 class="page-title">행사</h1>';
  if (!EVENTS.length) return html + '<div class="box">등록된 행사가 없어요.</div>';
  // '내 기록 있음' 칩은 다가오는 행사 카드에만(지난 행사는 '후기 보기' 버튼과 겹쳐서 숨김)
  const info = (ev) => `
        ${posterThumb(ev)}
        <div class="ev-body">
        <div class="row"><span class="strong">${esc(ev.name)}${testTag(ev)}${!isPast(ev) && reviews().some((r) => r.eventId === ev.id) ? ' <span class="badge">내 기록 있음</span>' : ''}</span><span>${esc(dLabel(ev))}</span></div>
        <div>${esc(eventDateRange(ev))}</div>
        <div class="muted">${esc(ev.venue || '장소 미정')} · 개장 ${esc(ev.openTime || '미정')} · 주최 ${esc(ev.host || '미정')}</div>
        ${officialInfoLines(ev).map((l) => `<div class="muted">${esc(l)}</div>`).join('')}`;
  // 카드 = 썸네일 + 본문(info 가 본문을 열어 두므로 여기서 닫는다)
  const card = (ev, extra = '') => `<div class="ev-card">${info(ev)}${extra}</div></div>`;

  // 다가오는 행사(진행 중 포함): 시작일 순
  const upcoming = EVENTS.filter((ev) => !isPast(ev)).sort((a, b) => a.startDate.localeCompare(b.startDate));
  html += '<div class="label">다가오는 행사</div>';
  if (!upcoming.length) html += '<div class="box">다가오는 행사가 없어요.</div>';
  for (const ev of upcoming) {
    const sel = ev.id === state.eventId;
    html += `<button type="button" class="btn${sel ? ' is-selected' : ''}" data-event="${esc(ev.id)}">${card(ev, sel ? '<div class="muted">선택됨</div>' : '')}</button>`;
  }

  // 지난 행사: 최근에 끝난 순. 누르면 5번에서 후기 쓰기
  const past = EVENTS.filter(isPast).sort((a, b) => b.endDate.localeCompare(a.endDate));
  if (past.length) {
    html += '<div class="label">지난 행사</div>';
    for (const ev of past) {
      const done = reviews().some((r) => r.eventId === ev.id);
      html += `<button type="button" class="btn" data-review-event="${esc(ev.id)}">${card(ev, `<span class="chip-btn">${done ? '후기 보기' : '후기 쓰기'}</span>`)}</button>`;
    }
  }
  return html;
}

// ---------- 1번: 체크리스트 ----------
function page1() {
  const ev = currentEvent();
  let html = '<h1 class="page-title">체크리스트</h1>';
  if (!ev) return html + pickEventBox();
  const groups = buildChecklist(ev);
  const { checked } = checkData(ev);
  const all = groups.filter((g) => g.key !== 'leave').flatMap((g) => g.items); // '두고 가도 돼요'는 셈에서 뺀다
  const done = all.filter((i) => checked[i.text]).length;
  const open = openInput(ev);
  html += `<div class="box">
      <div class="row"><span class="strong">${esc(ev.name)}${testTag(ev)}</span><span class="strong">${done} / ${all.length} 챙김</span></div>
      <div class="muted">${esc(fmtDate(weatherDate(ev)))} · ${state.arrival ? `${esc(state.arrival)} 도착` : '도착 미정'} · ${open ? `${esc(open)} 개장` : '개장 미정'}</div>
      <div class="timing" style="margin-top:4px">${esc(timingText(ev))}</div>
    </div>`;
  // 체크 상태는 저장 값(i.text)으로, 화면에는 itemLabel 로 바꾼 이름을 보여 준다
  const row = (i, removable) => `<div class="check">
      <input type="checkbox" id="c-${esc(encodeURIComponent(i.text))}" data-check="${esc(encodeURIComponent(i.text))}"${checked[i.text] ? ' checked' : ''}>
      <label for="c-${esc(encodeURIComponent(i.text))}"><span>${esc(itemLabel(i.text))}</span>${i.why ? `<span class="muted why">${esc(i.why)}</span>` : ''}${i.burden ? '<span class="muted why">지난 회차엔 짐이 됐어요</span>' : ''}</label>
      ${removable ? `<button type="button" class="link" data-remove="${esc(encodeURIComponent(i.text))}">삭제</button>` : ''}
    </div>`;
  for (const g of groups) {
    if (g.key === 'leave') {
      html += `<div class="box leave">
          <div class="label">${esc(g.title)}</div>
          ${g.items.map((i) => `<div class="leave-item">${esc(i.text)}<span class="why">${esc(i.why)}</span></div>`).join('')}
        </div>`;
      continue;
    }
    if (g.key === 'custom') {
      html += `<form class="box" data-form="custom">
          <div class="label">${esc(g.title)}</div>
          ${g.items.map((i) => row(i, true)).join('')}
          <div class="row" style="margin-top:4px">
            <input type="text" id="custom-item" maxlength="40" placeholder="예: 물티슈" aria-label="챙길 것 직접 추가" autocomplete="off">
            <button type="submit" class="btn" style="width:auto">추가</button>
          </div>
        </form>`;
      continue;
    }
    // 보여 줄 항목·안내가 하나도 없으면 묶음을 숨긴다(도착 시각 전 '대기 시간' 묶음 등)
    if (!g.items.length && !g.reason && !g.note && !g.retry) continue;
    // 같은 이유를 가진 항목끼리 모으고, 그 이유는 작은 소제목으로 한 번만
    const buckets = bucketByReason(g.items).map((b) => (b.head
      ? `<div class="subhead">${esc(b.head)}</div>${b.items.map((i) => row(i, false)).join('')}`
      : b.items.map((i) => row(i, false)).join(''))).join('');
    html += `<div class="box">
        <div class="label">${esc(g.title)}</div>
        ${buckets}
        ${g.reason ? `<div class="muted">${esc(g.reason)}</div>` : ''}
        ${g.retry ? retryButton('data-retry="weather"') : ''}
        ${g.note ? `<div class="muted">${esc(g.note)}</div>` : ''}
      </div>`;
  }
  return html;
}

// 묶음 안 중복 줄이기: 이유를 ' · '로 나눈 조각 중, 첫 조각이 2개 이상 항목에 같으면 그 항목들을 한 칸으로 모은다.
// 모은 칸의 모든 항목에 공통인 조각은 소제목으로 한 번만, 항목마다 다른 조각은 항목에 남긴다.
function bucketByReason(items) {
  const parts = items.map((i) => (i.why ? i.why.split(' · ') : []));
  const count = new Map();
  parts.forEach((ps) => new Set(ps).forEach((p) => count.set(p, (count.get(p) || 0) + 1)));
  const buckets = [];
  const byKey = new Map();
  items.forEach((_, k) => {
    const first = parts[k][0];
    if (first && count.get(first) >= 2) {
      let b = byKey.get(first);
      if (!b) { b = { key: first, members: [] }; byKey.set(first, b); buckets.push(b); }
      b.members.push(k);
    } else {
      buckets.push({ key: null, members: [k] });
    }
  });
  return buckets.map((b) => {
    if (!b.key || b.members.length < 2) return { head: null, items: b.members.map((k) => items[k]) };
    const common = parts[b.members[0]].filter((p) => b.members.every((k) => parts[k].includes(p)));
    return {
      head: common.join(' · '),
      items: b.members.map((k) => ({ ...items[k], why: parts[k].filter((p) => !common.includes(p)).join(' · ') })),
    };
  });
}

// ---------- 5번: 후기 작성 + 내 기록 ----------
// 후기 대상: 3번에서 고른 행사, 테스트 행사, 지난 행사, 이미 후기를 쓴 행사
function reviewTargets() {
  const list = [];
  const push = (e) => { if (e && !list.includes(e)) list.push(e); };
  push(currentEvent());
  push(EVENTS.find((e) => e.test));
  EVENTS.filter(isPast).sort((a, b) => b.endDate.localeCompare(a.endDate)).forEach(push);
  reviews().forEach((r) => push(EVENTS.find((e) => e.id === r.eventId)));
  return list;
}
function reviewTarget() {
  const list = reviewTargets();
  return list.find((e) => e.id === state.reviewEventId) || list[0] || null;
}
// 작성 중인 답(행사가 바뀌면 그 행사의 저장된 후기를 불러온다 → 고치기)
function draftFor(ev) {
  if (state.draft?.eventId !== ev.id) {
    const saved = reviews().find((r) => r.eventId === ev.id);
    state.draft = { eventId: ev.id, answers: saved ? JSON.parse(JSON.stringify(saved.answers)) : {}, editing: !!saved };
  }
  return state.draft;
}
const visibleQuestions = (a, ev) => QUESTIONS.filter((q) => !(q.hideWhen && q.hideWhen(a, ev)));
const answered = (q, a) => (q.type === 'multi' ? (a[q.id] || []).length > 0 : !!a[q.id]);
const missingRequired = (a, ev) => visibleQuestions(a, ev).filter((q) => q.required && !answered(q, a));
// 질문 번호는 화면에 보이는 순서대로
const qNumber = (q, a, ev) => visibleQuestions(a, ev).indexOf(q) + 1;
function allEventDays(ev) {
  const out = [];
  for (let d = ev.startDate; d <= ev.endDate; d = addDay(d)) out.push(d);
  return out;
}
function optionsOf(q, ev) {
  if (q.optionsFrom === 'checked') return Object.keys(checkData(ev).checked);
  if (q.optionsFrom === 'eventDays') return allEventDays(ev);
  return q.options || [];
}
// 보기 글자: 저장 값은 그대로 두고 화면 이름만 바꾼다(날짜는 보기 좋게, 체크리스트 항목·보기는 이름표대로)
function optionLabel(q, v) {
  if (q.optionsFrom === 'eventDays') return fmtDate(v);
  if (q.optionsFrom === 'checked') return itemLabel(v);
  return OPTION_LABELS[v] || v;
}
// 내 기록 한 줄: "예보 2° · 실제 0.9° · 조금 추웠다" — 없는 부분은 숨기고, 셋 다 없으면 '기록 정보 없음'
// 한 줄은 비교와 같이 기온 대 기온. 체감은 펼쳤을 때만 보여 준다.
function forecastShort(f) {
  if (!f || isNil(f.minTa)) return null; // 예전에 저장된 요약엔 기온이 없을 수 있음
  return `예보 ${f.minTa}°`;
}
function observedShort(o) {
  if (!o || o.status !== 'ok') return null;
  if (o.window && o.minTa !== null) return `실제 ${o.minTa}°`;
  if (o.day) return `실제 하루 최저 ${o.day.min}°`;
  return null;
}
function recordLine(r) {
  const a = r.answers || {};
  const feel = a.felt || (a.outdoorWait === '야외에서는 서지 않았다' ? '야외 대기 없음' : null);
  const parts = [forecastShort(r.forecast), observedShort(r.observed), feel].filter(Boolean);
  return parts.length ? parts.join(' · ') : '기록 정보 없음';
}
function answerText(q, a) {
  const v = a[q.id];
  if (q.type === 'multi') return v && v.length ? v.map((x) => optionLabel(q, x)).join(', ') : null;
  return v ? optionLabel(q, v) : null;
}

function page5() {
  let html = '<h1 class="page-title">후기</h1>';
  const ev = reviewTarget();
  if (!ev) return html + '<div class="box">후기를 쓸 수 있는 행사가 없어요.</div>';
  const d = draftFor(ev);
  const a = d.answers;
  if (state.reviewMsg) html += `<div class="box">${esc(state.reviewMsg)}</div>`;

  html += `<label class="box" style="display:block">
      <div class="label">어떤 행사에 다녀왔나요?</div>
      <select id="review-target" style="margin-top:4px">
        ${reviewTargets().map((e) => `<option value="${esc(e.id)}"${e.id === ev.id ? ' selected' : ''}>${esc(e.name)}${e.test ? ' (테스트)' : ''} · ${esc(eventDateRange(e))}</option>`).join('')}
      </select>
      ${d.editing ? '<div class="muted" style="margin-top:4px">이미 쓴 후기가 있어요. 고쳐서 저장하면 바뀌어요.</div>' : ''}
    </label>`;

  for (const q of visibleQuestions(a, ev)) {
    const head = `<div class="label">${qNumber(q, a, ev)}. ${esc(q.label)}${q.required ? ' (필수)' : ''}${q.type === 'multi' ? ' · 여러 개' : ''}</div>${q.help ? `<div class="muted">${esc(q.help)}</div>` : ''}`;
    if (q.type === 'time') {
      // 시각 입력 또는 '모름'
      const isUnknown = a[q.id] === q.unknown;
      html += `<div class="box">${head}
          <div class="opts">
            <input type="time" id="review-time-${esc(q.id)}" data-time-answer="${esc(q.id)}" value="${isUnknown ? '' : esc(a[q.id] || '')}" aria-label="${esc(q.label)}">
            <button type="button" class="opt${isUnknown ? ' on' : ''}" aria-pressed="${isUnknown}" data-answer="${esc(q.id)}" data-value="${esc(encodeURIComponent(q.unknown))}">${esc(q.unknown)}</button>
          </div>
        </div>`;
      continue;
    }
    if (q.type === 'text') {
      html += `<label class="box" style="display:block">${head}
          <input type="text" id="review-memo" maxlength="${q.maxLength || 100}" placeholder="${esc(q.placeholder || '')}" value="${esc(a[q.id] || '')}" autocomplete="off" style="margin-top:6px;width:100%">
        </label>`;
      continue;
    }
    const opts = optionsOf(q, ev);
    const sel = (o) => (q.type === 'multi' ? (a[q.id] || []).includes(o) : a[q.id] === o);
    html += `<div class="box">${head}
        ${opts.length
          ? `<div class="opts">${opts.map((o) => `<button type="button" class="opt${sel(o) ? ' on' : ''}" aria-pressed="${sel(o)}" data-answer="${esc(q.id)}" data-value="${esc(encodeURIComponent(o))}">${esc(optionLabel(q, o))}</button>`).join('')}</div>`
          : '<div class="muted" style="margin-top:4px">체크한 항목 없음</div>'}
      </div>`;
  }

  const missing = missingRequired(a, ev);
  html += `<button type="button" class="btn strong" data-review-save${missing.length ? ' disabled' : ''}>${d.editing ? '후기 고쳐서 저장' : '후기 저장'}</button>`;
  if (missing.length) html += `<div class="muted">필수 질문(${missing.map((q) => qNumber(q, a, ev)).join(', ')}번)에 답하면 저장할 수 있어요.</div>`;

  // 내 기록
  const list = reviews().slice().sort((x, y) => String(y.savedAt).localeCompare(String(x.savedAt)));
  html += '<div class="label" style="margin-top:8px">내 기록 (이 기기에만 저장돼요)</div>';
  if (!list.length) html += '<div class="box muted">아직 저장한 후기가 없어요.</div>';
  for (const r of list) {
    const open = state.openReview === r.id;
    const f = r.forecast;
    html += `<div class="box">
        <button type="button" class="rec-head" data-review-toggle="${esc(r.id)}" aria-expanded="${open}">
          <div class="row"><span class="strong">${esc(r.eventName)}</span><span class="muted">${open ? '접기' : '펼치기'}</span></div>
          <div class="muted">${esc(r.eventDate || '')}</div>
          <div>${esc(recordLine(r))}</div>
        </button>`;
    if (open) {
      html += '<div class="rec-body">';
      if (f) {
        const feels = !f.minFeels ? '' : f.minFeels.kind === '체감'
          ? ` · 체감 최저 ${f.minFeels.value}°${f.minFeels.time ? ` (${f.minFeels.time})` : ''}`
          : ' (체감도 같아요)';
        html += `<div class="muted">마지막으로 본 예보${fmtUpdated(f.issuedAt) ? ` · ${esc(fmtUpdated(f.issuedAt))}` : ''}</div>
          <div>${esc(f.label)}</div>
          <div>${isNil(f.minTa) ? '최저 기온 정보 없음' : `최저 ${esc(f.minTa)}°${esc(feels)}`}</div>
          <div>${f.maxPop ? `강수확률 최대 ${esc(f.maxPop.value)}%` : '강수확률 정보 없음'}</div>
          <div>${f.precip ? `${esc(f.precip.kind)} ${esc(f.precip.detail)}` : '비·눈 없음'}</div>`;
      } else {
        html += '<div class="muted">예보 정보 없음</div>';
      }
      html += observedBlock(r);
      for (const q of QUESTIONS) {
        const t = answerText(q, r.answers);
        if (t) html += `<div class="rec-qa"><span class="muted">${esc(q.label)}</span><span>${esc(t)}</span></div>`;
      }
      html += `<div class="row" style="margin-top:6px">
          <button type="button" class="link" data-review-edit="${esc(r.eventId)}">고치기</button>
          ${state.confirmDelete === r.id
            ? `<span><span class="muted">이 후기를 삭제할까요? 되돌릴 수 없어요.</span> <button type="button" class="link" data-review-delete-yes="${esc(r.id)}">삭제</button> <button type="button" class="link" data-review-delete-no>취소</button></span>`
            : `<button type="button" class="link" data-review-delete="${esc(r.id)}">삭제</button>`}
        </div></div>`;
    }
    html += '</div>';
  }
  return html;
}

function saveReview() {
  const ev = reviewTarget();
  if (!ev) return;
  const d = draftFor(ev);
  if (missingRequired(d.answers, ev).length) return;
  // 숨겨진 질문의 답과 빈 답은 저장하지 않는다
  const answers = {};
  for (const q of visibleQuestions(d.answers, ev)) {
    const v = d.answers[q.id];
    if (q.type === 'multi' ? v && v.length : v) answers[q.id] = typeof v === 'string' ? v.trim() : v;
  }
  const review = {
    id: ev.id, // 행사당 후기 하나
    eventId: ev.id,
    eventName: ev.name,
    series: ev.series,
    eventDate: eventDateRange(ev),
    visitDate: ev.startDate === ev.endDate ? ev.startDate : answers.visitDate, // 관측 기온을 볼 날
    answers,
    forecast: store.get(fsumKey(ev)) || null, // 마지막으로 본 예보 요약. 없으면 '예보 기록 없음'
    observed: null, // 관측 기온 요약: 저장 직후 채우고, 아직 관측 전이면 나중에 화면을 열 때 채운다
    savedAt: new Date().toISOString(),
  };
  const list = reviews().filter((r) => r.id !== review.id);
  list.push(review);
  store.set('wk:reviews', list);
  d.editing = true;
  state.openReview = review.id;
  state.reviewMsg = `'${ev.name}' 후기를 저장했어요. 아래 내 기록에서 볼 수 있어요.`;
  observedTried.delete(review.id);
  fillObserved(review.id);
}

// ---------- 후기의 관측 기온 요약 ----------
// 대기 시간대: 도착 구간 시작 → 개장 시각(답이 있으면) 또는 야외 대기 구간 상한, 최대 OBSERVED_WINDOW.maxHours
const hhmm = (hours) => `${String(Math.floor(hours)).padStart(2, '0')}:${String(Math.round((hours % 1) * 60)).padStart(2, '0')}`;
function observedWindow(a) {
  if (!a.outdoorWait || a.outdoorWait === '야외에서는 서지 않았다') return null;
  const from = OBSERVED_WINDOW.arriveStart[a.arrive];
  if (!from) return null;
  const start = Number(from.slice(0, 2));
  const limit = start + OBSERVED_WINDOW.maxHours;
  let end, basis;
  if (a.openTime && a.openTime !== '모름' && a.openTime > from) {
    end = Math.min(Number(a.openTime.slice(0, 2)) + Number(a.openTime.slice(3, 5)) / 60, limit);
    basis = `${a.openTime} 개장까지`;
  } else {
    end = start + Math.min(Math.ceil(OBSERVED_WINDOW.outdoorUpperHours[a.outdoorWait] || 1), OBSERVED_WINDOW.maxHours);
    basis = `야외 대기 ${a.outdoorWait} 기준`;
  }
  const to = hhmm(end);
  return { from, to, label: `${from}~${to}`, basis, overnight: a.arrive === '새벽 6시 이전(전날 밤 포함)' };
}

async function buildObservedSummary(visitDate, a) {
  if (!visitDate) return { status: 'error', code: 'NO_VISIT_DATE', message: NO_VISIT_DATE_TEXT };
  const around = await getObservedAround(visitDate, { store });
  const m = around.main;
  if (!m.ok) {
    if (m.error?.code !== 'NOT_YET') console.warn('[웨잇킷] 실제 기온 오류', m.error?.code || '', m.error?.message || '');
    return { status: m.error?.code === 'NOT_YET' ? 'pending' : 'error', date: visitDate, station: m.station, message: m.error?.message || FAIL_TEXT.obs, code: m.error?.code };
  }
  const d = m.data;
  const month = Number(visitDate.slice(5, 7));
  const win = observedWindow(a);
  const out = {
    status: 'ok',
    v: OBSERVED_SUMMARY_VERSION,
    date: visitDate,
    station: d.station, // 대표 관측소(비교 계산은 이 값으로만)
    source: d.source,
    basis: '정시 관측',
    day: dayRange(d),
    noOutdoor: a.outdoorWait === '야외에서는 서지 않았다',
    window: win,
    minTa: null,
    minFeels: null,
    neighbors: {
      names: around.neighbors.filter((n) => n.ok).map((n) => n.data.station.name),
      dayMin: neighborRange(around.neighbors, (x) => dayRange(x)?.min ?? null),
      dayMax: neighborRange(around.neighbors, (x) => dayRange(x)?.max ?? null),
      windowMinTa: null,
    },
  };
  if (win) {
    out.minTa = minTaBetween(d, win.from, win.to);
    const feels = d.hourly.filter((h) => h.time >= win.from && h.time < win.to)
      .map((h) => ({ time: h.time, ...feelsLike(month, h.ta, h.ws, h.hm) }))
      .filter((f) => f.value !== null);
    const low = feels.length ? feels.reduce((x, y) => (y.value < x.value ? y : x)) : null;
    out.minFeels = low ? { value: low.value, kind: low.method === 'none' ? '기온' : '체감', time: low.time } : null;
    out.neighbors.windowMinTa = neighborRange(around.neighbors, (x) => minTaBetween(x, win.from, win.to));
  }
  return out;
}

// 관측 요약이 비었거나 아직 관측 전이면 채운다(화면을 열 때마다, 한 번 켤 때 후기마다 한 번만 시도)
const observedTried = new Set();
async function fillObserved(id) {
  if (observedTried.has(id)) return;
  observedTried.add(id);
  const r = reviews().find((x) => x.id === id);
  if (!r) return;
  const ev = EVENTS.find((e) => e.id === r.eventId);
  const visitDate = r.visitDate || (ev && ev.startDate === ev.endDate ? ev.startDate : r.answers?.visitDate);
  const summary = await buildObservedSummary(visitDate, r.answers || {});
  const list = reviews();
  const cur = list.find((x) => x.id === id);
  if (!cur) return;
  cur.visitDate = visitDate || null;
  cur.observed = summary;
  store.set('wk:reviews', list);
  render();
}
// 계산 방식(체감 공식 등)이 바뀌면 이 번호를 올린다 → 예전 번호로 저장된 요약은 다시 계산(관측값은 저장돼 있어 서버를 다시 부르지 않음)
// 2: 여름 체감은 기온 25° 이상에서만 적용
const OBSERVED_SUMMARY_VERSION = 2;
function fillPendingObserved() {
  for (const r of reviews()) {
    if (!r.observed || r.observed.status !== 'ok' || r.observed.v !== OBSERVED_SUMMARY_VERSION) fillObserved(r.id);
  }
}

const nRange = (rg) => (rg ? `${rg.min}° ~ ${rg.max}°` : null);
const NO_VISIT_DATE_TEXT = '다녀온 날 정보가 없어 실제 기온을 찾을 수 없어요. 후기에서 다녀온 날을 골라 주세요.';
// 실제 기온이 아직 없거나 못 받았을 때의 안내(HTML). 못 받음이면 ① + 다시 시도(그 후기만 다시 요청)
function obsProblemHtml(r) {
  const o = r.observed;
  if (!o) return '<div class="muted">실제 기온을 불러오는 중…</div>';
  if (o.status === 'pending') return `<div class="muted">${esc(o.message)}</div>`;
  if (o.code === 'NO_VISIT_DATE') return `<div class="muted">${esc(NO_VISIT_DATE_TEXT)}</div>`;
  return `<div>${esc(FAIL_TEXT.obs)}</div>${retryButton(`data-retry-obs="${esc(r.id)}"`)}`;
}
const dayRangeText = (o) => (o.day ? `하루 ${o.day.min}° ~ ${o.day.max}°` : null);
// 대기 중 기온 + 체감: "대기 중 0.9° (체감 -0.9°)" / 체감이 같으면 "(체감도 같아요)"
function waitTempText(o, prefix = '대기 중') {
  const t = `${prefix} ${o.minTa ?? '–'}°`;
  if (!o.minFeels) return t;
  return o.minFeels.kind === '체감' ? `${t} (체감 ${o.minFeels.value}°)` : `${t} (체감도 같아요)`;
}
function observedBlock(r) {
  const o = r.observed;
  let html = '<div class="label" style="margin-top:6px">그날 실제 기온</div>';
  // 관측소 이름·거리, 주변 관측소 범위, 정시 관측 기준, 계산한 시간대 설명은 화면에서 빼고 docs/출처-기록.md 에 기록
  if (!o || o.status !== 'ok') return html + obsProblemHtml(r);
  const day = dayRangeText(o);
  if (o.noOutdoor) {
    html += `<div>야외 대기 없음${day ? ` · ${esc(day)}` : ''}</div>`;
  } else if (o.window) {
    html += `<div>${esc(waitTempText(o, '대기 중 최저'))}${day ? ` · ${esc(day)}` : ''}</div>`;
  } else if (day) {
    html += `<div>${esc(day)}</div><div class="muted">도착 시각 답이 없어 대기 시간대 기온은 계산하지 않았어요.</div>`;
  } else {
    html += '<div>실제 기온 정보 없음</div>';
  }
  return html;
}

// ---------- 예보 요약 저장(후기에 함께 남길 '마지막으로 본 예보') ----------
const fsumKey = (ev) => `wk:fsum:${ev.id}`;
function saveForecastSnapshot(ev) {
  const ww = waitWeather(ev);
  if (!ww.ok) return;
  const d = state.forecast.data;
  // 대기 시간대 최저 기온(비교·내 기록 한 줄은 기온 대 기온). 중기예보는 하루 최저기온
  let minTa = null;
  if (d.type === 'mid') minTa = d.day.taMin;
  else {
    const t = waitRows(ev, d.hourly).rows.map((h) => h.tmp).filter((v) => v !== null);
    minTa = t.length ? Math.min(...t) : null;
  }
  store.set(fsumKey(ev), {
    label: ww.label,
    issuedAt: d.issuedAt,
    source: d.source,
    date: d.date,
    minTa,
    minFeels: ww.w.minFeels,
    maxPop: ww.w.maxPop,
    precip: ww.w.precip ? { kind: ww.w.precip.kind, detail: ww.w.precip.detail } : null,
  });
}

// ---------- 지난 후기 이어 주기 ----------
// 같은 series 의 이전 회차 후기(지금 고른 행사 자신의 후기는 제외)
function previousReviews(ev) {
  return seriesReviews(ev).filter((r) => r.eventId !== ev.id);
}
function seriesReviews(ev) {
  return reviews().filter((r) => r.series === ev.series).sort((x, y) => String(y.savedAt).localeCompare(String(x.savedAt)));
}
// ---------- 3번 '지난 기록 보기' 접는 카드 ----------
const NO_OUTDOOR = '야외에서는 서지 않았다';
const monthOf = (date) => (date ? `${Number(date.slice(5, 7))}월` : '');
// 접힌 줄의 "그날 ○°": 대기 시간대 최저 기온, 야외 대기가 없으면 하루 최저
// 접힌 줄의 "실제 ○°": 대기 시간대 최저 기온, 야외 대기가 없으면 하루 최저
function obsHeadline(o) {
  if (!o || o.status !== 'ok') return '실제 기온 정보 없음';
  if (o.window && o.minTa !== null) return `실제 ${o.minTa}°`;
  if (o.day) return `실제 하루 최저 ${o.day.min}°`;
  return '실제 기온 정보 없음';
}
// 지난 회차 한 줄: "{행사명} ({월}월) · 실제 {기온}° · {느낌}" — 느낌이 없으면 그 부분을 숨긴다
function pastSummary(r) {
  const a = r.answers || {};
  const feel = a.felt || (a.outdoorWait === NO_OUTDOOR ? '야외 대기 없음' : null);
  const month = monthOf(r.visitDate || r.observed?.date);
  return [`${r.eventName}${month ? ` (${month})` : ''}`, obsHeadline(r.observed), feel].filter(Boolean).join(' · ');
}
// 펼친 내용의 그날 실제 날씨 줄(관측소 이름·거리·주변 범위는 화면에서 빼고 docs/출처-기록.md 에 기록)
function obsLinesHtml(r) {
  const o = r.observed;
  if (!o || o.status !== 'ok') return obsProblemHtml(r);
  const day = dayRangeText(o);
  let line;
  if (o.noOutdoor) line = `야외 대기 없음${day ? ` · ${day}` : ''}`;
  else if (o.window) line = `${waitTempText(o)}${day ? ` · ${day}` : ''}`;
  else line = day || '실제 기온 정보 없음';
  return `<span>${esc(line)}</span>`;
}
function recordDetail(r) {
  const a = r.answers || {};
  const rows = [];
  const add = (label, value) => { if (value) rows.push(`<div class="rec-qa"><span class="muted">${esc(label)}</span><span>${esc(value)}</span></div>`); };
  rows.push(`<div class="rec-qa"><span class="muted">그날 실제 날씨</span>${obsLinesHtml(r)}</div>`);
  const openPart = /^\d{2}:\d{2}$/.test(a.openTime || '') ? `개장 ${a.openTime}` : a.openTime === '모름' ? '개장 시각 모름' : '';
  add('개장 · 도착', [openPart, a.arrive && `${a.arrive} 도착`].filter(Boolean).join(' · '));
  const outdoor = a.outdoorWait === NO_OUTDOOR ? '야외 대기 없음' : a.outdoorWait ? `야외 ${a.outdoorWait}${a.outdoorPlace ? ` (${a.outdoorPlace})` : ''}` : '';
  const indoor = a.indoorWait === '실내에서는 서지 않았다' ? '실내 대기 없음' : a.indoorWait ? `실내 ${a.indoorWait}` : '';
  add('대기', [outdoor, indoor].filter(Boolean).join(' · '));
  add('느낌', a.felt);
  add('아쉬웠던 것', (a.missed || []).join(', '));
  add('짐이 된 것', (a.burden || []).map(itemLabel).join(', '));
  add('다음엔', a.next);
  const info = INFO_FROM_REVIEW.filter((i) => a[i.question] && !i.skip.includes(a[i.question])).map((i) => `${i.label} ${a[i.question]}`);
  add('입장 방식 · 음료 반입', info.join(' · '));
  add('메모', a.memo);
  return rows.join('');
}

// 이번 예보 vs 지난 회차 실제 (비교 계산은 대표 관측소 값으로만)
function diffSentence(now, past) {
  const diff = Math.round((now - past) * 10) / 10;
  if (diff <= -3) return `지난 회차보다 ${Math.abs(diff)}° 추워요 → 한 겹 더 챙기세요`;
  if (diff >= 3) return `지난 회차보다 ${diff}° 따뜻해요`;
  return `지난 회차와 비슷해요 (${diff > 0 ? '+' : ''}${diff}°)`;
}
// 비교는 기온 대 기온으로 통일(예보·실제 모두 기온이 있다). 체감은 숫자만 참고로 아래에.
function compareBlock(ev, r) {
  const o = r.observed;
  const head = '<div class="label">이번 예보와 비교</div>';
  // 비교 결과(굵게) → 기준(작게) → 근거 줄들 / 비교할 수 없을 때: 작은 회색 글씨
  const out = (main, basis, ...notes) => `<div class="compare">${head}<div class="strong">${esc(main)}</div><div class="muted">${esc(basis)}</div>${notes.filter(Boolean).map((n) => `<div class="muted">${esc(n)}</div>`).join('')}</div>`;
  const cannot = (msg) => `<div class="compare">${head}<div class="muted">${esc(msg)}</div></div>`;
  // 실제 기온이 아직 없다는 안내는 위 '그날 실제 날씨'에 한 번만 나오므로 여기선 반복하지 않는다
  if (!o || o.status !== 'ok') return cannot('지난 회차 실제 기온이 없어 비교할 수 없어요.');
  const f = state.forecast;
  if (state.loading && !f) return cannot('예보를 불러오는 중…');
  if (!f?.data) {
    if (f?.error?.code === 'TOO_FAR') return cannot('D-10부터 비교할 수 있어요.');
    if (weatherProblem(f?.error).kind === 'notyet') return cannot('예보가 나오면 비교할 수 있어요.');
    return cannot('예보를 불러오지 못해 비교할 수 없어요.');
  }
  const d = f.data;
  const DAY_BASIS = '하루 최저 기온 기준';
  const pastDay = o.day?.min ?? null;
  const pastDayNote = `지난 회차 실제 ${pastDay}° (${fmtDate(o.date)} 하루 최저)`;
  // 중기예보: 하루 최저기온 vs 지난 회차 하루 최저 기온
  if (d.type === 'mid') {
    if (d.day.taMin === null || pastDay === null) return cannot('최저 기온 정보가 없어 비교할 수 없어요.');
    return out(diffSentence(d.day.taMin, pastDay), DAY_BASIS, `이번 예보 ${d.day.taMin}° (${fmtDate(d.date)} 하루 최저)`, pastDayNote);
  }
  // 단기예보: 하루 최저 기온(TMN, 없으면 시간별 예보 최저)
  const temps = d.hourly.map((h) => h.tmp).filter((v) => v !== null);
  const nowDay = d.daily.tmn ?? (temps.length ? Math.min(...temps) : null);
  const nowDayNote = `이번 예보 ${nowDay}° (${fmtDate(d.date)} 하루 최저)`;
  const dayCompare = (extra) => (nowDay === null || pastDay === null
    ? cannot('최저 기온 정보가 없어 비교할 수 없어요.')
    : out(diffSentence(nowDay, pastDay), DAY_BASIS, extra, nowDayNote, pastDayNote));
  if (o.noOutdoor) return dayCompare('지난 회차엔 야외 대기가 없어 하루 최저 기온끼리 비교해요.');
  if (!state.arrival) return dayCompare('도착 시각을 고르면 대기 시간대끼리 비교해요.');
  if (!o.window || o.minTa === null) return dayCompare('지난 회차 대기 시간대 기록이 없어 하루 최저 기온끼리 비교해요.');
  const ww = waitWeather(ev);
  if (!ww.ok) return dayCompare(ww.reason);
  const rows = waitRows(ev, d.hourly).rows.filter((h) => h.tmp !== null);
  if (!rows.length) return dayCompare('이번 대기 시간대 예보가 없어 하루 최저 기온끼리 비교해요.');
  const nowTa = Math.min(...rows.map((h) => h.tmp));
  // 체감: 둘 다 기온과 같으면 '체감도 같아요', 아니면 숫자(기온과 같은 쪽은 그 기온)
  const nf = ww.w.minFeels, pf = o.minFeels;
  const feelsLine = nf && pf && nf.kind !== '체감' && pf.kind !== '체감'
    ? '체감도 같아요'
    : `체감: 이번 ${nf ? `${nf.value}°` : '–'} · 지난 회차 ${pf ? `${pf.value}°` : '–'}`;
  return out(
    diffSentence(nowTa, o.minTa),
    '대기 시간대 최저 기온 기준',
    `이번 예보 ${nowTa}° (${ww.label})`,
    `지난 회차 실제 ${o.minTa}° (${fmtDate(o.date)} ${o.window.label})`,
    feelsLine,
  );
}

function pastRecordCard(ev) {
  const list = previousReviews(ev);
  if (!list.length) return '';
  const [latest, ...older] = list;
  const head = `${state.pastOpen ? '▾' : '▸'} 지난 회차 · ${pastSummary(latest)}`;
  let html = `<div class="box past-card">
      <button type="button" class="rec-head" data-past-toggle aria-expanded="${!!state.pastOpen}">${esc(head)}</button>`;
  if (state.pastOpen) {
    html += `<div class="rec-body">
        <div class="muted">내가 남긴 기록이에요. 공식 정보가 아니에요.</div>
        ${recordDetail(latest)}
        ${compareBlock(ev, latest)}`;
    if (older.length) {
      html += `<button type="button" class="link" data-past-more>${state.pastMore ? '접기' : `지난 회차 ${older.length}개 더 보기`}</button>`;
      if (state.pastMore) {
        for (const r of older) {
          html += `<div class="past-older"><div class="strong">${esc(pastSummary(r))}</div>${recordDetail(r)}</div>`;
        }
      }
    }
    html += '</div>';
  }
  return html + '</div>';
}
// '없어서 아쉬웠던 것' 보기 → 체크리스트 항목 이름 (연결표, 행사 종류별)
function missedToItems(label, kind) {
  const m = MISSED_TO_CHECKLIST[label];
  if (m === undefined) return [label];
  if (Array.isArray(m)) return m;
  return [...(m.all || []), ...(m[kind] || [])];
}

// ---------- 그리기 ----------
const pagesEl = document.getElementById('pages');
const pageEls = [...pagesEl.querySelectorAll('.page')];

function render() {
  const cur = currentEvent();
  if (cur) saveForecastSnapshot(cur);
  const html = { 1: page1(), 2: page2(), 3: page3(), 4: page4(), 5: page5() };
  for (const el of pageEls) {
    const top = el.scrollTop;
    el.innerHTML = html[el.dataset.page];
    el.scrollTop = top;
  }
}

// ---------- 화면 이동 (하단 내비 + 스와이프) ----------
const navButtons = [...document.querySelectorAll('#nav button')];
function goTo(n, smooth = true) {
  pagesEl.scrollTo({ left: (n - 1) * pagesEl.clientWidth, behavior: smooth ? 'smooth' : 'instant' });
  markActive(n);
}
function markActive(n) {
  navButtons.forEach((b) => b.classList.toggle('is-active', Number(b.dataset.go) === n));
}
function currentPage() {
  return Math.round(pagesEl.scrollLeft / pagesEl.clientWidth) + 1;
}
pagesEl.addEventListener('scroll', () => markActive(currentPage()), { passive: true });
window.addEventListener('resize', () => goTo(currentPage(), false));

document.addEventListener('click', (e) => {
  const go = e.target.closest('[data-go]');
  if (go) return goTo(Number(go.dataset.go));
  const evBtn = e.target.closest('[data-event]');
  if (evBtn) {
    if (evBtn.dataset.event !== state.eventId) {
      state.eventId = evBtn.dataset.event;
      state.arrival = state.date = null;
      state.notice = null;
      state.forecast = state.air = null;
      store.set('wk:eventId', state.eventId);
      store.set('wk:arrival', null);
      store.set('wk:date', null);
      loadWeather();
    }
    goTo(3);
    return;
  }
  // 4번 '지난 행사' → 5번 후기 쓰기
  const rv = e.target.closest('[data-review-event]');
  if (rv) {
    state.reviewEventId = rv.dataset.reviewEvent;
    state.draft = null;
    state.reviewMsg = null;
    render();
    document.querySelector('[data-page="5"]').scrollTop = 0;
    goTo(5);
    return;
  }
  // 5번: 보기 고르기
  const ans = e.target.closest('[data-answer]');
  if (ans) {
    const ev = reviewTarget();
    const d = draftFor(ev);
    const q = QUESTIONS.find((x) => x.id === ans.dataset.answer);
    const v = decodeURIComponent(ans.dataset.value);
    if (q.type === 'single' || q.type === 'time') { // time 질문의 '모름' 버튼도 하나 고르기처럼
      d.answers[q.id] = d.answers[q.id] === v ? undefined : v; // 한 번 더 누르면 선택 해제
    } else {
      let arr = d.answers[q.id] || [];
      if (arr.includes(v)) arr = arr.filter((x) => x !== v);
      else if (q.exclusive === v) arr = [v]; // '아쉬웠던 물건 없음'은 다른 선택을 푼다
      else arr = arr.filter((x) => x !== q.exclusive).concat(v);
      d.answers[q.id] = arr;
    }
    state.reviewMsg = null;
    render();
    return;
  }
  if (e.target.closest('[data-review-save]')) { saveReview(); render(); return; }
  // ① 못 불러옴 → 다시 시도: 날씨·미세먼지는 처음 열 때와 같은 요청을 한 번 더, 실제 기온은 그 후기만 한 번 더
  if (e.target.closest('[data-retry="weather"]')) { loadWeather(); return; }
  const ro = e.target.closest('[data-retry-obs]');
  if (ro) {
    const id = ro.dataset.retryObs;
    const list = reviews();
    const cur = list.find((x) => x.id === id);
    if (cur) { cur.observed = null; store.set('wk:reviews', list); } // '불러오는 중…'으로 바꾼 뒤 다시 요청
    observedTried.delete(id);
    render();
    fillObserved(id);
    return;
  }
  // 3번 '지난 기록 보기' 펼치기 / 이전 기록 더 보기
  if (e.target.closest('[data-past-toggle]')) { state.pastOpen = !state.pastOpen; render(); return; }
  if (e.target.closest('[data-past-more]')) { state.pastMore = !state.pastMore; render(); return; }
  const tg = e.target.closest('[data-review-toggle]');
  if (tg) { state.openReview = state.openReview === tg.dataset.reviewToggle ? null : tg.dataset.reviewToggle; state.confirmDelete = null; render(); return; }
  const ed = e.target.closest('[data-review-edit]');
  if (ed) {
    state.reviewEventId = ed.dataset.reviewEdit;
    state.draft = null;
    state.reviewMsg = null;
    render();
    document.querySelector('[data-page="5"]').scrollTop = 0;
    return;
  }
  const del = e.target.closest('[data-review-delete]');
  if (del) { state.confirmDelete = del.dataset.reviewDelete; render(); return; }
  const delYes = e.target.closest('[data-review-delete-yes]');
  if (delYes) {
    const id = delYes.dataset.reviewDeleteYes;
    store.set('wk:reviews', reviews().filter((r) => r.id !== id));
    if (state.draft?.eventId === id) state.draft = null;
    state.confirmDelete = state.openReview = null;
    state.reviewMsg = '후기를 삭제했어요.';
    render();
    return;
  }
  if (e.target.closest('[data-review-delete-no]')) { state.confirmDelete = null; render(); return; }

  // 체크리스트: 직접 추가한 항목 삭제
  const rm = e.target.closest('[data-remove]');
  const cur = currentEvent();
  if (rm && cur) {
    const text = decodeURIComponent(rm.dataset.remove);
    const data = checkData(cur);
    data.custom = data.custom.filter((t) => t !== text);
    delete data.checked[text];
    saveCheckData(cur, data);
    render();
  }
});
// 체크리스트: 직접 추가
document.addEventListener('submit', (e) => {
  if (e.target.dataset?.form !== 'custom') return;
  e.preventDefault();
  const ev = currentEvent();
  // 주의: form.elements.item 은 브라우저 기본 함수라서 이름으로 찾지 않고 id 로 찾는다
  const input = e.target.querySelector('#custom-item');
  const text = (input?.value || '').trim();
  if (!ev || !text) { input?.focus(); return; }
  const data = checkData(ev);
  if (!data.custom.includes(text)) data.custom.push(text);
  saveCheckData(ev, data);
  render();
  // 다시 그린 뒤 입력 칸에 커서를 돌려놓아 연달아 추가할 수 있게
  document.getElementById('custom-item')?.focus();
});
document.addEventListener('change', (e) => {
  const ev = currentEvent();
  if (e.target.dataset?.check && ev) {
    // 체크리스트: 체크하면 행사별로 저장
    const text = decodeURIComponent(e.target.dataset.check);
    const data = checkData(ev);
    if (e.target.checked) data.checked[text] = true; else delete data.checked[text];
    saveCheckData(ev, data);
    render();
  } else if (e.target.id === 'arrival') {
    state.arrival = e.target.value || null;
    store.set('wk:arrival', state.arrival);
    render();
  } else if (e.target.id === 'event-date') {
    state.date = e.target.value || null;
    store.set('wk:date', state.date);
    state.forecast = state.air = null;
    loadWeather();
  } else if (e.target.id === 'open-time' && ev) {
    store.set(openKey(ev), e.target.value || '');
    render();
  } else if (e.target.id === 'review-target') {
    state.reviewEventId = e.target.value;
    state.draft = null;
    state.reviewMsg = null;
    render();
  }
});
// 5번: 한 줄 메모는 입력할 때마다 답에 넣는다(다시 그리지 않아 커서·저장 버튼 클릭이 끊기지 않음)
// 포스터 이미지를 불러오지 못하면 같은 크기의 회색 칸으로 바꾼다(이미지 오류는 위로 전달되지 않아 캡처 단계에서 받음)
document.addEventListener('error', (e) => {
  const img = e.target;
  if (!(img instanceof HTMLImageElement) || !img.dataset.posterId) return;
  const ev = EVENTS.find((x) => x.id === img.dataset.posterId);
  posterBroken.add(img.dataset.posterId);
  console.info('[웨잇킷] 포스터 이미지 불러오기 실패', img.dataset.posterId, img.src);
  if (ev) img.outerHTML = posterFallback(ev);
}, true);
document.addEventListener('input', (e) => {
  const ev = reviewTarget();
  if (!ev) return;
  if (e.target.id === 'review-memo') {
    draftFor(ev).answers.memo = e.target.value;
  } else if (e.target.dataset?.timeAnswer) {
    // 개장 시각 입력: 값을 넣으면 '모름' 선택은 풀린다(다시 그리지 않고 버튼 표시만 바꿈)
    const id = e.target.dataset.timeAnswer;
    draftFor(ev).answers[id] = e.target.value || undefined;
    const unknownBtn = e.target.parentElement?.querySelector(`[data-answer="${id}"]`);
    if (unknownBtn && e.target.value) { unknownBtn.classList.remove('on'); unknownBtn.setAttribute('aria-pressed', 'false'); }
  }
});

// ---------- 시작: 3번 화면 ----------
dropExpiredSelection();
render();
requestAnimationFrame(() => goTo(START_PAGE, false));
loadWeather();
fillPendingObserved(); // 아직 관측 전이었던 후기의 관측 기온을 채운다
