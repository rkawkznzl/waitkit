// =====================================================================
//  설문 반영(참가자 12명) — 보기는 설문 문항과 같게 맞춤
//  후기 질문·보기·필수 여부는 모두 이 파일에 있다. 이 파일만 고치면 5번 화면이 바뀐다.
// =====================================================================

import { WATER } from './checklist.js';

// type: 'single'(하나 고르기) | 'multi'(여러 개) | 'text'(한 줄 메모)
// required: true 면 답해야 저장 버튼이 켜진다
// hideWhen: (answers) => true 면 질문을 숨기고 필수에서도 뺀다
// short: 지난 후기를 한 줄로 보여 줄 때 쓰는 짧은 글자

// 보기 저장 값 → 화면에 보이는 이름. 저장 값은 그대로 두어 예전 후기와 판단 로직(야외 대기 여부 등)이 이어진다.
export const OPTION_LABELS = {
  '야외에서는 서지 않았다': '야외 대기 없음',
  '실내에서는 서지 않았다': '실내 대기 없음',
};

const WAIT_OPTIONS = ['30분 미만', '30분~1시간', '1~2시간', '2~3시간', '3~5시간', '5시간 이상'];

// hideWhen(answers, event): 두 번째 인자로 행사 정보를 받는다(여러 날 행사 여부 등)
export const QUESTIONS = [
  {
    id: 'visitDate',
    label: '어느 날 다녀왔나요?',
    help: '그날 실제 기온을 함께 기록해요.',
    type: 'single',
    required: true,
    optionsFrom: 'eventDays', // 행사 기간의 날짜들
    hideWhen: (a, ev) => !ev || ev.startDate === ev.endDate, // 하루짜리 행사에서는 묻지 않는다
  },
  {
    id: 'arrive',
    label: '행사장에 몇 시에 도착했나요?',
    type: 'single',
    required: true,
    options: ['새벽 6시 이전(전날 밤 포함)', '오전 6~8시', '오전 8~10시', '오전 10시~정오', '정오 이후'],
    short: { '새벽 6시 이전(전날 밤 포함)': '새벽 6시 이전' },
  },
  {
    id: 'openTime',
    label: '그날 개장 시각은?',
    type: 'time', // 시각 입력 또는 '모름'
    required: false,
    unknown: '모름',
  },
  {
    id: 'outdoorWait',
    label: '야외 대기 시간은 모두 합쳐 얼마나 됐나요?',
    help: '천막·지붕 아래라도 건물 밖이면 야외예요.',
    type: 'single',
    required: true,
    options: ['야외에서는 서지 않았다', ...WAIT_OPTIONS],
  },
  {
    id: 'outdoorPlace',
    label: '야외 대기 장소는?',
    type: 'single',
    required: false,
    options: ['지붕 없는 곳', '천막·지붕 아래'],
    hideWhen: (a) => !a.outdoorWait || a.outdoorWait === '야외에서는 서지 않았다',
  },
  {
    id: 'indoorWait',
    label: '실내 대기 시간은?',
    help: '입장 후 굿즈·체험 줄도 포함해요.',
    type: 'single',
    required: true,
    options: ['실내에서는 서지 않았다', ...WAIT_OPTIONS],
  },
  {
    id: 'entry',
    label: '입장 방식은 어땠나요?',
    type: 'single',
    required: false,
    options: ['현장 선착순', '사전 예매 후 선착순', '타임 예약제', '현장 대기 번호', '잘 모르겠음'],
  },
  {
    id: 'drink',
    label: '행사장에 음료를 들고 들어갈 수 있었나요?',
    type: 'single',
    required: false,
    options: ['가능', '뚜껑 있는 것만', '불가', '모름'],
  },
  {
    id: 'felt',
    label: '대기 중 날씨는 어땠나요?',
    type: 'single',
    required: true,
    options: ['너무 추웠다', '조금 추웠다', '괜찮았다', '조금 더웠다', '너무 더웠다'],
    hideWhen: (a) => a.outdoorWait === '야외에서는 서지 않았다',
  },
  {
    id: 'good',
    label: '챙겨서 좋았던 것',
    type: 'multi',
    required: false,
    optionsFrom: 'checked', // 그 행사 체크리스트에서 체크한 항목. 없으면 "체크한 항목 없음"
  },
  {
    id: 'missed',
    label: '없어서 아쉬웠던 것',
    type: 'multi',
    required: false,
    options: ['간식', '물', '더위 대비 용품(모자·선풍기)', '굿즈 담을 가방', '방석·접이식 의자', '보조배터리', '방한용품(핫팩 등)', '마스크', '우산·우비', '티켓·신분증', '현금', '편한 신발', '아쉬웠던 물건 없음'],
    exclusive: '아쉬웠던 물건 없음', // 이걸 고르면 다른 선택은 풀린다
  },
  {
    id: 'burden',
    label: '괜히 챙겨서 짐이 된 것',
    type: 'multi',
    required: false,
    optionsFrom: 'checked', // 6번과 같은 목록
  },
  {
    id: 'next',
    label: '다음에 같은 행사라면?',
    type: 'single',
    required: true,
    options: ['더 일찍 간다', '지금처럼 간다', '더 늦게 간다'],
  },
  {
    id: 'memo',
    label: '한 줄 메모',
    type: 'text',
    required: false,
    placeholder: '예: 굿즈 줄과 입장 줄이 헷갈렸어요',
    maxLength: 100,
  },
];

