// 모의 투자(데모 모드) — 바이비트 키 없이 실시간 시세로 이 기기 안에서만 체결하는 가상 계좌.
// bybit.createClient()와 같은 모양의 함수들을 제공해서 주문·오토 모드가 그대로 돌아간다.
// 규칙: 시장가 = 현재가 체결, 수수료 0.055%(바이비트 테이커와 같게), 격리 마진, 유지 증거금 0.5%.
import * as store from './store.js';
import { BybitError } from './bybit.js';

const FEE = 0.00055;
const MMR = 0.005;
const KEY = 'paper';

let st = null;
let remote = null; // 24시간 서버 연결 중이면 주문을 서버에서 실행: (fn, args) => 결과
export function setRemote(fn) { remote = fn; } // { start, balance, pos: {sym: {...}}, levs: {}, hist: [], at }
let priceOf = () => 0;
let onChange = () => {};

export async function load(getPrice, changed) {
  priceOf = getPrice;
  onChange = changed;
  st = await store.get(KEY);
  if (!st) await reset(10000);
  return st;
}
async function save() { st.at = Date.now(); await store.set(KEY, st); }

export async function reset(start = 10000) {
  if (remote) { await remote('reset', { start }); return; }
  st = { start, balance: start, pos: {}, levs: {}, hist: [], at: Date.now(), since: Date.now() };
  await save();
  onChange();
}
export const state = () => st;
// 다른 기기에서 받은 모의 계좌로 바꿈(기기 연동)
export function adopt(remote) {
  if (remote && remote.pos) st = remote;
  onChange();
}

function liqPrice(p) {
  const dir = p.side === 'long' ? 1 : -1;
  return p.avg * (1 - dir * (1 / p.lev - MMR));
}
function view(sym, p) {
  const mark = priceOf(sym) || p.avg;
  const dir = p.side === 'long' ? 1 : -1;
  const im = (p.size * p.avg) / p.lev;
  return {
    symbol: sym, side: p.side, size: +p.size.toFixed(8), avg: p.avg, lev: p.lev, mark,
    liq: liqPrice(p), tp: p.tp || 0, sl: p.sl || 0,
    upl: (mark - p.avg) * p.size * dir, im, value: p.size * mark, idx: 0, openedAt: p.openedAt,
  };
}

function usedMargin() {
  return Object.values(st.pos).reduce((s, p) => s + (p.size * p.avg) / p.lev, 0);
}

// 포지션 일부/전부 닫기 → 실현 손익 반영, 다 닫히면 거래 기록 남김
function closeQty(sym, qty, price, reason) {
  const p = st.pos[sym];
  if (!p) return;
  qty = Math.min(qty, p.size);
  const dir = p.side === 'long' ? 1 : -1;
  const pnl = (price - p.avg) * qty * dir;
  const fee = qty * price * FEE;
  st.balance += pnl - fee;
  p.realized += pnl - fee;
  p.exitValue += qty * price;
  p.exitQty += qty;
  p.size -= qty;
  if (p.size <= 1e-9) {
    const margin = p.maxMargin || 1;
    st.hist.unshift({
      symbol: sym, side: p.side, lev: p.lev, entry: p.firstAvg || p.avg, avg: p.avg,
      exit: p.exitValue / p.exitQty, qty: p.maxSize, pnl: p.realized, roe: (p.realized / margin) * 100,
      reason, openedAt: p.openedAt, at: Date.now(), adds: p.adds,
    });
    if (st.hist.length > 500) st.hist.length = 500;
    delete st.pos[sym];
  }
}

