// 웨잇킷 화면 코드 — 브라우저는 /api/... 만 부르고, 인증키는 전혀 다루지 않는다.
import { EVENTS } from '../data/events.js';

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
  forecast: null, // { data, stale, error }
  air: null,
  loading: false,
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
// 날씨를 볼 날짜: 행사 기간 중이면 오늘, 아니면 시작일
function weatherDate(ev) {
  const t = todayKst();
  return t >= ev.startDate && t <= ev.endDate ? t : ev.startDate;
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
function failBox(title, error) {
  return `<div class="box"><div class="label">${esc(title)}</div><div class="strong">확인 불가</div><div class="muted">이유: ${esc(error?.message || '알 수 없는 오류')}${error?.code ? ` (코드 ${esc(error.code)})` : ''}</div></div>`;
}
function staleNote(result, issued) {
  if (!result?.stale) return '';
  return `<div class="muted">최신 값을 불러오지 못해 마지막으로 받은 값을 보여 줘요${issued ? ` (${esc(issued)} 발표)` : ''}. 이유: ${esc(result.error?.message || '')}</div>`;
}
function pickEventBox() {
  return `<div class="box">행사를 아직 고르지 않았어요.</div>
    <button type="button" class="btn" data-go="4">행사 선택하러 가기</button>`;
}
function eventBox(ev) {
  return `<div class="box">
    <div class="row"><span class="strong">${esc(ev.name)}</span><span>${esc(dDay(ev.startDate))}</span></div>
    <div>${esc(eventDateRange(ev))}</div>
    <div class="muted">${esc(ev.venue)} · 개장 ${esc(ev.openTime || '미정')}</div>
  </div>`;
}
function hoursFrom(hourly, arrival) {
  return hourly.filter((h) => h.time >= arrival).slice(0, HOURS_TO_SHOW);
}
function arrivalBox(hourly) {
  const opts = hourly.map((h) => `<option value="${esc(h.time)}"${h.time === state.arrival ? ' selected' : ''}>${esc(h.time)}</option>`).join('');
  return `<label class="box" style="display:block">
      <div class="label">도착 예정 시각</div>
      <select id="arrival" style="margin-top:4px">
        <option value=""${state.arrival ? '' : ' selected'}>선택하세요</option>${opts}
      </select>
    </label>`;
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

// ---------- 3번: 메인 ----------
function page3() {
  const ev = currentEvent();
  let html = '<h1 class="page-title">메인</h1>';
  if (!ev) return html + pickEventBox();
  html += eventBox(ev);
  if (state.loading && !state.forecast) return html + '<div class="box">날씨를 불러오는 중…</div>';

  const r = state.forecast;
  if (!r?.data) return html + failBox('날씨', r?.error);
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
        <div class="muted">${esc(d.source)} · ${esc(d.issuedAt)} 발표</div>
        ${staleNote(r, d.issuedAt)}
      </div>
      <div class="box">D-3부터 시간별 날씨 제공</div>`;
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
      <div class="muted">${esc(ref?.time || '')} 기준</div>
      <div>최고 ${esc(orNone(d.daily.tmx, '°C'))} / 최저 ${esc(orNone(d.daily.tmn, '°C'))}</div>
      <div>${rain ? `${esc(rain.label)} (${esc(rain.detail)})` : '비·눈 없음'}</div>
      <div>최대 강수확률 ${pops.length ? `${Math.max(...pops)}%` : '없음'}</div>
      <div>최대 시간당 강수량 ${topPcp ? esc(pcpText(topPcp)) : '강수없음'}</div>
      <div class="muted">${esc(d.source)} · ${esc(d.issuedAt)} 발표</div>
      ${staleNote(r, d.issuedAt)}
    </div>`;
  html += arrivalBox(d.hourly);

  if (state.arrival) {
    const rows = hoursFrom(d.hourly, state.arrival);
    html += `<div class="box">
        <div class="label">${esc(state.arrival)}부터 1시간 간격</div>
        <div class="table cols-5">
          <div class="tr th"><span>시각</span><span>기온</span><span>하늘</span><span>강수</span><span>강수량</span></div>
          ${rows.map((h) => `<div class="tr"><span>${esc(h.time)}</span><span>${esc(orNone(h.tmp, '°'))}</span><span>${esc(h.weather || '없음')}</span><span>${esc(orNone(h.pop, '%'))}</span><span>${esc(pcpText(h.pcp))}</span></div>`).join('')}
        </div>
        ${shortageNote(rows)}
        <div class="muted">강도: 기상청 시간당 강수량 기준 3mm 미만 약함 · 3~15mm 보통 · 15~30mm 강함 · 30mm 이상 매우 강함</div>
      </div>`;
  }
  return html;
}

// ---------- 2번: 기타 날씨 ----------
function page2() {
  const ev = currentEvent();
  let html = '<h1 class="page-title">기타 날씨</h1>';
  if (!ev) return html + pickEventBox();
  html += `<div class="box"><div class="strong">${esc(ev.name)}</div><div class="muted">${esc(fmtDate(weatherDate(ev)))}${state.arrival ? ` · 도착 ${esc(state.arrival)}` : ''}</div></div>`;
  if (state.loading && !state.forecast) return html + '<div class="box">날씨를 불러오는 중…</div>';

  const r = state.forecast;
  if (!r?.data) html += failBox('습도·풍속·체감온도', r?.error);
  else if (r.data.type === 'mid') html += '<div class="box">습도·풍속·체감온도는 D-3부터 시간별로 제공</div>';
  else if (!state.arrival) html += '<div class="box">메인 화면에서 도착 예정 시각을 고르면 시간별 습도·풍속·체감온도를 보여 줘요.</div>';
  else {
    const d = r.data;
    const rows = hoursFrom(d.hourly, state.arrival);
    const methods = [...new Set(rows.map((h) => h.feels.method))];
    html += `<div class="box">
        <div class="label">${esc(state.arrival)}부터 1시간 간격</div>
        <div class="table cols-4">
          <div class="tr th"><span>시각</span><span>습도</span><span>풍속</span><span>체감온도</span></div>
          ${rows.map((h) => `<div class="tr"><span>${esc(h.time)}</span><span>${esc(orNone(h.reh, '%'))}</span><span>${esc(orNone(h.wsd, 'm/s'))}</span><span>${esc(orNone(h.feels.value, '°C'))}${h.feels.method === 'none' ? '*' : ''}</span></div>`).join('')}
        </div>
        ${shortageNote(rows)}
        <div class="muted">체감온도: 기상청 ${methods.includes('summer') ? '여름철 공식(기온+습도)' : '겨울철 공식(기온+풍속)'}으로 계산</div>
        ${methods.includes('none') ? `<div class="muted">* ${esc(rows.find((h) => h.feels.method === 'none').feels.note)}</div>` : ''}
        <div class="muted">${esc(d.source)} · ${esc(d.issuedAt)} 발표</div>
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
        <div class="muted">기준: 에어코리아 대기질 예보, ${esc(x.region)} 권역 하루 등급${issued ? ` · ${esc(issued)}` : ''}</div>
        ${f.stale ? `<div class="muted">최신 값을 불러오지 못해 마지막으로 받은 값이에요. 이유: ${esc(f.error?.message || '')}</div>` : ''}
      </div>`;
  }
  const c = air?.current;
  if (!c?.data) html += failBox('미세먼지 현재 측정값', c?.error);
  else {
    const x = c.data;
    const v = (p, unit) => (p.value === null ? '측정값 없음' : `${p.value}${unit}${p.grade ? ` (${p.grade})` : ''}`);
    html += `<div class="box">
        <div class="label">미세먼지 현재 측정값 · ${esc(x.station)} 측정소</div>
        <div>PM10 <b>${esc(v(x.pm10, '㎍/㎥'))}</b></div>
        <div>PM2.5 <b>${esc(v(x.pm25, '㎍/㎥'))}</b></div>
        <div class="muted">기준: ${esc(x.dataTime)} 1시간 측정값(지금 값이며 행사 날짜 예보가 아니에요). 등급 PM10 좋음 0~30 · 보통 31~80 · 나쁨 81~150 · 매우나쁨 151 이상 / PM2.5 좋음 0~15 · 보통 16~35 · 나쁨 36~75 · 매우나쁨 76 이상</div>
        ${c.stale ? `<div class="muted">최신 값을 불러오지 못해 마지막으로 받은 값이에요. 이유: ${esc(c.error?.message || '')}</div>` : ''}
      </div>`;
  }
  return html;
}

// ---------- 4번: 행사 선택 ----------
function page4() {
  let html = '<h1 class="page-title">행사 선택</h1>';
  if (!EVENTS.length) return html + '<div class="box">등록된 행사가 없어요.</div>';
  for (const ev of EVENTS) {
    const sel = ev.id === state.eventId;
    html += `<button type="button" class="btn${sel ? ' is-selected' : ''}" data-event="${esc(ev.id)}">
        <div class="row"><span class="strong">${esc(ev.name)}</span><span>${esc(dDay(ev.startDate))}</span></div>
        <div>${esc(eventDateRange(ev))}</div>
        <div class="muted">${esc(ev.venue)} · 개장 ${esc(ev.openTime || '미정')} · 주최 ${esc(ev.host || '미정')}</div>
        ${sel ? '<div class="muted">선택됨</div>' : ''}
      </button>`;
  }
  return html;
}

// ---------- 1번, 5번 ----------
const ready = (n) => `<h1 class="page-title">${n}</h1><div class="box">준비 중</div>`;

// ---------- 그리기 ----------
const pagesEl = document.getElementById('pages');
const pageEls = [...pagesEl.querySelectorAll('.page')];

function render() {
  const html = { 1: ready(1), 2: page2(), 3: page3(), 4: page4(), 5: ready(5) };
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
      state.arrival = null;
      state.forecast = state.air = null;
      store.set('wk:eventId', state.eventId);
      store.set('wk:arrival', null);
      loadWeather();
    }
    goTo(3);
  }
});
document.addEventListener('change', (e) => {
  if (e.target.id === 'arrival') {
    state.arrival = e.target.value || null;
    store.set('wk:arrival', state.arrival);
    render();
  }
});

// ---------- 시작: 3번 화면 ----------
render();
requestAnimationFrame(() => goTo(START_PAGE, false));
loadWeather();
