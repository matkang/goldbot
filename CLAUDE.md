# Gold Desk(골드 데스크)

바이비트 **금·은·원유·환율·미국 지수** 선물 모의·자동매매 PWA. 화면 이름은 영어 **Gold Desk**(형 지시 2026-12-06). 앱 주소: https://matkang.github.io/goldbot/ (GitHub Pages가 이 저장소 `main`의 맨 위를 그대로 내보냄)
바이트데스크(matkang/bytedesk, 코인) v3.3.6을 복사해서 만든 앱. 화면·회의·오토·프로 기능·백테스트 구조는 바이트데스크와 같음 — 고칠 때 바이트데스크 CLAUDE.md도 참고.
(2026-12-06 전까지 이 자리는 예전 MT5 금 자동매매 웹앱 'Gold Bot'이었음 — 형 지시로 지움. 기기에 남은 Gold Bot 설정(`gb_…`)·캐시(`goldbot-…`)도 앱이 지움.)

사용자는 "형". 대답·UI 문구·코드 주석은 모두 한국어로, 쉬운 말로 써요.

# 구조

| 폴더 | 내용 |
|---|---|
| (맨 위) | 앱(바닐라 ES 모듈 PWA, 빌드 없음): `index.html`, `app.css`, `sw.js`, `manifest.webmanifest`, `privacy.html`, `icons/`(픽셀 금괴), `fonts/`(갈무리 픽셀 글꼴) |
| `js/` | 바이트데스크와 같은 파일들: `app.js`(화면 전부), `guide.js`(📘 가이드), `engine.js`(오토), `strategy.js`(종목·규칙·기본값·시장 쉬는 시간), `analysis.js`(회의 판정), `bybit.js`, `paper.js`, `state.js`, `cloud.js`(지금은 꺼짐), `sync.js`(깃허브 기기 연동), `backtest.js` 등 |
| `bytedesk/`, `bytedesk-backup/` | 예전 바이트데스크 설치본을 새 주소로 안내하는 페이지(정리용 서비스워커). 건드리지 않음 |
| `tests/` | Playwright UI 테스트(가짜 바이비트 `mock.py`), 단위 테스트(`*.mjs`) |
| `.github/workflows/version-backup.yml` | `main`에 올라갈 때마다 `v<VERSION>` 태그·Release |

## 바이트데스크와 다른 점
- 종목(`strategy.COINS`, 8개, 바이비트 USDT 무기한): 금 `XAUUSDT` · 은 `XAGUSDT` · 원유 `CLUSDT`(WTI) · 달러/엔 `USDJPYUSDT` · 유로/달러 `EURUSDUSDT` · 파운드(파운드/달러) `GBPUSDUSDT` · S&P500 `SPYUSDT`(ETF) · 나스닥100 `QQQUSDT`(ETF). 오토 기본은 금·은·원유 3개(`auto.symbols`), `maxSymbols` 8. 화면 이름 `short()`(`NAMES`), 거래소 이름 `tick()`. 종목 고르기는 작은 버튼 전부(한 줄 4칸 × 2줄, 1.2.3~ — 형이 펼치는 목록은 싫다고 함). 바이비트에 없는 종목(시세 10001 오류)은 `S.na[sym]` → 버튼 흐리게 '준비 중'.
  - 바이비트 FX 무기한은 공식 발표가 3개(EUR/USD·GBP/USD·USD/JPY)뿐 — 원/달러는 확인 안 돼서 1.2.4에서 뺌. 새 종목은 바이비트 공식 발표로 확인된 것만 넣을 것.
  - **바이트데스크와 절대 겹치면 안 됨**(형 지시): 코인 종목은 넣지 말 것. 바이비트 `SPXUSDT`는 S&P500이 아니라 밈코인(SPX6900)이니 쓰지 말 것.
