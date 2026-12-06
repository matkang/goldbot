import assert from 'node:assert/strict';
globalThis.GD_TEST_OPEN = true; // 주말에 돌려도 시장 열림(쉬는 시간은 mkt_unit.mjs에서 따로)
const paper = await import(new URL('../js/paper.js', import.meta.url).href);
let price = 100;
await paper.load(() => price, () => {});
await paper.reset(1000);
const c = paper.createPaperClient();
await c.setLeverage('XAUUSDT', 10);
// 잔고 부족
await assert.rejects(c.marketOrder({ symbol: 'XAUUSDT', side: 'Buy', qty: 200 }), (e) => e.code === 110007);
// 정상 진입: 증거금 100*50/10=500
await c.marketOrder({ symbol: 'XAUUSDT', side: 'Buy', qty: 50 });
let w = await c.wallet();
assert.ok(Math.abs(w.available - (1000 - 50*100*0.00055 - 500)) < 1e-6, 'available');
// 반대 방향 거부
await assert.rejects(c.marketOrder({ symbol: 'XAUUSDT', side: 'Sell', qty: 1 }), /반대 방향/);
// 줄일 포지션 없음
await assert.rejects(c.marketOrder({ symbol: 'XAGUSDT', side: 'Sell', qty: 1, reduceOnly: true }), (e) => e.code === 110017);
// 손익 계산: 가격 +2% → upl = 2*50 = 100, ROE 20%
price = 102;
let [p] = await c.positions();
assert.ok(Math.abs(p.upl - 100) < 1e-9 && Math.abs(p.upl / p.im - 0.2) < 1e-9, 'upl');
// 청산가 10배 롱 = 100*(1-0.1+0.005)=90.5
assert.ok(Math.abs(p.liq - 90.5) < 1e-9, `liq ${p.liq}`);
price = 90; paper.onPrice('XAUUSDT', 90);
const h = (await c.closedPnl())[0];
assert.equal(h.reason, '청산');
assert.ok(Math.abs(h.pnl - (-500 - 50*100*0.00055)) < 1e-6, `liq pnl ${h.pnl}`);
w = await c.wallet();
assert.ok(Math.abs(w.equity - (1000 - 500 - 50*100*0.00055)) < 1e-6, 'equity after liq');
// 숏 익절
price = 100; await c.setLeverage('XAGUSDT', 5);
await c.marketOrder({ symbol: 'XAGUSDT', side: 'Sell', qty: 10, tp: 95 });
paper.onPrice('XAGUSDT', 94);
const h2 = (await c.closedPnl())[0];
assert.equal(h2.reason, '익절'); assert.ok(h2.pnl > 0 && Math.abs(h2.exit - 95) < 1e-9);
console.log('paper unit tests passed');
