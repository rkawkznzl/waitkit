// 킨텍스 포스터 자동 수집 시험 (요청문-6b) — 앱 코드와 무관한 1회용 시험 스크립트
// 실행: node test/poster-test.js <임시 폴더>
//
// 지키는 것
// - Node 기본 fetch 만 사용(새 패키지 없음), API 키 없음
// - 킨텍스에 차례로 한 번씩만 요청: robots.txt 1번 → 목록 페이지 1번 → 포스터 주소 1번(응답 머리말만 보고 끊음)
// - 실패해도 다시 요청하지 않는다. 막히면 우회하지 않고 멈춘다.
// - 목록 HTML 은 임시 폴더에만 저장(다시 분석할 때 재요청하지 않으려고). 이미지는 저장하지 않는다.
// - 이름표(User-Agent)는 시험 도구임을 드러내고, 브라우저인 척하지 않는다.
import fs from 'node:fs';
import path from 'node:path';

const TARGET_NAME = 'Anime X Game Festival 2026';
const ORIGIN = 'https://www.kintex.com';
const LIST_PATH = '/web/ko/event/list.do';
const UA = 'waitkit-poster-test/0.1 (one-off test, no repeat requests)';
const TIMEOUT_MS = 20000;

const dir = process.argv[2];
if (!dir) { console.error('사용법: node test/poster-test.js <임시 폴더>'); process.exit(1); }
fs.mkdirSync(dir, { recursive: true });
const file = (name) => path.join(dir, name);
const log = (...a) => console.log(...a);
const stop = (why) => { log(`\n■ 멈춤: ${why}`); saveState(); process.exit(2); };

// 이미 한 요청은 기록해 두고 다시 보내지 않는다
const statePath = file('state.json');
const state = fs.existsSync(statePath) ? JSON.parse(fs.readFileSync(statePath, 'utf8')) : { requests: [] };
function saveState() { fs.writeFileSync(statePath, JSON.stringify(state, null, 2)); }
async function requestOnce(key, url, { headersOnly = false } = {}) {
  if (state[key]) { log(`  (${key}: 이미 요청한 적 있음 → 다시 보내지 않고 저장된 결과 사용)`); return state[key]; }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  const at = new Date().toISOString();
  let res;
  try {
    res = await fetch(url, { headers: { 'User-Agent': UA, Accept: headersOnly ? 'image/*,*/*;q=0.5' : 'text/html,*/*;q=0.5' }, redirect: 'follow', signal: ctrl.signal });
  } catch (e) {
    clearTimeout(timer);
    state[key] = { url, at, ok: false, error: e?.name === 'AbortError' ? `${TIMEOUT_MS / 1000}초 안에 응답 없음` : String(e?.cause?.code || e?.message || e) };
    state.requests.push({ key, url, at }); saveState();
    return state[key];
  }
  const info = {
    url, at, ok: res.ok, status: res.status, finalUrl: res.url,
    contentType: res.headers.get('content-type'), contentLength: res.headers.get('content-length'),
  };
  if (headersOnly) {
    ctrl.abort(); // 본문(이미지)은 받지 않고 바로 끊는다
  } else {
    info.body = await res.text();
  }
  clearTimeout(timer);
  state[key] = { ...info, body: undefined };
  state.requests.push({ key, url, at });
  saveState();
  return info;
}

const decode = (s) => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ');
const norm = (s) => decode(s).replace(/<[^>]+>/g, ' ').replace(/\s+/g, '').toLowerCase();
const t0 = Date.now();

// ---------------------------------------------------------------- 0) robots.txt
log('■ 0단계: robots.txt 확인');
const robots = await requestOnce('robots', `${ORIGIN}/robots.txt`);
if (!robots.ok && robots.status !== 404) {
  stop(`robots.txt 를 읽지 못했어요 (${robots.status ?? robots.error}). 허용 여부를 모르는 채로 진행하지 않아요.`);
}
if (robots.body) fs.writeFileSync(file('robots.txt'), robots.body);
const robotsText = robots.status === 404 ? ''
  : (robots.body ?? (fs.existsSync(file('robots.txt')) ? fs.readFileSync(file('robots.txt'), 'utf8') : ''));
