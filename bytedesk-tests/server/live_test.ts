// @ts-nocheck
// 서버 실전 경로 시험: 가짜 Supabase(REST) · 가짜 바이비트 · 가짜 텔레그램
Deno.env.set('SUPABASE_URL', 'http://sb.test');
Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'test-service-key-123');
const DB: Record<string, any[]> = { kv: [], live_key: [], notify: [], trades: [], app_secret: [] };
const UID = 'u1';
const TG: string[] = [];
let tgUpdates: any[] = [];
const BB = { equity: 1000, pos: [] as any[], orders: [] as any[], tpsl: [] as any[], lev: [] as any[], closed: [] as any[] };
const realFetch = globalThis.fetch;
const J = (v: any, st = 200) => new Response(v === null ? '' : JSON.stringify(v), { status: st, headers: { 'content-type': 'application/json' } });
function filt(rows: any[], q: URLSearchParams) {
  return rows.filter((r) => { for (const [k, v] of q) { if (['select', 'order', 'limit', 'on_conflict'].includes(k)) continue; const m = v.match(/^(eq|gte|lt|in)\.(.*)$/); if (!m) continue; const [, op, val] = m; const x = String(r[k]);
    if (op === 'eq' && x !== val) return false; if (op === 'gte' && Number(r[k]) < Number(val)) return false; if (op === 'lt' && Number(r[k]) >= Number(val)) return false; if (op === 'in' && !val.replace(/[()]/g, '').split(',').includes(x)) return false; } return true; });
}
const PK: Record<string, string[]> = { kv: ['user_id', 'key'], live_key: ['user_id'], notify: ['user_id'], trades: ['user_id', 'mode', 'sym', 'at'] };
let bars: any[] = []; let t0 = Math.floor(Date.now() / 300e3) * 300e3 - 1000 * 300e3; let px = 60000;
for (let i = 0; i < 1000; i++) { const o = px; px = px * (1 - 0.0004 + Math.sin(i / 9) * 0.002); bars.push([String(t0 + i * 300e3), String(o), String(Math.max(o, px) * 1.001), String(Math.min(o, px) * 0.999), String(px), '10', '600000']); }
globalThis.fetch = async (input: any, init: any = {}) => {
  const url = new URL(typeof input === 'string' ? input : input.url);
  const method = (init.method || 'GET').toUpperCase();
  const body = init.body ? JSON.parse(init.body) : null;
  if (url.host === 'sb.test') {
    const tbl = url.pathname.replace('/rest/v1/', '');
    const rows = DB[tbl];
    if (!rows) return J({ message: 'no table ' + tbl }, 404);
    if (method === 'GET') return J(filt(rows, url.searchParams));
    if (method === 'POST') { for (const b of (Array.isArray(body) ? body : [body])) { const i = rows.findIndex((r) => PK[tbl].every((k) => String(r[k]) === String(b[k]))); if (i >= 0) { if (url.searchParams.get('on_conflict') || (init.headers?.Prefer || '').includes('merge')) rows[i] = { ...rows[i], ...b }; else return J({ message: 'dup' }, 409); } else rows.push({ ...b }); } return J(null, 201); }
    if (method === 'PATCH') { const hit = filt(rows, url.searchParams); hit.forEach((r) => Object.assign(r, body)); return J(hit); }
    if (method === 'DELETE') { const hit = new Set(filt(rows, url.searchParams)); DB[tbl] = rows.filter((r) => !hit.has(r)); return J(null, 204); }
  }
  if (url.host === 'api.telegram.org') {
    if (url.pathname.endsWith('/sendMessage')) { TG.push(body.text); return J({ ok: true, result: {} }); }
    if (url.pathname.endsWith('/getUpdates')) { const off = body.offset; const r = off === -1 ? tgUpdates.slice(-1) : tgUpdates.filter((u) => u.update_id >= off); return J({ ok: true, result: r }); }
    return J({ ok: true, result: { username: 'testbot' } });
  }
  if (url.host === 'api.alternative.me') return J({ data: [{ value: '70', value_classification: 'Greed' }] });
  if (url.host === 'api.bybit.com') {
    const p = url.pathname; const ok = (r: any) => J({ retCode: 0, retMsg: 'OK', result: r, time: Date.now() });
    const last = Number(bars[bars.length - 1][4]);
    if (p === '/v5/market/time') return ok({ timeSecond: String(Math.floor(Date.now() / 1000)), timeNano: String(Date.now() * 1e6) });
    if (p === '/v5/market/kline') { const lim = Number(url.searchParams.get('limit') || 200); const iv = url.searchParams.get('interval'); const mul = iv === '1' ? 0.2 : iv === '5' ? 1 : iv === '15' ? 3 : iv === '60' ? 12 : 1; return ok({ list: bars.slice(-lim).map((b) => [String(Number(b[0])), ...b.slice(1)]).reverse() }); }
    if (p === '/v5/market/tickers') { const s = url.searchParams.get('symbol'); const k = s === 'BTCUSDT' ? 1 : 0.02; return ok({ list: [{ symbol: s, lastPrice: String(last * k), markPrice: String(last * k), price24hPcnt: '-0.02', fundingRate: '0.0001', turnover24h: '1e9', highPrice24h: String(last * k * 1.02), lowPrice24h: String(last * k * 0.98), openInterestValue: '1e9' }] }); }
    if (p === '/v5/market/instruments-info') return ok({ list: [{ symbol: url.searchParams.get('symbol'), priceFilter: { tickSize: '0.1' }, lotSizeFilter: { qtyStep: '0.001', minOrderQty: '0.001', minNotionalValue: '5' }, leverageFilter: { maxLeverage: '100' } }] });
    if (p === '/v5/market/open-interest') return ok({ list: Array.from({ length: 25 }, (_, i) => ({ openInterest: String(60000 - i * 300), timestamp: String(i) })) });
    if (p === '/v5/market/account-ratio') return ok({ list: [{ buyRatio: '0.72', sellRatio: '0.28', timestamp: '1' }] });
    if (p === '/v5/user/query-api') return ok({ readOnly: 0, permissions: { ContractTrade: ['Order', 'Position'], Wallet: ['AccountTransfer'] }, ips: ['*'], expiredAt: '2027-03-01T00:00:00Z' });
    if (p === '/v5/account/wallet-balance') return ok({ list: [{ totalEquity: String(BB.equity), totalAvailableBalance: String(BB.equity * 0.9), coin: [{ coin: 'USDT', walletBalance: String(BB.equity), unrealisedPnl: '0' }] }] });
    if (p === '/v5/position/list') return ok({ list: BB.pos });
    if (p === '/v5/position/set-leverage') { BB.lev.push(body); return ok({}); }
    if (p === '/v5/order/create') { BB.orders.push(body); if (!body.reduceOnly) { const ex = BB.pos.find((x) => x.symbol === body.symbol); const lv = (BB.lev.filter((l) => l.symbol === body.symbol).pop() || {}).buyLeverage || '10'; const k = body.symbol === 'BTCUSDT' ? 1 : 0.02; const size = Number(body.qty) + (ex ? Number(ex.size) : 0); const pos = { symbol: body.symbol, side: body.side, size: String(size), avgPrice: String(last * k), leverage: lv, markPrice: String(last * k), liqPrice: '0', takeProfit: body.takeProfit || (ex && ex.takeProfit) || '', stopLoss: body.stopLoss || (ex && ex.stopLoss) || '', unrealisedPnl: '0', positionIM: String(size * last * k / Number(lv)), positionValue: String(size * last * k), positionIdx: 0, createdTime: ex ? ex.createdTime : String(Date.now()) }; BB.pos = [...BB.pos.filter((x) => x.symbol !== body.symbol), pos]; } return ok({ orderId: '1' }); }
    if (p === '/v5/position/trading-stop') { BB.tpsl.push(body); const x = BB.pos.find((q) => q.symbol === body.symbol); if (x) { if (body.takeProfit) x.takeProfit = body.takeProfit; if (body.stopLoss) x.stopLoss = body.stopLoss; } return ok({}); }
    if (p === '/v5/position/closed-pnl') return ok({ list: BB.closed });
    return J({ retCode: 10001, retMsg: 'unknown ' + p, result: {} });
  }
  return realFetch(input, init);
};
const core = await import('../../bytedesk-server/core.ts');
const live = await import('../../bytedesk-server/live.ts');
// 이 기기의 앱 코드(아직 안 올린 것)로 모듈 묶음 만들기
const ORDER = ['ind', 'store', 'strategy', 'bybit', 'state', 'paper', 'analysis', 'engine'];
const reg: any = {};
for (const n of ORDER) reg[n] = Object.freeze(core.toFactory(Deno.readTextFileSync(new URL(`../../bytedesk/js/${n}.js`, import.meta.url)))((f: string) => reg[f]));
const M = { commit: 'local', store: reg.store, state: reg.state, strategy: reg.strategy, bybit: reg.bybit, paper: reg.paper, engine: reg.engine, analysis: reg.analysis, market: reg.bybit.createMarket('live') };
let pass = 0; let fail = 0;
const ok = (name: string, cond: any, d = '') => { if (cond) pass++; else fail++; console.log((cond ? 'PASS ' : 'FAIL ') + name + (d ? '  — ' + d : '')); };
const kv = (k: string) => (DB.kv.find((r) => r.user_id === UID && r.key === k) || {}).value;
const setKv = (k: string, v: any) => { const r = DB.kv.find((x) => x.user_id === UID && x.key === k); if (r) { r.value = v; r.rev += 1; } else DB.kv.push({ user_id: UID, key: k, value: v, rev: 1 }); };
// index.ts의 makeCtx와 같은 것(시험용 복사)
const makeCtx = (S: any, MM: any) => {
  const closedOnly = (b: any[], ms: number) => b.filter((x) => x.t + ms <= Date.now());
  const TF: any = { 1: 60e3, 5: 300e3, 15: 900e3, 60: 3600e3 };
  const cfg = S.settings.auto;
  const prep = async (sym: string) => { const b5 = closedOnly(await MM.market.klines(sym, '5', 400), 300e3); S.bars[sym] = b5; S.analysis[sym] = MM.strategy.analyze(b5, cfg); };
  const barsFor = async (sym: string, tf: string) => closedOnly(await MM.market.klines(sym, tf, 400), TF[tf]);
  const meetingFor = async (sym: string) => { const [b15, b60] = await Promise.all([barsFor(sym, '15'), barsFor(sym, '60')]); const m = MM.analysis.meeting(sym, { b5: S.bars[sym], b15, b60, oi: null, ratio: null, fng: null, ticker: S.tickers[sym] || {} }, cfg); if (m) await MM.state.saveMeet(m); return m; };
  const officePlan = (m: any) => { const px = (S.tickers[m.sym] || {}).last || m.plan.entry; const slPct = Math.abs(m.plan.sl / m.plan.entry - 1); const tpPct = Math.abs(m.plan.tp / m.plan.entry - 1); const dir = m.final === 'long' ? 1 : -1; return { px, sl: px * (1 - dir * slPct), tp: px * (1 + dir * tpPct), moved: ((px / m.plan.entry) - 1) * 100 * dir, slPct: slPct * 100 }; };
  return { prep, barsFor, meetingFor, officePlan };
};

