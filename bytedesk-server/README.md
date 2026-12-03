# 바이트데스크 24시간 서버 (Supabase)

- 프로젝트: `바이트데스크` (ref `ywpdwcnzkykbbqocgzew`, 서울 ap-northeast-2)
- Edge Function `bd` = 이 폴더의 `index.ts` + `core.ts`
  - `/bd/tick` 1분마다 pg_cron(`bytedesk-tick`)이 부름 — 모의 익절·손절·청산 감시 + 오토 모드
  - `/bd/act` 앱 명령(로그인 필요) · `/bd/signup` 계정 만들기(한 명만) · `/bd/health`
- 서버는 앱 코드(`bytedesk/js/*.js`)를 그대로 씀.
  - 기본: 배포 때 `core.ts`에 import로 묶어 둔 커밋(`BUNDLED`).
  - **자동 따라가기**: 앱과 같이 올라가는 `bytedesk/server.json`의 `{"commit": "..."}`가 다르면, 서버가 5분 안에 그 커밋의 앱 코드를 jsDelivr에서 받아 바꿔 씀(다시 배포 안 해도 됨). 받기·실행이 실패하면 묶어 둔 코드 그대로.
  - 앱을 올릴 때: 앱 커밋 → 그 커밋 해시를 `server.json`에 적어 한 번 더 커밋.
  - 확인: `/bd/health` → `commit`, `how`(bundled/remote), `modsErr`. 미리 시험: `/bd/health?try=<커밋 40자>`.
- 저장: `public.kv` (사용자별 settings, paper, run, logs, tags, meets, prefs, beat)
- 끝난 거래: `public.trades` (모의·실전, 개수 제한 없음) · 합계는 `trade_stats(mode, since)`
- 텔레그램: `public.notify` (봇 토큰·채팅방, 알림 종류). 서버가 5분 넘게 멈추면 `bytedesk-watch` 크론이 알림.
- 백업: `bytedesk-backup` 크론이 매일 03:07(한국) `public.kv_backup`에 통째로(14일 보관).
  - 되살리기 예: `update public.kv k set value=b.value, rev=k.rev+1 from public.kv_backup b where b.day='2026-12-04' and b.user_id=k.user_id and b.key=k.key and k.key='paper';`

## 되돌리기
- 앱: `backup-bytedesk-v1.10.0` 브랜치 = 서버 작업 전 1.10.0. 바로 쓰려면 `bytedesk-backup/` 폴더(https://matkang.github.io/goldbot/bytedesk-backup/).
- 서버 멈추기: SQL `select cron.unschedule('bytedesk-tick');`
