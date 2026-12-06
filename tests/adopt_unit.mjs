// 회의 진입 설정(수동) '오토가 이어받기'(manual.adopt, 3.3.6): 직접 연 회의 포지션을 오토가 맡아 추가 매수 · 끄면 예전처럼 안 건드림
import assert from 'node:assert/strict';
globalThis.GD_TEST_OPEN = true; // 주말에 돌려도 시장 열림(쉬는 시간은 mkt_unit.mjs에서 따로)
const J = new URL('../js/', import.meta.url).href;
const state = await import(J + 'state.js');
const paper = await import(J + 'paper.js');
const strategy = await import(J + 'strategy.js');
const engine = await import(J + 'engine.js');
const act = await import(J + 'actions.js');
const { S } = state;
let pass = 0; let total = 0;
const check = (name, ok, info = '') => { total += 1; if (ok) pass += 1; console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : ` ${info}`}`); };
await paper.load(() => 100, () => {});
S.mode = 'paper';
S.tickers = { XAUUSDT: { last: 100 }, XAGUSDT: { last: 100 } };
S.market = { instrument: async () => ({ tick: 0.01, step: 0.001, minQty: 0.001, maxLev: 100, minNotional: 5 }) };
const t0 = Date.now() - 400 * 300e3;
const bars = Array.from({ length: 400 }, (_, i) => ({ t: t0 + i * 300e3, o: 100, h: 100.2, l: 99.8, c: 100 + Math.sin(i) * 0.05, v: 1 }));
S.bars = { XAUUSDT: bars, XAGUSDT: bars };
const officePlan = (m) => { const px = S.tickers[m.sym].last; const dir = m.final === 'long' ? 1 : -1; return { px, sl: px * (1 - dir * 0.03), tp: px * (1 + dir * 0.06), moved: 0, slPct: 3 }; };
const refresh = async () => { S.wallet = await S.client.wallet(); S.positions = await S.client.positions(); };
let verdict = 'flat';
const tick = async () => { S.run.seen = {}; await engine.serverTick(); await refresh(); }; // seen 지우기 = 다음 회의 차례

async function setup({ adopt, run = true, env = 'paper', syms = ['XAUUSDT'] } = {}) {
  await paper.reset(100000);
  S.client = paper.createPaperClient();
  S.settings = strategy.merge({ auto: { source: 'both', officeTf: '1', tf: '5', firstPct: 10, lev: 10, btcAlign: false, addMax: 3, addGapMin: 15, addConfirm: 2, addMinConf: 75, maxTrades: 5 }, pro: { v: 3, on: false }, manual: { adopt } });
  S.logs = []; S.tags = [];
  S.run = { on: run, startedAt: Date.now(), until: 0, maxTrades: 5, symbols: syms, count: 0, env, trades: {} };
  verdict = 'flat';
  engine.init({ refresh, meetingFor: async (sym) => (verdict === 'flat' ? { sym, final: 'flat', conf: 50, summary: '관망' } : { sym, final: verdict, conf: 80, summary: '테스트', plan: { entry: 100, sl: verdict === 'long' ? 97 : 103, tp: verdict === 'long' ? 106 : 94 } }), barsFor: async () => bars, officePlan }, false);
  await refresh();
}
// 사람이 사무실에서 연 회의 진입(진입 버튼·판정 바로 진입과 같은 길)
const handOpen = async (sym = 'XAUUSDT', side = 'long') => { await act.openManual({ sym, side, pct: 10, lev: 10, tpPrice: side === 'long' ? 106 : 94, slPrice: side === 'long' ? 97 : 103, src: 'office' }); await refresh(); };

check('A1 기본값: 끔', strategy.MANUAL.adopt === false && strategy.merge({}).manual.adopt === false && strategy.merge({ manual: { pct: 5 } }).manual.adopt === false);

await setup({ adopt: false });
await handOpen();
check('A2 꼬리표에 방향·직접 표시', S.tags.some((x) => x.src === 'office' && x.hand === 1 && x.side === 'long'));
await tick();
check('A3 끔 → 예전처럼 안 건드림', !S.run.trades.XAUUSDT);

await setup({ adopt: true });
await handOpen();
await tick();
const t = S.run.trades.XAUUSDT;
check('A4 켬 → 오토가 이어받음(회의 · 이어받음 표시 · 익절/손절 그대로)', t && t.adopted && t.src === 'office' && t.side === 'long' && t.tp === 106 && t.sl === 97, JSON.stringify(t));
check('A4b 기록', S.logs.some((l) => /직접 연 회의 포지션을 오토가 이어받았어요/.test(l.text)));
const size0 = S.positions[0].size;
t.openedAt -= 20 * 60e3; // 추가 매수 간격(15분) 지남
verdict = 'long';
await tick(); await tick();
check('A5 같은 방향 판정 2번 연속 → 오토가 추가 매수', S.positions[0].size > size0 && S.run.trades.XAUUSDT.adds === 1, `${size0} → ${S.positions[0].size} adds=${S.run.trades.XAUUSDT && S.run.trades.XAUUSDT.adds}`);
check('A5b 추가 매수 뒤 익절·손절은 새 판정 가격', S.positions[0].tp > 0 && S.positions[0].sl > 0);
// 닫히면 정리 · 오토 횟수엔 안 셈
const tr = S.run.trades.XAUUSDT; tr.lastAddAt = tr.openedAt = Date.now() - 60e3;
verdict = 'flat';
await S.client.marketOrder({ symbol: 'XAUUSDT', side: 'Sell', qty: String(S.positions[0].size), reduceOnly: true });
await refresh();
await tick();
check('A6 닫히면 정리 · 하루 횟수엔 안 셈', !S.run.trades.XAUUSDT && S.run.count === 0, `count=${S.run.count}`);
check('A6b 손실 브레이크 연속 손실도 안 셈', !S.run.lossRun);
await handOpen('XAUUSDT', 'long'); // 같은 코인에 새로 연 회의 진입 → 새 꼬리표라 다시 이어받음
await tick();
check('A7 새로 연 회의 진입은 다시 이어받음', S.run.trades.XAUUSDT && S.run.trades.XAUUSDT.adopted);

// 이미 이어받았던 진입은 다시 안 잡음(꼬리표 그대로인 다른 포지션)
await setup({ adopt: true });
await handOpen();
await tick();
delete S.run.trades.XAUUSDT; // 오토가 놓아 준 상황(같은 꼬리표)
await tick();
check('A8 같은 진입을 두 번 이어받지 않음', !S.run.trades.XAUUSDT);

// 매매 화면 버튼(수동, 회의 아님) · 반대 방향 · 24시간 지난 꼬리표 · 오토 안 돌리는 코인 → 안 잡음
await setup({ adopt: true });
await act.openManual({ sym: 'XAUUSDT', side: 'long', pct: 10, lev: 10, tpPct: 20, slPct: 10 }); await refresh();
await tick();
check('A9 매매 화면 수동 진입은 안 잡음', !S.run.trades.XAUUSDT);
await setup({ adopt: true });
await handOpen();
S.tags[S.tags.length - 1].at -= 25 * 3600e3;
await tick();
check('A10 24시간 지난 진입은 안 잡음', !S.run.trades.XAUUSDT);
await setup({ adopt: true, syms: ['XAGUSDT'] });
await handOpen('XAUUSDT');
await tick();
check('A11 오토가 안 돌리는 코인은 안 잡음', !S.run.trades.XAUUSDT);
await setup({ adopt: true });
await handOpen('XAUUSDT', 'short');
S.tags[S.tags.length - 1].side = 'long';
await tick();
check('A12 꼬리표와 방향이 다르면 안 잡음', !S.run.trades.XAUUSDT);

// 오토 새 진입 횟수는 그대로: 이어받은 포지션이 있어도 다른 코인은 하루 최대만큼 들어감
await setup({ adopt: true, syms: ['XAUUSDT', 'XAGUSDT'] });
S.run.maxTrades = 1;
await handOpen('XAUUSDT');
verdict = 'long';
await tick();
check('A13 이어받은 매매는 하루 최대 횟수에 안 들어감(ETH 새 진입)', S.run.trades.XAUUSDT && S.run.trades.XAUUSDT.adopted && S.run.trades.XAGUSDT && !S.run.trades.XAGUSDT.adopted, JSON.stringify(Object.keys(S.run.trades)));
// 멀티 포지션 끔: 이어받은 포지션은 오토 새 진입을 막지 않음(예전에 직접 연 포지션처럼)
await setup({ adopt: true, syms: ['XAUUSDT', 'XAGUSDT'] });
S.settings.pro.multi = false;
await handOpen('XAUUSDT');
verdict = 'long';
await tick();
check('A14 멀티 끔이어도 이어받은 포지션 때문에 막히지 않음', S.run.trades.XAGUSDT && S.run.trades.XAUUSDT && S.run.trades.XAUUSDT.adopted);
// 익절·손절이 없으면 오토 규칙 방식(익절·손절 가격 안 고정)
await setup({ adopt: true });
await act.openManual({ sym: 'XAUUSDT', side: 'long', pct: 10, lev: 10, src: 'office' }); await refresh();
await tick();
check('A15 익절·손절 없는 회의 포지션 → 오토 규칙 방식으로 관리', S.run.trades.XAUUSDT && S.run.trades.XAUUSDT.adopted && !S.run.trades.XAUUSDT.sl);
// 오토를 다시 켜도 이어받은 매매·기록 유지
await setup({ adopt: true });
await handOpen();
await tick();
await engine.start({ hours: 0 }).catch((e) => console.log(e.message));
check('A16 오토 다시 켜도 이어받은 매매 이어서 관리', S.run.trades.XAUUSDT && S.run.trades.XAUUSDT.adopted && S.run.adopted && S.run.adopted.XAUUSDT);
await engine.stop('시험 끝');
console.log(`총 ${total}개 중 통과 ${pass}개`);
process.exit(pass === total ? 0 : 1);