// ① 암호화: 원문이 표에 없고, 다시 풀면 같음
await live.putLiveKey(UID, 'TESTKEY1234567', 'abcdefghijklmnopqrstuvwxyz0123');
const row = DB.live_key[0];
ok('L1 서버 보관: 표에 원문 없음', row && !JSON.stringify(row).includes('abcdefghijklmnop') && row.hint === 'TEST••••567');
const back = await core.openServer(row);
ok('L2 서버만 풀 수 있음(원래 값)', back.secret === 'abcdefghijklmnopqrstuvwxyz0123');
// ② 안전장치
const S0 = { tickers: { BTCUSDT: { last: 60000 }, PEPEUSDT: { last: 1 } }, wallet: { equity: 1000 }, positions: [] };
const raw = { marketOrder: async (o: any) => ({ placed: o }), setLeverage: async (s: string, l: number) => ({ s, l }) };
const g = live.guardClient(raw, S0);
let e1 = ''; try { await g.marketOrder({ symbol: 'PEPEUSDT', side: 'Buy', qty: 1 }); } catch (e) { e1 = e.message; }
ok('L3 허용 안 된 코인 주문 거부', /허용 안 된 코인/.test(e1), e1);
const lv = await g.setLeverage('BTCUSDT', 100);
ok('L4 레버리지 100배 요청 → 25배로 낮춤(기본)', lv.l === 25);
let e2 = ''; try { await g.marketOrder({ symbol: 'BTCUSDT', side: 'Buy', qty: 0.3 }); } catch (e) { e2 = e.message; }
ok('L5 한 번 증거금 잔고 50% 넘으면 거부(0.3BTC/25배=720 > 500)', /50%/.test(e2), e2);
const okOrder = await g.marketOrder({ symbol: 'BTCUSDT', side: 'Buy', qty: 0.1 });
ok('L6 범위 안 주문은 통과(0.1BTC/25배=240)', okOrder.placed);
const closeOrder = await g.marketOrder({ symbol: 'BTCUSDT', side: 'Sell', qty: 5, reduceOnly: true });
ok('L7 닫는 주문은 크기 제한 없음', closeOrder.placed);
// ③ 서버가 실전 오토 돌림
DB.notify.push({ user_id: UID, tg_token: '1:x', tg_chat: '99', bot: 'b', opts: {}, sent: [], last_run: null, tg_offset: null });
setKv('settings', { auto: { source: 'both', tf: '5', officeTf: '1', follow: 'off', symbols: ['BTCUSDT'], lev: 20, firstPct: 10, maxTrades: 10, hours: 12, addMax: 2, addGapMin: 1 } });
setKv('run', { on: true, startedAt: Date.now() - 60e3, until: Date.now() + 3600e3, maxTrades: 10, symbols: ['BTCUSDT'], count: 0, env: 'live', runner: 'server', trades: {} });
setKv('logs', []);
let r = await live.processLive(UID, M, makeCtx);
ok('L8 첫 처리: 실전 오토 판단 실행', r && r.auto, JSON.stringify(r));
const run1 = kv('run');
const opened = BB.orders.filter((o) => !o.reduceOnly);
console.log('   주문', BB.orders.length, '회의', JSON.stringify((kv('meets') || {}).BTCUSDT ? kv('meets').BTCUSDT.final : null), '로그', (kv('logs') || []).slice(0, 3).map((l: any) => l.text));
ok('L9 판정이 숏/롱이면 실전 주문(익절·손절 같이), 관망이면 주문 없음', opened.length ? (opened[0].takeProfit && opened[0].stopLoss && run1.trades.BTCUSDT) : !(run1.trades || {}).BTCUSDT);
ok('L10 다음 처리용 실전 포지션 기억(livepos)', kv('livepos') !== undefined && kv('liveguard') && kv('liveguard').start === 1000);
// ④ 진입·종료 텔레그램(서버가 알아챔)
TG.length = 0;
const lastPx = Number(bars[bars.length - 1][4]);
BB.pos = [{ symbol: 'ETHUSDT', side: 'Sell', size: '1', avgPrice: '3000', leverage: '10', markPrice: '3000', liqPrice: '3300', takeProfit: '2900', stopLoss: '3100', unrealisedPnl: '0', positionIM: '300', positionValue: '3000', positionIdx: 0, createdTime: String(Date.now() - 5000) }];
setKv('run', { ...kv('run'), on: false });
await live.processLive(UID, M, makeCtx);
ok('L11 실전 진입을 텔레그램으로([실전])', TG.some((t) => t.startsWith('🔔 [실전] ETH 숏 진입')), JSON.stringify(TG));
TG.length = 0;
BB.closed = [{ symbol: 'ETHUSDT', side: 'Buy', qty: '1', avgEntryPrice: '3000', avgExitPrice: '2900', closedPnl: '100', leverage: '10', updatedTime: String(Date.now()) }];
BB.pos = [];
await live.processLive(UID, M, makeCtx);
ok('L12 실전 익절을 텔레그램으로(익절·손익)', TG.some((t) => t.includes('[실전] ETH 숏 포지션이 닫혔어요 · 익절 · 손익 +100.00')), JSON.stringify(TG));
ok('L13 끝난 실전 거래를 서버 기록에', DB.trades.some((t) => t.mode === 'live' && t.sym === 'ETHUSDT' && t.pnl === 100));
TG.length = 0; await live.processLive(UID, M, makeCtx);
ok('L14 같은 알림은 다시 안 보냄', TG.length === 0, JSON.stringify(TG));
// ④-2 종료 기록이 늦게 오면 예전 기록을 쓰지 않고 기다렸다가 새 기록으로
BB.pos = [{ symbol: 'XRPUSDT', side: 'Sell', size: '100', avgPrice: '0.85', leverage: '30', markPrice: '0.85', liqPrice: '1.1', takeProfit: '0.81', stopLoss: '0.87', unrealisedPnl: '0', positionIM: '2.8', positionValue: '85', positionIdx: 0, createdTime: '1758373362351' }];
await live.processLive(UID, M, makeCtx); TG.length = 0;
BB.closed = [{ symbol: 'XRPUSDT', side: 'Buy', qty: '50', avgEntryPrice: '0.86', avgExitPrice: '0.85', closedPnl: '1.05', leverage: '25', updatedTime: String(Date.now() - 3 * 3600e3) }];
BB.pos = [];
await live.processLive(UID, M, makeCtx);
ok('L14b 예전 종료 기록(3시간 전)으로는 알리지 않고 기다림', TG.length === 0 && kv('livepos').XRPUSDT && kv('livepos').XRPUSDT.gone === 1, JSON.stringify(TG));
BB.closed = [{ symbol: 'XRPUSDT', side: 'Buy', qty: '100', avgEntryPrice: '0.85', avgExitPrice: '0.81', closedPnl: '4', leverage: '30', updatedTime: String(Date.now()) }, ...BB.closed];
await live.processLive(UID, M, makeCtx);
ok('L14c 새 종료 기록이 오면 그걸로 알림(+4.00 익절)', TG.some((t) => t.includes('XRP 숏 포지션이 닫혔어요 · 익절 · 손익 +4.00')) && !kv('livepos').XRPUSDT, JSON.stringify(TG));
// ④-3 15초 감시(watchLive) 단독: 진입 → 일부 종료(예전 기록 무시) → 추가 진입
{
  const cl = await live.liveClient(UID, M);
  BB.pos = [{ symbol: 'SOLUSDT', side: 'Sell', size: '1', avgPrice: '70', leverage: '25', markPrice: '70', liqPrice: '150', takeProfit: '65', stopLoss: '72', unrealisedPnl: '0', positionIM: '2.8', positionValue: '70', positionIdx: 0, createdTime: '1758373362839' }];
  setKv('tags', [...(kv('tags') || []), { sym: 'SOLUSDT', at: Date.now() - 2000, src: 'office' }]);
  TG.length = 0; let w = await live.watchLive(UID, M, cl);
  ok('L14d 감시만으로 실전 진입 알림 · 예전 createdTime이어도 회의로 구분', TG.some((t) => t.startsWith('🔔 [실전] SOL 숏 진입') && t.includes('회의')), JSON.stringify(TG) + JSON.stringify(w));
  TG.length = 0; w = await live.watchLive(UID, M, cl);
  ok('L14e 변화 없으면 알림 없음', TG.length === 0, JSON.stringify(w));
  BB.closed = [{ symbol: 'SOLUSDT', side: 'Buy', qty: '0.3', avgEntryPrice: '71', avgExitPrice: '70', closedPnl: '0.3', leverage: '25', updatedTime: String(Date.now() - 3600e3) }];
  BB.pos[0].size = '0.5';
  TG.length = 0; await live.watchLive(UID, M, cl);
  ok('L14f 일부 종료: 예전 기록(+0.30)은 안 씀', TG.some((t) => t.includes('SOL 숏 일부가 닫혔어요(1→0.5)')) && !TG.some((t) => t.includes('+0.30')), JSON.stringify(TG));
  BB.pos[0].size = '0.8';
  TG.length = 0; await live.watchLive(UID, M, cl);
  ok('L14g 추가 진입 알림(0.5→0.8) · 꼬리표 없으면 수동', TG.some((t) => t.startsWith('➕ [실전] SOL 숏 추가 진입(0.5→0.8)') && t.includes('수동')), JSON.stringify(TG));
  BB.pos = []; BB.closed = [];
  await live.watchLive(UID, M, cl);
}
// ⑤ 하루 손실 50%
setKv('run', { on: true, startedAt: Date.now(), until: Date.now() + 3600e3, maxTrades: 10, symbols: ['BTCUSDT'], count: 0, env: 'live', runner: 'server', trades: {} });
BB.equity = 480; BB.closed = []; TG.length = 0;
r = await live.processLive(UID, M, makeCtx);
ok('L15a 출금으로 잔고만 줄면(매매 손실 없음) 멈추지 않음', r.stopped !== 'dayloss' && kv('run').on === true && !TG.some((t) => t.includes('하루 손실 한도')), JSON.stringify(r) + JSON.stringify(TG));
BB.closed = [{ symbol: 'ETHUSDT', side: 'Buy', qty: '1', avgEntryPrice: '3000', avgExitPrice: '3500', closedPnl: '-520', leverage: '10', updatedTime: String(Date.now() + 1000) }];
TG.length = 0; const nOrd = BB.orders.length;
r = await live.processLive(UID, M, makeCtx);
ok('L15 오늘 매매 손실이 시작 잔고의 50% 넘으면 오토 멈춤 + 알림, 주문 없음', r.stopped === 'dayloss' && kv('run').on === false && TG.some((t) => t.includes('하루 손실 한도') && t.includes('-520')) && BB.orders.length === nOrd, JSON.stringify(r) + JSON.stringify(TG));
BB.equity = 1000; BB.closed = [];
// ⑥ 텔레그램 /stop
setKv('run', { on: true, startedAt: Date.now(), until: Date.now() + 3600e3, maxTrades: 10, symbols: ['BTCUSDT'], count: 0, env: 'live', runner: 'server', trades: {} });
tgUpdates = [{ update_id: 10, message: { chat: { id: 99 }, text: 'old' } }];
await live.tgCommands(UID, M);
ok('L16 처음엔 예전 메시지 무시(위치만 기억)', DB.notify[0].tg_offset === 10 && kv('run').on === true);
tgUpdates = [{ update_id: 11, message: { chat: { id: 12345 }, text: '/stop' } }, { update_id: 12, message: { chat: { id: 99 }, text: '/stop' } }];
TG.length = 0;
await live.tgCommands(UID, M);
ok('L17 다른 사람의 /stop은 무시, 내 /stop → 오토 멈춤 + 서버 키 사용 중지', kv('run').on === false && DB.live_key[0].enabled === false && kv('livesrv').paused === true && TG.some((t) => t.startsWith('⏹ 오토를 멈췄어요')), JSON.stringify(TG));
const nOrd2 = BB.orders.length;
r = await live.processLive(UID, M, makeCtx);
ok('L18 멈춘 뒤엔 서버가 키를 안 씀', r === null && BB.orders.length === nOrd2);
tgUpdates = [{ update_id: 13, message: { chat: { id: 99 }, text: '/status' } }]; TG.length = 0;
await live.tgCommands(UID, M);
ok('L19 /status 응답', TG.some((t) => t.startsWith('📋 오토')), JSON.stringify(TG));
// ⑦ 기기가 그사이 끈 경우: 서버가 다시 켜지 않음
await live.setLiveEnabled(UID, true);
setKv('run', { on: true, startedAt: 111, until: Date.now() + 3600e3, maxTrades: 10, symbols: ['BTCUSDT'], count: 0, env: 'live', runner: 'server', trades: {} });
const realSave = core.saveKv;
console.log(`\n총 ${pass + fail}개 중 통과 ${pass}개`);
Deno.exit(0);
