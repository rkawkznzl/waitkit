// 앱이 읽는 행사 목록 = 실제 킨텍스 행사(events-kintex.js) + 테스트 행사 1개
// - 실제 행사는 events-kintex.js 를 고치면 여기 자동 반영된다(이 파일은 칸 이름만 앱에 맞게 옮긴다).
// - 값이 없는 칸(openTime, host 등)은 null 그대로 두고 화면에서 '미정'으로 표시한다.
import { EVENTS as KINTEX_EVENTS } from './events-kintex.js';

const VENUE = { kintex1: 'KINTEX 제1전시장', kintex2: 'KINTEX 제2전시장' };

// 한국 시간 오늘로부터 n일 뒤 "YYYY-MM-DD"
function kstDatePlus(n) {
  const now = new Date(Date.now() + 9 * 3600 * 1000);
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + n));
  return d.toISOString().slice(0, 10);
}

// 테스트 행사: 실제 행사가 3일보다 멀 때도 시간별 날씨를 확인하기 위한 용도. 날짜는 항상 오늘+2일.
const TEST_DATE = kstDatePlus(2);
const TEST_EVENT = {
  id: 'test-event',
  name: '테스트 행사',
  test: true,
  startDate: TEST_DATE,
  endDate: TEST_DATE,
  venue: 'KINTEX 제1전시장',
  hall: null,
  openTime: '10:00',
  host: null,
  kind: 'doujin',
  series: 'test',
  genre: null,
  entry: null,
  drink: null,
};

export const EVENTS = [
  TEST_EVENT,
  ...KINTEX_EVENTS.map((e) => ({
    id: e.id,
    name: e.name,
    test: false,
    startDate: e.start,
    endDate: e.end ?? e.start,
    venue: VENUE[e.venue] ?? e.venue ?? null,
    hall: e.hall ?? null,
    openTime: e.openTime ?? null,
    host: e.host ?? null,
    kind: e.kind ?? 'other',
    series: e.series ?? e.id,
    genre: e.genre ?? null,
    entry: e.entry ?? null, // 입장 방식(없으면 같은 시리즈 지난 후기 답을 출처와 함께 보여 줌)
    drink: e.drink ?? null, // 음료 반입(위와 같음)
  })),
];
