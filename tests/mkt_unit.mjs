// 시장 쉬는 시간(금·은·원유 = 미국 CME 시간): 매일 오후 5~6시(뉴욕) + 금 오후 5시 ~ 일 오후 6시, 앞뒤 15분 여유
//   오토는 이때 새 진입·추가 매수를 쉼(기록은 쉬는 시간마다 한 번) · 백테스트도 같은 규칙 · 설정 mktHours 끄면 예전처럼
import assert from 'node:assert/strict';
const J = new URL('../js/', import.meta.url).href;
const state = await import(J + 'state.js');
const paper = await import(J + 'paper.js');
const strategy = await import(J + 'strategy.js');
const engine = await import(J + 'engine.js');
const backtest = await import(J + 'backtest.js');
const { S } = state;
let pass = 0; let total = 0;
const check = (name, ok, info = '') => { total += 1; if (ok) pass += 1; console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : ` ${info}`}`); };
const T = (s) => Date.parse(s);
const { marketClosed: mc, nextOpen } = strategy;

// ── 1. 시간 계산(겨울 = 뉴욕 UTC−5, 여름 = UTC−4) ──
check('M1 토요일 = 주말', mc(T('2026-12-05T10:00:00Z')) === 'weekend');
check('M2 금 16:40(뉴욕, 겨울) = 열림', mc(T('2026-12-04T21:40:00Z')) === null);
check('M3 금 16:50(닫히기 15분 전) = 주말', mc(T('2026-12-04T21:50:00Z')) === 'weekend');
check('M4 일 18:10(열린 지 10분) = 아직 주말', mc(T('2026-12-06T23:10:00Z')) === 'weekend');
check('M5 일 18:20 = 열림', mc(T('2026-12-06T23:20:00Z')) === null);
check('M6 화 17:30(겨울) = 하루 휴장', mc(T('2026-12-08T22:30:00Z')) === 'break');
check('M7 화 18:20(겨울) = 열림', mc(T('2026-12-08T23:20:00Z')) === null);
check('M8 수 17:30(여름) = 하루 휴장', mc(T('2026-07-08T21:30:00Z')) === 'break');
check('M9 수 17:30 UTC−5로 보면 열린 시각(여름엔 22:30Z가 18:30) = 열림', mc(T('2026-07-08T22:30:00Z')) === null);
check('M10 서머타임 시작 날(3/8 일) 18:20 EDT = 열림', mc(T('2026-03-08T22:20:00Z')) === null);
check('M11 서머타임 끝난 날(11/1 일) 18:20 EST = 열림', mc(T('2026-11-01T23:20:00Z')) === null);
check('M12 pad 0이면 16:50도 열림', mc(T('2026-12-04T21:50:00Z'), 0) === null);
check('M13 다음 열림 = 일 18:15(뉴욕)', new Date(nextOpen(T('2026-12-05T10:00:00Z'))).toISOString() === '2026-12-06T23:15:00.000Z', new Date(nextOpen(T('2026-12-05T10:00:00Z'))).toISOString());
check('M14 열려 있으면 nextOpen = 지금', nextOpen(T('2026-12-08T15:00:00Z')) === T('2026-12-08T15:00:00Z'));
check('M15 기본값 mktHours 켬', strategy.DEFAULTS.auto.mktHours === true && strategy.merge({}).auto.mktHours === true);
check('M16 예전 설정(값 없음)도 켬', strategy.merge({ auto: { lev: 10 } }).auto.mktHours === true);
// 환율(fx): 주말만 · 지수(us): 평일 9:30~16:00(뉴욕)만
check('F1 환율: 평일 17:30(뉴욕) = 열림(매일 휴장 없음)', mc(T('2026-12-08T22:30:00Z'), 15, 'USDJPYUSDT') === null);
check('F2 환율: 토요일 = 주말', mc(T('2026-12-05T10:00:00Z'), 15, 'EURUSDUSDT') === 'weekend');
check('F3 환율: 일 17:20(뉴욕) = 열림(금속보다 1시간 일찍)', mc(T('2026-12-06T22:20:00Z'), 15, 'GBPUSDUSDT') === null && mc(T('2026-12-06T22:20:00Z')) === 'weekend');
check('F4 지수: 화 10:00(뉴욕) = 열림', mc(T('2026-12-08T15:00:00Z'), 15, 'SPYUSDT') === null);
check('F5 지수: 화 09:40(열린 지 10분) = 닫힘 · 화 20:00 = 닫힘', mc(T('2026-12-08T14:40:00Z'), 15, 'QQQUSDT') === 'night' && mc(T('2026-12-09T01:00:00Z'), 15, 'QQQUSDT') === 'night');
check('F6 지수: 토요일 = 주말 · 다음 열림 = 월 09:45(뉴욕)', mc(T('2026-12-05T15:00:00Z'), 15, 'SPYUSDT') === 'weekend' && new Date(nextOpen(T('2026-12-05T15:00:00Z'), 15, 'SPYUSDT')).toISOString() === '2026-12-07T14:45:00.000Z');
check('F7 종목 9개(원/달러 포함) · 바이트데스크 코인과 안 겹침', strategy.COINS.length === 9 && strategy.short('USDKRWUSDT') === '원/달러' && mc(T('2026-12-08T22:30:00Z'), 15, 'USDKRWUSDT') === null && !strategy.COINS.some((c) => ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'XRPUSDT', 'DOGEUSDT'].includes(c)) && strategy.short('QQQUSDT') === '나스닥100');
check('M17 종목·이름', strategy.COINS.slice(0, 3).join() === 'XAUUSDT,XAGUSDT,CLUSDT' && strategy.DEFAULTS.auto.symbols.join() === 'XAUUSDT,XAGUSDT,CLUSDT' && strategy.short('XAUUSDT') === '금' && strategy.short('CLUSDT') === '원유' && strategy.tick('XAGUSDT') === 'XAG');

// ── 2. 오토: 쉬는 시간엔 새 진입 안 함(지금 시각을 쉬는 시간으로 만들려고 Date.now를 바꿈) ──
let price = 100;
await paper.load(() => price, () => {});
S.mode = 'paper';
S.tickers = { XAUUSDT: { last: 100 } };
S.market = { instrument: async () => ({ tick: 0.01, step: 0.001, minQty: 0.001, maxLev: 100, minNotional: 5 }) };
const t0 = Date.now() - 400 * 300e3;
S.bars = { XAUUSDT: Array.from({ length: 400 }, (_, i) => ({ t: t0 + i * 300e3, o: 100, h: 100.2, l: 99.8, c: 100 + Math.sin(i) * 0.05, v: 1 })) };
const officePlan = (m) => { const px = S.tickers[m.sym].last; const dir = m.final === 'long' ? 1 : -1; return { px, sl: px * (1 - dir * 0.03), tp: px * (1 + dir * 0.06), moved: 0, slPct: 3 }; };
const refresh = async () => { S.wallet = await S.client.wallet(); S.positions = await S.client.positions(); };
const realNow = Date.now;
async function tryOpen(at, mktHours = true) {
  Date.now = () => at;
  try {
    await paper.reset(100000);
    S.client = paper.createPaperClient();
    S.settings = strategy.merge({ auto: { source: 'office', officeTf: '1', tf: '5', firstPct: 10, lev: 10, btcAlign: false, mktHours }, pro: { v: 3 } });
    S.logs = [];
    S.run = { on: true, startedAt: at, until: at + 3600e3, maxTrades: 200, symbols: ['XAUUSDT'], count: 0, env: 'paper', trades: {} };
    engine.init({ refresh, meetingFor: async (sym) => ({ sym, final: 'long', conf: 80, summary: '테스트', plan: { entry: 100, sl: 97, tp: 106 } }), barsFor: async () => S.bars.XAUUSDT, officePlan }, false);
    await refresh();
    await engine.serverTick(); await refresh();
    return S.positions.length > 0;
  } finally { Date.now = realNow; }
}
const SAT = T('2026-12-05T10:00:00Z');
const TUE = T('2026-12-08T15:00:00Z');
const BRK = T('2026-12-08T22:30:00Z');
check('E1 평일 낮 = 들어감', await tryOpen(TUE));
check('E2 토요일 = 안 들어감', !(await tryOpen(SAT)));
check('E3 기록: 주말 휴장이라 쉼 + 다시 여는 시각(한국 시간 월 08:15)', S.logs.some((l) => /시장 주말 휴장이라 새 진입·추가 매수를 쉬어요\(한국 시간 12\/7 08:15에 다시\)/.test(l.text)), JSON.stringify(S.logs.map((l) => l.text)));
check('E4 하루 휴장 시간 = 안 들어감', !(await tryOpen(BRK)));
check('E5 기록: 하루 휴장 시간', S.logs.some((l) => /하루 휴장 시간이라/.test(l.text)));
check('E6 설정 끄면(mktHours false) 토요일에도 들어감', await tryOpen(SAT, false));
// 기록은 쉬는 시간마다 한 번만
Date.now = () => SAT;
try {
  S.logs = [];
  S.run.trades = {}; await paper.reset(100000); S.client = paper.createPaperClient();
  S.settings.auto.mktHours = true;
  for (let i = 0; i < 3; i += 1) await engine.serverTick();
} finally { Date.now = realNow; }
check('E7 같은 쉬는 시간 기록은 한 번', S.logs.filter((l) => /휴장이라/.test(l.text)).length === 1, String(S.logs.filter((l) => /휴장이라/.test(l.text)).length));

// ── 3. 추가 매수도 쉼: 열린 오토 포지션이 있어도 쉬는 시간엔 추가 안 함(같은 상황을 평일에 돌린 대조군은 추가됨) ──
async function addAt(at) {
  await tryOpen(TUE);
  const size0 = S.positions[0] && S.positions[0].size;
  Date.now = () => at;
  try {
    S.settings.auto.addGapMin = 1;
    S.settings.auto.addConfirm = 1;
    const t = S.run.trades.XAUUSDT;
    if (t) { t.openedAt = at - 3600e3; t.lastAddAt = 0; }
    S.run.until = at + 3600e3;
    engine.init({ refresh, meetingFor: async (sym) => ({ sym, final: 'long', conf: 90, summary: '테스트', plan: { entry: 100, sl: 97, tp: 106 } }), barsFor: async () => S.bars.XAUUSDT, officePlan }, false);
    S.run.seen = {};
    await engine.serverTick(); await refresh();
  } finally { Date.now = realNow; }
  return { size0, size1: S.positions[0] && S.positions[0].size };
}
const ctl = await addAt(TUE + 2 * 3600e3);
check('E8a 대조: 평일엔 같은 방향 판정으로 추가 매수됨', ctl.size1 > ctl.size0, `${ctl.size0} → ${ctl.size1}`);
const wk = await addAt(SAT);
check('E8 쉬는 시간엔 추가 매수 안 함', wk.size1 === wk.size0, `${wk.size0} → ${wk.size1}`);

// ── 4. 백테스트도 같은 규칙: 쉬는 시간에 닫히는 봉엔 신호 없음 ──
const n = 2400; // 5분봉 약 8일(주말 포함)
const b0 = T('2026-11-30T00:00:00Z');
const bars = Array.from({ length: n }, (_, i) => { const c = 100 + Math.sin(i / 3) * 2 + Math.sin(i / 17) * 3; return { t: b0 + i * 300e3, o: c - 0.1, h: c + 0.6, l: c - 0.6, c, v: 1 }; });
const P = backtest.prepare(bars, '5');
const cfg = strategy.merge({}).auto;
let inClosed = 0; let open = 0;
for (let i = 0; i < n; i += 1) { const s = backtest.signalAt(bars, P, i, cfg); if (s) { if (mc(bars[i].t + 300e3)) inClosed += 1; else open += 1; } }
check('B1 백테스트: 쉬는 시간 신호 0개', inClosed === 0 && open > 0, `쉬는 시간 ${inClosed} · 열린 시간 ${open}`);
let off = 0;
for (let i = 0; i < n; i += 1) { const s = backtest.signalAt(bars, P, i, { ...cfg, mktHours: false }); if (s && mc(bars[i].t + 300e3)) off += 1; }
check('B2 백테스트: 끄면 쉬는 시간에도 신호', off > 0, String(off));

console.log(`총 ${total}개 중 통과 ${pass}개`);
assert.equal(pass, total);
