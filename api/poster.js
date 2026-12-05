// GET /api/poster?id=행사id → { found: true, imageUrl } | { found: false, reason }
// 킨텍스 행사 목록(공개 HTML)을 그 행사의 기간으로 한 번 검색해서, 이름이 맞는 칸 하나의 포스터 주소를 돌려준다.
// - 이미지는 내려받지 않는다. 주소만 돌려주고 화면이 킨텍스 주소를 그대로 보여 준다.
// - 하나로 정해지지 않으면(0개·2개 이상) 짐작하지 않고 찾지 못함.
// - 요청 예절: 이름표 waitkit-poster/1.0, 최대 5초, 실패해도 다시 시도하지 않음.
// - 캐시: 찾음·못 찾음은 하루(같은 행사는 하루 동안 킨텍스에 다시 묻지 않음), 접속 실패·시간 초과는 캐시하지 않음.
// - reason 은 개발용(화면에 보여 주지 않음).
import { EVENTS } from '../data/events.js';

const ORIGIN = 'https://www.kintex.com';
const UA = 'waitkit-poster/1.0';
const TIMEOUT_MS = 5000;
const DAY = 'public, max-age=86400, s-maxage=86400';

function send(res, data, cache) {
  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', cache);
  res.end(JSON.stringify(data));
}

const decode = (s) => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ');
// 비교용: 대소문자·띄어쓰기·기호 무시
const norm = (s) => decode(String(s)).normalize('NFKC').toLowerCase().replace(/[\s:_\-·.,!?'"()[\]{}<>/\\|~`@#$%^&*+=]+/g, '');
// 우리 이름(또는 kintexKeyword) → 비교할 단어들. 순서는 상관없이 '모두 들어 있는가'로 본다
const tokens = (s) => decode(String(s)).normalize('NFKC').toLowerCase().split(/[\s:_\-·.,!?'"()[\]{}<>/\\|~`@#$%^&*+=]+/).filter(Boolean);

// 킨텍스 목록 HTML → 행사 칸들. 한 칸은 <div class="grid-frame-cell …"> (요청문-6b 시험에서 확인)
const CELL = '<div class="grid-frame-cell';
export function parseCells(html) {
  const cells = [];
  let i = html.indexOf(CELL);
  while (i >= 0) {
    const next = html.indexOf(CELL, i + CELL.length);
    const block = html.slice(i, next >= 0 ? next : html.length);
    const name = block.match(/<div class="item-subject">([\s\S]*?)<\/div>/)?.[1];
    const img = block.match(/imageView\.do\?atchmnflNo=(\d+)(?:&amp;|&)fileseq=(\d+)/);
    const period = decode(block.replace(/<[^>]+>/g, ' ')).match(/(\d{4})\.(\d{2})\.(\d{2})\s*~\s*(\d{4})\.(\d{2})\.(\d{2})/);
    cells.push({
      name: name ? decode(name.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim() : null,
      start: period ? `${period[1]}-${period[2]}-${period[3]}` : null,
      end: period ? `${period[4]}-${period[5]}-${period[6]}` : null,
      imageUrl: img ? `${ORIGIN}/imageView.do?atchmnflNo=${img[1]}&fileseq=${img[2]}` : null,
    });
    i = next;
  }
  return cells;
}

export function pickCell(ev, cells) {
  const overlap = cells.filter((c) => c.start && c.end && c.start <= ev.endDate && c.end >= ev.startDate);
  const want = tokens(ev.kintexKeyword || ev.name).map(norm).filter(Boolean);
  const matched = overlap.filter((c) => c.name && want.every((t) => norm(c.name).includes(t)));
  return { overlap, matched, want };
}

export default async function handler(req, res) {
  const id = new URL(req.url, 'http://localhost').searchParams.get('id');
  const ev = EVENTS.find((e) => e.id === id);
  if (!ev) return send(res, { found: false, reason: 'unknown-id' }, 'no-store');
  if (ev.test) return send(res, { found: false, reason: 'test-event' }, DAY);

  const qs = new URLSearchParams({
    pageIndex: '1', pageUnit: '9', searchType: '11,23,12,D,',
    searchStartDt: ev.startDate, searchEndDt: ev.endDate, searchCheck: '6',
  });
  const url = `${ORIGIN}/web/ko/event/list.do?${qs}`;
  let html;
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'text/html' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!r.ok) return send(res, { found: false, reason: `kintex-http-${r.status}`, retryable: true }, 'no-store');
    html = await r.text();
  } catch (e) {
    const why = e?.name === 'TimeoutError' ? 'kintex-timeout' : `kintex-fetch-failed:${e?.cause?.code || e?.message || e}`;
    return send(res, { found: false, reason: why, retryable: true }, 'no-store');
  }

  const cells = parseCells(html);
  if (!cells.length) return send(res, { found: false, reason: 'no-cells(목록 칸을 못 찾음 — 결과 없음 또는 사이트 구조 변경)' }, DAY);
  const { overlap, matched, want } = pickCell(ev, cells);
  if (matched.length !== 1) {
    const names = overlap.map((c) => c.name).join(' | ');
    const more = cells.length >= 9 ? ' · 첫 쪽이 가득 참(다음 쪽에 있을 수 있음)' : '';
    return send(res, { found: false, reason: `${matched.length ? 'ambiguous' : 'no-match'}: 찾는 단어 [${want.join(', ')}] · 기간 겹치는 칸 ${overlap.length}개 [${names}]${more}` }, DAY);
  }
  if (!matched[0].imageUrl) return send(res, { found: false, reason: `no-image: ${matched[0].name}` }, DAY);
  return send(res, { found: true, imageUrl: matched[0].imageUrl, kintexName: matched[0].name }, DAY);
}
