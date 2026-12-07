// 이미 지난 익절·손절(3.4.7~): 실전은 바이비트가 10001로 거절 → 오토는 모의처럼 바로 닫고, 수동 버튼은 쉬운 말로 막음
import assert from 'node:assert/strict';
const J = new URL('../js/', import.meta.url).href;
const state = await import(J + 'state.js');
const paper = await import(J + 'paper.js');
const engine = await import(J + 'engine.js');
const act = await import(J + 'actions.js');
const { S } = state;
let pass = 0; let total = 0;
const check = (name, ok, info = '') => { total += 1; if (ok) pass += 1; console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : ` ${info}`}`); };
S.market = { instrument: async () => ({ tick: 0.01, step: 0.001, minQty: 0.001, maxLev: 100, minNotional: 5 }) };
S.logs = []; S.tags = [];
engine.init({ refresh: async () => {} }, false);

// 가짜 실전 바이비트: 지난 익절·손절은 진짜처럼 10001로 거절
function liveClient() {
  const c = { env: 'live', calls: [] };
  c.setTpSl = async (sym, o) => {
    c.calls.push(['tpsl', o]);
    const px = S.tickers[sym].last;
    if ((o.tp && o.tp <= px) || (o.sl && o.sl >= px)) { const e = new Error('10001'); e.code = 10001; throw e; } // 롱 기준
    return {};
  };
  c.marketOrder = async (o) => { c.calls.push(['order', o]); return {}; };
  return c;
}
const long = { symbol: 'XAUUSDT', side: 'long', size: 2, avg: 100, lev: 10, mark: 0 };
const short = { symbol: 'XAUUSDT', side: 'short', size: 2, avg: 100, lev: 10, mark: 0 };

S.client = liveClient(); S.tickers = { XAUUSDT: { last: 110 } };
let r = await engine.setExits('XAUUSDT', long, { tp: 105 });
check('E1 실전 롱 익절이 이미 지남 → 시장가로 전부 닫음(10001 안 남)', r === true && S.client.calls.length === 1 && S.client.calls[0][0] === 'order' && S.client.calls[0][1].reduceOnly && S.client.calls[0][1].side === 'Sell' && Number(S.client.calls[0][1].qty) === 2, JSON.stringify(S.client.calls));
check('E2 기록에 이유', S.logs.some((l) => /익절 가격 105을 이미 지나서 바로 닫았어요/.test(l.text)), JSON.stringify(S.logs.slice(0, 2)));

S.client = liveClient(); S.tickers = { XAUUSDT: { last: 100 } };
r = await engine.setExits('XAUUSDT', long, { tp: 105 });
check('E3 아직 안 지남 → 예전처럼 익절만 걸기', r === false && S.client.calls.length === 1 && S.client.calls[0][0] === 'tpsl');

S.client = liveClient(); S.tickers = { XAUUSDT: { last: 100 } };
r = await engine.setExits('XAUUSDT', long, { sl: 101 });
check('E4 롱 손절이 이미 지남 → 닫음', r === true && S.client.calls[0][0] === 'order');

S.client = liveClient(); S.tickers = { XAUUSDT: { last: 94 } };
r = await engine.setExits('XAUUSDT', short, { tp: 95, sl: 103 });
check('E5 숏 익절이 이미 지남 → Buy로 닫음', r === true && S.client.calls[0][1].side === 'Buy');

S.client = liveClient(); S.client.env = 'paper'; S.tickers = { XAUUSDT: { last: 94 } };
let threw = false;
try { r = await engine.setExits('XAUUSDT', short, { tp: 99 }); } catch { threw = true; }
check('E6 모의는 예전 그대로(모의가 알아서 다음 가격에 닫음)', S.client.calls[0][0] === 'tpsl' && r === false && !threw);

// 수동 버튼(모의 계좌로)
await paper.load(() => 100, () => {});
await paper.reset(10000);
S.mode = 'paper';
S.client = paper.createPaperClient();
S.tickers = { XAUUSDT: { last: 100 } };
await S.client.marketOrder({ symbol: 'XAUUSDT', side: 'Buy', qty: 10, lev: 10 });
S.positions = await S.client.positions();
S.tickers = { XAUUSDT: { last: 103 } }; // 롱 +30%(10배)
let msg = '';
try { await act.setTpPct({ sym: 'XAUUSDT', tpPct: 20 }); } catch (e) { msg = e.message; }
check('E7 수동: 이미 넘은 익절 % → 쉬운 말로 막음', /이미 수익률 20%를 넘었어요/.test(msg), msg);
msg = '';
try { await act.setTpPct({ sym: 'XAUUSDT', tpPct: 50 }); } catch (e) { msg = e.message; }
check('E8 수동: 아직 안 넘은 % 는 그대로 걸림', msg === '', msg);
msg = '';
try { await act.setSlPct({ sym: 'XAUUSDT', slPct: 30 }); } catch (e) { msg = e.message; }
check('E10 수동 손절 % 걸기(평단 100·10배·30% → 97)', msg === '' && Math.abs((await S.client.positions())[0].sl - 97) < 1e-6, msg + ' ' + JSON.stringify((await S.client.positions())[0]));
S.tickers = { XAUUSDT: { last: 98 } }; // 손실 -20%
msg = '';
try { await act.setSlPct({ sym: 'XAUUSDT', slPct: 10 }); } catch (e) { msg = e.message; }
check('E11 이미 넘은 손실률 → 쉬운 말로 막음', /이미 손실률 -10%를 넘었어요/.test(msg), msg);
S.tickers = { XAUUSDT: { last: 103 } };
msg = '';
try { await act.setSlPrice({ sym: 'XAUUSDT', price: 104 }); } catch (e) { msg = e.message; }
check('E9 수동: 롱 손절을 지금 가격 위로 → 쉬운 말로 막음', /손절은 지금 가격\(103\)보다 아래로만/.test(msg), msg);

// 회의 진입 익절 거리(auto.officeRr, 3.4.9~)
const strategy = await import(J + 'strategy.js');
engine.init({ refresh: async () => {}, officePlan: (m) => (m.final === 'long' ? { px: 100, sl: 98, tp: 104, moved: 0, slPct: 2 } : { px: 100, sl: 102, tp: 96, moved: 0, slPct: 2 }) }, false);
S.settings = strategy.merge({});
check('R1 기본값 2 = 판정 그대로', strategy.merge({}).auto.officeRr === 2 && engine.planOf({ final: 'long' }).tp === 104);
S.settings = strategy.merge({ auto: { officeRr: 1 } });
check('R2 1배 → 롱 익절이 손절 거리만큼(102)', engine.planOf({ final: 'long' }).tp === 102 && engine.planOf({ final: 'long' }).sl === 98);
S.settings = strategy.merge({ auto: { officeRr: 1.5 } });
check('R3 1.5배 → 숏 익절 97', Math.abs(engine.planOf({ final: 'short' }).tp - 97) < 1e-9);

// 진입 차수 표시(3.4.12~): 처음 1차 · 추가 매수·물타기마다 +1
check('N1 처음 진입 = 1차', strategy.entryNo({ stage: 1 }) === 1 && strategy.entryNo({}) === 1);
check('N2 같은 방향 추가 매수 2번 → 3차', strategy.entryNo({ stage: 1, adds: 2 }) === 3);
check('N3 물타기 2단계 + 추가 1번 → 3차', strategy.entryNo({ stage: 2, adds: 1 }) === 3);

console.log(`\n총 ${total}개 중 통과 ${pass}개`);
if (pass !== total) process.exit(1);