// '없어서 아쉬웠던 것' 보기 → 체크리스트 항목 이름 연결표
// - 오른쪽 이름은 data/checklist.js 의 항목 이름과 글자까지 같아야 중복 없이 합쳐진다.
// - 빈 배열이면 체크리스트에 넣지 않는다. 표에 없는 보기는 보기 글자 그대로 추가된다.
// - 행사 종류(kind)에 따라 다르게 연결하려면 { all: [...], doujin: [...], game: [...] } 로 쓴다.
export const MISSED_TO_CHECKLIST = {
  '간식': ['간식'],
  '물': [WATER.base], // 체크리스트에서 대기·더위 조건이면 같은 항목이 '물 500ml 이상'으로 바뀐다
  '더위 대비 용품(모자·선풍기)': ['모자·양산', '휴대용 선풍기'],
  '굿즈 담을 가방': ['굿즈 담을 가방'],
  '방석·접이식 의자': ['방석·접이식 의자(행사 허용 여부 확인)'],
  '보조배터리': ['보조배터리'],
  '방한용품(핫팩 등)': ['핫팩'],
  '마스크': ['KF94 마스크'],
  '우산·우비': ['우산', '우비'],
  '티켓·신분증': { all: ['신분증'], doujin: ['입장권·예매 QR 캡처'], game: ['사전예매 QR·신분증'] },
  '현금': ['소액 현금'],
  '편한 신발': ['편한 신발'],
  '아쉬웠던 물건 없음': [],
};

// 행사 데이터에 비어 있는 정보를 같은 시리즈 지난 후기 답으로 보여 줄 때 쓰는 표
// - eventField 가 행사 데이터에 있으면 그 값을 그대로, 없으면 후기 답을 "(지난 후기)" 출처와 함께 보여 준다.
// - skip 에 있는 답(모름 등)은 보여 주지 않는다.
export const INFO_FROM_REVIEW = [
  { question: 'entry', eventField: 'entry', label: '입장 방식', skip: ['잘 모르겠음'] },
  { question: 'drink', eventField: 'drink', label: '음료 반입', skip: ['모름'] },
];

// 후기 저장 때 함께 남기는 '관측 기온 요약'의 대기 시간대 계산 규칙
// - 시작: 도착 구간의 시작 시각 (새벽 6시 이전·전날 밤은 05시부터)
// - 끝: 그날 개장 시각(답이 있고 시작보다 늦으면) 또는 '야외에서 줄 선 시간' 구간의 상한. 최대 MAX_HOURS 시간
// - 야외에서 서지 않았다면 대기 시간대는 계산하지 않고 하루 최저·최고만 남긴다
export const OBSERVED_WINDOW = {
  arriveStart: {
    '새벽 6시 이전(전날 밤 포함)': '05:00',
    '오전 6~8시': '06:00',
    '오전 8~10시': '08:00',
    '오전 10시~정오': '10:00',
    '정오 이후': '12:00',
  },
  outdoorUpperHours: {
    '30분 미만': 0.5,
    '30분~1시간': 1,
    '1~2시간': 2,
    '2~3시간': 3,
    '3~5시간': 5,
    '5시간 이상': 6,
  },
  maxHours: 6,
};