// User-agent: * 묶음의 Disallow 규칙만 본다(우리 이름표 전용 규칙이 있으면 그것도)
function disallowedFor(text, p) {
  const groups = []; let cur = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim(); if (!line) continue;
    const [k, ...rest] = line.split(':'); const v = rest.join(':').trim(); const key = k.trim().toLowerCase();
    if (key === 'user-agent') { if (!cur || cur.rules.length) { cur = { agents: [], rules: [] }; groups.push(cur); } cur.agents.push(v.toLowerCase()); }
    else if (cur && (key === 'disallow' || key === 'allow')) cur.rules.push({ type: key, path: v });
  }
  const mine = groups.filter((g) => g.agents.some((a) => a !== '*' && UA.toLowerCase().includes(a)));
  const use = mine.length ? mine : groups.filter((g) => g.agents.includes('*'));
  const hits = use.flatMap((g) => g.rules).filter((r) => r.path && p.startsWith(r.path.replace(/\*.*$/, '')));
  if (!hits.length) return { blocked: false, rules: [] };
  const longest = hits.reduce((a, b) => (b.path.length > a.path.length ? b : a));
  return { blocked: longest.type === 'disallow', rules: hits };
}
log(`  상태: ${robots.status ?? robots.error}`);
for (const p of [LIST_PATH, '/imageView.do']) {
  const d = disallowedFor(robotsText, p);
  log(`  ${p} → ${d.blocked ? '수집 금지' : '금지 규칙 없음'}${d.rules.length ? ` (${d.rules.map((r) => `${r.type}: ${r.path}`).join(', ')})` : ''}`);
  if (d.blocked) stop(`robots.txt 가 ${p} 수집을 막고 있어요.`);
}

// ---------------------------------------------------------------- 1) 목록 페이지
log('\n■ 1단계: 목록 페이지 1번 읽기');
const htmlPath = file('list.html');
let html;
if (fs.existsSync(htmlPath)) { html = fs.readFileSync(htmlPath, 'utf8'); log(`  저장해 둔 HTML 사용(다시 요청하지 않음): ${htmlPath}`); }
else {
  const page = await requestOnce('list', `${ORIGIN}${LIST_PATH}`);
  log(`  상태: ${page.status ?? page.error} · 형식: ${page.contentType ?? '-'} · 최종 주소: ${page.finalUrl ?? '-'}`);
  if (!page.ok) stop(`목록 페이지를 받지 못했어요 (${page.status ?? page.error}). 다시 요청하지 않아요.`);
  html = page.body;
  fs.writeFileSync(htmlPath, html);
  log(`  HTML ${html.length.toLocaleString()}자 → ${htmlPath}`);
}

