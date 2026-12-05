// =====================================================================
//  설문 반영(참가자 12명) — 날씨 기준값은 초안
//  체크리스트 항목과 기준은 모두 이 파일에 있다. 이 파일만 고치면 1번 화면이 바뀐다.
//  설문 결과: 목록은 짧게, '놓치기 쉬운 것' 위주로. 너무 많이 챙기면 짐이 된다.
// =====================================================================

// 묶음 제목 (화면에 이 순서로 나온다)
export const GROUP_TITLES = {
  weather: '날씨',
  wait: '대기 시간',
  event: '행사',
  history: '지난 회차',
  custom: '직접 추가',
  leave: '이번엔 두고 가도 돼요',
};

// 물: 평소엔 작은 생수(모든 행사 공통), 대기 3시간 이상이거나 더위면 같은 항목이 '물 500ml 이상'으로 바뀐다
// base 글자는 체크 상태·후기 답에 저장되는 값이라 바꾸지 않는다. 화면 이름은 아래 ITEM_LABELS 로 바꾼다.
export const WATER = {
  base: '작은 생수(줄에서 마실 양 · 음료 반입 규정은 행사 공지 확인)',
  baseWhy: '대기 중엔 사러 가기 어려워요',
  more: '물 500ml 이상',
};

// 저장 값(항목 이름) → 화면에 보이는 이름. 저장 값은 그대로 두어 예전 체크 상태·후기가 이어진다.
export const ITEM_LABELS = {
  [WATER.base]: '작은 생수 (음료 반입은 행사 공지 확인)',
};
export const itemLabel = (text) => ITEM_LABELS[text] || text;

// 미세먼지 종류 → 화면 이름
const DUST_NAME = { 'PM10': '미세먼지', 'PM2.5': '초미세먼지' };
const dustWhy = (w) => `${DUST_NAME[w.dust.type] || w.dust.type} 예보 '${w.dust.grade}'`;

// 같은 물건의 단계(가벼운 것 → 더 챙길 것). 여러 규칙에서 들어와도 한 항목으로 합쳐지고, 더 뒤쪽 이름으로 보인다.
export const ITEM_LEVELS = [
  [WATER.base, WATER.more],
];

// 설문에서 '없어서 아쉬웠다'는 답이 많았던 물건: 항목이 들어갈 때 이유 뒤에 덧붙인다
export const ITEM_NOTES = {
  '간식': '참가자들이 가장 많이 아쉬워한 물건',
  '굿즈 담을 가방': '참가자들이 자주 아쉬워한 물건',
};

// 개장 시각을 모를 때 날씨를 판단할 시간(도착 시각부터 몇 시간)
export const WEATHER_HOURS_WITHOUT_OPEN = 6;

// ---------------------------------------------------------------------
// 1) 날씨 때문에
//  w = 대기 시간대 날씨 요약 (js/app.js 가 기상청·에어코리아 값으로 만든다. 값이 없으면 null)
//    w.minFeels  { value, time, kind }  가장 낮은 체감온도(없으면 기온). kind: '체감' | '기온'
//    w.maxFeels  { value, time, kind }  가장 높은 체감온도(없으면 기온)
//    w.range     { max, min }           그날 최고·최저 기온
//    w.maxPop    { value, time }        대기 중 가장 높은 강수확률(%)
//    w.precip    { kind, detail, hours } 비·눈 오는 시간. kind: '비' | '눈' | '비·눈'
//    w.snow      true/false             눈 있음
//    w.maxPcp    { text, intensity, mm, time } 가장 많은 시간당 강수량(원본 글자 기준)
//    w.dust      { grade, type }        미세먼지 예보 등급(PM10·PM2.5 중 나쁜 쪽)
//  when: 이 조건이면 항목을 넣는다 / why: 항목 옆에 작은 글씨로 보여 줄 이유
// ---------------------------------------------------------------------
// 기온 이유: "최저 체감 8.2° (08:00)" / 중기예보는 "최저 기온 1° (하루)"
const at = (f) => (f.time ? ` (${String(f.time).startsWith('하루') ? '하루' : f.time})` : '');
const low = (f) => `최저 ${f.kind} ${f.value}°${at(f)}`;
const high = (f) => `최고 ${f.kind} ${f.value}°${at(f)}`;
const DUST_BAD = ['나쁨', '매우나쁨'];