- **시장 쉬는 시간**(`strategy.marketClosed(t, pad=15, sym)`, 종목별 `KIND`): `cme`(금·은·원유) = 매일 17~18시(뉴욕) + 금 17시 ~ 일 18시 · `fx`(환율) = 금 17시 ~ 일 17시(주말만) · `us`(SPY·QQQ) = 평일 9:30~16:00만 열림(`night`), 미국 공휴일은 안 셈. 앞뒤 15분 여유. sym 없으면 cme. 뉴욕 서머타임은 직접 계산(3월 둘째 일 ~ 11월 첫째 일). 바이비트는 24시간 열리지만 기준 가격이 멈춰 가격이 거의 안 움직이다가 열릴 때 튐.
  - 오토(`engine.mktClosed`): 새 진입(`step`)·추가 매수(`followAdd`)만 쉼, 열린 포지션 관리·물타기·익절/손절은 계속. 기록은 쉬는 시간마다 한 번. 설정 `auto.mktHours`(기본 켬).
  - 백테스트(`backtest.signalAt`)도 같은 규칙(봉이 닫히는 시각 기준). 오토 카드에 닫힌 종목마다 `🌙` 안내(`app.js mktLine`). 쉬는 시간 기록은 종목마다 한 번(`engine.closedLog[sym]`). 백테스트는 `signalAt(..., cfg, sym)`.
  - 테스트 전용 `globalThis.GD_TEST_OPEN = true`면 항상 열림(`mock.attach`·단위 테스트가 켬 — 주말에도 테스트가 돌게). 쉬는 시간 시험은 `mkt_unit.mjs`가 `Date.now`를 바꿔서.
