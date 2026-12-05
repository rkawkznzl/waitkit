# 웨잇킷 (Wait Kit) 웹 프로토타입

야외 대기를 앞둔 게임·서브컬처 행사 참가자가, 출발 전에 KINTEX의 대기 시간대 날씨를 확인하도록 돕는 앱이에요.
공공데이터포털 API(기상청 단기·중기예보, 에어코리아)에서 **실제 데이터**를 불러와 보여 줘요.

- **배포 주소:** https://waitkit-omega.vercel.app
- **GitHub:** https://github.com/rkawkznzl/waitkit

---

## 1. 파일 구조

```
waitkit/
├─ index.html          화면 뼈대(5개 화면 + 하단 내비)
├─ css/style.css       디자인(흑백, 1px 테두리, 여백 좌우 20px·상하 12px)
├─ js/app.js           화면 동작(데이터 불러오기, 화면 그리기, 스와이프·내비)
├─ data/events.js      행사 목록 ← 행사를 추가·수정할 때 이 파일만 고치면 돼요
├─ api/                서버 함수(Vercel 서버리스 함수) — 인증키는 여기서만 써요
│  ├─ forecast.js      /api/forecast?date=YYYY-MM-DD  기상청 단기(오늘~3일 뒤)·중기(4~10일 뒤)
│  ├─ air.js           /api/air?date=YYYY-MM-DD       미세먼지 하루 예보 + 현재 측정값
│  ├─ check.js         /api/check                     진단용: 키가 각 API에 통하는지 확인
│  └─ _lib/            공통 코드(이름이 _ 로 시작하면 Vercel이 API 주소로 만들지 않아요)
├─ server.js           내 컴퓨터용 개발 서버
├─ package.json        Node 설정(추가 설치할 패키지 없음)
├─ .gitignore          .env* 파일을 Git에서 제외(지우지 마세요)
└─ .env.local          인증키 파일(내 컴퓨터에만 있고 GitHub에는 올라가지 않아요)
```

### 화면
| 번호 | 내용 |
|---|---|
| 1 | 준비 중 |
| 2 | 기타 날씨: 도착 시각부터 6시간 습도·풍속·체감온도, 미세먼지(행사일 예보 등급 + 현재 측정값) |
| 3 | 메인(앱 시작 화면): 행사 정보, 그날 날씨 요약, 도착 시각부터 6시간 기온·하늘·강수확률·강수량 |
| 4 | 행사 선택 |
| 5 | 준비 중 |

하단 내비를 누르거나 화면을 좌우로 밀어서 이동해요.

### 데이터 기준
- 단기예보 격자: KINTEX(위도 37.6688, 경도 126.7454) → nx=56, ny=129 (기상청 변환식으로 계산해 확인)
- 중기예보: 육상 11B00000(서울·인천·경기), 기온 11B20302(고양)
- 미세먼지: 예보는 '경기북부' 권역 등급, 현재 값은 **주엽동** 측정소
  - 측정소 위치 API(에어코리아 측정소정보)는 아직 활용신청이 안 되어 있어 거리 계산 대신,
    고양시 측정소 5곳(행신동·식사동·백마로(마두역)·신원동·주엽동) 중 KINTEX가 있는 대화동과 붙은 주엽동을 골랐어요.
- 값이 없으면 지어내지 않고 "없음"/"확인 불가"와 이유를 보여 줘요. 실패하면 마지막으로 받은 값을 발표 시각과 함께 보여 줘요.

---

## 2. 내 컴퓨터에서 실행하기

1. 이 폴더에 `.env.local` 파일이 있고, 그 안에 `DATA_GO_KR_KEY=내 인증키` 가 들어 있어야 해요.
   (공공데이터포털의 Encoding 키, Decoding 키 어느 쪽을 넣어도 돼요.)
2. 폴더 `C:\waitkit` 에서 터미널(PowerShell)을 열고 아래를 입력해요.
   ```
   node --env-file=.env.local server.js
   ```
3. `웨잇킷 개발 서버: http://localhost:3000` 이 보이면 브라우저에서 **http://localhost:3000** 을 열어요.
4. 끌 때는 터미널에서 `Ctrl + C`.
5. `api/` 폴더의 코드를 고쳤다면 `Ctrl + C` 로 껐다가 3번 명령으로 다시 켜 주세요. (화면 파일 `index.html`·`css`·`js` 는 새로고침만 하면 돼요.)

키가 잘 동작하는지 궁금하면 **http://localhost:3000/api/check** 를 열어 보세요. 각 API마다 `"ok": true` 면 정상이에요.

### 자주 나오는 오류
| 화면에 나오는 이유 | 뜻 | 할 일 |
|---|---|---|
| 등록되지 않은 인증키예요 (코드 30) | 키가 틀렸거나 승인 직후 | 키 확인, 승인 후 1~2시간 기다리기 |
| 활용신청이 안 되어 있어요 (코드 20) | 그 API에 신청 안 함 | 공공데이터포털에서 해당 API 활용신청 |
| 호출 가능 횟수를 다 썼어요 (코드 22) | 하루 한도 초과 | 내일 다시 |
| 서버에 연결하지 못했어요 | 개발 서버가 꺼져 있음 | 2번의 실행 명령 다시 입력 |

---

## 3. Sourcetree로 커밋·푸시하기

1. Sourcetree를 열고 위쪽 **+ (새 탭)** → **Add** 를 누른 뒤, 폴더 `C:\waitkit` 을 선택해요. (처음 한 번만)
2. 왼쪽 **File Status** 를 눌러요. 바뀐 파일이 아래 **Unstaged files** 에 보여요.
   - 여기에 `.env.local` 이 **보이지 않아야 정상**이에요. (보이면 커밋하지 말고 `.gitignore` 를 확인하세요.)
3. 올릴 파일 옆 체크박스(또는 **Stage All**)를 눌러 위 **Staged files** 로 옮겨요.
4. 아래 메시지 칸에 무엇을 바꿨는지 한 줄 쓰고 오른쪽 아래 **Commit** 을 눌러요.
5. 위쪽 툴바의 **Push** 를 누르고, `main` 이 체크된 상태로 **OK**.
6. GitHub 저장소(https://github.com/rkawkznzl/waitkit) 를 새로고침해서 올라갔는지 확인해요.

---

## 4. Vercel에 배포하기

1. https://vercel.com 에 GitHub 계정으로 로그인해요.
2. **Add New… → Project** → 목록에서 `waitkit` 옆 **Import** 를 눌러요.
3. 설정 화면에서:
   - **Framework Preset**: `Other`
   - Build Command·Output Directory 는 비워 둬요(빌드 과정 없음).
4. 같은 화면의 **Environment Variables** 를 펼쳐서:
   - Key: `DATA_GO_KR_KEY`
   - Value: 공공데이터포털 인증키(`.env.local` 에 넣은 것과 같은 값)
   - **Add** 를 눌러요.
5. **Deploy** 를 누르고 끝나면 나오는 주소(`https://….vercel.app`)를 열어요.
6. 나중에 키를 바꿨다면: 프로젝트 → **Settings → Environment Variables** 에서 수정 → **Deployments** 에서 최신 배포 오른쪽 `…` → **Redeploy**.

GitHub에 푸시할 때마다 Vercel이 자동으로 다시 배포해요.

### 보안 약속
- 인증키는 `.env.local`(내 컴퓨터)과 Vercel 환경변수에만 있어요. 코드·GitHub·화면 어디에도 없어요.
- 브라우저는 `/api/...` 만 부르고, 공공데이터포털은 서버 함수가 대신 불러요.
