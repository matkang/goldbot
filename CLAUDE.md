# 이 저장소

- 루트(`index.html`, `sw.js`, `manifest.json`)는 예전 금(XAUUSD) 자동매매 웹앱 **Gold Bot**.
- 지금 주로 작업하는 건 **바이트데스크**(바이비트 코인 선물 자동매매 PWA)이고, 아래는 전부 바이트데스크 이야기.

사용자는 "형". 대답·UI 문구·코드 주석은 모두 한국어로, 쉬운 말로 써요.

# 바이트데스크 구조

| 폴더 | 내용 |
|---|---|
| `bytedesk/` | 앱(바닐라 ES 모듈 PWA, 빌드 없음). GitHub Pages로 바로 배포: https://matkang.github.io/goldbot/bytedesk/ |
| `bytedesk/js/` | `app.js`(화면 전부), `engine.js`(오토 모드), `strategy.js`(규칙·설정 기본값 `DEFAULTS`·`merge`), `analysis.js`(회의 판정), `bybit.js`(API), `paper.js`(모의 계좌), `state.js`(전역 상태 `S`·로그·꼬리표 `tags`), `cloud.js`(Supabase 연결), `closewatch.js`(진입·종료 감지), `keyvault.js`(키 암호화 동기화), `officeview.js`(사무실 화면) |
| `bytedesk/server.json` | 서버가 따라갈 앱 커밋 `{"commit": "<sha>"}` |
| `bytedesk-server/` | Supabase Edge Function `bd` 원본(`index.ts`, `core.ts`, `live.ts`) + README |
| `bytedesk-tests/` | Playwright UI 테스트(가짜 바이비트 `mock.py`), 단위 테스트(`*.mjs`), 서버 테스트(`server/live_test.ts`, Deno) |
| `bytedesk-backup/` | 서버 작업 전 1.10.0 사본(되돌리기용) |

## 서버(Supabase, 무료 플랜)
- 프로젝트 ref `ywpdwcnzkykbbqocgzew`(서울). Edge Function **`bd`**, `verify_jwt` = false(함수가 직접 로그인 확인).
- 크론: `bytedesk-tick`(1분, 모의·오토·실전) · `bytedesk-watch-live`(15초, 실전 포지션 감시 → 텔레그램) · `bytedesk-watch`(서버 멈춤 알림) · `bytedesk-backup`(매일 03:07 KST).
- 서버는 **앱 코드를 그대로** 씀: `core.ts`의 `loadCommit`이 `server.json` 커밋의 `bytedesk/js/*.js`를 jsDelivr에서 받아 `toFactory`로 실행(원격 동적 import는 Supabase에서 안 됨). 실패하면 `BUNDLED` 커밋 코드.
- 표: `kv`(사용자별 settings·paper·run·logs·tags·meets·prefs·livepos·livesrv·liveguard, `rev`로 동시 수정 막음), `trades`(+ RPC `trade_stats`, `margin` 포함), `notify`(텔레그램), `live_key`(서버가 맡은 실전 키, 서비스 키로 AES-GCM), `kv_backup`, `app_secret`.
- 실전 안전장치(`live.ts`): 5개 코인만 · 레버리지 `strategy.LIMITS.maxLev`(30) · 한 번 증거금 잔고 50% · 하루 **매매** 손실 50%(출금·입금은 손실 아님) · 텔레그램 `/stop`.
- 한 isolate 안에서 tick·act·watch는 `serial()`로 하나씩(앱 모듈의 전역 상태 `S`를 같이 쓰기 때문).

## 배포 순서(앱을 바꿀 때마다)
1. `bytedesk/js/app.js`의 `VERSION`과 `bytedesk/sw.js` 캐시 이름을 같이 올림(`grep -rl "x.y.z" bytedesk | xargs sed -i 's/x.y.z/x.y.w/g'`).
2. 테스트 → 커밋.
3. 그 커밋 해시를 `bytedesk/server.json`에 적고 한 번 더 커밋 → push.
4. `curl -s https://ywpdwcnzkykbbqocgzew.supabase.co/functions/v1/bd/health`에 새 `commit`이 보일 때까지 확인(5분 안).

서버 코드(`bytedesk-server/*.ts`)를 바꿨을 땐 함수를 다시 배포해야 함:
- Supabase MCP가 있으면 `deploy_edge_function`(name `bd`, entrypoint `index.ts`, `verify_jwt` false, 세 파일 전부).
- 또는 CLI: `mkdir -p supabase/functions/bd && cp bytedesk-server/*.ts supabase/functions/bd/ && supabase functions deploy bd --project-ref ywpdwcnzkykbbqocgzew --no-verify-jwt` (끝나면 `supabase/` 폴더는 지움).
- 배포 전 `cd bytedesk-tests/server && deno run -A live_test.ts` 통과 확인.

## 클라우드 세션(Claude 앱의 Claude Code)에서 작업할 때
- 앱은 GitHub Pages가 **`main` 브랜치**를 그대로 내보냄 → 작업 브랜치(`claude/...`)에만 올리면 배포 안 됨. 형이 배포를 원하면 `main`에 합친 뒤 위 배포 순서(4번 `/bd/health` 확인까지)를 끝내야 함.
- 서버 함수 배포·SQL은 Supabase 커넥터(MCP)가 연결돼 있을 때만 가능. 없으면 형에게 claude.ai에서 Supabase 커넥터 연결을 부탁.
- 테스트용 브라우저: `pip install playwright && python3 -m playwright install --with-deps chromium`(시스템 크롬이 없으면 `mock.CHROME_PATH`가 None → Playwright 크로미움 사용). Deno는 `curl -fsSL https://deno.land/install.sh | sh` 또는 `npm i -g deno`.

## 테스트
- 준비: `pip install playwright && playwright install chromium` · Node 18+ · Deno.
- `cd bytedesk-tests && python3 full.py`(114개, 약 6분) — 앱 전반. 바꾼 곳에 맞는 파일도 같이: `auto.py`·`auto_both.py`(오토), `live_auto.py`(실전 오토), `office_gate.py`(회의 진입 기준), `srv_ui.py`(서버 실전 카드), `tg_ui.py`(텔레그램), `vault_ui.py`(키 동기화), `swipe_ui.py`(밀어서 화면 넘기기), `fit_test.py`(글자 맞춤).
- 단위: `node add_unit.mjs`, `node unit.mjs`. 서버: `cd server && deno run -A live_test.ts`.
- 각 테스트는 끝에 `총 N개 중 통과 M개`를 찍음. 새 기능엔 테스트를 같이 추가.

## 지켜온 원칙
- 포지션·오토 상태는 업데이트해도 유지돼야 함(설정 새 항목은 `strategy.merge`로 기본값 채움).
- 실전 바이비트 `createdTime`은 예전 값일 수 있음 → 진입 시각·종료 기록 매칭은 서버/기기가 처음 본 때(`seenAt`)·크기 바뀐 때(`szAt`) 기준.
- 실전 텔레그램 알림은 서버가 실전 키를 맡고 있으면 **서버 감시만** 보냄(기기 relay 무시).
- 실전 누적 수익률 = 누적 손익 ÷ 넣은 증거금 합계(잔고로 거꾸로 계산하지 않음).
- 지금은 계정 한 명만(`/bd/signup`이 두 번째 가입을 막음).