- **흐름 맞추기**: 바이트데스크의 'BTC 흐름'(`auto.btcAlign`·`pro.btcStrict`·`pro.addSpeed`)을 **그 종목 자기 15분 흐름**으로 바꿈(`engine.marketDir(sym)`, 종목별 캐시). 설정 이름(`btcAlign`, `btcStrict`)은 그대로, 화면 글자만 '15분 흐름'·'흐름 뚜렷할 때만'.
- 회의: 코인 전용 공포·탐욕 지수(alternative.me) 뺌(`fng: null`). 24시간 큰 변동 기준 5% → 3%. 가격 소수 자리: 1000↑ 2자리, 10↑ 3자리, 그 밑 5자리(유로/달러 등).
- **24시간 서버(1.3.0~) — 1.4.3부터 바이트데스크 프로젝트로 합침(형 지시 2026-12-08, 무료 프로젝트 자리 만들려고)**: Supabase 프로젝트 `바이트데스크`(ref `ywpdwcnzkykbbqocgzew`, 서울) 안에서 Edge Function **`gd`**(`verify_jwt` false)가 돎. Coin Desk(함수 `bd`)와 같은 프로젝트라 **표·함수 이름은 모두 `gd_`**(`gd_kv`·`gd_trades`·`gd_notify`·`gd_live_key`·`gd_app_secret`·`gd_app_versions`·`gd_kv_backup`·rpc `gd_trade_stats`). 코드는 예전 이름(`/rest/v1/kv`)을 쓰고 `core.ts rest()`(`gdPath`)·`cloud.js http()`가 `gd_`를 붙여 보냄 — 새 표를 쓸 때도 이 규칙을 따를 것. **Coin Desk 표(kv·trades·notify 등, 이름에 gd_ 없는 것)는 절대 건드리지 말 것.** `cloud.js` BASE·PK = 바이트데스크 프로젝트 것, CSP `connect-src`도 그 주소. 예전 골드데스크 프로젝트(`cjxvwnzttivklzodsrod`)는 일시정지(데이터는 옮김).
  - 로그인 계정(auth)은 Coin Desk와 **같이 씀**(같은 이메일 = 같은 계정, 맨 처음 계정 = 관리자 = 형). 그래서 계정 삭제(`deleteMe`)는 `gd_` 표의 내 행만 지우고 로그인 계정은 남김. 자리(`seats`)도 두 앱 가입자를 같이 셈.
  - 서버 코드 = `server/*.ts`(바이트데스크 서버 복사 후: 저장소 goldbot · 함수 /gd/ · 실전 허용 8종목 `live.ts ALLOWED` · 공포·탐욕 안 씀 · 뉴스 검색어 `core.ts NEWS_Q` · 키 암호 salt `golddesk-live-key-v1`).
  - 배포된 함수는 한 줄짜리: `import 'https://cdn.jsdelivr.net/gh/matkang/goldbot@<커밋>/server/index.ts'` — 서버 코드를 바꾸면 push 후 그 커밋으로 `deploy_edge_function`(name `gd`, verify_jwt false, 파일 index.ts 하나).
  - 앱 코드는 `server.json` 커밋을 따라감(바이트데스크와 같은 방식) → 앱 배포 때 server.json도 올릴 것.
  - Google 로그인(1.3.2~): `cloud.checkGoogle`이 `/auth/v1/settings`의 `external.google`을 보고 켜져 있을 때만 버튼(`googleReady`, 기기에 `gOn` 기억) · 이메일로 로그인된 화면엔 "Google 로그인으로 바꾸기"(1.3.3~, 같은 Gmail이면 같은 계정으로 이어짐). 켜는 건 형이 대시보드에서(Google Cloud OAuth 클라이언트 → Supabase Providers Google · URL 설정 `https://matkang.github.io/goldbot/`).
  - 로그인 = 이메일+비밀번호 + (바이트데스크 프로젝트에 켜져 있는) Google: `/gd/signup`이 확인된 계정으로 바로 만들어 줌(`cloud.signup`) · 자리 20명(`gd_app_secret.max_users`) · 맨 처음 계정 = 관리자. Google 로그인 돌아올 주소 `https://matkang.github.io/goldbot/`는 바이트데스크 프로젝트 Auth URL 설정에 있어야 함.
  - 크론(바이트데스크 프로젝트, `coindesk-*` 옆에): `golddesk-tick`(1분) · `golddesk-watch-live`(15초) · `golddesk-watch`(5분, 서버 멈춤 텔레그램) · `golddesk-backup`(매일 03:07 KST). 크론 열쇠 = `gd_app_secret` 'cron'.
  - 텔레그램 '어제 성적'(1.3.5~, 바이트데스크 3.4.1·3.4.2와 같음): `live.ts dailySummary`가 모의·실전 따로 한 통씩(`dailyText`), 실전 통은 서버 실전 키가 있거나 어제 실전 거래가 있을 때만. 시험 `tests/server/daily_test.ts`.
  - 기록·주문 안내의 증거금 = 실제 주문 수량 기준(`entryPlan().used`, 거미줄은 `engine.webMargin`, 1.3.5~ · 바이트데스크 3.3.7과 같음).
  - 텔레그램: 바이트데스크와 **다른 봇**을 쓰라고 화면에 안내(같은 봇이면 명령이 섞임).
  - 이 컨테이너에선 Supabase 주소가 막혀 있음 → 확인은 바이트데스크 프로젝트에서 SQL `net.http_get('https://ywpdwcnzkykbbqocgzew.supabase.co/functions/v1/gd/health')` 후 `net._http_response`로.