// ---------------------------------------------------------------- 2) 원본 HTML 에 정보가 처음부터 있는가
log('\n■ 2단계: 원본 HTML 에 행사 이름과 포스터 주소가 처음부터 있는지');
const nameAt = norm(html).indexOf(norm(TARGET_NAME));
const imgRe = /imageView\.do\?atchmnflNo=(\d+)(?:&amp;|&)fileseq=(\d+)/g;
const allImgs = [...html.matchAll(imgRe)];
log(`  행사 이름: ${nameAt >= 0 ? '있음' : '없음'} · imageView.do 주소: ${allImgs.length}개`);
const scriptHints = (html.match(/<script[^>]*>/g) || []).length;
const ajaxHints = [...new Set((html.match(/(?:url|action)\s*[:=]\s*["'][^"']*(?:list|event)[^"']*\.(?:do|json)[^"']*["']/gi) || []).slice(0, 5))];
if (nameAt < 0 || !allImgs.length) {
  log(`  <script> ${scriptHints}개${ajaxHints.length ? ` · 자바스크립트가 따로 부르는 주소 흔적: ${ajaxHints.join(' | ')}` : ''}`);
  stop('원본 HTML 에 정보가 없어요. 자바스크립트로 나중에 채워지는 구조로 보여요(브라우저 자동화 도구는 설치하지 않으므로 여기서 멈춰요).');
}

// ---------------------------------------------------------------- 3) AGF 행사 칸 안의 포스터 주소
log('\n■ 3단계: 행사 이름이 들어 있는 목록 칸(한 행사 덩어리)에서 포스터 주소 뽑기');
// 이름이 실제로 나온 원본 위치(태그·띄어쓰기 차이를 허용해 찾음)
const nameRe = new RegExp(TARGET_NAME.split(/\s+/).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('(?:\\s|&nbsp;|<[^>]+>)*'), 'gi');
const nameHits = [...html.matchAll(nameRe)].map((m) => m.index);
log(`  원본에서 이름이 나온 곳: ${nameHits.length}곳`);
// 이름 위치를 감싸는 한 행사 칸
// 킨텍스 목록은 행사 하나가 <div class="grid-frame-cell …"> 칸 하나(원본 HTML 확인).
// 그 칸의 시작 ~ 다음 칸의 시작 전까지를 한 행사로 본다. 못 찾으면 <li>·<tr>·<article> 순으로 시도.
const CELL = '<div class="grid-frame-cell';
function enclosingItem(idx) {
  const cellStart = html.lastIndexOf(CELL, idx);
  if (cellStart >= 0) {
    const next = html.indexOf(CELL, idx);
    const end = next >= 0 ? next : html.indexOf('</form>', idx) >= 0 ? html.indexOf('</form>', idx) : html.length;
    return { tag: 'div.grid-frame-cell', start: cellStart, block: html.slice(cellStart, end) };
  }
  for (const tag of ['li', 'tr', 'article']) {
    const open = html.lastIndexOf(`<${tag}`, idx);
    const close = html.indexOf(`</${tag}>`, idx);
    if (open >= 0 && close > idx) {
      const block = html.slice(open, close);
      // 같은 칸 안에 다른 칸이 시작되지 않았는지(중첩 없는 한 칸인지)
      if (!block.slice(1).includes(`<${tag}`)) return { tag, start: open, block };
    }
  }
  return null;
}
const found = [];
for (const idx of nameHits) {
  const item = enclosingItem(idx);
  if (!item) continue;
  const imgs = [...item.block.matchAll(imgRe)].map((m) => ({ atchmnflNo: m[1], fileseq: m[2] }));
  const text = decode(item.block.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
  found.push({ tag: item.tag, imgs, text: text.slice(0, 160) });
}
found.forEach((f, i) => log(`  칸 ${i + 1} <${f.tag}>: 포스터 주소 ${f.imgs.length}개 · 글자: ${f.text}`));
const uniq = [...new Map(found.flatMap((f) => f.imgs).map((x) => [`${x.atchmnflNo}/${x.fileseq}`, x])).values()];
if (!uniq.length) stop('행사 칸은 찾았지만 그 안에 포스터 주소가 없어요.');
if (uniq.length > 1) log(`  주의: 서로 다른 포스터 주소 ${uniq.length}개가 나왔어요 → 첫 번째를 씀`);
const poster = `${ORIGIN}/imageView.do?atchmnflNo=${uniq[0].atchmnflNo}&fileseq=${uniq[0].fileseq}`;
log(`  ▶ 찾은 포스터 주소: ${poster}`);

// ---------------------------------------------------------------- 5) 이미지인지 확인(머리말만)
log('\n■ 5단계: 그 주소가 이미지인지 확인(응답 머리말만 보고 끊음, 저장 안 함)');
const img = await requestOnce('image', poster, { headersOnly: true });
log(`  상태: ${img.status ?? img.error} · 형식: ${img.contentType ?? '-'} · 크기: ${img.contentLength ?? '알 수 없음'} · 최종 주소: ${img.finalUrl ?? '-'}`);
const isImage = !!img.ok && /^image\//i.test(img.contentType || '');
log(`  ▶ 이미지인가: ${isImage ? '예' : '아니요'}`);

// ---------------------------------------------------------------- 6) 목록 구조(같은 HTML 로만 셈)
log('\n■ 6단계: 목록 구조(같은 HTML 로만 셈, 다른 쪽은 요청하지 않음)');
const pageLinks = [...new Set((html.match(/(?:pageIndex|pageNo|page|cpage)=(\d+)/gi) || []))];
const pagingFn = [...new Set((html.match(/(?:fn_)?(?:link_?)?page\w*\(\s*\d+\s*\)/gi) || []))].slice(0, 15);
const totalHint = (decode(html.replace(/<[^>]+>/g, ' ')).match(/(?:전체|총|Total)\s*[:：]?\s*[\d,]+\s*(?:건|개)?/i) || [null])[0];
log(`  포스터 주소 수: ${allImgs.length}개 (서로 다른 주소 ${new Set(allImgs.map((m) => m[1] + '/' + m[2])).size}개)`);
log(`  쪽 번호 흔적(주소): ${pageLinks.join(', ') || '없음'}`);
log(`  쪽 번호 흔적(자바스크립트): ${pagingFn.join(', ') || '없음'}`);
log(`  전체 개수 흔적: ${totalHint || '없음'}`);

// 비슷한 이름(헷갈릴 수 있는 후보): 'Anime', 'AGF', 'Game Festival' 등
const plain = decode(html.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<[^>]+>/g, '\n'));
const similar = [...new Set(plain.split(/\n/).map((l) => l.replace(/\s+/g, ' ').trim()).filter((l) => l && l.length < 80 && /anime|agf|game\s*festival|애니|게임/i.test(l)))].slice(0, 20);
log(`  비슷한 이름 후보: ${similar.join(' | ') || '없음'}`);

const result = {
  target: TARGET_NAME, poster, isImage, image: img, nameHits: nameHits.length, blocks: found, posterCount: allImgs.length,
  pageLinks, pagingFn, totalHint, similar, requests: state.requests, elapsedSec: Math.round((Date.now() - t0) / 1000),
};
fs.writeFileSync(file('result.json'), JSON.stringify(result, null, 2));
log(`\n■ 끝 · 이번 실행 ${result.elapsedSec}초 · 킨텍스 요청 기록 ${state.requests.length}건 · 결과: ${file('result.json')}`);
