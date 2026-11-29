// =====================================================================
//  초안 — 설문 결과로 교체 예정
//  체크리스트 항목과 기준은 모두 이 파일에 있다. 이 파일만 고치면 1번 화면이 바뀐다.
// =====================================================================

// 묶음 제목
export const GROUP_TITLES = {
  weather: '날씨 때문에',
  wait: '대기 시간 때문에',
  event: '행사 때문에',
  history: '지난 기록에서',
  custom: '직접 추가',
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
const deg = (f) => `${f.kind} ${f.value}°${f.time ? `(${f.time})` : ''}`;
const DUST_BAD = ['나쁨', '매우나쁨'];

export const WEATHER_RULES = [
  {
    items: ['붙이는 핫팩·손난로 2개 이상', '방한 장갑', '목도리·넥워머', '두꺼운 패딩'],
    when: (w) => w.minFeels && w.minFeels.value <= -5,
    why: (w) => `가장 낮은 ${deg(w.minFeels)}`,
  },
  {
    items: ['핫팩', '패딩·두꺼운 겉옷'],
    when: (w) => w.minFeels && w.minFeels.value > -5 && w.minFeels.value <= 5,
    why: (w) => `가장 낮은 ${deg(w.minFeels)}`,
  },
  {
    items: ['가벼운 겉옷'],
    when: (w) => w.minFeels && w.minFeels.value > 5 && w.minFeels.value <= 12,
    why: (w) => `가장 낮은 ${deg(w.minFeels)}`,
  },
  {
    items: ['벗고 입기 쉬운 겹옷'],
    when: (w) => w.range && w.range.max - w.range.min >= 10,
    why: (w) => `최고 ${w.range.max}° · 최저 ${w.range.min}°, 일교차 ${w.range.max - w.range.min}°`,
  },
  {
    items: ['우산'],
    when: (w) => (w.maxPop && w.maxPop.value >= 40) || w.precip,
    why: (w) => [
      w.precip && `${w.precip.detail} ${w.precip.kind}`,
      w.maxPop && w.maxPop.value >= 40 && `강수확률 ${w.maxPop.value}%${w.maxPop.time ? `(${w.maxPop.time})` : ''}`,
    ].filter(Boolean).join(', '),
  },
  {
    items: ['우비', '가방 방수 커버·지퍼백'],
    when: (w) => (w.maxPcp && w.maxPcp.mm >= 3) || (w.precip && w.precip.hours >= 3),
    why: (w) => [
      w.precip && `${w.precip.detail} ${w.precip.kind}${w.precip.hours >= 3 ? ` ${w.precip.hours}시간` : ''}`,
      w.maxPcp && `시간당 ${w.maxPcp.text}${w.maxPcp.intensity ? `(${w.maxPcp.intensity})` : ''}`,
    ].filter(Boolean).join(', '),
  },
  {
    items: ['미끄럼 덜한 신발', '여벌 양말'],
    when: (w) => w.snow,
    why: (w) => `${w.precip?.detail || ''} 눈`.trim(),
  },
  {
    items: ['물 500ml 이상', '모자·양산', '휴대용 선풍기'],
    when: (w) => w.maxFeels && w.maxFeels.value >= 28,
    why: (w) => `가장 높은 ${deg(w.maxFeels)}`,
  },
  {
    items: ['KF94 마스크'],
    when: (w) => w.dust && DUST_BAD.includes(w.dust.grade),
    why: (w) => `미세먼지 예보 ${w.dust.type} '${w.dust.grade}'`,
  },
];

// ---------------------------------------------------------------------
// 2) 대기 시간 때문에 (대기 시간 = 도착 ~ 개장)
// ---------------------------------------------------------------------
export const WAIT_RULES = [
  { minHours: 2, items: ['보조배터리', '방석·접이식 의자(행사 허용 여부 확인)'] },
  { minHours: 3, items: ['간식·물'] },
];

// ---------------------------------------------------------------------
// 3) 행사 때문에 (행사의 kind 별 + 모든 행사 공통)
// ---------------------------------------------------------------------
export const KIND_LABELS = { doujin: '동인 행사', game: '게임 행사', other: '기타 행사' };

export const KIND_ITEMS = {
  doujin: ['입장권·예매 QR 캡처', '소액 현금', '구매 목록·부스 번호 메모', '에코백·쇼핑백', '종이 굿즈 보호용 파일'],
  game: ['사전예매 QR·신분증', '행사 앱·게임 계정 미리 로그인', '굿즈 결제 수단', '에코백'],
  other: [],
};

export const COMMON_ITEMS = ['신분증', '휴대폰 충전 100%'];
