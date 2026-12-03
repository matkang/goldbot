# 바이트데스크 24시간 서버 (Supabase)

- 프로젝트: `바이트데스크` (ref `ywpdwcnzkykbbqocgzew`, 서울 ap-northeast-2)
- Edge Function `bd` = 이 폴더의 `index.ts` + `core.ts`
  - `/bd/tick` 1분마다 pg_cron(`bytedesk-tick`)이 부름 — 모의 익절·손절·청산 감시 + 오토 모드
  - `/bd/act` 앱 명령(로그인 필요) · `/bd/signup` 계정 만들기(한 명만) · `/bd/health`
- 서버는 앱 코드(`bytedesk/js/*.js`)를 jsDelivr로 **커밋 고정**해서 씀(`core.ts`의 import 주소). 앱 엔진을 고치면 그 커밋으로 바꿔 다시 배포.
- 저장: `public.kv` (사용자별 settings, paper, run, logs, tags, meets, prefs, beat)

## 되돌리기
- 앱: `backup-bytedesk-v1.10.0` 브랜치 = 서버 작업 전 1.10.0. 바로 쓰려면 `bytedesk-backup/` 폴더(https://matkang.github.io/goldbot/bytedesk-backup/).
- 서버 멈추기: SQL `select cron.unschedule('bytedesk-tick');`