- **같은 사이트(matkang.github.io) 분리**: IndexedDB `golddesk`, localStorage 키 앞글자 `gd.`(`store.lsGet/lsSet/lsClear` — 직접 `localStorage` 쓰지 말 것), 캐시 `gd-`, Web Lock `golddesk-engine`, 주문 꼬리표 `gd-…`, 깃허브 연동 파일 `golddesk-sync.json`. '이 기기 데이터 지우기'는 `gd.` 키만 지움.
- 바이트데스크와 같은 바이비트 계좌를 쓰면 바이트데스크 서버의 하루 손실 한도·매매 기록·텔레그램에 금 매매가 섞임 → 앱(실전 연결 화면·가이드)이 **서브 계정**을 권함.
- 프로 화면·안내의 백테스트 숫자는 바이트데스크(코인) 숫자라 뺌 — 금·은·원유로 백테스트하기 전엔 '검증 전'으로만 씀(남의 숫자 베끼지 않음).
- **프로 모드 없음(1.2.0~, 형 지시)**: 바이트데스크의 프로 기능은 일반 오토 기능 — 오토 모드 설정(`#auto`) 맨 아래 '⚡ 추가 기능'(`#auto-more`)에 `RENDER.pro(el)`로 그림(켜고 끄면 바로 저장, 저장 자리는 그대로 `settings.pro`). 설정 메뉴에 프로 칸 없음, 화면 글자에 '프로' 안 씀. `#pro` 주소는 예전 링크용으로 남김.
- 화면 색: 따뜻한 금빛·갈색(`app.css` 남색 계열을 바꿈), `theme-color #17130c`.
- **디자인은 픽셀**(형 지시): 1.1.0에서 둥근 디자인으로 바꿨다가 형이 마음에 안 든다고 해서 1.2.2에서 픽셀로 되돌림(갈무리 글꼴·픽셀 사무실·금괴 아이콘). 새 화면 조각도 픽셀 모양(딱딱한 그림자·네모)으로 맞출 것.

## 배포 순서(앱을 바꿀 때마다)
- 형 지시: 앱을 바꾸면 **묻지 말고 항상 바로 배포**(바이트데스크와 같음).
1. `js/app.js`의 `VERSION`과 `sw.js` 캐시 이름(`gd-x.y.z`)을 같이 올림(`grep -rl "x.y.z" js sw.js | xargs sed -i 's/x.y.z/x.y.w/g'` — 바이트데스크 버전 숫자와 헷갈리지 않게 확인).
2. 테스트 → 커밋 → 그 커밋 해시를 `server.json`에 적고 한 번 더 커밋 → `main`에 push → 서버 `/gd/health`의 `commit`이 새 것인지 확인(5분 안).
3. https://matkang.github.io/goldbot/js/app.js 에 새 `VERSION`이 보이는지 확인(몇 분 걸림).
4. 버전별 백업: GitHub Action이 `v<VERSION>` 태그·Release를 만들었는지 확인(`gh api repos/matkang/goldbot/git/refs/tags/vx.y.z`).

## 클라우드 세션(Claude 앱의 Claude Code)에서 작업할 때
- 작업 브랜치(`claude/...`)에만 올리면 배포 안 됨 → `main`에 합쳐야 Pages에 나감.
- 바이비트 API는 이 컨테이너(지역 차단)에서 안 열릴 수 있음 → 실제 시세 확인·`office_bt_fetch.mjs`는 형 기기나 다른 곳에서.
- 테스트용 브라우저: `/opt/pw-browsers/chromium`이 있으면 `mock.CHROME_PATH`가 그걸 씀.

