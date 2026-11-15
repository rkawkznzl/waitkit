// 공공데이터포털 공통 호출 도우미
// - 인증키는 서버 환경변수 DATA_GO_KR_KEY 에서만 읽는다(브라우저로 절대 보내지 않음).
// - 오류가 나면 응답 원문의 오류 코드를 쉬운 한국어 설명으로 바꾼다.

export class ApiError extends Error {
  constructor(code, message, detail) {
    super(message);
    this.code = code;
    this.detail = detail;
  }
}

function rawKey() {
  const k = (process.env.DATA_GO_KR_KEY || '').trim();
  if (!k) throw new ApiError('NO_KEY', '서버에 DATA_GO_KR_KEY 환경변수가 설정되어 있지 않아요.');
  return k;
}

// Encoding 키(% 포함)는 그대로, Decoding 키(% 없음)는 URL 인코딩해서 쓴다.
function encodedKey() {
  const k = rawKey();
  return k.includes('%') ? k : encodeURIComponent(k);
}

// 어떤 문자열에도 키가 섞여 나가지 않도록 지운다.
function scrub(text) {
  let out = String(text ?? '');
  try {
    const k = rawKey();
    for (const v of new Set([k, encodeURIComponent(k), safeDecode(k)])) {
      if (v) out = out.split(v).join('***');
    }
  } catch { /* 키가 없으면 지울 것도 없음 */ }
  return out;
}

function safeDecode(s) {
  try { return decodeURIComponent(s); } catch { return s; }
}

// 공공데이터포털 공통 오류 코드 → 쉬운 설명
const REASONS = {
  '01': '제공기관 서버 내부 오류예요. 잠시 뒤 다시 시도해 주세요.',
  '02': '제공기관 데이터베이스 오류예요. 잠시 뒤 다시 시도해 주세요.',
  '03': '요청한 조건에 해당하는 데이터가 없어요.',
  '04': '제공기관 서버와 통신하지 못했어요.',
  '05': '제공기관 서버 응답 시간이 초과됐어요.',
  '10': '요청 값(파라미터)이 잘못됐어요.',
  '11': '꼭 필요한 요청 값이 빠졌어요.',
  '12': '해당 API 서비스가 없거나 중단됐어요.',
  '20': '이 API에 대한 활용신청이 안 되어 있어요. 공공데이터포털에서 이 서비스에 활용신청을 해 주세요.',
  '22': '오늘 호출 가능 횟수를 다 썼어요. 내일 다시 시도하거나 공공데이터포털에서 한도 증가를 신청해 주세요.',
  '30': '등록되지 않은 인증키예요. 키를 잘못 넣었거나, 승인 직후라 아직 반영 전일 수 있어요(보통 1~2시간 걸려요).',
  '31': '활용 기간이 끝난 인증키예요. 공공데이터포털에서 기간을 연장해 주세요.',
  '32': '등록되지 않은 IP에서 호출했어요.',
  '99': '알 수 없는 오류예요.',
};

function explain(code, fallback) {
  return REASONS[code] || fallback || '알 수 없는 오류예요.';
}

/**
 * 공공데이터포털 API 호출 → response.body 반환
 * @param {string} base  예: https://apis.data.go.kr/1360000/VilageFcstInfoService_2.0/getVilageFcst
 * @param {object} params 쿼리 값(serviceKey 제외)
 */
export async function callPortal(base, params) {
  const qs = new URLSearchParams(params).toString();
  const url = `${base}?serviceKey=${encodedKey()}&${qs}`;

  let res;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(15000) });
  } catch (e) {
    const timeout = e?.name === 'TimeoutError';
    throw new ApiError(timeout ? 'TIMEOUT' : 'NETWORK',
      timeout ? '제공기관 서버가 15초 안에 응답하지 않았어요.' : '제공기관 서버에 연결하지 못했어요.',
      scrub(e?.message));
  }

  const text = await res.text();
  const snippet = scrub(text.slice(0, 300));

  // 1) 정상 형식(JSON)
  let json = null;
  try { json = JSON.parse(text); } catch { /* XML 또는 일반 텍스트 */ }
  if (json) {
    const header = json?.response?.header;
    const code = header?.resultCode;
    if (code === '00') return json.response.body;
    if (code) throw new ApiError(code, explain(code, header?.resultMsg), snippet);
    // 게이트웨이 오류가 JSON 으로 오는 경우: { OpenAPI_ServiceResponse: { cmmMsgHeader: { returnReasonCode: "30" } } }
    const gw = json?.OpenAPI_ServiceResponse?.cmmMsgHeader?.returnReasonCode;
    if (gw) throw new ApiError(String(gw), explain(String(gw)), snippet);
  }

  // 2) 게이트웨이 오류(XML): <returnReasonCode>30</returnReasonCode>
  const reason = text.match(/<returnReasonCode>\s*(\d+)\s*<\/returnReasonCode>/)?.[1];
  if (reason) throw new ApiError(reason, explain(reason), snippet);
  const xmlCode = text.match(/<resultCode>\s*(\d+)\s*<\/resultCode>/)?.[1];
  if (xmlCode && xmlCode !== '00') throw new ApiError(xmlCode, explain(xmlCode), snippet);

  // 3) HTTP 상태만 있는 경우
  if (res.status === 401) throw new ApiError('HTTP401', '인증키가 등록되지 않았거나 아직 승인 반영 전이에요(승인 후 1~2시간 걸릴 수 있어요).', snippet);
  if (res.status === 403) throw new ApiError('HTTP403', '이 API에 대한 활용신청이 안 되어 있거나 접근이 막혔어요.', snippet);
  if (res.status === 429) throw new ApiError('HTTP429', '호출이 너무 많아요. 잠시 뒤 다시 시도해 주세요.', snippet);
  if (!res.ok) throw new ApiError(`HTTP${res.status}`, `제공기관 서버가 오류(HTTP ${res.status})를 돌려줬어요.`, snippet);

  throw new ApiError('BAD_FORMAT', '응답 형식을 알아볼 수 없어요.', snippet);
}

export function itemsOf(body) {
  const it = body?.items?.item ?? body?.items;
  if (!it) return [];
  return Array.isArray(it) ? it : [it];
}

// ---- 응답 도우미 (Vercel과 로컬 서버에서 똑같이 동작하도록 Node 기본 기능만 사용) ----
export function sendJson(res, status, data) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(scrub(JSON.stringify(data)));
}

export function errorPayload(e) {
  if (e instanceof ApiError) return { code: e.code, message: e.message, detail: e.detail };
  return { code: 'INTERNAL', message: '서버 코드에서 예상하지 못한 오류가 났어요.', detail: scrub(e?.message) };
}

export function queryOf(req) {
  return new URL(req.url, 'http://localhost').searchParams;
}
