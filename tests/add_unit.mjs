// 오토: 포지션이 있을 때 같은 방향 신호·판정이면 추가 매수(최대 횟수·간격·반대 방향 건너뜀)
import assert from 'node:assert/strict';
globalThis.GD_TEST_OPEN = true; // 주말에 돌려도 시장 열림(쉬는 시간은 mkt_unit.mjs에서 따로)
const J = new URL('../js/', import.meta.url).href;
const state = await import(J + 'state.js');
const paper = await import(J + 'paper.js');
const strategy = await import(J + 'strategy.js');
const engine = await import(J + 'engine.js');
const { S } = state;
let price = 100;
await paper.load(() => price, () => {});
await paper.reset(100000);
S.client = paper.createPaperClient();
S.mode = 'paper';
S.settings = strategy.merge({ auto: { source: 'both', officeTf: '1', tf: '5', firstPct: 10, lev: 10, addMax: 2, addGapMin: 15 } });
S.tickers = { XAUUSDT: { last: 100 } };
S.market = { instrument: async () => ({ tick: 0.01, step: 0.001, minQty: 0.001, maxLev: 100, minNotional: 5 }) };
// 5분봉(신호 없는 횡보)
let t0 = Date.now() - 400 * 300e3;
S.bars = { XAUUSDT: Array.from({ length: 400 }, (_, i) => ({ t: t0 + i * 300e3, o: 100, h: 100.2, l: 99.8, c: 100 + Math.sin(i) * 0.05, v: 1 })) };
let verdict = 'short';
let meetings = 0;
const meetingFor = async (sym) => { meetings += 1; return { sym, final: verdict, conf: 80, summary: '테스트 판정', plan: { entry: 100, sl: 103, tp: 94 } }; };
const officePlan = (m) => { const px = S.tickers[m.sym].last; const dir = m.final === 'long' ? 1 : -1; return { px, sl: px * (1 - dir * 0.03), tp: px * (1 + dir * 0.06), moved: ((px / m.plan.entry) - 1) * 100 * dir, slPct: 3 }; };
const refresh = async () => { S.wallet = await S.client.wallet(); S.positions = await S.client.positions(); };
engine.init({ refresh, meetingFor, barsFor: async () => S.bars.XAUUSDT, officePlan }, false);

// 회의로 연 숏 포지션(1시간 전)
await S.client.setLeverage('XAUUSDT', 10);
await S.client.marketOrder({ symbol: 'XAUUSDT', side: 'Sell', qty: 100, tp: 94, sl: 103 });
const old = Date.now() - 3600e3;
S.run = { on: true, startedAt: old, until: Date.now() + 3600e3, maxTrades: 200, symbols: ['XAUUSDT'], count: 0, env: 'paper', trades: { XAUUSDT: { side: 'short', stage: 1, openedAt: old, lev: 10, src: 'office', tp: 94, sl: 103 } } };
await refresh();
const size = () => (S.positions.find((p) => p.symbol === 'XAUUSDT') || {}).size || 0;
const s0 = size();

await engine.serverTick();
await refresh();
assert.equal(size(), s0, '같은 방향 판정 1번째 → 아직 안 넣음(한 번 더 확인)');
assert.equal(S.run.trades.XAUUSDT.vote.n, 1);
assert.ok(state.S.logs.some((l) => /1\/2번 — 다음 회의에서 한 번 더/.test(l.text)), '기록: 1/2');
S.run.seen = {};
await engine.serverTick();
await refresh();
const s1 = size();
assert.ok(s1 > s0, `같은 방향 판정 2번 연속 → 추가 매수 (${s0} → ${s1})`);
assert.equal(S.run.trades.XAUUSDT.adds, 1);
const p1 = S.positions[0];
assert.ok(Math.abs(p1.tp - 94) < 0.02 && Math.abs(p1.sl - 103) < 0.02, `익절·손절 다시 걸림 ${p1.tp}/${p1.sl}`);
assert.ok(state.S.logs.some((l) => /추가 매수 \(1\/2\)/.test(l.text)), '기록');

// 간격(15분) 안에는 또 안 넣음
await engine.serverTick(); await refresh();
assert.equal(size(), s1, '간격 안에는 추가 없음');