## 테스트
- 형 지시: **필요한 테스트만**(토큰 아끼기) — 바꾼 곳에 맞는 단위 테스트 + 필요하면 UI 테스트 한두 개.
- `cd tests && python3 full.py`(114개, 약 6분) — 앱 전반. 바꾼 곳에 맞는 파일도 같이: `auto.py`·`auto_both.py`(오토), `live_auto.py`(실전 오토), `office_gate.py`, `lock_ui.py`, `endless_ui.py`, `dupwarn_ui.py`, `swipe_ui.py`, `fit_test.py`, `sfx_test.py`, `manual_ui.py`, `pro_ui.py`, `sync_test.py`(깃허브 연동) 등.
- 단위: `node mkt_unit.mjs`(시장 쉬는 시간: 시간 계산·오토 진입/추가 매수 막힘·백테스트), `node unit.mjs`, `node add_unit.mjs`, `node pro_unit.mjs`, `node strict_unit.mjs`, `node adopt_unit.mjs`, `node paper_unit.mjs`, `node bt_unit.mjs`.
- 바이트데스크 서버 테스트(`srv_ui`, `tg_ui`, `login_ui`, `vault_ui`, `sync_diet`, `server/live_test`)는 아직 안 가져옴(형: 테스트 최소로). `rest_ui.py` = 🌙 쉬는중 · 이메일 가입 화면 · bd에 안 붙는지.
- 로그인하면 설정 메뉴의 깃허브 기기 연동(`#sync`)을 숨김(1.3.6~, 서버가 대신 맞춰 줌 · 실전 키 연동 🔑은 그대로).
- 배경색(1.3.7~1.3.8, 형 · Coin Desk 3.4.4~3.4.6과 같게): 완전 검은색 — `--bg`·`--card`·`--card2` 모두 `#000`(두 `:root` 다, 픽셀 테마 쪽 156줄도) · 남색·짙은 회색 background도 #000 · `.seg button.on` `#26262b` · 선 `#363636`(예전 금빛 갈색 계열을 무채색으로). 금색 강조 `#f5c842`·사무실 그림은 그대로.
- 사무실 그림(1.3.9~, 형): `office.js` 위쪽 벽·바닥 줄무늬·초상화 바탕을 검은색으로(직원·책상·창문·팀 구역 색은 그대로).
- 1.4.0(Coin Desk 3.4.7~3.4.12와 같게): `actions.setTpPct`·`setSlPrice`·`setSlPct`가 지금 가격을 이미 넘은 익절·손절을 쉬운 말로 막음(넘은 % 버튼 흐림) · `engine.setExits` = 실전에서 이미 지난 익절·손절은 시장가로 바로 닫음(모의와 같게) · `app.js PCTS` 5·10~100% · `auto.officeRr`(회의 진입 익절 = 손절 거리 × N, 기본 2, `engine.planOf`) — Gold Desk 데이터 백테스트는 못 함(컨테이너에서 바이비트 막힘) · `runForTxt` 실행 시간 · `strategy.entryNo` 진입 차수 · 사무실 흰 칸막이(`office.js` legEnd = 줄 + 47). 시험 `tests/exits_unit.mjs`.
- 쉬는 종목 표시(1.3.0~): 종목 버튼에 `marketClosed(지금, 0, 종목)`이면 🌙 + '쉬는중'(매매 `renderCoinChips` 1분마다 · 사무실 `renderCoins`).
- 가짜 바이비트(`mock.py`)는 금(`XAUUSDT`)이 기준 가격(60000, 실제 금값과 다름 — 계산 시험용), 나머지는 ×0.05.
- 회의 백테스트(연구용): `node office_bt_fetch.mjs`(바이비트 과거 봉 → `tests/bt_data/`) → `node office_bt.mjs [변형...]`. 변형 이름의 'BTC'는 '그 종목 15분 흐름'을 뜻함. `쉬는시간도` = 쉬는 시간에도 진입.
- 각 테스트는 끝에 `총 N개 중 통과 M개`를 찍음. 새 기능엔 테스트를 같이 추가.

## 지켜온 원칙(바이트데스크에서 이어받음)
- 포지션·오토 상태는 업데이트해도 유지돼야 함(설정 새 항목은 `strategy.merge`로 기본값 채움).
- 실전 바이비트 `createdTime`은 예전 값일 수 있음 → 진입 시각·종료 기록 매칭은 기기가 처음 본 때(`seenAt`) 기준.
- 실전 누적 수익률 = 누적 손익 ÷ 넣은 증거금 합계.
- `index.html` CSP가 `style-src 'self'`라서 HTML 글자 속 `style="…"`는 무시됨 → 길이·위치는 JS로(`el.style.setProperty`, `data-*`).
- 실전 배율은 `LIMITS.maxLev`(30)로 자름(`engine.levFor`).