export const WEATHER_RULES = [
  {
    items: ['붙이는 핫팩·손난로 2개 이상', '방한 장갑', '목도리·넥워머', '두꺼운 패딩'],
    when: (w) => w.minFeels && w.minFeels.value <= -5,
    why: (w) => low(w.minFeels),
  },
  {
    items: ['핫팩', '패딩·두꺼운 겉옷'],
    when: (w) => w.minFeels && w.minFeels.value > -5 && w.minFeels.value <= 5,
    why: (w) => low(w.minFeels),
  },
  {
    items: ['가벼운 겉옷'],
    when: (w) => w.minFeels && w.minFeels.value > 5 && w.minFeels.value <= 12,
    why: (w) => low(w.minFeels),
  },
  {
    items: ['벗고 입기 쉬운 겹옷'],
    when: (w) => w.range && w.range.max - w.range.min >= 10,
    why: (w) => `일교차 ${w.range.max - w.range.min}° (${w.range.min}° ~ ${w.range.max}°)`,
  },
  {
    items: ['우산'],
    when: (w) => (w.maxPop && w.maxPop.value >= 40) || w.precip,
    why: (w) => [
      w.precip && `${w.precip.detail} ${w.precip.kind}`,
      w.maxPop && w.maxPop.value >= 40 && `강수확률 ${w.maxPop.value}%${w.maxPop.time ? ` (${w.maxPop.time})` : ''}`,
    ].filter(Boolean).join(' · '),
  },
  {
    items: ['우비', '가방 방수 커버·지퍼백'],
    when: (w) => (w.maxPcp && w.maxPcp.mm >= 3) || (w.precip && w.precip.hours >= 3),
    // 홈 '대기 중 비 소식'의 우비 둘째 줄과 같은 문장
    why: (w) => [
      // 대기 시간대 내내 오면 "대기 내내 비", 아니면 "08:00~11:00 비 3시간"
      w.precip && (w.precip.all ? `대기 내내 ${w.precip.kind}` : `${w.precip.detail} ${w.precip.kind}${w.precip.hours ? ` ${w.precip.hours}시간` : ''}`),
      w.maxPcp && `시간당 ${w.maxPcp.text}${w.maxPcp.intensity ? ` (${w.maxPcp.intensity})` : ''}`,
    ].filter(Boolean).join(' · '),
  },
  {
    items: ['미끄럼 덜한 신발', '여벌 양말'],
    when: (w) => w.snow,
    why: (w) => `${w.precip?.detail || ''} 눈`.trim(),
  },
  {
    items: [WATER.more, '모자·양산', '휴대용 선풍기'],
    when: (w) => w.maxFeels && w.maxFeels.value >= 28,
    why: (w) => high(w.maxFeels),
  },
  {
    items: ['KF94 마스크'],
    when: (w) => w.dust && DUST_BAD.includes(w.dust.grade),
    why: dustWhy,
  },
];

// ---------------------------------------------------------------------
// 2) 대기 시간 때문에 (대기 시간 = 도착 ~ 개장)
// ---------------------------------------------------------------------
export const WAIT_RULES = [
  { minHours: 2, items: ['간식', '보조배터리', '방석·접이식 의자(행사 허용 여부 확인)', '편한 신발'] },
  { minHours: 3, items: [WATER.more] }, // 더위일 때는 날씨 규칙에서도 들어가고, 이유가 합쳐진다
];

// ---------------------------------------------------------------------
// 3) 행사 때문에 (행사의 kind 별 + 모든 행사 공통)
// ---------------------------------------------------------------------
export const KIND_LABELS = { doujin: '동인 행사', game: '게임 행사', other: '기타 행사' };

export const KIND_ITEMS = {
  doujin: ['입장권·예매 QR 캡처', '소액 현금', '구매 목록·부스 번호 메모', '종이 굿즈 보호용 파일'],
  game: ['사전예매 QR·신분증', '행사 앱·게임 계정 미리 로그인', '굿즈 결제 수단'],
  other: [],
};

export const COMMON_ITEMS = ['신분증', '휴대폰 충전 100%', '굿즈 담을 가방', WATER.base];

// 공통 항목의 이유(없으면 '모든 행사 공통')
export const COMMON_WHY = {
  [WATER.base]: WATER.baseWhy,
};

// ---------------------------------------------------------------------
// 4) 이번엔 두고 가도 돼요 (체크 대상 아님, 회색 작은 목록)
//  - 날씨를 못 불러왔으면 묶음 전체를 보여 주지 않는다(모르는데 두고 가라고 하면 안 됨).
//  - covers: 이 줄과 겹치는 체크리스트 항목. 그중 하나라도 체크리스트에 있으면 이 줄은 빼고,
//    그 항목이 '지난 기록에서' 온 것이면 historyWhy 를 이유로 붙인다(지난 기록 우선).
// ---------------------------------------------------------------------
export const LEAVE_RULES = [
  {
    item: '우산·우비',
    when: (w) => !w.precip && w.maxPop && w.maxPop.value < 20,
    why: (w) => `대기 중 비·눈 없음 · 강수확률 최대 ${w.maxPop.value}%`,
    covers: ['우산', '우비'],
    historyWhy: '비 소식은 없지만 지난 회차에 아쉬웠어요',
  },
  {
    item: '핫팩·두꺼운 패딩',
    when: (w) => w.minFeels && w.minFeels.value > 12,
    why: (w) => low(w.minFeels),
    covers: ['핫팩', '붙이는 핫팩·손난로 2개 이상', '패딩·두꺼운 겉옷', '두꺼운 패딩'],
    historyWhy: '따뜻한 예보지만 지난 회차에 아쉬웠어요',
  },
  {
    item: '휴대용 선풍기',
    when: (w) => w.maxFeels && w.maxFeels.value < 25,
    why: (w) => high(w.maxFeels),
    covers: ['휴대용 선풍기'],
    historyWhy: '덥지 않은 예보지만 지난 회차에 아쉬웠어요',
  },
  {
    item: 'KF94 마스크(민감하지 않다면)',
    when: (w) => w.dust && ['좋음', '보통'].includes(w.dust.grade),
    why: dustWhy,
    covers: ['KF94 마스크'],
    historyWhy: '미세먼지 예보는 괜찮지만 지난 회차에 아쉬웠어요',
  },
];
