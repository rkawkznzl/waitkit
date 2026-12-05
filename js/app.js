// 웨잇킷 화면 코드 — 브라우저는 /api/... 만 부르고, 인증키는 전혀 다루지 않는다.
import { EVENTS } from '../data/events.js';
import { QUESTIONS, MISSED_TO_CHECKLIST, INFO_FROM_REVIEW, OBSERVED_WINDOW } from '../data/review.js';
import { feelsLike } from './feels.js';
import { getObservedAround, neighborRange, minTaBetween, dayRange } from './observed.js';
import {
  GROUP_TITLES, WEATHER_HOURS_WITHOUT_OPEN, WEATHER_RULES, WAIT_RULES, KIND_LABELS, KIND_ITEMS, COMMON_ITEMS,
  ITEM_NOTES, LEAVE_RULES, ITEM_LEVELS, COMMON_WHY,
} from '../data/checklist.js';

const HOURS_TO_SHOW = 6; // 도착 시각부터 1시간 간격으로 보여 줄 시간 수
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
    state.notice = `저장했던 '${ev.name}'은(는) 끝난 행사라 선택을 풀었어요. 4번 화면 '지난 행사'에서 볼 수 있어요.`;
    clearSelection();
  }
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const orNone = (v, unit = '') => (v === null || v === undefined ? '없음' : `${v}${unit}`);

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
// 화면에 보여 줄 오류 문장: 개발용 코드(TOO_FAR 등)는 화면에 쓰지 않고 브라우저 콘솔에만 남긴다
const FRIENDLY_ERRORS = {
  TOO_FAR: 'D-10부터 큰 흐름, D-3부터 시간대별 날씨를 볼 수 있어요.',
};
function friendlyError(error) {
  if (error?.code) console.info('[웨잇킷] 오류 코드', error.code, error.message || '');
  return FRIENDLY_ERRORS[error?.code] || error?.message || '알 수 없는 오류';
}
function failBox(title, error) {
  // 아직 예보 범위 밖인 것은 '오류'가 아니므로 '확인 불가' 대신 안내만
  if (FRIENDLY_ERRORS[error?.code]) return `<div class="box"><div class="label">${esc(title)}</div><div>${esc(friendlyError(error))}</div></div>`;
  return `<div class="box"><div class="label">${esc(title)}</div><div class="strong">확인 불가</div><div class="muted">이유: ${esc(friendlyError(error))}</div></div>`;
}
// 화면에는 출처(기관 이름)를 쓰지 않고 '언제 값인지'만 작게: "11/30 02시 업데이트"
// 출처·기준 설명은 docs/출처-기록.md 에 정리
function fmtHour(s) { // "2026-11-30 02:00" 또는 "2026-11-29 17시 발표" → "11/30 02시"
  const m = String(s || '').match(/^\d{4}-(\d{2})-(\d{2}) (\d{2})/);
  return m ? `${Number(m[1])}/${Number(m[2])} ${m[3]}시` : '';
}
const fmtUpdated = (s) => (fmtHour(s) ? `${fmtHour(s)} 업데이트` : '');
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
function staleNote(result, issued) {
  if (!result?.stale) return '';
  return `<div class="muted">최신 값을 불러오지 못해 마지막으로 받은 값을 보여 줘요${fmtUpdated(issued) ? ` (${esc(fmtUpdated(issued))})` : ''}. 이유: ${esc(result.error?.message || '')}</div>`;
}
function pickEventBox() {
  return `<div class="box">행사를 아직 고르지 않았어요.</div>
    <button type="button" class="btn" data-go="4">행사 선택하러 가기</button>`;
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
function hoursFrom(hourly, arrival) {
  return hourly.filter((h) => h.time >= arrival).slice(0, HOURS_TO_SHOW);
}
// 도착 시각: 단기예보면 그날 예보가 있는 시각, 아니면 00~23시
function arrivalBox(times) {
  const opts = times.map((t) => `<option value="${esc(t)}"${t === state.arrival ? ' selected' : ''}>${esc(t)}</option>`).join('');
  return `<label class="box" style="display:block">
      <div class="label">도착 예정 시각</div>
      <select id="arrival" style="margin-top:4px">
        <option value=""${state.arrival ? '' : ' selected'}>선택하세요</option>${opts}
      </select>
    </label>`;
}
const ALL_HOURS = Array.from({ length: 24 }, (_, i) => `${String(i).padStart(2, '0')}:00`);
// 개장 시각 입력(비워 두는 게 기본) + 대기 시간
function openBox(ev) {
  const open = openInput(ev) || '';
  const wait = waitMinutes(ev);
  let line;
  if (!open) line = '개장 시각을 입력하면 대기 시간을 계산해요.';
  else if (!state.arrival) line = '도착 예정 시각을 고르면 대기 시간을 계산해요.';
  else line = `대기 시간 ${fmtWait(wait)} (${state.arrival} 도착 → ${open} 개장)`;
  return `<label class="box" style="display:block">
      <div class="label">개장 시각(알고 있다면)</div>
      <input type="time" id="open-time" value="${esc(open)}" style="margin-top:4px">
      <div class="muted" style="margin-top:4px">${esc(line)}</div>
      ${pastOpenHint(ev) ? `<div class="muted">${esc(pastOpenHint(ev))}</div>` : ''}
    </label>`;
}
// 지난 후기에 개장 시각이 있으면 힌트만(값은 자동으로 채우지 않음)
function pastOpenHint(ev) {
  const r = previousReviews(ev).find((x) => /^\d{2}:\d{2}$/.test(x.answers?.openTime || ''));
  return r ? `지난 회차는 ${r.answers.openTime} 개장(후기 · ${r.eventName})` : '';
}
function shortageNote(rows) {
  return rows.length < HOURS_TO_SHOW ? `<div class="muted">그날 예보는 ${esc(rows.at(-1)?.time || '')}까지라 ${rows.length}시간만 보여 줘요.</div>` : '';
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
// 이어지는 같은 종류의 시간을 묶는다 → { label: '비 있음', detail: '13:00~17:00' }
function precipSummary(hourly) {
  const wet = hourly.filter((h) => precipOf(h));
  if (!wet.length) return null;
  const groups = [];
  for (const h of wet) {
    const last = groups.at(-1);
    const hr = Number(h.time.slice(0, 2));
    const kind = precipOf(h);
    if (last && hr === last.end + 1 && kind === last.kind) last.end = hr; else groups.push({ start: hr, end: hr, kind });
  }
  const p = (n) => `${String(n).padStart(2, '0')}:00`;
  const span = (g) => (g.start === g.end ? p(g.start) : `${p(g.start)}~${p(g.end)}`);
  const kinds = [...new Set(groups.map((g) => g.kind))];
  if (kinds.length === 1 && kinds[0] !== '비/눈') return { label: `${kinds[0]} 있음`, detail: groups.map(span).join(', ') };
  // 비와 눈이 섞이면 제목은 '비·눈 있음', 시간별 종류는 괄호 안에
  return { label: '비·눈 있음', detail: groups.map((g) => `${span(g)} ${g.kind}`).join(', ') };
}
// 가장 많은 시간의 강수량(원본 글자 그대로). 비교에는 서버가 준 내부 순위(order)만 쓴다
function maxPcp(hourly) {
  const wet = hourly.map((h) => h.pcp).filter((p) => p && (p.wet ?? p.mm > 0));
  if (!wet.length) return null;
  return wet.reduce((a, b) => ((b.order ?? b.mm ?? 0) > (a.order ?? a.mm ?? 0) ? b : a));
}

// ---------- 대기 시간대 날씨 요약 (메인 '비 있음'·우산/우비 한 줄·체크리스트가 함께 쓴다) ----------
// 대기 시간대 = 도착 ~ 개장(개장 시각이 있을 때), 없으면 도착부터 WEATHER_HOURS_WITHOUT_OPEN 시간
function waitRows(ev, hourly) {
  const open = openInput(ev);
  const wait = waitMinutes(ev);
  if (open && wait > 0) {
    return { rows: hourly.filter((h) => h.time >= state.arrival && h.time < open), label: `${state.arrival}~${open} 대기` };
  }
  if (open && wait === 0) {
    return { rows: hourly.filter((h) => h.time >= state.arrival).slice(0, 1), label: `${state.arrival} 도착(개장 후)` };
  }
  return {
    rows: hourly.filter((h) => h.time >= state.arrival).slice(0, WEATHER_HOURS_WITHOUT_OPEN),
    label: `${state.arrival}부터 ${WEATHER_HOURS_WITHOUT_OPEN}시간(개장 시각 없음)`,
  };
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
  if (state.loading && !r) return { ok: false, reason: '날씨를 불러오는 중이에요.' };
  if (!r?.data) {
    if (FRIENDLY_ERRORS[r?.error?.code]) return { ok: false, reason: friendlyError(r.error) };
    return { ok: false, reason: `날씨를 불러오지 못했어요. 이유: ${friendlyError(r?.error)}` };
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
      label: '하루 전체(중기예보라 시간별 값 없음)',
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

  if (!state.arrival) return { ok: false, code: 'NO_ARRIVAL', reason: '메인 화면에서 도착 예정 시각을 고르면 대기 시간대 날씨로 판단해요.' };
  const { rows, label } = waitRows(ev, d.hourly);
  if (!rows.length) return { ok: false, reason: `${label} 예보 값이 없어요.` };

  const feels = rows.filter((h) => h.feels?.value !== null && h.feels?.value !== undefined)
    .map((h) => ({ value: h.feels.value, time: h.time, kind: h.feels.method === 'none' ? '기온' : '체감' }));
  const pops = rows.filter((h) => h.pop !== null);
  const topPop = pops.length ? pops.reduce((a, b) => (b.pop > a.pop ? b : a)) : null;
  const ps = precipSummary(rows);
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
      maxPop: topPop ? { value: topPop.pop, time: topPop.time } : null,
      precip: ps ? { kind: precipKindText(ps.label), detail: ps.detail, hours: rows.filter((h) => precipOf(h)).length } : null,
      snow: rows.some((h) => ['눈', '비/눈'].includes(precipOf(h))),
      maxPcp: top ? { text: top.text, intensity: top.intensity, mm: top.order ?? top.mm ?? 0, time: topRow?.time } : null,
      dust,
    },
  };
}

// 메인: 대기 시간대 비·눈 + 우산/우비 한 줄
function rainBox(ev) {
  const ww = waitWeather(ev);
  if (!ww.ok) {
    // 메인에서는 도착 시각 칸이 바로 위에 있으므로 '위에서'
    const reason = ww.code === 'NO_ARRIVAL' ? '위에서 도착 예정 시각을 고르면 대기 시간대 날씨로 판단해요.' : ww.reason;
    return `<div class="box"><div class="label">대기 시간대 비·우산</div><div class="muted">${esc(reason)}</div></div>`;
  }
  const w = ww.w;
  const coat = WEATHER_RULES.find((r) => r.items.includes('우비'));
  const umb = WEATHER_RULES.find((r) => r.items.includes('우산'));
  let gear;
  if (coat?.when(w)) gear = `우비 필요 — ${coat.why(w)}`;
  else if (umb?.when(w)) gear = `우산 필요 — ${umb.why(w)}`;
  else gear = `우산·우비 필요 없음 — 강수확률 최대 ${w.maxPop ? `${w.maxPop.value}%` : '없음'}, 비·눈 없음`;
  return `<div class="box">
      <div class="label">대기 시간대 비·우산 · ${esc(ww.label)}</div>
      <div>${w.precip ? `${esc(w.precip.kind)} 있음 (${esc(w.precip.detail)})` : '비·눈 없음'}</div>
      <div class="strong">${esc(gear)}</div>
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
  if (!ww.ok) gw.reason = ww.reason;
  else {
    for (const rule of WEATHER_RULES) if (rule.when(ww.w)) for (const item of rule.items) add(gw, item, rule.why(ww.w));
    const upd = fmtUpdated(state.forecast?.data?.issuedAt);
    gw.note = `판단 시간대: ${ww.label}${upd ? ` · ${upd}` : ''}${state.forecast?.stale ? ' · 마지막으로 받은 예보' : ''}`;
    if (!gw.items.length) gw.reason = '날씨 때문에 더 챙길 것은 없어요.';
  }

  // 2) 대기 시간 때문에
  const gt = group('wait');
  const wait = waitMinutes(ev);
  if (!openInput(ev)) gt.reason = '개장 시각을 입력하면 계산해요.';
  else if (!state.arrival) gt.reason = '도착 예정 시각을 고르면 계산해요.';
  else {
    for (const rule of WAIT_RULES) if (wait >= rule.minHours * 60) for (const item of rule.items) add(gt, item, `대기 ${fmtWait(wait)}`);
    if (!gt.items.length) gt.reason = `대기 ${fmtWait(wait)} — 더 챙길 것은 없어요.`;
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
        add(gh, item, `${r.eventName} 후기: '${label}' 아쉬웠음`);
        entry(item).fromHistory = true;
      }
    }
  }
  // '괜히 챙겨서 짐이 된 것'에 해당하는 항목엔 작은 표시(지우지는 않음)
  const burden = new Set(past.flatMap((r) => r.answers?.burden || []).map((t) => levelOf(t).key));
  if (!gh.items.length) gh.reason = past.length ? '지난 후기에 아쉬웠던 것이 없어요.' : '같은 시리즈의 지난 후기가 없어요.';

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
function page3Body() {
  const ev = currentEvent();
  let html = '<h1 class="page-title">메인</h1>';
  if (state.notice) html += `<div class="box muted">${esc(state.notice)}</div>`;
  if (!ev) return html + pickEventBox();
  html += eventBox(ev) + dateBox(ev);
  if (state.loading && !state.forecast) return html + '<div class="box">날씨를 불러오는 중…</div>';

  const r = state.forecast;
  // 날씨를 못 불러와도 도착·개장 시각은 고를 수 있게 둔다(체크리스트 대기 시간 계산용)
  if (!r?.data) return html + failBox('날씨', r?.error) + arrivalBox(ALL_HOURS) + openBox(ev);
  const d = r.data;

  if (d.type === 'mid') {
    const x = d.day;
    const pop = x.rnSt !== null ? `${x.rnSt}%` : `오전 ${orNone(x.rnStAm, '%')} · 오후 ${orNone(x.rnStPm, '%')}`;
    const wf = x.wf ?? (x.wfAm || x.wfPm ? `오전 ${x.wfAm ?? '없음'} · 오후 ${x.wfPm ?? '없음'}` : '없음');
    return html + `<div class="box">
        <div class="label">${esc(fmtDate(d.date))} 하루 날씨</div>
        <div class="strong">최저 ${esc(orNone(x.taMin, '°C'))} / 최고 ${esc(orNone(x.taMax, '°C'))}</div>
        <div>강수확률 ${esc(pop)}</div>
        <div>하늘 ${esc(wf)}</div>
        ${updatedLine(d.issuedAt)}
        ${staleNote(r, d.issuedAt)}
      </div>
      <div class="box">D-3부터 시간별 날씨 제공</div>
      ${rainBox(ev)}${arrivalBox(ALL_HOURS)}${openBox(ev)}`;
  }

  // 단기예보: 하루 요약
  const refTime = state.arrival || ev.openTime || '12:00';
  const ref = d.hourly.find((h) => h.time === refTime) || d.hourly.find((h) => h.time >= refTime) || d.hourly[0];
  const pops = d.hourly.map((h) => h.pop).filter((v) => v !== null);
  const topPcp = maxPcp(d.hourly);
  const rain = precipSummary(d.hourly);
  html += `<div class="box">
      <div class="label">${esc(fmtDate(d.date))} 날씨 요약</div>
      <div class="strong">${esc(orNone(ref?.tmp, '°C'))} · ${esc(ref?.weather || '없음')}</div>
      <div class="muted">${esc(ref?.time || '')}</div>
      <div>최고 ${esc(orNone(d.daily.tmx, '°C'))} / 최저 ${esc(orNone(d.daily.tmn, '°C'))}</div>
      <div>하루 ${rain ? `${esc(rain.label)} (${esc(rain.detail)})` : '비·눈 없음'}</div>
      <div>하루 최대 강수확률 ${pops.length ? `${Math.max(...pops)}%` : '없음'}</div>
      <div>하루 최대 시간당 강수량 ${topPcp ? esc(pcpText(topPcp)) : '강수없음'}</div>
      ${updatedLine(d.issuedAt)}
      ${staleNote(r, d.issuedAt)}
    </div>`;
  html += arrivalBox(d.hourly.map((h) => h.time)) + openBox(ev) + rainBox(ev);

  if (state.arrival) {
    const rows = hoursFrom(d.hourly, state.arrival);
    html += `<div class="box">
        <div class="label">${esc(state.arrival)}부터 1시간 간격</div>
        <div class="table cols-5">
          <div class="tr th"><span>시각</span><span>기온</span><span>하늘</span><span>강수</span><span>강수량</span></div>
          ${rows.map((h) => `<div class="tr"><span>${esc(h.time)}</span><span>${esc(orNone(h.tmp, '°'))}</span><span>${esc(h.weather || '없음')}</span><span>${esc(orNone(h.pop, '%'))}</span><span>${esc(pcpText(h.pcp))}</span></div>`).join('')}
        </div>
        ${shortageNote(rows)}
      </div>`;
  }
  return html;
}

// ---------- 2번: 기타 날씨 ----------
function page2() {
  const ev = currentEvent();
  let html = '<h1 class="page-title">기타 날씨</h1>';
  if (!ev) return html + pickEventBox();
  html += `<div class="box"><div class="strong">${esc(ev.name)}${testTag(ev)}</div><div class="muted">${esc(fmtDate(weatherDate(ev)))}${state.arrival ? ` · 도착 ${esc(state.arrival)}` : ''}</div></div>`;
  if (state.loading && !state.forecast) return html + '<div class="box">날씨를 불러오는 중…</div>';

  const r = state.forecast;
  if (!r?.data) html += failBox('습도·풍속·체감온도', r?.error);
  else if (r.data.type === 'mid') html += '<div class="box">습도·풍속·체감온도는 D-3부터 시간별로 제공</div>';
  else if (!state.arrival) html += '<div class="box">메인 화면에서 도착 예정 시각을 고르면 시간별 습도·풍속·체감온도를 보여 줘요.</div>';
  else {
    const d = r.data;
    const rows = hoursFrom(d.hourly, state.arrival);
    const sameAsTemp = rows.find((h) => h.feels.method === 'none'); // 체감 계산 조건 밖 → 기온과 같음
    html += `<div class="box">
        <div class="label">${esc(state.arrival)}부터 1시간 간격</div>
        <div class="table cols-4">
          <div class="tr th"><span>시각</span><span>습도</span><span>풍속</span><span>체감온도</span></div>
          ${rows.map((h) => `<div class="tr"><span>${esc(h.time)}</span><span>${esc(orNone(h.reh, '%'))}</span><span>${esc(orNone(h.wsd, 'm/s'))}</span><span>${esc(orNone(h.feels.value, '°C'))}${h.feels.method === 'none' ? '*' : ''}</span></div>`).join('')}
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
  if (!f?.data) html += failBox('미세먼지 하루 예보', f?.error);
  else {
    const x = f.data;
    const g = (p) => (p.grade ? esc(p.grade) : `예보 없음`);
    const issued = x.pm10.issuedAt || x.pm25.issuedAt;
    const reason = [x.pm10, x.pm25].find((p) => !p.grade)?.reason;
    html += `<div class="box">
        <div class="label">미세먼지 하루 예보 · ${esc(fmtDate(weatherDate(ev)))}</div>
        <div>PM10 <b>${g(x.pm10)}</b> · PM2.5 <b>${g(x.pm25)}</b></div>
        ${reason ? `<div class="muted">${esc(reason)}</div>` : ''}
        ${updatedLine(issued)}
        ${f.stale ? `<div class="muted">최신 값을 불러오지 못해 마지막으로 받은 값이에요. 이유: ${esc(f.error?.message || '')}</div>` : ''}
      </div>`;
  }
  const c = air?.current;
  if (!c?.data) html += failBox('지금 미세먼지', c?.error);
  else {
    const x = c.data;
    const v = (p, unit) => (p.value === null ? '측정값 없음' : `${p.value}${unit}${p.grade ? ` (${p.grade})` : ''}`);
    const measured = String(x.dataTime || '').match(/^\d{4}-(\d{2})-(\d{2}) (\d{2}:\d{2})/);
    html += `<div class="box">
        <div class="label">지금 미세먼지</div>
        <div>PM10 <b>${esc(v(x.pm10, '㎍/㎥'))}</b></div>
        <div>PM2.5 <b>${esc(v(x.pm25, '㎍/㎥'))}</b></div>
        <div class="muted">${measured ? `${Number(measured[1])}/${Number(measured[2])} ${measured[3]} 측정 · ` : ''}행사 날 예보가 아닌 지금 값이에요</div>
        ${c.stale ? `<div class="muted">최신 값을 불러오지 못해 마지막으로 받은 값이에요. 이유: ${esc(c.error?.message || '')}</div>` : ''}
      </div>`;
  }
  return html;
}

// ---------- 4번: 행사 선택 ----------
function page4() {
  let html = '<h1 class="page-title">행사 선택</h1>';
  if (!EVENTS.length) return html + '<div class="box">등록된 행사가 없어요.</div>';
  const info = (ev) => `
        ${posterThumb(ev)}
        <div class="ev-body">
        <div class="row"><span class="strong">${esc(ev.name)}${testTag(ev)}${reviews().some((r) => r.eventId === ev.id) ? ' <span class="badge">내 기록 있음</span>' : ''}</span><span>${esc(dLabel(ev))}</span></div>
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
    html += '<div class="label">지난 행사 (누르면 후기 쓰기)</div>';
    for (const ev of past) {
      const done = reviews().some((r) => r.eventId === ev.id);
      html += `<button type="button" class="btn" data-review-event="${esc(ev.id)}">${card(ev, `<div class="muted">${done ? '후기 있음 · 눌러서 보기·고치기' : '후기 쓰기'}</div>`)}</button>`;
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
      <div class="muted">${esc(fmtDate(weatherDate(ev)))} · 도착 ${esc(state.arrival || '미정')} · 개장 ${esc(open || '미정')}</div>
    </div>`;
  const row = (i, removable) => `<div class="check">
      <input type="checkbox" id="c-${esc(encodeURIComponent(i.text))}" data-check="${esc(encodeURIComponent(i.text))}"${checked[i.text] ? ' checked' : ''}>
      <label for="c-${esc(encodeURIComponent(i.text))}"><span>${esc(i.text)}</span>${i.why ? `<span class="muted why">${esc(i.why)}</span>` : ''}${i.burden ? '<span class="muted why">지난번엔 짐이 됐어요</span>' : ''}</label>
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
    html += `<div class="box">
        <div class="label">${esc(g.title)}</div>
        ${g.items.map((i) => row(i, false)).join('')}
        ${g.reason ? `<div class="muted">${esc(g.reason)}</div>` : ''}
        ${g.note ? `<div class="muted">${esc(g.note)}</div>` : ''}
      </div>`;
  }
  return html;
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
// 보기 글자(날짜는 보기 좋게)
const optionLabel = (q, v) => (q.optionsFrom === 'eventDays' ? fmtDate(v) : v);
// 내 기록 한 줄: "예보 기온 2° · 관측 기온 0.9° · 느낌: 조금 추웠다" — 없는 값은 '기록 없음'
// 한 줄은 비교와 같이 기온 대 기온. 체감은 펼쳤을 때만 보여 준다.
function forecastShort(f) {
  if (!f) return '예보 기록 없음';
  if (f.minTa === null || f.minTa === undefined) return '예보 기온 기록 없음'; // 예전에 저장된 요약엔 기온이 없을 수 있음
  return `예보 기온 ${f.minTa}°`;
}
function observedShort(o) {
  if (!o || o.status !== 'ok') return '관측 기록 없음';
  if (o.window && o.minTa !== null) return `관측 기온 ${o.minTa}°`;
  if (o.day) return `관측 하루 최저 기온 ${o.day.min}°`;
  return '관측 기록 없음';
}
function recordLine(r) {
  const a = r.answers || {};
  const feel = a.felt || (a.outdoorWait === '야외에서는 서지 않았다' ? '야외 대기 없음' : '기록 없음');
  return `${forecastShort(r.forecast)} · ${observedShort(r.observed)} · 느낌: ${feel}`;
}
function answerText(q, a) {
  const v = a[q.id];
  if (q.type === 'multi') return v && v.length ? v.join(', ') : null;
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
      <div class="label">어떤 행사의 후기인가요?</div>
      <select id="review-target" style="margin-top:4px">
        ${reviewTargets().map((e) => `<option value="${esc(e.id)}"${e.id === ev.id ? ' selected' : ''}>${esc(e.name)}${e.test ? ' (테스트)' : ''} · ${esc(eventDateRange(e))}</option>`).join('')}
      </select>
      ${d.editing ? '<div class="muted" style="margin-top:4px">이미 쓴 후기가 있어요. 고친 뒤 다시 저장하면 바뀌어요.</div>' : ''}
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
        html += `<div class="muted">마지막으로 본 예보${fmtHour(f.issuedAt) ? ` · ${esc(fmtHour(f.issuedAt))}` : ''}</div>
          <div>${esc(f.label)}</div>
          <div>최저 기온 ${f.minTa !== null && f.minTa !== undefined ? `${esc(f.minTa)}°` : '기록 없음'}${f.minFeels ? (f.minFeels.kind === '체감' ? ` · 체감 최저 ${esc(f.minFeels.value)}°${f.minFeels.time ? `(${esc(f.minFeels.time)})` : ''}` : ' · 체감은 계산 조건 밖') : ''}</div>
          <div>최대 강수확률 ${f.maxPop ? `${esc(f.maxPop.value)}%` : '값 없음'}</div>
          <div>${f.precip ? `${esc(f.precip.kind)} ${esc(f.precip.detail)}` : '비·눈 없음'}</div>`;
      } else {
        html += '<div class="muted">예보 기록 없음</div>';
      }
      html += observedBlock(r);
      for (const q of QUESTIONS) {
        const t = answerText(q, r.answers);
        if (t) html += `<div class="rec-qa"><span class="muted">${esc(q.label)}</span><span>${esc(t)}</span></div>`;
      }
      html += `<div class="row" style="margin-top:6px">
          <button type="button" class="link" data-review-edit="${esc(r.eventId)}">고치기</button>
          ${state.confirmDelete === r.id
            ? `<span><span class="muted">정말 지울까요?</span> <button type="button" class="link" data-review-delete-yes="${esc(r.id)}">지우기</button> <button type="button" class="link" data-review-delete-no>취소</button></span>`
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
  if (!visitDate) return { status: 'error', message: '다녀온 날 정보가 없어요. 후기를 고쳐서 다녀온 날을 골라 주세요.' };
  const around = await getObservedAround(visitDate, { store });
  const m = around.main;
  if (!m.ok) {
    return { status: m.error?.code === 'NOT_YET' ? 'pending' : 'error', date: visitDate, station: m.station, message: m.error?.message || '관측 기록을 불러오지 못했어요.', code: m.error?.code };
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
function observedBlock(r) {
  const o = r.observed;
  let html = '<div class="label" style="margin-top:6px">관측 기록</div>';
  if (!o) return `${html}<div class="muted">관측 기록을 불러오는 중이에요.</div>`;
  // 관측소 이름·거리, 주변 관측소 범위, 정시 관측 기준, 계산한 시간대 설명은 화면에서 빼고 docs/출처-기록.md 에 기록
  if (o.status !== 'ok') return `${html}<div class="muted">${esc(o.message)}</div>`;
  const day = o.day ? `하루 ${o.day.min}~${o.day.max}°` : '하루 기온 기록 없음';
  if (o.noOutdoor) {
    html += `<div>야외 대기 없음 · ${esc(day)}</div>`;
  } else if (o.window) {
    html += `<div>${esc(fmtDate(o.date))} ${esc(o.window.label)} 기온 최저 ${o.minTa ?? '기록 없음'}°${esc(feelsPart(o.minFeels).replace('체감 ', '체감 최저 '))} · ${esc(day)}</div>`;
  } else {
    html += `<div>${esc(day)}</div><div class="muted">도착 시각 답이 없어 대기 시간대는 계산하지 않았어요.</div>`;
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
function obsHeadline(o) {
  if (!o || o.status !== 'ok') return '그날 기온 기록 없음';
  if (o.window && o.minTa !== null) return `그날 ${o.minTa}°`;
  if (o.day) return `그날 하루 최저 ${o.day.min}°`;
  return '그날 기온 기록 없음';
}
// 체감 표시: 체감 계산 조건 밖이면(=기온 그대로) 같은 숫자를 두 번 쓰지 않는다
const feelsPart = (f) => (!f ? '' : f.kind === '체감' ? `, 체감 ${f.value}°` : ', 체감은 기온과 같아요');
// 펼친 내용의 그날 날씨 줄(관측소 이름·거리·주변 범위는 화면에서 빼고 docs/출처-기록.md 에 기록)
function obsLines(o) {
  if (!o) return ['관측 기록을 불러오는 중이에요.'];
  if (o.status !== 'ok') return [o.message].filter(Boolean);
  const day = o.day ? `하루 ${o.day.min}~${o.day.max}°` : '하루 기온 기록 없음';
  const lines = [];
  if (o.noOutdoor) lines.push(`야외 대기 없음 · ${day}`);
  else if (o.window) {
    lines.push(`${o.window.label} 기온 ${o.minTa ?? '기록 없음'}°${feelsPart(o.minFeels)} · ${day}`);
  } else lines.push(day);
  return lines;
}
function recordDetail(r) {
  const a = r.answers || {};
  const rows = [];
  const add = (label, value) => { if (value) rows.push(`<div class="rec-qa"><span class="muted">${esc(label)}</span><span>${esc(value)}</span></div>`); };
  rows.push(`<div class="rec-qa"><span class="muted">그날 날씨 (관측)</span>${obsLines(r.observed).map((l, i) => `<span class="${i ? 'muted' : ''}">${esc(l)}</span>`).join('')}</div>`);
  const openPart = /^\d{2}:\d{2}$/.test(a.openTime || '') ? `${a.openTime} 개장(후기)` : a.openTime === '모름' ? '개장 시각 모름(후기)' : '';
  add('개장 · 도착', [openPart, a.arrive && `${a.arrive} 도착`].filter(Boolean).join(' · '));
  const outdoor = a.outdoorWait === NO_OUTDOOR ? '야외 대기 없음' : a.outdoorWait ? `야외 ${a.outdoorWait}${a.outdoorPlace ? `(${a.outdoorPlace})` : ''}` : '';
  const indoor = a.indoorWait === '실내에서는 서지 않았다' ? '실내 대기 없음' : a.indoorWait ? `실내 ${a.indoorWait}` : '';
  add('대기', [outdoor, indoor].filter(Boolean).join(' · '));
  add('느낌', a.felt);
  add('아쉬웠던 것', (a.missed || []).join(', '));
  add('짐이 된 것', (a.burden || []).join(', '));
  add('다음엔', a.next);
  const info = INFO_FROM_REVIEW.filter((i) => a[i.question] && !i.skip.includes(a[i.question])).map((i) => `${i.label} ${a[i.question]}`);
  add('입장 방식 · 음료 반입 (후기)', info.join(' · '));
  add('메모', a.memo);
  return rows.join('');
}

// 이번 예보 vs 지난번 관측 (비교 계산은 대표 관측소 값으로만)
function diffSentence(prefix, now, past) {
  const diff = Math.round((now - past) * 10) / 10;
  if (diff <= -3) return `${prefix}지난번보다 ${Math.abs(diff)}° 더 추워요 → 한 겹 더 챙기세요`;
  if (diff >= 3) return `${prefix}지난번보다 ${diff}° 따뜻해요`;
  return `${prefix}지난번과 비슷해요 (${diff > 0 ? '+' : ''}${diff}°)`;
}
// 비교는 기온 대 기온으로 통일(예보·관측 모두 기온이 있다). 체감은 숫자만 참고로 옆에.
function compareBlock(ev, r) {
  const o = r.observed;
  const head = '<div class="label">이번 예보와 비교</div>';
  // 비교 결과: 굵게 / 비교할 수 없을 때: 작은 회색 글씨
  const out = (main, ...notes) => `<div class="compare">${head}<div class="strong">${esc(main)}</div>${notes.filter(Boolean).map((n) => `<div class="muted">${esc(n)}</div>`).join('')}</div>`;
  const cannot = (msg) => `<div class="compare">${head}<div class="muted">${esc(msg)}</div></div>`;
  // 관측 전 안내("관측 기록은 ○/○ 오전 10시 이후 채워져요")는 위 '그날 날씨'에 한 번만 나오므로 여기선 반복하지 않는다
  if (!o || o.status !== 'ok') return cannot('지난번 관측 기록이 없어 비교할 수 없어요.');
  const f = state.forecast;
  if (state.loading && !f) return cannot('이번 예보를 불러오는 중이에요.');
  if (!f?.data) {
    if (f?.error?.code === 'TOO_FAR') return cannot('이번 예보는 D-10부터 비교할 수 있어요.');
    return cannot('이번 예보를 불러오지 못해 비교할 수 없어요.');
  }
  const d = f.data;
  const pastDay = o.day?.min ?? null;
  const pastDayNote = `지난번 실제: ${fmtDate(o.date)} 하루 최저 기온 ${pastDay}°`;
  // 중기예보: 하루 최저기온 vs 지난번 하루 최저 기온
  if (d.type === 'mid') {
    if (d.day.taMin === null || pastDay === null) return cannot('하루 최저 기온 값이 없어 비교할 수 없어요.');
    return out(diffSentence('하루 최저 기온 기준 ', d.day.taMin, pastDay), `이번 예보: ${fmtDate(d.date)} 최저 기온 ${d.day.taMin}°`, pastDayNote);
  }
  // 단기예보: 하루 최저 기온(TMN, 없으면 시간별 예보 최저)
  const temps = d.hourly.map((h) => h.tmp).filter((v) => v !== null);
  const nowDay = d.daily.tmn ?? (temps.length ? Math.min(...temps) : null);
  const nowDayNote = `이번 예보: ${fmtDate(d.date)} 하루 최저 기온 ${nowDay}°`;
  const dayCompare = (...extra) => (nowDay === null || pastDay === null
    ? cannot('하루 최저 기온 값이 없어 비교할 수 없어요.')
    : out(diffSentence('하루 최저 기온 기준 ', nowDay, pastDay), ...extra, nowDayNote, pastDayNote));
  if (o.noOutdoor) return dayCompare('지난번은 야외 대기가 없어 하루 최저 기온으로만 비교해요.');
  if (!state.arrival) return dayCompare('도착 시각을 고르면 대기 시간대로 더 정확히 비교해요.');
  if (!o.window || o.minTa === null) return dayCompare('지난번 대기 시간대 기록이 없어 하루 최저 기온으로 비교해요.');
  const ww = waitWeather(ev);
  if (!ww.ok) return dayCompare(ww.reason);
  const rows = waitRows(ev, d.hourly).rows.filter((h) => h.tmp !== null);
  if (!rows.length) return dayCompare('이번 대기 시간대 기온 값이 없어 하루 최저 기온으로 비교해요.');
  const nowTa = Math.min(...rows.map((h) => h.tmp));
  const feelsRef = (f) => (!f ? '없음' : f.kind === '체감' ? `${f.value}°` : '기온과 같음');
  return out(
    diffSentence('대기 시간대 최저 기온 기준 ', nowTa, o.minTa),
    `이번 예보: ${ww.label} 최저 기온 ${nowTa}°`,
    `지난번 실제: ${fmtDate(o.date)} ${o.window.label} 최저 기온 ${o.minTa}°`,
    `참고 체감: 이번 ${feelsRef(ww.w.minFeels)} · 지난번 ${feelsRef(o.minFeels)}`,
  );
}

function pastRecordCard(ev) {
  const list = previousReviews(ev);
  if (!list.length) return '';
  const [latest, ...older] = list;
  const a = latest.answers || {};
  const feel = a.felt || (a.outdoorWait === NO_OUTDOOR ? '야외 대기 없음' : '느낌 기록 없음');
  const head = `${state.pastOpen ? '▾' : '▸'} 지난 기록 보기 · ${latest.eventName} (${monthOf(latest.visitDate || latest.observed?.date)}) · ${obsHeadline(latest.observed)} · ${feel}`;
  let html = `<div class="box past-card">
      <button type="button" class="rec-head" data-past-toggle aria-expanded="${!!state.pastOpen}">${esc(head)}</button>`;
  if (state.pastOpen) {
    html += `<div class="rec-body">
        <div class="muted">내 후기 기록이에요(공식 행사 정보가 아니에요).</div>
        ${recordDetail(latest)}
        ${compareBlock(ev, latest)}`;
    if (older.length) {
      html += `<button type="button" class="link" data-past-more>${state.pastMore ? '이전 기록 접기' : `이전 기록 ${older.length}개 더 보기`}</button>`;
      if (state.pastMore) {
        for (const r of older) {
          html += `<div class="past-older"><div class="strong">${esc(r.eventName)} (${esc(monthOf(r.visitDate || r.observed?.date))}) · ${esc(obsHeadline(r.observed))} · ${esc(r.answers?.felt || '')}</div>${recordDetail(r)}</div>`;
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
    state.reviewMsg = '후기를 지웠어요.';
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
