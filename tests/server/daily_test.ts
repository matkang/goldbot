// 텔레그램 '어제 성적'(1.3.5~): 모의·실전 따로 한 통씩, 같은 모양 — cd tests/server && deno run -A daily_test.ts
import { dailyText } from '../../server/live.ts';
const R: boolean[] = [];
const check = (n: string, ok: boolean, got?: unknown) => { R.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'} ${n}${ok ? '' : ` — ${JSON.stringify(got)}`}`); };
const rows = (ps: number[]) => ps.map((pnl) => ({ pnl }));
const t = dailyText('2026-12-07', [
  { tag: '모의', rows: rows([500, 400, -50, 10.3, -55]), bal: 13946.81, pos: 0, auto: false },
  { tag: '실전', rows: rows([10, -5.2]), bal: 1234.5, pos: 4, auto: true },
]);
check('DY1 모의·실전 두 통', t.length === 2, t);
check('DY2 모의 통 모양', t[0] === '📊 [모의] 어제(12/07) 성적\n거래 5회 · 승 3 패 2 (60%) · 손익 +805.30 USDT\n잔고 13,946.81 USDT · 열린 포지션 0개 · 오토 꺼짐', t[0]);
check('DY3 실전 통 모양', t[1] === '📊 [실전] 어제(12/07) 성적\n거래 2회 · 승 1 패 1 (50%) · 손익 +4.80 USDT\n잔고 1,234.50 USDT · 열린 포지션 4개 · 오토 켜짐', t[1]);
const u = dailyText('2026-12-07', [{ tag: '실전', rows: [], bal: null, pos: null, auto: false }]);
check('DY4 잔고·포지션 못 받으면', u[0].endsWith('거래 0회 · 손익 +0.00 USDT\n잔고·포지션 확인 못 함 · 오토 꺼짐'), u);
const v = dailyText('2026-12-07', [{ tag: '실전', rows: [], bal: 50, pos: null, auto: false }]);
check('DY5 하나만 못 받으면 그 칸만', v[0].endsWith('잔고 50.00 USDT · 열린 포지션 ?개 · 오토 꺼짐'), v);
console.log(`총 ${R.length}개 중 통과 ${R.filter(Boolean).length}개`);