// 시세가 올 때마다: 익절·손절·청산 확인
export function onPrice(sym, price) {
  if (!st || !price) return;
  const p = st.pos[sym];
  if (!p) return;
  const long = p.side === 'long';
  const liq = liqPrice(p);
  let hit = null;
  if (long ? price <= liq : price >= liq) hit = ['청산', liq];
  else if (p.sl && (long ? price <= p.sl : price >= p.sl)) hit = ['손절', p.sl];
  else if (p.tp && (long ? price >= p.tp : price <= p.tp)) hit = ['익절', p.tp];
  if (!hit) return;
  if (hit[0] === '청산') { // 바이비트처럼 격리 증거금 전부를 잃음(유지 증거금 포함)
    const loss = -(p.size * p.avg) / p.lev;
    st.balance += loss;
    p.realized += loss;
    p.exitValue += p.size * liq; p.exitQty += p.size; p.size = 0;
    st.hist.unshift({ symbol: sym, side: p.side, lev: p.lev, entry: p.firstAvg, avg: p.avg, exit: liq, qty: p.maxSize, pnl: p.realized, roe: (p.realized / (p.maxMargin || 1)) * 100, reason: '청산', openedAt: p.openedAt, at: Date.now(), adds: p.adds });
    delete st.pos[sym];
  } else {
    closeQty(sym, p.size, hit[1], hit[0]);
  }
  save();
  onChange(sym, hit[0]);
}

export function createPaperClient() {
  return {
    env: 'paper',
    async keyInfo() { return {}; },
    async wallet() {
      const upl = Object.entries(st.pos).reduce((s, [sym, p]) => s + view(sym, p).upl, 0);
      return { equity: st.balance + upl, available: Math.max(0, st.balance - usedMargin()), upl, usdt: st.balance };
    },
    async positions() { return Object.entries(st.pos).map(([sym, p]) => view(sym, p)); },
    async setLeverage(sym, lev) { if (remote) { await remote('setLeverage', { symbol: sym, lev }); return; } st.levs[sym] = Number(lev); await save(); },
    async setMarginMode() {},
    async marketOrder({ symbol, side, qty, reduceOnly = false, tp, sl }) {
      if (remote) return remote('marketOrder', { symbol, side, qty: Number(qty), reduceOnly, tp, sl });
      qty = Number(qty);
      const price = priceOf(symbol);
      if (!price) throw new Error('시세를 아직 못 받았어요');
      const dir = side === 'Buy' ? 'long' : 'short';
      const p = st.pos[symbol];
      if (reduceOnly) {
        if (!p) throw new BybitError(110017, '줄일 포지션이 없어요', 'paper');
        closeQty(symbol, qty, price, '수동 청산');
      } else {
        if (p && p.side !== dir) throw new Error('반대 방향 포지션이 있어요 — 먼저 닫아주세요');
        const lev = p ? p.lev : (st.levs[symbol] || 10);
        const margin = (qty * price) / lev;
        const fee = qty * price * FEE;
        if (margin + fee > st.balance - usedMargin() + 1e-9) throw new BybitError(110007, '잔고 부족', 'paper');
        st.balance -= fee;
        if (p) {
          p.avg = (p.avg * p.size + price * qty) / (p.size + qty);
          p.size += qty;
          p.realized -= fee;
          p.adds += 1;
          p.maxSize = Math.max(p.maxSize, p.size);
          p.maxMargin = Math.max(p.maxMargin, (p.size * p.avg) / p.lev);
        } else {
          st.pos[symbol] = {
            side: dir, size: qty, avg: price, firstAvg: price, lev, tp: 0, sl: 0, realized: -fee,
            exitValue: 0, exitQty: 0, openedAt: Date.now(), adds: 0, maxSize: qty, maxMargin: margin,
          };
        }
        if (tp) st.pos[symbol].tp = Number(tp);
        if (sl) st.pos[symbol].sl = Number(sl);
      }
      await save();
      onChange(symbol);
      return { orderId: `paper-${Date.now()}` };
    },
    async setTpSl(symbol, { tp, sl }) {
      if (remote) return remote('setTpSl', { symbol, tpsl: { tp, sl } });
      const p = st.pos[symbol];
      if (!p) throw new BybitError(110017, '포지션이 없어요', 'paper');
      if (tp !== undefined) p.tp = Number(tp) || 0;
      if (sl !== undefined) p.sl = Number(sl) || 0;
      await save();
      onChange(symbol);
      return {};
    },
    async closedPnl(limit = 50) {
      return st.hist.slice(0, limit).map((h) => ({
        symbol: h.symbol, side: h.side, qty: h.qty, entry: h.avg, exit: h.exit, pnl: h.pnl, lev: h.lev, at: h.at, roe: h.roe, reason: h.reason, openedAt: h.openedAt,
      }));
    },
  };
}