// 간격 지난 뒤 → 두 번째 추가(중간에 확신도 낮은 판정이 끼면 처음부터 다시 셈)
S.run.trades.XAUUSDT.lastAddAt = Date.now() - 16 * 60e3;
S.run.seen = {};
await engine.serverTick(); await refresh();
let conf = 60; const mf = meetingFor;
S.run.seen = {};
engine.init({ refresh, meetingFor: async (sym) => ({ ...(await mf(sym)), conf }), barsFor: async () => S.bars.XAUUSDT, officePlan }, false);
await engine.serverTick(); await refresh();
assert.equal(size(), s1, '확신도 60% 판정 → 안 넣음');
assert.equal(S.run.trades.XAUUSDT.vote, null, '연속 셈 초기화');
conf = 80;
S.run.seen = {}; await engine.serverTick(); await refresh();
assert.equal(size(), s1, '다시 1번째');
S.run.seen = {}; await engine.serverTick(); await refresh();
const s2 = size();
assert.ok(s2 > s1, '두 번째 추가');
assert.equal(S.run.trades.XAUUSDT.adds, 2);

// 최대 횟수(2) 넘으면 회의도 안 함
S.run.trades.XAUUSDT.lastAddAt = Date.now() - 16 * 60e3; S.run.seen = {};
const mBefore = meetings;
await engine.serverTick(); await refresh();
assert.equal(size(), s2, '최대 횟수 뒤엔 추가 없음');
assert.equal(meetings, mBefore, '최대 횟수 뒤엔 회의도 안 함');

// 반대 방향 판정이면 그대로
S.run.trades.XAUUSDT.adds = 0; S.run.trades.XAUUSDT.lastAddAt = Date.now() - 16 * 60e3; S.run.seen = {};
verdict = 'long';
await engine.serverTick(); await refresh();
assert.equal(size(), s2, '반대 방향 판정 → 그대로');
assert.ok(S.positions[0].side === 'short');

// 0회 = 끔
verdict = 'short'; S.settings.auto.addMax = 0; S.run.seen = {};
await engine.serverTick(); await refresh();
assert.equal(size(), s2, '0회면 안 넣음');

// 가격이 불리하게 많이 움직였으면 건너뜀(숏인데 +2% 상승 → moved -2 < -1.5)
S.settings.auto.addMax = 3; S.settings.auto.addConfirm = 1; S.run.seen = {}; S.tickers.XAUUSDT.last = 102; price = 102;
await engine.serverTick(); await refresh();
assert.equal(size(), s2, '불리하게 움직이면 건너뜀');
// 이미 목표의 60% 넘게 간 숏(평단 ~100, 목표 94 → 96이면 67%) → 안 넣음
S.run.seen = {}; S.run.trades.XAUUSDT.lastAddAt = Date.now() - 16 * 60e3; S.tickers.XAUUSDT.last = 96; price = 96;
engine.init({ refresh, meetingFor: async (sym) => ({ ...(await mf(sym)), conf: 80, plan: { entry: 96, sl: 98.9, tp: 90.2 } }), barsFor: async () => S.bars.XAUUSDT, officePlan }, false);
await engine.serverTick(); await refresh();
assert.ok(S.positions.length === 0 || size() === s2, '목표 가까우면 안 넣음');
assert.ok(state.S.logs.some((l) => /이미 목표의 \d+%까지 와서/.test(l.text)) || S.positions.length === 0, '기록: 목표 근처');
// 그 종목 15분 흐름이 뚜렷이 오르면 숏 추가 매수 안 함
{
  const up = Array.from({ length: 120 }, (_, i) => ({ t: i * 900e3, o: 100 + i, h: 101 + i, l: 99 + i, c: 100.5 + i, v: 1 }));
  S.tickers.XAUUSDT.last = 99; price = 99; S.settings.auto.addConfirm = 1; S.settings.auto.btcAlign = true;
  S.run.seen = {}; S.run.trades.XAUUSDT.adds = 0; S.run.trades.XAUUSDT.lastAddAt = Date.now() - 16 * 60e3;
  engine.init({ refresh, meetingFor: async (sym) => ({ ...(await mf(sym)), conf: 85, plan: { entry: 99, sl: 102, tp: 93 } }), barsFor: async (sym, tf) => (tf === '15' ? up : S.bars.XAUUSDT), officePlan }, false);
  const before = size();
  await new Promise((r) => setTimeout(r, 0));
  await engine.serverTick(); await refresh();
  assert.equal(size(), before, '15분 흐름 오름 → 숏 추가 안 함');
  assert.ok(state.S.logs.some((l) => /15분 흐름\(오름\)과 반대라 건너뜀/.test(l.text)), '기록: 15분 흐름 반대');
}
console.log('add unit tests passed');
process.exit(0);
